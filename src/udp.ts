// UDP through Firefox's VPN. Its servers carry UDP as MASQUE's connect-udp (RFC 9298) over HTTP/2 only (HTTP/1.1 gets a
// 405), each datagram a DATAGRAM capsule (RFC 9297) on the request's stream, and only to some ports: 80, 443, 3478, 8080,
// 8443 and 49152 and up (seen 2026-11). Those are STUN's and TURN's, and WebRTC's media, so calls get through; DNS, NTP
// and most games' ports don't. Apps hand UDP over by SOCKS5's UDP ASSOCIATE, as whole-system mode's tun2socks and
// hev-socks5-tunnel do. QUIC (UDP to 80 and 443) is dropped, so browsers use TCP, which is faster here: over HTTP/2
// Fastly's 64 KB flow-control window holds an upload to ~1 Mbit/s.
import dgram from "node:dgram";
import http2 from "node:http2";
import net from "node:net";
import type { Connection } from "./connection.js";
import type { Server } from "./serverlist.js";
import { nameOf } from "./dns.js";
import { route } from "./split.js";
import { blocked } from "./blocker.js";
import { count } from "./traffic.js";
import { log } from "./log.js";
import { currentOutbound } from "./outbound.js";
import { ShadowsocksUdpRelay } from "./shadowsocks.js";
import { connectFragmentedTls, ensureFragmentBridge, fragmentForAttempt, fragmentOn, noteFragmentSuccess } from "./fragment.js";
import { dialFirst, passRefused } from "./guardian.js";

// ── Wire formats ────────────────────────────────────────────────────────────────────────────────────────────────

/** A QUIC variable-length integer (RFC 9000 §16), up to 2^30 - 1. Pure. */
export function varint(n: number): Buffer {
  if (n < 0x40) return Buffer.from([n]);
  if (n < 0x4000) return Buffer.from([0x40 | (n >> 8), n & 0xff]);
  const b = Buffer.alloc(4);
  b.writeUInt32BE((0x80000000 | n) >>> 0);
  return b;
}

/** The varint at `p` in `b` and where the next field starts, or null if `b` ends first. Pure. */
export function readVarint(b: Buffer, p: number): [value: number, next: number] | null {
  if (p >= b.length) return null;
  const len = 1 << (b[p] >> 6);
  if (p + len > b.length) return null;
  let v = b[p] & 0x3f;
  for (let i = 1; i < len; i++) v = v * 256 + b[p + i];
  return [v, p + len];
}

/** A DATAGRAM capsule (type 0) carrying the UDP payload `data` (context ID 0). Pure. */
export const capsule = (data: Buffer): Buffer => Buffer.concat([varint(0), varint(data.length + 1), varint(0), data]);

/** The UDP payloads in `buf`'s whole capsules (other capsules skipped), and the cut-off rest to wait on. Pure. */
export function takeCapsules(buf: Buffer): { payloads: Buffer[]; rest: Buffer } {
  const payloads: Buffer[] = [];
  let p = 0;
  for (;;) {
    const type = readVarint(buf, p);
    const len = type && readVarint(buf, type[1]);
    if (!type || !len || len[1] + len[0] > buf.length) break;
    const end = len[1] + len[0];
    const ctx = type[0] === 0 ? readVarint(buf.subarray(0, end), len[1]) : null;
    if (ctx && ctx[0] === 0) payloads.push(buf.subarray(ctx[1], end));
    p = end;
  }
  return { payloads, rest: buf.subarray(p) };
}

/** An IPv6 address's 16 bytes. Pure. */
function v6Bytes(ip: string): Buffer {
  const [head, tail = ""] = ip.split("::");
  const groups = (s: string) => (s ? s.split(":") : []);
  const h = groups(head);
  const t = groups(tail);
  const all = ip.includes("::") ? [...h, ...Array(8 - h.length - t.length).fill("0"), ...t] : h;
  const b = Buffer.alloc(16);
  all.forEach((g, i) => b.writeUInt16BE(parseInt(g, 16) || 0, i * 2));
  return b;
}

/** A datagram a SOCKS5 client sent to the relay (RFC 1928 §7): where it goes and what it carries; null if malformed or a fragment. Pure. */
export function parseUdpRequest(b: Buffer): { host: string; port: number; data: Buffer } | null {
  if (b.length < 10 || b[2] !== 0) return null; // FRAG: none of the clients splits datagrams
  let host: string;
  let p: number;
  if (b[3] === 0x01) (host = [...b.subarray(4, 8)].join(".")), (p = 8);
  else if (b[3] === 0x03) (host = b.toString("utf8", 5, 5 + b[4])), (p = 5 + b[4]);
  else if (b[3] === 0x04 && b.length >= 22) {
    const parts: string[] = [];
    for (let i = 0; i < 16; i += 2) parts.push(b.readUInt16BE(4 + i).toString(16));
    (host = parts.join(":")), (p = 20);
  } else return null;
  if (!host || b.length < p + 2) return null;
  return { host, port: b.readUInt16BE(p), data: b.subarray(p + 2) };
}

/** A datagram for a SOCKS5 client, from `host`:`port`. Pure. */
export function udpReply(host: string, port: number, data: Buffer): Buffer {
  const portBytes = Buffer.from([port >> 8, port & 0xff]);
  if (net.isIPv4(host)) return Buffer.concat([Buffer.from([0, 0, 0, 0x01, ...host.split(".").map(Number)]), portBytes, data]);
  if (net.isIPv6(host)) return Buffer.concat([Buffer.from([0, 0, 0, 0x04]), v6Bytes(host), portBytes, data]);
  const name = Buffer.from(host);
  return Buffer.concat([Buffer.from([0, 0, 0, 0x03, name.length]), name, portBytes, data]);
}

// ── The HTTP/2 session the flows share ──────────────────────────────────────────────────────────────────────────

type Conn = Pick<Connection, "server" | "currentPass">;

let h2: { key: string; session?: http2.ClientHttp2Session; ready: Promise<http2.ClientHttp2Session> } | null = null;

/**
 * The HTTP/2 session to `server` once it takes connect-udp, a new one if there's none (or only one to another server).
 * On the quickest of the network's routes to the server, as each TCP tunnel is (proxy.ts ROUTES: 4 dialled at once,
 * within its 15 s): every datagram of a call goes on this one connection, and a slow route's 4-17 KB/s and ~650 ms
 * can't carry one.
 */
function sessionTo(server: Server): Promise<http2.ClientHttp2Session> {
  const key = `${server.hostname} ${server.ip ?? ""} ${server.port}`;
  if (h2 && h2.key === key && !h2.session?.closed && !h2.session?.destroyed) return h2.ready;
  closeUdp();
  const mine: NonNullable<typeof h2> = {
    key,
    ready: (fragmentOn() ? ensureFragmentBridge() : Promise.resolve(0))
      .then(() => dialFirst(server.ip ?? server.hostname, server.port, undefined, 15_000, 4))
      .then((socket) => {
      if (h2 !== mine) {
        socket.destroy(); // closed while it dialled
        throw new Error("closed");
      }
      const frag = fragmentForAttempt(server.hostname, 0);
      const session = (mine.session = http2.connect(`https://${server.hostname}:${server.port}`, {
        createConnection: () => connectFragmentedTls(socket, { servername: server.hostname, ALPNProtocols: ["h2"] }, frag),
        settings: { initialWindowSize: 1 << 20 },
      }));
      const gone = () => void (h2 === mine && (h2 = null));
      session.on("error", (e) => log(`udp: the VPN's HTTP/2 session failed: ${e.message}`)).on("close", gone).on("goaway", gone);
      session.unref(); // an idle session never keeps foxhole running
      // extended CONNECT (:protocol) is only asked for once the server's SETTINGS allow it
      return new Promise<http2.ClientHttp2Session>((resolve, reject) => {
        session.once("remoteSettings", (s) => {
          noteFragmentSuccess(server.hostname, frag);
          if (s.enableConnectProtocol) resolve(session);
          else reject(new Error("the VPN server doesn't take connect-udp"));
        });
        session.once("close", () => reject(new Error("closed")));
      });
    }),
  };
  mine.ready.catch(() => void (h2 === mine && !mine.session && (h2 = null))); // not dialled: the next flow dials anew
  h2 = mine;
  return mine.ready;
}

/** Closes the session (the proxy's closing). */
export function closeUdp(): void {
  h2?.session?.close();
  h2 = null;
}

// Ports the VPN refused (Fastly's Proxy-Status: destination_ip_prohibited), not asked for again for a while
const refused = new Map<number, number>();
const REFUSED_MS = 10 * 60_000;
const QUIC = new Set([80, 443]);
const IDLE_MS = 60_000; // a flow nothing went through for this long is closed (tun2socks' own UDP timeout is 60 s)
const MAX_FLOWS = 256; // per association
const QUEUE = 64; // datagrams held while a flow's stream opens

/**
 * Raman Fox: the answer a QUIC client gets for its first packet (a long-header packet: an Initial) where QUIC can't go,
 * as the desktop's tun turns it back (global.ts QUIC_REJECT): a Version Negotiation packet (RFC 9000 §17.2.1) that
 * offers only a reserved version (§15), which no client speaks. Chrome (and Cronet, in apps) then gives QUIC up for
 * that site at once and goes on over TCP, where a QUIC packet dropped in silence keeps it waiting, and on a network it
 * knows QUIC works on, fails the page (ERR_QUIC_PROTOCOL_ERROR). Null for anything else (a short-header packet, a
 * Version Negotiation, too short to be QUIC). Pure.
 */
export function quicRefusal(b: Buffer): Buffer | null {
  if (b.length < 7 || (b[0] & 0xc0) !== 0xc0) return null; // long header, fixed bit set: a client's first packets
  if (b.readUInt32BE(1) === 0) return null; // a Version Negotiation itself
  const dcidLen = b[5];
  if (dcidLen > 20 || b.length < 7 + dcidLen) return null;
  const dcid = b.subarray(6, 6 + dcidLen);
  const scidLen = b[6 + dcidLen];
  if (scidLen > 20 || b.length < 7 + dcidLen + scidLen) return null;
  const scid = b.subarray(7 + dcidLen, 7 + dcidLen + scidLen);
  // its connection IDs swapped, as a server's reply has them; then the one version offered: 0x?a?a?a?a, reserved
  return Buffer.concat([Buffer.from([0xc0 | (b[0] & 0x3f), 0, 0, 0, 0, scid.length]), scid, Buffer.from([dcid.length]), dcid, Buffer.from([0x1a, 0x2a, 0x3a, 0x4a])]);
}

/** Whether UDP to `port` is worth sending to the VPN: not QUIC, not a port it refused lately. */
export function udpPortOk(port: number, now = Date.now()): boolean {
  return !QUIC.has(port) && (refused.get(port) ?? 0) <= now;
}

interface Flow {
  at: number; // last datagram either way
  retryAt?: number; // a flow that failed to open: datagrams to its destination are dropped till then
  close(): void;
  send(data: Buffer): void;
}
const RETRY_MS = 5000;

/** A flow through the VPN to `host`:`port`: a connect-udp stream, opened as its first datagram comes. Its data's counted to `site`. */
function vpnFlow(conn: Conn, host: string, port: number, back: (data: Buffer) => void, done: (failed: boolean) => void, site = host): Flow {
  let queue: Buffer[] | null = [];
  let stream: http2.ClientHttp2Stream | null = null;
  let closed = false;
  const flow: Flow = {
    at: Date.now(),
    close: () => {
      if (closed) return;
      closed = true;
      stream?.close();
      done(!!queue); // still queueing: it never opened
    },
    send: (data) => {
      flow.at = Date.now();
      count(site, "vpn", data.length);
      if (queue) return void (queue.length < QUEUE && queue.push(data));
      stream?.write(capsule(data));
    },
  };
  const failed = (err: Error) => {
    log(`udp: can't open ${host}:${port} through the VPN: ${err.message}`);
    flow.close();
  };
  // Its stream, on the pass in hand. `again`: once more on a new one if the VPN's server refuses that (passRefused), its
  // datagrams still queued, so the flow that found it out goes through too, not only the next.
  const open = async (again: boolean): Promise<void> => {
    const server = conn.server;
    if (!server) return flow.close();
    const ready = sessionTo(server);
    const pass = await conn.currentPass();
    const session = await ready;
    if (closed) return;
    const s = (stream = session.request(
      {
        ":method": "CONNECT",
        ":protocol": "connect-udp",
        ":scheme": "https",
        ":authority": `${server.hostname}:${server.port}`,
        ":path": `/.well-known/masque/udp/${encodeURIComponent(host)}/${port}/`,
        "capsule-protocol": "?1",
        "proxy-authorization": `Bearer ${pass.token}`,
      },
      { endStream: false },
    ));
    const mine = () => stream === s; // not one whose pass was refused, left for one on a new pass
    s.on("error", () => mine() && flow.close()).on("close", () => mine() && flow.close());
    s.once("response", (headers) => {
      if (headers[":status"] !== 200) {
        const why = headers["x-fastly-proxy-auth-failed"];
        if (why) {
          passRefused(pass.token, String(why));
          if (again) {
            stream = null;
            s.close();
            return void open(false).catch(failed);
          }
        }
        if (/destination_ip_prohibited/.test(String(headers["proxy-status"] ?? ""))) {
          if ((refused.get(port) ?? 0) <= Date.now()) log(`udp: the VPN refuses port ${port} (${host})`);
          refused.set(port, Date.now() + REFUSED_MS);
        } else log(`udp: ${host}:${port} answered ${headers[":status"]}`);
        return flow.close();
      }
      for (const d of queue ?? []) s.write(capsule(d));
      queue = null;
    });
    let buf = Buffer.alloc(0);
    s.on("data", (chunk: Buffer) => {
      if (!mine()) return; // a refusal's body
      flow.at = Date.now();
      const { payloads, rest } = takeCapsules(buf.length ? Buffer.concat([buf, chunk]) : chunk);
      buf = Buffer.from(rest);
      for (const p of payloads) count(site, "vpn", p.length), back(p);
    });
  };
  // the caller has its flow before this can close it
  void Promise.resolve()
    .then(() => open(true))
    .catch(failed);
  return flow;
}

/** How a direct datagram to `ip` gets past whole-system mode's tun ({} where nothing's needed), or null if it can't. */
export type PastTun = (ip: string) => Promise<{ localAddress?: string } | null>;

/**
 * Raman Fox: a DNS question (its wire format) answered through the VPN, as DNS over HTTPS (proxy.ts vpnDns), or null
 * where it can't be. The VPN takes no UDP to port 53, so an app's own DNS server (one not the tun's, which hev's
 * mapdns answers) is asked this way, never the network's.
 */
export type VpnDns = (query: Buffer) => Promise<Buffer | null>;

/**
 * Serves one SOCKS5 UDP ASSOCIATE: a relay socket on the address `client` reached us on, its datagrams each to the VPN
 * (a flow per destination) or direct, as the split rules say; answers come back the same way. It ends with `client`'s
 * connection, as RFC 1928 has it.
 */
export async function udpAssociate(client: net.Socket, conn: Conn, pastTun: PastTun, vpnDns?: VpnDns): Promise<void> {
  const local = client.localAddress?.replace(/^::ffff:/, "") ?? "127.0.0.1";
  const peerIp = client.remoteAddress?.replace(/^::ffff:/, "");
  const relay = dgram.createSocket(net.isIPv6(local) ? "udp6" : "udp4");
  await new Promise<void>((resolve, reject) => relay.once("error", reject).bind(0, local, () => (relay.removeListener("error", reject), resolve())));
  const { port } = relay.address();
  const reply = Buffer.from([0x05, 0x00, 0x00, ...(net.isIPv6(local) ? [0x04, ...v6Bytes(local)] : [0x01, ...local.split(".").map(Number)]), port >> 8, port & 0xff]);
  client.write(reply);

  let peer: { address: string; port: number } | null = null; // where the client sends from, and gets its answers
  const flows = new Map<string, Flow>();
  const direct: Partial<Record<"udp4" | "udp6", dgram.Socket>> = {};
  let ssUdp: ShadowsocksUdpRelay | null = null;
  const toClient = (host: string, p: number, data: Buffer) => peer && relay.send(udpReply(host, p, data), peer.port, peer.address);

  const directSocket = (family: "udp4" | "udp6", localAddress?: string) => {
    let s = direct[family];
    if (s) return s;
    s = direct[family] = dgram.createSocket(family);
    s.on("error", () => {}).on("message", (m, r) => toClient(r.address, r.port, m));
    if (localAddress && family === "udp4") s.bind(0, localAddress);
    return s;
  };

  const sweep = setInterval(() => {
    const old = Date.now() - IDLE_MS;
    for (const f of flows.values()) if (f.at < old) f.close();
  }, IDLE_MS / 2);
  sweep.unref();

  relay.on("error", () => client.destroy());
  relay.on("message", (msg, rinfo) => {
    if (rinfo.address.replace(/^::ffff:/, "") !== peerIp) return; // only the client that asked
    peer ??= { address: rinfo.address, port: rinfo.port };
    const d = parseUdpRequest(msg);
    if (!d || !d.port) return;
    const key = `${d.host} ${d.port}`;
    const flow = flows.get(key);
    if (flow && !(flow.retryAt && flow.retryAt <= Date.now())) return flow.send(d.data);
    if (flows.size >= MAX_FLOWS && !flow) return;
    const ip = net.isIP(d.host) ? d.host : undefined;
    const name = ip ? nameOf(ip) : d.host;
    if (blocked(name, ip)) return; // Shield: dropped (QUIC's browser then asks over TCP, refused there too)
    if (d.port === 53 && vpnDns) {
      // Raman Fox: intercept EVERY UDP:53 query before split routing so DNS can never leak direct
      return void vpnDns(d.data).then((a) => a && toClient(d.host, d.port, a), () => {});
    }
    const via = route(name, ip);
    if (via === "direct") {
      let how: ReturnType<PastTun> | null = null; // asked once: on macOS it routes the address around the tun
      const f: Flow = {
        at: Date.now(),
        close: () => flows.delete(key),
        send: (data) => {
          f.at = Date.now();
          void (how ??= pastTun(ip ?? d.host)).then((past) => {
            if (!past) return;
            directSocket(net.isIPv6(ip ?? "") ? "udp6" : "udp4", past.localAddress).send(data, d.port, d.host);
          });
        },
      };
      flows.set(key, f);
      return f.send(d.data);
    }
    const ob = currentOutbound();
    if (ob.mode === "shadowsocks") {
      if (!ob.shadowsocks) return; // Kill Switch: fail closed
      ssUdp ??= new ShadowsocksUdpRelay(ob.shadowsocks, (h, p, data) => toClient(h, p, data));
      return ssUdp.send(d.host, d.port, d.data);
    }
    if (!udpPortOk(d.port)) {
      // QUIC (browsers then use TCP) or a port the VPN refused lately: dropped, and looked at again after a while.
      // Raman Fox: QUIC's first packets are turned back at once (quicRefusal), not dropped, so the browser goes over
      // TCP without waiting on them
      const at = Date.now();
      const refuse = QUIC.has(d.port) ? (data: Buffer) => void ((r) => r && toClient(d.host, d.port, r))(quicRefusal(data)) : () => {};
      refuse(d.data);
      return void flows.set(key, { at, retryAt: at + RETRY_MS, close: () => flows.delete(key), send: refuse });
    }
    const f = vpnFlow(conn, d.host, d.port, (data) => toClient(d.host, d.port, data), (failed) => {
      if (flows.get(key) !== f) return;
      if (!failed) return void flows.delete(key);
      const at = Date.now();
      flows.set(key, { at, retryAt: at + RETRY_MS, close: () => flows.delete(key), send: () => {} });
    }, name ?? d.host);
    flows.set(key, f);
    f.send(d.data);
  });

  const end = () => {
    clearInterval(sweep);
    for (const f of [...flows.values()]) f.close();
    relay.close();
    for (const s of Object.values(direct)) s?.close();
    ssUdp?.close();
    ssUdp = null;
  };
  client.on("data", () => {}); // nothing more comes on it; it's only held open
  client.once("close", end);
  client.once("error", () => client.destroy());
}
