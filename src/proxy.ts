import net from "node:net";
import tls from "node:tls";
import http2 from "node:http2";
import { createHash, timingSafeEqual } from "node:crypto";
import dns from "node:dns";
import { lookup } from "node:dns/promises";
import type { Connection } from "./connection.js";
import { red, verbose } from "./ui.js";
import { log, logCounted } from "./log.js";
import { route, splitOn, appsOn, probeOn, pushOn, vpnDnsOn, countryOf, currentSplit, type Via } from "./split.js";
import { blocked, blockerOn } from "./blocker.js";
import { asIs, serveYoutube, takesOver, youtubeHere, TAKEN_OVER } from "./youtube.js";
import { track, save as saveTraffic } from "./traffic.js";
import { filterAddress, learnBlocked, listsVia, refreshLists, type Country, type Try } from "./smart.js";
import { appFor } from "./apps.js";
import { answers } from "./restore.js";
import { nameOf, DOH_HOST } from "./dns.js";
import { IP_HOST, TRACE_HOST } from "./netinfo.js";
import { relayServe, fakeName, realIp, setDirectTo, setDirectDial, setAroundTun, type AroundTun } from "./relaymode.js";
import { udpAssociate, closeUdp } from "./udp.js";
import { passRefused, useTunnel, tunnelInUse } from "./guardian.js";
import type { Duplex } from "node:stream";
import { connectFragmentedTls, ensureFragmentBridge, fragmentForAttempt, fragmentOn, noteFragmentFailure, noteFragmentSuccess, type FragmentConfig } from "./fragment.js";
import { createChainOutbound, createShadowsocksOutbound, currentOutbound } from "./outbound.js";

// Throttled stderr: a browser opens many connections, so don't repeat the same
// failure more than once every few seconds.
let lastWarn = "";
let lastWarnAt = 0;
let sink = (msg: string) => console.error(red(`proxy: ${msg}`));

/** Sends proxy warnings elsewhere; the TUI shows them in its status row, since writing to the terminal would scroll its screen. */
export function onProxyWarning(fn: (msg: string) => void): void {
  sink = fn;
}
function warn(msg: string): void {
  logCounted(`proxy: ${msg}`); // always: the TUI's Logs popup shows these (the same one again within the minute, counted)
  if (!verbose) return; // e.g. "Destination IP Prohibited" for a blocked port: noise in normal use
  const now = Date.now();
  if (msg === lastWarn && now - lastWarnAt < 5000) return;
  lastWarn = msg;
  lastWarnAt = now;
  sink(msg);
}

const UPSTREAM_ATTEMPTS = 3;
const UPSTREAM_TIMEOUT_MS = 15_000;

/** The upstream answered CONNECT with a non-200 status. */
class UpstreamStatusError extends Error {
  constructor(
    readonly status: number,
    statusLine: string,
    // Fastly's Proxy-Status says the VPN refuses this port (SSH, mail): asking again won't change it
    readonly prohibited = false,
    // the pass, not the connection, refused (passRefused): asked again on a new one, it goes
    readonly pass = false,
  ) {
    super(prohibited ? `${statusLine} (the VPN refuses this port)` : statusLine);
  }
}

/** Readable reason, including the per-address causes inside an AggregateError. */
function describe(err: unknown): string {
  if (err instanceof AggregateError) {
    const causes = err.errors.map((e: { code?: string; message?: string }) => e.code ?? e.message);
    return causes.join("/") || "connection failed";
  }
  const e = err as { message?: string; code?: string } | undefined;
  return e?.message || e?.code || String(err);
}

// Local proxy on one port that speaks both SOCKS5 and HTTP, told apart by the
// first byte (SOCKS5 always opens with 0x05; HTTP opens with a method name).
// TCP is tunnelled by HTTP CONNECT, each client connection to the chosen Fastly server over TLS with the current
// proxy pass; SOCKS5's UDP ASSOCIATE by connect-udp (udp.ts).

const SOCKS_VERSION = 0x05;
const CMD_CONNECT = 0x01;
const CMD_UDP = 0x03;
const ATYP_IPV4 = 0x01;
const ATYP_DOMAIN = 0x03;
const ATYP_IPV6 = 0x04;

export interface Target {
  host: string;
  port: number;
  udp?: boolean; // a SOCKS5 UDP ASSOCIATE: host and port are where the client sends from (or zeros)
}

/** The next chunk a client sends. */
function nextChunk(socket: net.Socket): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    socket.once("data", resolve);
    socket.once("error", reject);
  });
}

function readRequest(socket: net.Socket): Promise<Target> {
  return new Promise((resolve, reject) => {
    socket.once("data", (buf) => {
      if (buf[0] !== SOCKS_VERSION || (buf[1] !== CMD_CONNECT && buf[1] !== CMD_UDP)) {
        // 0x07 = command not supported.
        socket.write(Buffer.from([SOCKS_VERSION, 0x07, 0x00, ATYP_IPV4, 0, 0, 0, 0, 0, 0]));
        return reject(new Error("Only CONNECT and UDP ASSOCIATE are supported"));
      }
      const atyp = buf[3];
      let host: string;
      let offset: number;
      if (atyp === ATYP_IPV4) {
        host = `${buf[4]}.${buf[5]}.${buf[6]}.${buf[7]}`;
        offset = 8;
      } else if (atyp === ATYP_DOMAIN) {
        const len = buf[4];
        host = buf.toString("utf8", 5, 5 + len);
        offset = 5 + len;
      } else if (atyp === ATYP_IPV6) {
        const parts: string[] = [];
        for (let i = 0; i < 16; i += 2) parts.push(buf.readUInt16BE(4 + i).toString(16));
        host = parts.join(":");
        offset = 20;
      } else {
        socket.write(Buffer.from([SOCKS_VERSION, 0x08, 0x00, ATYP_IPV4, 0, 0, 0, 0, 0, 0]));
        return reject(new Error("Unknown address type"));
      }
      const port = buf.readUInt16BE(offset);
      resolve({ host, port, ...(buf[1] === CMD_UDP && { udp: true }) });
    });
    socket.once("error", reject);
  });
}

function replySuccess(socket: net.Socket): void {
  // BND.ADDR/PORT are ignored by clients for CONNECT; send zeros.
  socket.write(Buffer.from([SOCKS_VERSION, 0x00, 0x00, ATYP_IPV4, 0, 0, 0, 0, 0, 0]));
}

function replyFailure(socket: net.Socket): void {
  socket.write(Buffer.from([SOCKS_VERSION, 0x01, 0x00, ATYP_IPV4, 0, 0, 0, 0, 0, 0]));
}

interface Upstream {
  hostname: string;
  port: number;
  ip?: string;
}

// Each new connection to a VPN server takes one of the network's routes to it, which one set by its port numbers, and
// keeps it. From Iran to São Paulo's (2026-11-17) half took a 270-390 ms route and half a 635-690 ms one, where a
// download crawled at 4-17 KB/s and timed out while the others ran at 0.9-2.5 MB/s. So ROUTES are dialled at once and
// the first to connect, on the quickest route, is kept: with half the routes slow, 1 in 16 is slow, not 1 in 2.
const ROUTES = 4;
// A route whose TLS hello isn't answered within this, though its connection was taken: the next route connected tries
// its own too, and the first handshake done wins. A filter can take a connection itself and let nothing through (Iran's
// did for one of vpn.mozilla.org's addresses, 2026-11-17: guardian.ts dialFirst), and the first route to connect would
// otherwise be the one tried till the connection's time ran out. A hello is one round trip: 0.7 s at Iran's slowest.
const HELLO_MS = 2000;

type SocketOpts = { localAddress?: string; family?: number };

/** A TLS connection to a VPN server (dialServer), and how long it took: `tcp`, its TCP connection; `hello`, its TLS hello's round trip, undefined where it can't be timed. */
interface Dialled {
  up: tls.TLSSocket;
  tcp: number;
  hello?: number;
}

/** `host`'s addresses, as dialFirst looks them up (dns.ts's fallbacks with them), within `ms`; an address, as it is. */
function addressesOf(host: string, family: number, ms: number): Promise<string[]> {
  if (net.isIP(host)) return Promise.resolve([host]);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out")), ms);
    dns.lookup(host, { all: true, family }, (err, found) => {
      clearTimeout(timer);
      if (err) reject(err);
      else resolve([...new Set(found.map((a) => a.address))]);
    });
  });
}

/**
 * A TLS connection to the VPN server, made the same way for each of the proxy's connections (connectTls) and for a
 * look at whether it answers here (knockServer), so the two can't disagree: each of its addresses (its pinned one in
 * global mode), ROUTES connections to each, all dialled at once; the handshake on the first to connect, the quickest
 * route, and if that one's hello isn't answered within HELLO_MS, on the next connected too, and so on; the first done
 * wins, the rest are closed. Within `ms`, its lookup too. `local`: the sockets' own options (a look's way around global
 * mode's tun). SNI and the certificate by its name. `timed`: the server's hello timed too (a look's), from the
 * handshake's start to TLS's first secret, which comes with it: the round trip, not the certificate's download.
 */
async function dialServer(server: Upstream, ms: number, local: SocketOpts = {}, timed = false): Promise<Dialled> {
  const start = Date.now();
  if (fragmentOn()) await ensureFragmentBridge();
  const addresses = await addressesOf(server.ip ?? server.hostname, local.family ?? 0, ms);
  return new Promise<Dialled>((resolve, reject) => {
    type Route = { raw: net.Socket; up?: tls.TLSSocket; frag?: FragmentConfig; sent?: number; tcp?: number; hello?: number; dead?: boolean; fail?: (err: Error) => void };
    const routes: Route[] = [];
    const ready: Route[] = []; // connected, their handshake not begun
    let shaking = 0; // handshakes under way
    let attempt = 0; // escalates Anti-DPI strategy across stalled/failed routes
    let hurry = false; // the one under way has had HELLO_MS: the next connected begins its own at once
    let settled = false;
    let stall: NodeJS.Timeout | undefined;
    const end = (win: Route | null, err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(stall);
      for (const r of routes) if (r !== win) (r.up ?? r.raw).destroy();
      if (!win?.up) return reject(err ?? new Error("connection failed"));
      if (win.frag) noteFragmentSuccess(server.hostname, win.frag, Date.now(), win.sent ? Date.now() - win.sent : undefined);
      win.up.removeListener("error", win.fail!); // the caller's own, from here on
      resolve({ up: win.up, tcp: win.tcp!, hello: win.hello });
    };
    const timer = setTimeout(() => end(null, new Error("timed out")), Math.max(0, ms - (Date.now() - start)));
    // a route that failed, its connection or its handshake: the next one's turn; all of them, and it fails as the first said
    let first: Error | undefined;
    const gone = (r: Route, err: Error) => {
      if (r.dead || settled) return;
      r.dead = true;
      first ??= err;
      if (r.up) {
        shaking--;
        if (r.frag) noteFragmentFailure(server.hostname, r.frag, { error: err, handshakeMs: r.sent ? Date.now() - r.sent : undefined });
      }
      if (routes.every((x) => x.dead)) end(null, first);
      else next();
    };
    const next = () => {
      if (settled || !ready.length || (shaking > 0 && !hurry)) return;
      const r = ready.shift()!;
      hurry = false;
      shaking++;
      const sent = Date.now();
      r.sent = sent;
      const frag = fragmentForAttempt(server.hostname, attempt++);
      r.frag = frag;
      const up = connectFragmentedTls(r.raw, { servername: server.hostname, ALPNProtocols: ["http/1.1"] }, frag);
      r.up = up;
      // its first keys (TLS 1.3's, from the server's hello): the server's own round trip, whatever else is on the line
      if (timed) up.once("keylog", () => (r.hello ??= Date.now() - sent));
      up.once("secureConnect", () => end(r));
      up.on("error", (r.fail = (err) => gone(r, err)));
      clearTimeout(stall);
      stall = setTimeout(() => ((hurry = true), next()), HELLO_MS);
    };
    for (const host of addresses)
      for (let i = 0; i < ROUTES; i++) {
        const t0 = Date.now();
        const r: Route = { raw: net.connect({ host, port: server.port, ...local }) };
        routes.push(r);
        r.raw.once("connect", () => {
          r.tcp = Date.now() - t0;
          ready.push(r);
          next();
        });
        r.raw.on("error", (err) => !r.up && gone(r, err)); // once its handshake's begun, that says it
      }
  });
}

/** A new TLS connection to the VPN server (dialServer): its pinned IP in global mode, else looked up. */
async function connectTls(server: Upstream): Promise<tls.TLSSocket> {
  return (await dialServer(server, UPSTREAM_TIMEOUT_MS)).up;
}

/** Issues HTTP CONNECT for `target` with the proxy pass on the TLS connection `up`, which is the tunnel once it's up. */
function connectThrough(up: tls.TLSSocket, passToken: string, target: Target): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      up.destroy();
      reject(err);
    };
    const timer = setTimeout(() => fail(new Error("timed out")), UPSTREAM_TIMEOUT_MS);
    let header = Buffer.alloc(0);
    const onData = (chunk: Buffer) => {
      header = Buffer.concat([header, chunk]);
      const end = header.indexOf("\r\n\r\n");
      if (end === -1) {
        if (header.length > 64 * 1024) fail(new Error("oversized CONNECT response"));
        return;
      }
      up.removeListener("data", onData);
      const head = header.toString("latin1", 0, end);
      const statusLine = head.split("\r\n", 1)[0].trim();
      const code = Number(statusLine.split(" ")[1]);
      if (code !== 200) {
        const pass = /^x-fastly-proxy-auth-failed:[ \t]*(.*)$/im.exec(head);
        if (pass) passRefused(passToken, pass[1].trim());
        fail(new UpstreamStatusError(code, statusLine, /^proxy-status:.*destination_ip_prohibited/im.test(head), !!pass));
        return;
      }
      settled = true;
      clearTimeout(timer);
      lastTunnelOkAt = Date.now();
      up.on("data", (d: Buffer) => {
        lastTunnelOkAt = Date.now();
        sessionRxBytes += d.length;
      });
      const origWrite = up.write.bind(up);
      up.write = ((chunk: unknown, ...rest: unknown[]) => {
        if (typeof chunk === "string") sessionTxBytes += Buffer.byteLength(chunk);
        else if (Buffer.isBuffer(chunk) || chunk instanceof Uint8Array) sessionTxBytes += chunk.byteLength;
        return (origWrite as (...a: unknown[]) => boolean)(chunk, ...rest);
      }) as typeof up.write;
      // Hand over any bytes that arrived after the header.
      const leftover = header.subarray(end + 4);
      resolve(up);
      if (leftover.length) up.emit("data", leftover);
    };
    up.on("data", onData);
    up.once("error", fail);
    up.once("close", () => fail(new Error("upstream closed the connection")));
    const hostHeader = target.host.includes(":") ? `[${target.host}]` : target.host;
    up.write(`CONNECT ${hostHeader}:${target.port} HTTP/1.1\r\nHost: ${hostHeader}:${target.port}\r\nProxy-Authorization: Bearer ${passToken}\r\n\r\n`);
  });
}

// ── Ready connections. A tunnel's CONNECT needs a TCP and a TLS handshake with the VPN server first: three round trips
// in all, ~800 ms from Iran (measured 2026-11). A few connections are made ahead of time, so a tunnel costs only its
// CONNECT's round trip (~230 ms). Fastly keeps an idle one open for minutes (150 s seen); each is closed after
// WARM_IDLE_MS unused, and only opening tunnels makes more, so an idle proxy keeps none. HTTP/2 would reuse one
// connection as well, but Fastly's 64 KB flow-control window holds an upload there to ~1 Mbit/s.
const WARM = 4;
const WARM_IDLE_MS = 100_000;
// A ready connection the network dropped without a word (a switch of Wi-Fi) never answers: after this, a new one races it
const WARM_GRACE_MS = 2000;

const warm = new Set<tls.TLSSocket>();
let warmFor = ""; // the server they're to: one at a time, the one in use
let warming = 0;
let lastTunnelOkAt = 0; // epoch ms of last confirmed tunnel activity (for the silent dead-tunnel watchdog)

let sessionRxBytes = 0;
let sessionTxBytes = 0;

/** Epoch ms of the last confirmed upstream tunnel response or data packet (0 before first tunnel). */
export const lastTunnelActivityAt = (): number => lastTunnelOkAt;

/** Live session download/upload bytes transferred through upstream VPN tunnels. */
export const sessionBytes = (): { rx: number; tx: number } => ({ rx: sessionRxBytes, tx: sessionTxBytes });

/** Resets live session traffic counters (called on connect/disconnect). */
export function resetSessionBytes(): void {
  sessionRxBytes = 0;
  sessionTxBytes = 0;
}

/**
 * Hiddify-style real URL-test ping: sends HTTP GET /generate_204 to www.gstatic.com through the local
 * SOCKS5 proxy and returns the real end-to-end tunnel latency in ms. Never rejects.
 */
export function measureTunnelPing(
  socksHost: string,
  socksPort: number,
  timeoutMs = 4500,
): Promise<{ ok: boolean; ms: number; error?: string }> {
  return new Promise((resolve) => {
    const started = Date.now();
    let settled = false;
    const sock = net.connect(socksPort, socksHost);
    const done = (ok: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.destroy();
      resolve({ ok, ms: Math.max(1, Date.now() - started), ...(error ? { error } : {}) });
    };
    const timer = setTimeout(() => done(false, "timeout"), timeoutMs);
    timer.unref?.();
    let stage = 0;
    let buf = Buffer.alloc(0);
    sock.once("connect", () => sock.write(Buffer.from([0x05, 0x01, 0x00])));
    sock.on("data", (d: Buffer) => {
      if (stage === 0) {
        if (d.length < 2 || d[0] !== 0x05 || d[1] !== 0x00) return done(false, "socks auth failed");
        const h = Buffer.from("www.gstatic.com", "ascii");
        sock.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, h.length]), h, Buffer.from([0x00, 0x50])]));
        stage = 1;
      } else if (stage === 1) {
        if (d.length < 2 || d[1] !== 0x00) return done(false, `socks connect ${d[1] ?? "err"}`);
        stage = 2;
        sock.write("GET /generate_204 HTTP/1.1\r\nHost: www.gstatic.com\r\nConnection: close\r\n\r\n");
      } else {
        buf = Buffer.concat([buf, d]);
        const head = buf.toString("latin1", 0, Math.min(buf.length, 64));
        if (/^HTTP\/1\.[01]\s+(204|200|30[12])/i.test(head)) done(true);
        else if (head.includes("\r\n")) done(false, head.split("\r\n", 1)[0]);
      }
    });
    sock.once("error", (e) => done(false, e.message));
    sock.once("close", () => done(false, "closed"));
  });
}
const serverKey = (s: Upstream) => `${s.hostname} ${s.ip ?? ""} ${s.port}`;

/** Makes ready connections to `server` up to WARM, closing those to another. */
function topUp(server: Upstream): void {
  const key = serverKey(server);
  if (key !== warmFor) closeWarm(key);
  for (let n = warm.size + warming; n < WARM; n++) {
    warming++;
    connectTls(server)
      .then((up) => {
        if (key !== warmFor) return void up.destroy();
        warm.add(up);
        up.on("error", () => {}); // a reset while it waits: its "close" takes it off the list
        up.once("close", () => warm.delete(up));
        up.setTimeout(WARM_IDLE_MS, () => up.destroy());
      }, () => {}) // unreachable: the tunnel that needs one says so
      .finally(() => warming--);
  }
}

/** Pre-warms ready fragmented TLS connections to `server` so the first app requests after connect are instant. */
export function warmUp(server: Upstream): void {
  topUp(server);
}

/** Closes the ready connections; `next`: the server the next ones are to, if any. */
export function closeWarm(next = ""): void {
  for (const up of warm) up.destroy();
  warm.clear();
  warmFor = next;
}

/** Drops stale warm sockets and immediately pre-warms fresh ones to `server`. */
export function refreshWarmPool(server: Upstream): void {
  closeWarm();
  topUp(server);
}

/** A ready connection to `server`, if one's waiting; either way, another one is made. */
function takeWarm(server: Upstream): tls.TLSSocket | null {
  let up: tls.TLSSocket | null = null;
  if (serverKey(server) === warmFor) {
    for (const s of warm) {
      warm.delete(s);
      if (!s.destroyed) {
        up = s;
        break;
      }
    }
  }
  topUp(server);
  up?.setTimeout(0);
  return up;
}

/** Opens a tunnel to `target` through the upstream: on a ready connection, if one's waiting, else on a new one. */
function openUpstream(server: Upstream, passToken: string, target: Target): Promise<tls.TLSSocket> {
  const fresh = () => connectTls(server).then((up) => connectThrough(up, passToken, target));
  const ready = takeWarm(server);
  if (!ready) return fresh();
  return new Promise((resolve, reject) => {
    let done = false;
    let racing = false;
    const win = (up: tls.TLSSocket) => {
      if (done) return void up.destroy(); // the race's loser
      done = true;
      clearTimeout(timer);
      resolve(up);
    };
    const lose = (err: unknown) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      reject(err);
    };
    const race = () => {
      if (racing) return;
      racing = true;
      clearTimeout(timer);
      fresh().then(win, lose);
    };
    const timer = setTimeout(race, WARM_GRACE_MS);
    // The server's own answer stands; a ready connection that turns out dead gives way to a new one at once.
    connectThrough(ready, passToken, target).then(win, (err) => (err instanceof UpstreamStatusError ? lose(err) : race()));
  });
}

/** Opens the upstream, retrying transient failures (not proxy rejections); `open`: how each try opens it. */
async function openUpstreamWithRetry(
  server: Upstream,
  passToken: string,
  target: Target,
  open = openUpstream,
): Promise<tls.TLSSocket> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= UPSTREAM_ATTEMPTS; attempt++) {
    try {
      return await open(server, passToken, target);
    } catch (err) {
      lastErr = err;
      // A 4xx (bad pass, refused target) or a refused port won't change on retry.
      if (err instanceof UpstreamStatusError && (err.status < 500 || err.prohibited)) break;
      if (attempt < UPSTREAM_ATTEMPTS) await new Promise((r) => setTimeout(r, 250 * attempt));
    }
  }
  throw lastErr;
}

// The VPN refuses port 22, but GitHub serves the same SSH, with the same host key
// (so ssh doesn't notice the switch), on ssh.github.com:443.
const GITHUB_SSH: Target = { host: "ssh.github.com", port: 443 };

/** True for SSH to github.com. tun2socks (global mode) gives only the IP, so match it against github.com's addresses: the lookup ssh itself just made. */
async function isGithubSsh(target: Target): Promise<boolean> {
  if (target.port !== 22) return false;
  if (!net.isIP(target.host)) return target.host.toLowerCase() === "github.com";
  try {
    return (await lookup("github.com", { all: true })).some((a) => a.address === target.host);
  } catch {
    return false; // can't tell: dial it as asked
  }
}

// The VPN takes few ports (80, 443, 8080, 8443 and 3478, as looked at 2026-11-27), not 5228 to 5230: where a phone's
// notifications come from (Google's push messaging, Firebase Cloud Messaging, on mtalk.google.com; Chrome's too).
// Google serves it on the same servers' port 443 as well, but its apps come to that late or not at all: with every app
// through the VPN (whole-system mode), Android went on knocking at 5228, refused each time, and no notification came
// till Foxhole was off, then all at once. So those ports are dialed as 443 of the server asked for, by name (as a
// phone's tunnel gives it) or address (tun2socks): nothing else of theirs gets through the VPN either way.
//
// It isn't left in peace there: the VPN's servers close a tunnel that's carried nothing for 270 s, whatever the site
// (TCP keep-alives to the server don't count; seen the same day), and that connection says nothing for ten minutes at
// a time. Android logs in again some seconds after each close, so notifications come, a few of them that much late:
// while the phone's awake. Asleep (Doze), it puts that off for minutes, and they come late or in a heap. Split
// tunneling's "Notifications around the VPN" (pushAround, below), or a rule that sends mtalk.google.com direct, keeps
// that connection on its own port, around the VPN, where nothing closes it.
const PUSH_PORTS: ReadonlySet<number> = new Set([5228, 5229, 5230]);
// Meta Muse / Meta AI real-time MQTT-over-TLS (8883) and XMPP chat (5222) also listen on 443; Fastly forbids 8883/5222
const ALT_TLS_PORTS: ReadonlySet<number> = new Set([8883, 5222]);
// Sensitive AI & Meta domains that must NEVER be probed directly from a censored IP (avoids geo-flagging & Save Data stalls)
const NO_DIRECT_PROBE = /(^|\.)(meta\.ai|muse\.ai|meta\.com|facebook\.com|fbcdn\.net|fbsbx\.com|instagram\.com|cdninstagram\.com|whatsapp\.net|whatsapp\.com|threads\.net|openai\.com|chatgpt\.com|anthropic\.com|claude\.ai)$/i;

/** Opens Mozilla TLS + HTTP CONNECT inside an already-established `transport` (used by Chain: SS -> Mozilla). */
function handshakeMozillaOver(transport: Duplex, server: Upstream, passToken: string, target: Target): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const up = tls.connect({ socket: transport as never, servername: server.hostname, ALPNProtocols: ["http/1.1"] });
    const onErr = (err: Error) => {
      up.destroy();
      reject(err);
    };
    up.once("error", onErr);
    up.once("secureConnect", () => {
      up.removeListener("error", onErr);
      connectThrough(up, passToken, target).then(resolve, reject);
    });
  });
}

function attachActivityCounters(stream: Duplex): Duplex {
  lastTunnelOkAt = Date.now();
  stream.on("data", (d: Buffer) => {
    lastTunnelOkAt = Date.now();
    sessionRxBytes += d.length;
  });
  const origWrite = stream.write.bind(stream);
  stream.write = ((chunk: unknown, ...rest: unknown[]) => {
    if (typeof chunk === "string") sessionTxBytes += Buffer.byteLength(chunk);
    else if (Buffer.isBuffer(chunk) || chunk instanceof Uint8Array) sessionTxBytes += chunk.byteLength;
    return (origWrite as (...a: unknown[]) => boolean)(chunk, ...rest);
  }) as typeof stream.write;
  return stream;
}

/** Opens the active outbound tunnel (Mozilla, Shadowsocks, or Chain: SS -> Mozilla) to `target`, or null on failure (fail-closed Kill Switch). */
async function dial(conn: Connection, target: Target): Promise<Duplex | null> {
  const ob = currentOutbound();
  if (ob.mode === "shadowsocks") {
    try {
      const s = await createShadowsocksOutbound(ob.shadowsocks).dial(target);
      dialed(true);
      return attachActivityCounters(s);
    } catch (err) {
      warn(`shadowsocks connect failed for ${target.host}:${target.port}: ${describe(err)}`);
      return null; // Kill Switch: fail closed, never fall back to direct
    }
  }
  const server = conn.server;
  if (!server) return null;
  // Global mode with its bypass route gone (network change): our own upstream dial came
  // back through the tun. Dialing again would loop, a new connection each turn.
  if (target.host === server.ip) return null;
  if (await isGithubSsh(target)) target = GITHUB_SSH;
  else if (PUSH_PORTS.has(target.port) || (ALT_TLS_PORTS.has(target.port) && NO_DIRECT_PROBE.test(target.host))) target = { host: target.host, port: 443 };
  for (let again = true; ; again = false) {
    let pass;
    try {
      pass = await conn.currentPass();
    } catch (err) {
      warn(`cannot get a VPN pass: ${(err as Error).message}`);
      dialed(false); // offline, maybe, as a new pass was due
      return null;
    }
    try {
      const up =
        ob.mode === "chain"
          ? await createChainOutbound(ob.shadowsocks, server, (transport, t) => handshakeMozillaOver(transport, server, pass.token, t)).dial(target)
          : await openUpstreamWithRetry(server, pass.token, target);
      dialed(true);
      return up;
    } catch (err) {
      // the pass refused (passRefused): this connection once more, on the new one currentPass gets, not only the next
      if (again && err instanceof UpstreamStatusError && err.pass) continue;
      warn(`upstream connect failed for ${target.host}:${target.port}: ${describe(err)}`);
      if (!(err instanceof UpstreamStatusError)) dialed(false); // its server answered: the network's fine
      return null;
    }
  }
}

/**
 * A tunnel for foxhole's own calls to Mozilla (guardian.ts useTunnel), on the pass in hand: renewing the pass goes
 * through here, so it can't wait for the new one. Null in relay mode, or with no pass that's still good.
 */
function ownTunnel(conn: Connection, target: Target): Promise<Duplex | null> {
  const ob = currentOutbound();
  if (ob.mode === "shadowsocks") return createShadowsocksOutbound(ob.shadowsocks).dial(target).catch(() => null);
  const server = conn.server, pass = conn.passInHand;
  if (!server || conn.relay || !pass) return Promise.resolve(null);
  if (ob.mode === "chain") {
    return createChainOutbound(ob.shadowsocks, server, (transport, t) => handshakeMozillaOver(transport, server, pass.token, t))
      .dial(target)
      .catch(() => null);
  }
  return openUpstream(server, pass.token, target);
}

/** Exposes direct Mozilla and Chain dialers for Settings → Outbound per-hop connection tests. */
export async function dialOutboundHop(
  conn: Pick<Connection, "server" | "currentPass">,
  mode: "mozilla" | "chain",
  target: Target,
): Promise<Duplex> {
  const server = conn.server;
  if (!server) throw new Error("Not connected to a Mozilla VPN server");
  const pass = await conn.currentPass();
  if (mode === "chain") {
    const ob = currentOutbound();
    return createChainOutbound(ob.shadowsocks, server, (transport, t) => handshakeMozillaOver(transport, server, pass.token, t)).dial(target);
  }
  return openUpstream(server, pass.token, target);
}

/**
 * A tunnel to `target` through Firefox VPN while it's off (an update's download, ways.ts): to the server last picked or
 * the catch-all, on a pass got for it, and a connection of its own (the ready ones are the proxy's). Its failure says
 * "Firefox VPN: …" and has no status, which is the site's answer alone.
 */
export async function vpnTunnel(conn: Pick<Connection, "anyServer" | "currentPass">, target: Target): Promise<tls.TLSSocket> {
  const open = async () =>
    openUpstreamWithRetry(conn.anyServer, (await conn.currentPass()).token, target, (s, token, t) => connectTls(s).then((up) => connectThrough(up, token, t)));
  try {
    // the pass refused (passRefused): once more, on the new one currentPass gets
    return await open().catch((err) => (err instanceof UpstreamStatusError && err.pass ? open() : Promise.reject(err)));
  } catch (err) {
    throw new Error(`Firefox VPN: ${describe(err)}`);
  }
}

// ── Whether Firefox VPN carries anything: a connect looks through the server it picked before it's said to be on, and
// whole-system mode the internet didn't open through looks at why (controller.js, tui.ts). A pass and a server are no
// proof: a network that blocks the VPN's servers leaves them carrying nothing, while the window would say connected.
const VPN_CHECKS = [
  { host: IP_HOST, port: 80, path: "/" },
  { host: TRACE_HOST, port: 80, path: "/cdn-cgi/trace" },
];
const VPN_CHECK_MS = 12_000;

/** Why Firefox VPN carries nothing (checkVpn). `answered`: its server answers on this network, but refused, or let nothing back. */
export class VpnCheckError extends Error {
  constructor(message: string, readonly answered: boolean) {
    super(message);
  }
}

type Tried = Error & { code?: string; reached?: boolean };

/** A page asked for through `server` on a pass, plain HTTP in the tunnel: resolves as its answer comes; rejects saying whether the server was reached. */
function askThrough(server: Upstream, token: string, site: (typeof VPN_CHECKS)[number], ms: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let up: tls.TLSSocket | null = null;
    let reached = false; // its TLS handshake done: the server answers on this network
    let done = false;
    const end = (err?: Tried) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      up?.destroy();
      if (!err) return resolve();
      err.reached = reached;
      reject(err);
    };
    const timer = setTimeout(() => end(new Error("timed out")), ms);
    connectTls(server)
      .then((s) => {
        if (done) return void s.destroy();
        up = s;
        reached = true;
        return connectThrough(s, token, { host: site.host, port: site.port }).then((t) => {
          if (done) return;
          // any bytes back: inside the server's TLS, nothing on the way could have made them up
          t.once("data", () => end());
          t.once("close", () => end(new Error("upstream closed the connection")));
          t.on("error", (e) => end(e));
          t.write(`GET ${site.path} HTTP/1.1\r\nHost: ${site.host}\r\nUser-Agent: foxhole\r\nAccept: */*\r\nConnection: close\r\n\r\n`);
        });
      })
      .catch((err: Tried) => end(err));
  });
}

/**
 * The internet through Firefox VPN now: through `server` (the one picked, before it's in use: in global mode its address
 * pinned first) on `conn`'s pass, a page asked of ipify and of Cloudflare at once, for one being down; the first answer
 * does. Throws VpnCheckError when neither comes within `ms`; the pass's own errors (the sign-in, Guardian) as they are.
 */
export async function checkVpn(conn: Pick<Connection, "currentPass">, server: Upstream, ms = VPN_CHECK_MS, again = true): Promise<void> {
  const { token } = await conn.currentPass();
  try {
    await Promise.any(VPN_CHECKS.map((site) => askThrough(server, token, site, ms)));
  } catch (err) {
    const tried = (err as AggregateError).errors as Tried[];
    const refused = tried.find((e) => e instanceof UpstreamStatusError);
    // the pass refused (passRefused): looked again on a new one, once, as the connect would fail on it
    if (again && (refused as UpstreamStatusError | undefined)?.pass) return checkVpn(conn, server, ms, false);
    const reached = tried.find((e) => e.reached);
    const why = refused
      ? new VpnCheckError(`Firefox VPN's server refused it: ${refused.message}`, true)
      : reached
        ? new VpnCheckError(`Firefox VPN's server took the connection, but nothing came back through it (${reached.code ?? reached.message})`, true)
        : new VpnCheckError(`Firefox VPN's server doesn't answer on this network (${tried[0].code ?? tried[0].message}): it seems blocked here`, false);
    log(`vpn check: ${server.hostname}${server.ip ? ` (${server.ip})` : ""}:${server.port}: ${why.message}`);
    throw why;
  }
}

// ── Which servers answer here (servercheck.ts): each one's TLS handshake, made as a connect makes it (dialServer), with
// no pass and nothing sent through it. On this network's own internet, as a relay check goes (wayAround): through the
// tun, every server would answer through the one in use.
const KNOCK_MS = 8000;

/**
 * How many ms `server` takes to answer here: its TLS hello's round trip, which only the server itself can answer (a
 * filter on the way can take the TCP connection quicker than the server would: guardian.ts dialFirst), and which isn't
 * its certificate's download, slowed by the other looks at once; on the quickest route of those a connect takes. Null
 * when no handshake's done within `ms`, or every route's refused; undefined when that can't be told now (global mode's
 * tun going up or down, or no way around it).
 */
export async function knockServer(server: Upstream, ms = KNOCK_MS): Promise<number | null | undefined> {
  let target = server;
  let around: AroundTun = { local: {}, done: async () => {} };
  if (tunUp()) {
    // around the tun by its address, as global mode pins a server's (global.ts addServer): an IPv4 one
    const ip = server.ip ?? (await lookup(server.hostname, { family: 4 }).then((a) => a.address, () => undefined));
    if (!ip) return null; // no address: as a connect, it can't be reached
    const way = await wayAround(ip).catch(() => null);
    if (!way) return undefined;
    [target, around] = [{ ...server, ip }, way];
  }
  try {
    const { up, tcp, hello } = await dialServer(target, ms, around.local, true);
    up.destroy();
    return Math.max(1, hello ?? tcp); // an older TLS, its keys after the certificate: the connection's own time
  } catch {
    return null;
  } finally {
    await around.done().catch(() => {});
  }
}

// ── Split tunneling: each connection goes through the VPN or direct, as the rules say (split.ts).

// foxhole's own lookups and exit-IP check always use the VPN: global mode's DNS rides on the one,
// the TUI's "ip" row on the other.
export const OWN_HOSTS = new Set([DOH_HOST, "dns.quad9.net", "dns.google", IP_HOST, TRACE_HOST]);

// Global mode: direct connections leave from the uplink's address, or the tun would take them.
// directOk: they really do (a probe says so); until then, and if not, they use the VPN.
let directFrom: string | null = null;
let directOk = true;

// TEST-NET-1 (RFC 5737) is never routed: a connection to it reaches this proxy only if
// connections from directFrom loop back through the tun.
const PROBE: Target = { host: "192.0.2.1", port: 9 };
let probing = 0;
let probeSeen = false;

/**
 * Global mode's routes are going up, down or moving: until setDirectFrom, direct sites use the VPN.
 * Dialed then, a direct connection would go into the tun, come back here, and be dialed again.
 */
export function holdDirect(): void {
  directOk = false;
}

/** Global mode on (`address`: the uplink's) or off (null). With an address, direct sites wait for the probe. */
export function setDirectFrom(address: string | null): void {
  directFrom = address;
  directOk = !address;
  if (!address) return;
  void (async () => {
    probing++;
    probeSeen = false;
    let refused = false;
    const s = net.connect({ ...PROBE, localAddress: address });
    // macOS refuses outright a connection whose route would loop ("no route to host"). On Linux it
    // would loop instead (seen below), so an error there is the far end's answer, not a refusal.
    s.on("error", (e: NodeJS.ErrnoException) => {
      if (process.platform !== "linux" && ["EHOSTUNREACH", "ENETUNREACH", "EADDRNOTAVAIL"].includes(e.code ?? "")) refused = true;
    });
    await new Promise((r) => setTimeout(r, 1000));
    s.destroy();
    probing--;
    if (directFrom !== address) return; // superseded by a network change
    directOk = !probeSeen && !refused;
    if (!directOk) {
      const msg = "direct sites can't get past the tun on this system: they use the VPN";
      log(`proxy: ${msg}`);
      sink(msg);
    }
  })();
}

/** True when direct sites can go direct now (always, outside global mode). */
export const directReady = (): boolean => directOk;

/** The site a client's first bytes name: a TLS ClientHello's SNI or an HTTP request's Host; null if neither. Pure. */
export function sniffHost(b: Buffer): string | null {
  try {
    if (b[0] === 0x16 && b[5] === 0x01) {
      // record header 5, handshake header 4, version 2, random 32; then session id, cipher suites, compressions
      let p = 43;
      p += 1 + b[p];
      p += 2 + b.readUInt16BE(p);
      p += 1 + b[p];
      const end = p + 2 + b.readUInt16BE(p);
      for (p += 2; p + 4 <= end; p += 4 + b.readUInt16BE(p + 2)) {
        if (b.readUInt16BE(p) !== 0) continue;
        // server_name: list length 2, then type 0 (a host name), length 2, the name
        const len = b.readUInt16BE(p + 7);
        return b[p + 6] === 0 && p + 9 + len <= b.length ? b.toString("latin1", p + 9, p + 9 + len).toLowerCase() : null;
      }
      return null;
    }
    const head = b.toString("latin1", 0, Math.min(b.length, 8192));
    if (!/^[A-Z]+ \S+ HTTP\/1\.[01]\r\n/.test(head)) return null;
    return head.match(/\r\nhost:[ \t]*([^\s:]+)/i)?.[1].toLowerCase() ?? null;
  } catch {
    return null; // cut off
  }
}

/** True for the start of WhatsApp's chat: its own protocol, "WA" and its version, maybe after an "ED" routing header. Pure. */
export const whatsappChat = (b: Buffer): boolean => /^(WA[\x00-\x1f]|ED\x00\x01)/.test(b.toString("latin1", 0, 4));

/** A client's first bytes: enough to name the site (a whole ClientHello or HTTP head, maybe over several reads), or what came in `ms`. Leaves the socket paused. */
function firstBytes(socket: net.Socket, ms = 2000): Promise<Buffer> {
  return new Promise((resolve) => {
    let buf = Buffer.alloc(0);
    const done = () => {
      clearTimeout(timer);
      socket.removeListener("data", onData);
      socket.removeListener("close", done);
      socket.pause();
      resolve(buf);
    };
    // TLS: the record's length says; HTTP (a method in capitals): the blank line; else nothing to wait for
    const whole = () =>
      buf[0] === 0x16 ? buf.length >= 5 && buf.length >= 5 + buf.readUInt16BE(3) : buf[0] >= 0x41 && buf[0] <= 0x5a && !whatsappChat(buf) ? buf.includes("\r\n\r\n") : true;
    const onData = (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      if (whole() || buf.length >= 16384) done();
    };
    const timer = setTimeout(done, ms);
    socket.on("data", onData);
    socket.once("close", done);
  });
}

/** Connects to `target` outside the VPN, within `ms`; in global mode from the uplink's address, past the tun. */
function dialDirect(target: Target, ms = UPSTREAM_TIMEOUT_MS): Promise<net.Socket | null> {
  return new Promise((resolve) => {
    const s = net.connect({ host: target.host, port: target.port, ...(directFrom ? { localAddress: directFrom, family: 4 } : {}) });
    const fail = (err: Error) => {
      warn(`direct connect failed for ${target.host}:${target.port}: ${describe(err)}`);
      s.destroy();
      resolve(null);
    };
    s.setTimeout(ms, () => fail(new Error("timed out")));
    s.once("error", fail);
    s.once("connect", () => {
      s.setTimeout(0);
      s.removeListener("error", fail);
      resolve(s);
    });
  });
}

/**
 * Opens the way the rules give `target` (from `app`, when known), the VPN tunnel or a direct connection, and sends it
 * `hello` (the client's first bytes, when they were read first); null (warned) if it can't. foxhole's own hosts always
 * use the VPN.
 */
async function open(conn: Connection, target: Target, name?: string, app?: string, hello?: Buffer | null): Promise<Duplex | null> {
  const fake = fakeName(target.host); // relay mode's made-up address, still cached after a switch to the VPN: by name
  if (fake) target = { host: fake, port: target.port };
  const ip = net.isIP(target.host) ? target.host : undefined;
  const site = name ?? (ip ? nameOf(ip) : target.host);
  if (blocked(site, ip)) return null; // Shield: no warning, nothing counted
  const dnsPort = (target.port === 53 || target.port === 853) && vpnDnsOn();
  // Fastly refuses port 853 (DoT); refusing it cleanly makes Android Private DNS fall back to the VPN's own DNS (mapdns)
  if (target.port === 853 && vpnDnsOn() && !conn.relay) return null;
  const forceVpn = dnsPort || (site && (OWN_HOSTS.has(site.toLowerCase()) || NO_DIRECT_PROBE.test(site)));
  const via = forceVpn ? "vpn" : route(site, ip, app);
  if (via === "probe") return probe(conn, target, site, hello);
  if (via === "vpn" && hello?.length && PUSH_PORTS.has(target.port) && pushOn()) return pushAround(conn, target, site, hello);
  // Direct where it can be. macOS global mode: a direct site goes around the tun by its DNS answer (relay.ts), but some
  // connections come through it (an app's own with apps in the rules, the relay's held back for apps listed for the
  // VPN, an Iranian or Russian address smart found by its range), so the address is routed out the uplink first.
  // ponytail: macOS routes by address, not app: from then on every app's connections to that address go around the
  // tun too, till global mode ends. Per-app routing without that needs a Network Extension.
  const direct = via === "direct" && (directOk || (!!ip && !!pinDirect && !!(await pastTun(ip))));
  // When dialing through the VPN by raw IP (e.g. Meta AI / Muse / Proxygen / cached IPs), prefer the sniffed SNI/Host
  // domain name so Fastly never rejects the connection with destination_ip_prohibited.
  const vpnTarget = !direct && ip && site && !net.isIP(site) ? { host: site, port: target.port } : target;
  return sent(direct ? await dialDirect(target) : await dial(conn, vpnTarget), site ?? target.host, direct ? "direct" : "vpn", hello);
}

/** Where each upstream connection goes, for its data's count by site (traffic.ts), which splice starts. */
const routeOf = new WeakMap<Duplex, { name?: string; via: Via }>();

/** `up`, sent `hello` first, and its site and way noted for the count. */
function sent(up: Duplex | null, name: string | undefined, via: Via, hello?: Buffer | null): Duplex | null {
  if (!up) return null;
  routeOf.set(up, { name, via });
  if (hello?.length) up.write(hello);
  return up;
}

// ── Save data (smart's probe): a site no list names is tried direct with the client's first bytes. Iran's filter shows
// as its DNS answering with the filter's own address, as a reset, or as silence; then the site goes through the VPN,
// and is remembered as blocked for a few days (smart.ts), so it isn't tried again meanwhile.
const PROBE_MS = 2500;

/** The first bytes `s` gets within `ms`, or null if it ends, fails or stays silent. Leaves it paused. */
function firstAnswer(s: net.Socket, ms: number): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const done = (b: Buffer | null) => {
      clearTimeout(timer);
      s.removeListener("data", done).removeListener("close", none);
      s.pause();
      resolve(b);
    };
    const none = () => done(null);
    const timer = setTimeout(none, ms);
    s.on("error", () => {}); // a reset is the filter's answer: its "close" says so
    s.on("data", done).once("close", none);
  });
}

// ── Raman Fox: DNS through the VPN (split.ts vpnDnsOn)
// A site through the VPN is dialled by name, so Mozilla's server looks it up, at the exit (whole-system mode's tun
// answers apps' lookups with stand-in addresses, hev's mapdns, and hands their connections over by name). What's left:
// save data's try of a site directly, which needs an address, and an app that asks a DNS server of its own over UDP,
// which the VPN doesn't carry (no UDP to port 53). Both are asked as DNS over HTTPS to DOH_HOST (Cloudflare's, one of
// OWN_HOSTS, always through the VPN), on one HTTP/2 connection through the tunnel, kept while it's used, so they're
// answered near the exit and the network's DNS never sees them. Save data's answers are kept for their TTL (at least a
// minute, at most an hour). With no VPN tunnel (relay mode, not connected) save data asks the network's DNS, as
// before; with one that doesn't answer, the site goes through the VPN (by name) rather than ask the network's DNS.
const vpnAnswers = new Map<string, { ip: string | null; until: number }>();
const vpnAsking = new Map<string, Promise<string | null | undefined>>();
const DOH_MS = 4000;

/** The A record of `name`, from a DNS-over-HTTPS JSON answer (application/dns-json), and its TTL in seconds. Pure. */
export function dohAnswer(json: string): { ip: string | null; ttl: number } | null {
  try {
    const o = JSON.parse(json) as { Status?: number; Answer?: { type?: number; data?: string; TTL?: number }[] };
    if (o.Status !== 0 && o.Status !== 3) return null; // 3: no such name, an answer too
    const a = (o.Answer ?? []).find((r) => r.type === 1 && typeof r.data === "string" && net.isIPv4(r.data));
    return { ip: a?.data ?? null, ttl: Math.min(3600, Math.max(60, Number(a?.TTL) || 300)) };
  } catch {
    return null;
  }
}

/**
 * `name`'s address, looked up through the VPN (DNS over HTTPS): null if it has none; undefined if there's a tunnel but
 * no answer came through it (then it goes through the VPN, not asked of the network's DNS). The network's DNS only
 * where there's no tunnel to ask through.
 */
export async function vpnLookup(conn: Pick<Connection, "relay" | "server" | "currentPass">, name: string): Promise<string | null | undefined> {
  const key = name.toLowerCase();
  const kept = vpnAnswers.get(key);
  if (kept && kept.until > Date.now()) return kept.ip;
  if (conn.relay || !conn.server) return lookup(key).then((a) => a.address, () => null); // no tunnel: as before
  let asking = vpnAsking.get(key);
  if (!asking) {
    asking = dohAsk(conn as Connection, `/dns-query?name=${encodeURIComponent(key)}&type=A`, null, "application/dns-json")
      .then((body) => {
        const got = body && dohAnswer(body.toString("utf8"));
        if (!got) return undefined;
        if (vpnAnswers.size > 2000) vpnAnswers.clear();
        vpnAnswers.set(key, { ip: got.ip, until: Date.now() + got.ttl * 1000 });
        return got.ip;
      })
      .finally(() => vpnAsking.delete(key));
    vpnAsking.set(key, asking);
  }
  return asking;
}

/** A DNS question in its wire format, answered through the VPN by DNS over HTTPS (RFC 8484); null if it can't be. */
export async function vpnDns(conn: Pick<Connection, "relay" | "server" | "currentPass">, query: Buffer): Promise<Buffer | null> {
  if (conn.relay || !conn.server || query.length < 12 || query.length > 4096) return null;
  const answer = await dohAsk(conn as Connection, "/dns-query", query, "application/dns-message");
  // its ID is the question's (the server echoes it); anything shorter than a header isn't an answer
  return answer && answer.length >= 12 && answer.readUInt16BE(0) === query.readUInt16BE(0) ? answer : null;
}

/** Closes the DNS-over-HTTPS connection (the proxy's closing). */
export function closeDoh(): void {
  doh?.session?.destroy();
  doh = null;
}

const VPN_DOH_HOSTS = [DOH_HOST, "dns.quad9.net", "dns.google"];
let vpnDohIdx = 0;
let doh: { server: string; session?: http2.ClientHttp2Session; ready: Promise<http2.ClientHttp2Session | null> } | null = null;

/** The HTTP/2 connection to the active DoH host through the VPN tunnel, failing over across Cloudflare/Quad9/Google on error. */
function dohSession(conn: Connection): Promise<http2.ClientHttp2Session | null> {
  const server = conn.server ? `${conn.server.hostname} ${conn.server.ip ?? ""} ${conn.server.port}` : "";
  if (doh && doh.server === server && !doh.session?.closed && !doh.session?.destroyed) return doh.ready;
  doh?.session?.destroy();
  const dohHost = VPN_DOH_HOSTS[vpnDohIdx % VPN_DOH_HOSTS.length];
  const mine: NonNullable<typeof doh> = {
    server,
    ready: dial(conn, { host: dohHost, port: 443 }).then(
      (up) =>
        up &&
        new Promise<http2.ClientHttp2Session | null>((resolve) => {
          const session = (mine.session = http2.connect(`https://${dohHost}`, {
            createConnection: () => tls.connect({ socket: up as never, servername: dohHost, ALPNProtocols: ["h2"] }),
          }));
          const gone = () => {
            if (doh === mine) doh = null;
            resolve(null);
          };
          const timer = setTimeout(() => (session.destroy(), gone()), DOH_MS);
          session.on("error", () => {}).once("close", gone).once("goaway", gone);
          session.once("connect", () => (clearTimeout(timer), resolve(session)));
          session.unref(); // an idle one never keeps the core running
        }),
      () => null,
    ),
  };
  mine.ready.then((s) => void (!s && doh === mine && (doh = null)));
  doh = mine;
  return mine.ready;
}

/** One DNS-over-HTTPS request through the VPN (a GET, or a POST of `body`); its answer's body, or null. Once more on a new connection if the kept one fails. */
async function dohAsk(conn: Connection, path: string, body: Buffer | null, type: string, again = true): Promise<Buffer | null> {
  const session = await dohSession(conn);
  if (!session) return null;
  const got = await new Promise<Buffer | null | "lost">((resolve) => {
    let req: http2.ClientHttp2Stream;
    try {
      req = session.request({
        ":method": body ? "POST" : "GET",
        ":path": path,
        accept: type,
        ...(body && { "content-type": type, "content-length": String(body.length) }),
      });
    } catch {
      return resolve("lost");
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let status = 0;
    const timer = setTimeout(() => (req.close(), resolve(null)), DOH_MS);
    req.on("response", (h) => (status = Number(h[":status"])));
    req.on("data", (d: Buffer) => {
      size += d.length;
      if (size > 65536) return req.close();
      chunks.push(d);
    });
    req.on("end", () => (clearTimeout(timer), resolve(status === 200 ? Buffer.concat(chunks) : null)));
    req.on("error", () => (clearTimeout(timer), resolve(status ? null : "lost")));
    req.end(body ?? undefined);
  });
  if (got !== "lost") return got;
  if (doh?.session === session) (doh = null), session.destroy();
  if (again) vpnDohIdx++;
  return again ? dohAsk(conn, path, body, type, false) : null;
}

/** Save data: `target` direct if it opens that way with `hello`, else through the VPN. Sends `hello` either way. */
async function probe(conn: Connection, target: Target, site: string | undefined, hello?: Buffer | null): Promise<Duplex | null> {
  const vpnTarget = net.isIP(target.host) && site && !net.isIP(site) ? { host: site, port: target.port } : target;
  const viaVpn = async () => sent(await dial(conn, vpnTarget), site ?? target.host, "vpn", hello);
  if (!hello?.length) return viaVpn(); // nothing to try it with: not the web
  // macOS global mode takes a direct address around the tun for every app till it ends: with it would go whatever
  // shares it (a CDN's), blocked sites too, past the proxy. So nothing is tried there.
  if (pinDirect) return viaVpn();
  let ip = net.isIP(target.host) ? target.host : null;
  if (!ip) {
    // the lookup a direct connection makes: Iran's DNS answers a blocked name with its filter's address. Raman Fox: with
    // DNS through the VPN (the default) it's looked up there instead (vpnLookup), so the network's DNS doesn't see it;
    // a blocked site's then caught by its handshake, cut below, as one filtered by name already is
    // (no answer through the VPN: it goes through the VPN, nothing learned, the network's DNS not asked)
    const found = vpnDnsOn() ? await vpnLookup(conn, target.host) : await lookup(target.host).then((a) => a.address, () => null);
    if (found === undefined) return viaVpn();
    ip = found;
    if (!ip || filterAddress(ip)) return learnBlocked(site), viaVpn();
  }
  if (!(await pastTun(ip))) return viaVpn(); // global mode, where direct can't get past the tun: nothing learned
  // a filtered address can drop the handshake instead: it isn't waited for like a slow site
  const direct = await dialDirect({ host: ip, port: target.port }, PROBE_MS);
  if (!direct) return learnBlocked(site), viaVpn();
  direct.write(hello);
  const answer = await firstAnswer(direct, PROBE_MS);
  // plain HTTP: the filter answers with its own page, which links to it
  if (!answer || answer.includes("10.10.34.3")) {
    direct.destroy();
    learnBlocked(site);
    return viaVpn();
  }
  direct.unshift(answer); // the client gets it first, through splice
  return sent(direct, site ?? target.host, "direct");
}

// ── Notifications around the VPN (Split tunneling's switch: split.ts push). Google's push messaging on its own port,
// directly, stays up as on any network, where through the VPN it's closed every 4.5 minutes (PUSH_PORTS, above). Tried
// with the client's first bytes, as save data tries a site: no connection that way, or no answer to them (a filter in
// between), and it goes through the VPN after all, and isn't tried again for a while. Google sees the real IP: off
// unless picked.
const PUSH_RETRY_MS = 10 * 60_000;
let pushRefused = 0; // when the direct way last failed (epoch ms)

/** `target` (Google's push messaging) directly if it opens that way with `hello`, else through the VPN. Sends `hello` either way. */
async function pushAround(conn: Connection, target: Target, site: string | undefined, hello: Buffer): Promise<Duplex | null> {
  const viaVpn = async () => sent(await dial(conn, target), site ?? target.host, "vpn", hello);
  // (macOS's global mode takes a direct address around the tun for every app: as probe, nothing's tried there)
  if (pinDirect || !directOk || Date.now() - pushRefused < PUSH_RETRY_MS) return viaVpn();
  const direct = await dialDirect(target, PROBE_MS);
  if (direct) {
    direct.write(hello);
    const answer = await firstAnswer(direct, PROBE_MS);
    if (answer) {
      direct.unshift(answer); // the client gets it first, through splice
      return sent(direct, site ?? target.host, "direct");
    }
    direct.destroy();
  }
  pushRefused = Date.now();
  return viaVpn();
}

// ── Smart DNS (smartdns.ts): another device of the home's, told this computer's address for a site that needs the
// VPN, connects here on its port 443 or 80. Its first bytes name the site, which goes through the VPN.

/** A connection that came by smart DNS's answer for a site's `port`: through the VPN to the site its first bytes name. */
export async function serveByName(socket: net.Socket, conn: Connection, port: number): Promise<void> {
  socket.on("error", () => socket.destroy());
  const hello = await firstBytes(socket);
  const chat = whatsappChat(hello); // names no site, and its servers take it on 443 as on 5222
  const name = chat ? "g.whatsapp.net" : sniffHost(hello);
  if (name && blocked(name)) return void socket.destroy(); // Shield
  // the relay can't: it reads the web with foxhole's own certificate, which a TV doesn't trust
  const up = name && !socket.destroyed && !conn.relay ? sent(await dial(conn, { host: name, port: chat ? 443 : port }), name, "vpn", hello) : null;
  if (!up) return void socket.destroy();
  splice(socket, up);
}

// ── Blocked or sanctioned? The Split sheet's check of a typed site: its page tried directly and through the VPN, at
// once. The filter shows as on save data's tries; a refusal of Iran (403, 451) only inside TLS, so the page is asked for.
const CHECK_MS = 6000;

/** The status `s` (a connection to `name`'s port 443) gets for `name`'s page, or why it gets none. Closes `s`. */
function pageOver(s: net.Socket, name: string): Promise<Try> {
  return new Promise((resolve) => {
    const t = tls.connect({ socket: s, servername: name, ALPNProtocols: ["http/1.1"] });
    const done = (r: Try) => {
      clearTimeout(timer);
      t.destroy();
      s.destroy();
      resolve(r);
    };
    const timer = setTimeout(() => done({ fail: "silent" }), CHECK_MS);
    t.once("secureConnect", () => t.write(`GET / HTTP/1.1\r\nHost: ${name}\r\nUser-Agent: Mozilla/5.0\r\nAccept: text/html\r\nConnection: close\r\n\r\n`));
    t.once("data", (b: Buffer) => done({ status: Number(/^HTTP\/1\.[01] (\d{3})/.exec(b.toString("latin1"))?.[1]) || 200 }));
    // a reset is the filter's; anything else (a certificate not the site's, not TLS at all) someone else's answer
    t.once("error", (e: NodeJS.ErrnoException) => done({ fail: e.code === "ECONNRESET" || e.code === "EPIPE" ? "cut" : "tls" }));
    t.once("close", () => done({ fail: "cut" }));
  });
}

/** `name` tried directly: null if it can't be here (global mode: macOS would route it around the tun for every app). */
async function tryDirect(name: string): Promise<Try | null> {
  if (pinDirect || !directOk) return null;
  const ip = await lookup(name).then((a) => a.address, () => null);
  if (!ip) return { fail: "dns" };
  if (filterAddress(ip)) return { fail: "filter" };
  const s = await dialDirect({ host: ip, port: 443 }, CHECK_MS);
  return s ? pageOver(s, name) : { fail: "silent" };
}

/**
 * True when the filter stops `name` at the name in its TLS hello, seen from a connection to `target` that opens and
 * whose handshake is then cut or met with silence. Nothing listening there (a game's server, a call's) says nothing.
 */
export async function filteredByName(name: string, target: Target): Promise<boolean> {
  if (pinDirect || !directOk) return false; // global mode: direct can't be tried
  const s = await dialDirect(target, PROBE_MS);
  if (!s) return false;
  return new Promise((resolve) => {
    const t = tls.connect({ socket: s, servername: name, rejectUnauthorized: false }); // only whether it gets through
    const done = (filtered: boolean) => {
      clearTimeout(timer);
      t.destroy();
      s.destroy();
      resolve(filtered);
    };
    const timer = setTimeout(() => done(true), PROBE_MS);
    t.once("secureConnect", () => done(false));
    t.once("error", (e: NodeJS.ErrnoException) => done(e.code === "ECONNRESET" || e.code === "EPIPE"));
    t.once("close", () => done(true));
  });
}

/** `name` tried through the VPN, a few KB of its data. */
async function tryVpn(conn: Connection, name: string): Promise<Try> {
  const up = dial(conn, { host: name, port: 443 });
  // a site that doesn't answer keeps the VPN's server trying it (and dial retrying) a long while
  const s = await Promise.race([up, new Promise<null>((r) => setTimeout(r, CHECK_MS, null))]);
  if (s) return pageOver(s as never, name);
  void up.then((late) => late?.destroy());
  return { fail: "silent" };
}

/** `name` tried directly and (`conn`: connected) through the VPN; null for a way it can't be tried. */
export async function checkSite(conn: Connection | null, name: string): Promise<{ direct: Try | null; vpn: Try | null }> {
  // the sanctioned list meanwhile, for the sites that turn Iran away at sign-in, past a page that opens
  const lists = Promise.race([refreshLists(countryOf(currentSplit())), new Promise((r) => setTimeout(r, CHECK_MS))]);
  const [direct, vpn] = await Promise.all([tryDirect(name), conn ? tryVpn(conn, name) : null, lists]);
  return { direct, vpn };
}

// ── The network itself, when the VPN's server doesn't answer: a country can cut its international internet off and
// keep its own up, as Iran does, and Russia does to its mobile internet (a list of its own sites kept up). Then nothing
// abroad opens, and it isn't the Wi-Fi, nor Foxhole. The words name no country: they're the same wherever it's used.
const HOME: Record<Country, string[]> = {
  ir: ["www.digikala.com", "www.aparat.com"], // Iran's own, up through a cut
  ru: ["ya.ru", "vk.com"], // Russia's, on the list it keeps up through a cut
};
const WORLD = ["www.cloudflare.com", "www.microsoft.com"]; // abroad, and not filtered in Iran or Russia
export const NET_CUT = "International internet looks cut off: your country's own sites open, the rest of the world doesn't. It isn't your Wi-Fi, nor Foxhole.";
export const NET_OFF = "No internet: not even your country's own sites open. Check the Wi-Fi or mobile data.";

/** The sites at home: those of the country whose sites go direct (smart.ts), or with none picked both countries'. */
function homeSites(): string[] {
  const country = countryOf(currentSplit());
  return country ? HOME[country] : [...HOME.ir, ...HOME.ru];
}

/** How far the network reaches: the world ("online"), only the country's own sites ("cut"), or nothing ("offline"). */
export type Reach = "online" | "cut" | "offline";

// A name's lookup still under way (a DNS server that doesn't answer keeps it for 10 s or more): the next look waits on
// it rather than starting another, so looks every few seconds can't pile lookups up in Node's few threads for them.
const looking = new Map<string, Promise<string | null>>();
function addressOf(host: string, family: 0 | 4): Promise<string | null> {
  const key = `${host}/${family}`;
  let found = looking.get(key);
  if (!found) {
    found = lookup(host, { family }).then((a) => a.address, () => null).finally(() => looking.delete(key));
    looking.set(key, found);
  }
  return found;
}

/** net.connect's lookup, through addressOf: one lookup of a name at a time, however many looks ask for it. */
const lookupOnce = ((host: string, opts: { all?: boolean }, cb: (err: Error | null, address: unknown, family?: number) => void) =>
  void addressOf(host, directFrom ? 4 : 0).then((ip) => {
    if (!ip) return cb(Object.assign(new Error(`no address for ${host}`), { code: "ENOTFOUND" }), opts.all ? [] : "", 4);
    const family = net.isIP(ip);
    if (opts.all) cb(null, [{ address: ip, family }]);
    else cb(null, ip, family);
  })) as unknown as net.LookupFunction;

/** True when `host`'s port 443 takes a direct connection within `ms`. Quiet: a look at the network often fails, and that's its answer. */
function knock(host: string, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.connect({ host, port: 443, lookup: lookupOnce, ...(directFrom ? { localAddress: directFrom, family: 4 } : {}) });
    const done = (ok: boolean) => {
      clearTimeout(timer);
      s.destroy();
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), ms);
    s.on("error", () => done(false));
    s.once("connect", () => done(true));
  });
}

/**
 * The network as it is now, looked at directly (each look a few connections, none logged): "online" as soon as a site
 * abroad opens; null where it can't be told (global mode with direct connections held, or macOS's, which would route
 * them around the tun for every app).
 */
export async function reach(ms = 4000): Promise<Reach | null> {
  if (pinDirect || !directOk) return null;
  const opens = (hosts: string[]) => Promise.any(hosts.map((host) => knock(host, ms).then((ok) => ok || Promise.reject()))).then(() => true, () => false);
  const home = opens(homeSites()); // meanwhile: asked only if the world doesn't open
  const r = (await opens(WORLD)) ? "online" : (await home) ? "cut" : "offline";
  // what the VPN's next dial is told against (dialed): one that works after a look found nothing says the internet's back
  netSaid = r === "online" ? null : r === "cut" ? NET_CUT : NET_OFF;
  return r;
}

/**
 * Looks at the network (reach) every `ms`, one look at a time, and tells `fn` what each look found, till stop(); now()
 * looks at once (a network change, a Try again), or right after the look under way.
 */
export function watchReach(fn: (r: Reach | null) => void, ms = 2500): { now(): void; stop(): void } {
  let timer: NodeJS.Timeout | undefined;
  let looking = false, soon = false, stopped = false;
  const look = async (): Promise<void> => {
    clearTimeout(timer);
    if (stopped) return;
    if (looking) return void (soon = true);
    looking = true;
    const r = await reach();
    looking = false;
    if (stopped) return;
    fn(r);
    if (stopped) return;
    if (soon) return void ((soon = false), look());
    timer = setTimeout(look, ms);
  };
  timer = setTimeout(look, ms);
  return { now: () => void look(), stop: () => void ((stopped = true), clearTimeout(timer)) };
}

/** NET_CUT or NET_OFF when the network is so, else null (the world opens, or it can't be told: global mode). */
export async function netState(): Promise<string | null> {
  const r = await reach(5000);
  return r === "cut" ? NET_CUT : r === "offline" ? NET_OFF : null;
}

let netSink: ((said: string | null) => void) | null = null;
let netSaid: string | null = null;
let netAt = 0;

/** Tells `fn` when the VPN's connections fail for the network's state (netState's words), and null once they work again. */
export function onNetState(fn: (said: string | null) => void): void {
  netSink = fn;
}

let troubleSink: (() => void) | null = null;

/**
 * Tells `fn` when the VPN's connections fail while the network's fine, or it can't be told (global mode): the server in
 * use may be blocked here now, as Iran's filter does to some of them in the evening (controller.js and tui.ts look at
 * it: servercheck.ts trouble). Twice a minute at most, as the network's looked at.
 */
export function onServerTrouble(fn: () => void): void {
  troubleSink = fn;
}

/** A dial's outcome: failures look at the network, twice a minute at most (a page fails many at once). */
function dialed(ok: boolean): void {
  if (ok) {
    if (netSaid) netSink?.((netSaid = null));
    return;
  }
  if ((!netSink && !troubleSink) || Date.now() - netAt < 30_000) return;
  netAt = Date.now();
  const was = netSaid; // a look sets it to what it finds
  void netState().then((said) => {
    if (said !== was) netSink?.((netSaid = said));
    if (!said) troubleSink?.(); // the internet's there: the server, then
  });
}

/**
 * The app behind a client of this computer's, when a rule names apps (finding it costs a look at the system's
 * connections). Not on a phone: Android's VPN does apps itself.
 */
const PHONE = process.platform === "android";
const appOf = (socket: net.Socket, target: Target) => (!PHONE && appsOn() ? appFor(socket, target) : Promise.resolve(undefined));

// ── Relay mode (relaymode.ts): the web through the user's Apps Script; what isn't HTTP goes direct.

// macOS global mode: an address must be routed out the uplink before a direct connection to it (global.ts sets this)
let pinDirect: ((ip: string) => Promise<void>) | null = null;
export const setPinDirect = (fn: typeof pinDirect): void => void (pinDirect = fn);
/** macOS's global mode: `ip` routed around the tun for a while (a relay check's), and what takes the route back. */
let lendDirect: ((ip: string) => Promise<() => Promise<void>>) | null = null;
export const setLendDirect = (fn: typeof lendDirect): void => void (lendDirect = fn);

// The ports where a client's first bytes tell HTTP and TLS apart; elsewhere some protocols wait for the server first
const WEB_PORTS = new Set([80, 443, 8080, 8443]);
// This computer and its network: no use sending them to Google
const LOCAL = /^(localhost|.+\.(localhost|local|lan|home\.arpa)|127\.[\d.]+|10\.[\d.]+|192\.168\.[\d.]+|172\.(1[6-9]|2\d|3[01])\.[\d.]+|169\.254\.[\d.]+|::1|f[cd][0-9a-f]{2}:.*|fe80:.*)$/i;

/** A direct connection in relay mode. In global mode a site's real address comes through the relay (lookups here give made-up ones). */
async function relayDirect(conn: Pick<Connection, "relay" | "server">, target: Target, name: string): Promise<net.Socket | null> {
  let host = target.host;
  if (fakeName(host) || ((directFrom || pinDirect) && !net.isIP(host))) {
    const real = await realIp(conn, name);
    if (!real) return (warn(`no address found for ${name}`), null);
    host = real;
  }
  if (!(await pastTun(host))) return (warn(`${name}:${target.port} isn't web traffic, which the relay can't carry, and can't go direct past the tun`), null);
  return dialDirect({ host, port: target.port });
}

/** What a direct connection to `ip` needs in relay mode to get past global mode's tun (macOS: its route pinned), or null if it can't. */
async function pastTun(ip: string): Promise<{ localAddress?: string; family?: number } | null> {
  if (pinDirect) return pinDirect(ip).then(() => ({}), () => ({}));
  if (!directOk) return null;
  return directFrom ? { localAddress: directFrom, family: 4 } : {};
}
setDirectTo(pastTun); // relay mode's own direct connections (YouTube's videos) go the same way
setDirectDial((conn, host, port) => relayDirect(conn, { host, port }, host)); // its check that a site opens directly
// A check of the relay (relaymode.ts checking) reaches Google's front around global mode's tun, not through Firefox
// VPN: from the uplink's address, as direct sites do; on macOS by a route for the front's address, only while the check
// runs, since every app's connections there take it too. Held, or where direct sites can't get past the tun: through it.
setAroundTun(tunUp, wayAround);

/** Global mode's tun is up (or going up or down): a check of this network's own internet must find its way around it. */
function tunUp(): boolean {
  return !!(directFrom || lendDirect) || !directOk;
}

/** The way around global mode's tun to `ip`: the socket's options, and what to call after (macOS: its route back); null: none now. */
async function wayAround(ip: string): Promise<AroundTun | null> {
  if (lendDirect) return { local: {}, done: await lendDirect(ip) };
  if (!directOk || !directFrom) return null;
  return { local: { localAddress: directFrom, family: 4 }, done: async () => {} };
}

/** Relay mode: a connection the client opened (after its reply), web traffic to the relay, the rest direct. `early`: bytes it already sent. */
async function relayOpen(conn: Connection, socket: net.Socket, target: Target, early: Buffer): Promise<void> {
  const app = await appOf(socket, target);
  let first = early;
  if (!first.length && WEB_PORTS.has(target.port)) {
    const got = firstBytes(socket); // listening before it flows: nothing the client sends gets missed
    socket.resume();
    first = await got;
  } else socket.pause(); // until it's spliced: what it sends meanwhile waits

  if (socket.destroyed) return;
  const ip = net.isIP(target.host) ? target.host : undefined;
  const name = sniffHost(first) ?? (ip ? (fakeName(ip) ?? nameOf(ip)) : undefined) ?? target.host;
  if (blocked(name, ip)) return void socket.destroy(); // Shield
  const tlsHello = first[0] === 0x16;
  const web = tlsHello || /^[A-Z]{3,7} \S+ HTTP\/1\.[01]\r\n/.test(first.toString("latin1", 0, 2100));
  if (web && !LOCAL.test(name) && (OWN_HOSTS.has(name) || route(name, ip, app) !== "direct")) {
    return relayServe(conn, socket, first, { host: name, port: target.port, tls: tlsHello });
  }
  const up = await relayDirect(conn, target, name);
  if (!up) return void socket.destroy();
  if (first.length) up.write(first);
  splice(socket, up);
}

/** YouTube, taken over to take its ads out (youtube.ts): its own connections go the way the rules give them, counted as they go. */
function youtube(conn: Connection, socket: net.Socket, hello: Buffer, name: string, app?: string): void {
  serveYoutube(socket, hello, name, async (host) => {
    const up = await open(conn, { host, port: 443 }, host, app);
    const r = up && routeOf.get(up);
    if (r) track(up as never, r.name, r.via); // its data as it came: compressed, encrypted
    return up;
  });
}

/** Pipes two sockets into each other until either side closes. */
function splice(a: net.Socket, b: Duplex): void {
  // The client hung up while the tunnel was opening (tun2socks quitting, a cancelled
  // connection): its "close" already fired, so nothing below would ever close the tunnel.
  if (a.destroyed) return void b.destroy();
  const r = routeOf.get(b);
  if (r) track(a, r.name, r.via);
  a.pipe(b);
  b.pipe(a);
  const close = () => {
    a.destroy();
    b.destroy();
  };
  a.once("close", close);
  b.once("close", close);
  b.once("error", close);
}

/** A proxy username and password (SOCKS5 RFC 1929, HTTP Basic). */
export interface ProxyLogin {
  username: string;
  password: string;
}

const digest = (l: ProxyLogin) => createHash("sha256").update(`${l.username}\0${l.password}`).digest();
/** True if the login given matches, compared in constant time. */
const sameLogin = (given: ProxyLogin | null, want: ProxyLogin) => !!given && timingSafeEqual(digest(given), digest(want));

/** The RFC 1929 username/password a SOCKS5 client sent, or null if malformed. */
function socksLogin(b: Buffer): ProxyLogin | null {
  const ulen = b[1] ?? 0;
  const plen = b[2 + ulen];
  if (b[0] !== 0x01 || plen === undefined || b.length < 3 + ulen + plen) return null;
  return { username: b.toString("utf8", 2, 2 + ulen), password: b.toString("utf8", 3 + ulen, 3 + ulen + plen) };
}

/** The login in a request's Proxy-Authorization: Basic header, or null. */
function basicLogin(lines: string[]): ProxyLogin | null {
  const b64 = lines.find((l) => /^proxy-authorization:/i.test(l))?.match(/^[^:]+:\s*basic\s+(\S+)/i)?.[1];
  if (!b64) return null;
  const s = Buffer.from(b64, "base64").toString("utf8");
  const i = s.indexOf(":");
  return i < 0 ? null : { username: s.slice(0, i), password: s.slice(i + 1) };
}

/** Answers RFC 1035 DNS-over-TCP queries (2-byte length prefix) via DoH inside the VPN tunnel so port 53 never leaks or fails. */
function serveTcpDns(socket: net.Socket, conn: Connection): void {
  let buf = Buffer.alloc(0);
  const timer = setTimeout(() => socket.destroy(), 15_000);
  timer.unref?.();
  socket.once("close", () => clearTimeout(timer));
  socket.on("data", (d: Buffer) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 2) {
      const len = buf.readUInt16BE(0);
      if (len < 12 || len > 4096) return void socket.destroy();
      if (buf.length < 2 + len) return;
      const query = buf.subarray(2, 2 + len);
      buf = buf.subarray(2 + len);
      void vpnDns(conn, query).then((ans) => {
        if (!ans || socket.destroyed) return;
        const frame = Buffer.allocUnsafe(2 + ans.length);
        frame.writeUInt16BE(ans.length, 0);
        ans.copy(frame, 2);
        socket.write(frame);
      });
    }
  });
}

async function handleClient(socket: net.Socket, conn: Connection, login: ProxyLogin | null): Promise<void> {
  socket.on("error", () => socket.destroy());
  const first = await nextChunk(socket);
  return first[0] === SOCKS_VERSION ? handleSocks(socket, conn, first, login) : handleHttp(socket, conn, first, login);
}

async function handleSocks(socket: net.Socket, conn: Connection, greeting: Buffer, login: ProxyLogin | null): Promise<void> {
  const methods = [...greeting.subarray(2, 2 + greeting[1])];
  if (login || !methods.includes(0x00)) {
    // Username/password: required with a login, else used only when it's all the client offers
    if (!methods.includes(0x02)) return void socket.end(Buffer.from([SOCKS_VERSION, 0xff])); // no acceptable method
    socket.write(Buffer.from([SOCKS_VERSION, 0x02]));
    const given = socksLogin(await nextChunk(socket));
    if (!given || (login && !sameLogin(given, login))) return void socket.end(Buffer.from([0x01, 0x01]));
    socket.write(Buffer.from([0x01, 0x00]));
  } else socket.write(Buffer.from([SOCKS_VERSION, 0x00])); // no authentication required
  const target = await readRequest(socket);
  if (target.udp) {
    // the relay carries only the web: as before UDP was carried at all, an app's UDP finds no way and it falls back
    if (conn.relay) return void socket.end(Buffer.from([SOCKS_VERSION, 0x07, 0x00, ATYP_IPV4, 0, 0, 0, 0, 0, 0]));
    return udpAssociate(socket, conn, pastTun, (q) => vpnDns(conn, q)); // Raman Fox: an app's own DNS server, asked through the VPN
  }
  if (probing && target.host === PROBE.host && target.port === PROBE.port) return void ((probeSeen = true), socket.destroy());
  if (conn.relay) {
    replySuccess(socket); // the first bytes, which say where it goes, come only after
    return relayOpen(conn, socket, target, Buffer.alloc(0));
  }
  // DNS-over-TCP (port 53): Fastly forbids port 53, so answer it directly via DoH over the VPN tunnel (zero DNS leak).
  if (target.port === 53 && vpnDnsOn()) {
    replySuccess(socket);
    return serveTcpDns(socket, conn);
  }
  // tun2socks (global mode) gives only an address. When rules need the site's name, the client's first
  // bytes have it, exactly even on a CDN address many sites share: a TLS SNI, an HTTP Host. They come
  // only after the reply, so it goes first.
  const app = await appOf(socket, target); // before the reply: once it has one, tun2socks' app may be done already
  let hello: Buffer | null = null;
  let name: string | undefined;
  // Saving data, every site's first bytes are read so too: they try the direct way (probe). Shield needs names as well,
  // and its YouTube switch YouTube's, to take it over. Also sniff SNI on any public raw IP (Meta AI / Muse / Proxygen)
  // so Fastly receives the domain name instead of rejecting raw IPs with destination_ip_prohibited.
  const yt = target.port === 443 && youtubeHere(socket);
  const web = WEB_PORTS.has(target.port);
  const publicIp = !!net.isIP(target.host) && !LOCAL.test(target.host);
  if (web && (publicIp || ((net.isIP(target.host) || probeOn()) && (splitOn() || blockerOn() || yt)) || (yt && TAKEN_OVER.has(target.host)))) {
    replySuccess(socket);
    hello = await firstBytes(socket);
    if (socket.destroyed) return;
    name = sniffHost(hello) ?? undefined;
    if (yt && takesOver(hello, name)) return youtube(conn, socket, hello, name!, app);
  } else if (PUSH_PORTS.has(target.port) && pushOn()) {
    // notifications around the VPN: tried with the client's first bytes too (pushAround)
    replySuccess(socket);
    hello = await firstBytes(socket);
    if (socket.destroyed) return;
  }
  const up = await open(conn, target, name, app, hello);
  if (!up) {
    if (!hello) replyFailure(socket);
    socket.destroy();
    return;
  }
  if (!hello) replySuccess(socket);
  splice(socket, up);
}

const HTTP_MAX_HEAD = 64 * 1024;

/** Ends an HTTP client connection with a status line (and any extra header lines). */
function httpError(socket: net.Socket, status: string, headers = ""): void {
  socket.end(`HTTP/1.1 ${status}\r\n${headers}Content-Length: 0\r\nConnection: close\r\n\r\n`);
}

/**
 * HTTP proxy: CONNECT host:port (https:// sites — end-to-end TLS, we only see
 * the host) and plain http:// requests in absolute form, which are sent on as
 * origin-form with the proxy headers removed. One request per connection:
 * "Connection: close" keeps a reused client socket from reaching the wrong host.
 */
async function handleHttp(socket: net.Socket, conn: Connection, first: Buffer, login: ProxyLogin | null): Promise<void> {
  let head = first;
  while (head.indexOf("\r\n\r\n") < 0) {
    if (head.length > HTTP_MAX_HEAD) return httpError(socket, "431 Request Header Fields Too Large");
    head = Buffer.concat([head, await nextChunk(socket)]);
  }
  socket.pause(); // hold any body bytes until the tunnel is up (pipe resumes)
  const end = head.indexOf("\r\n\r\n");
  const lines = head.toString("latin1", 0, end).split("\r\n");
  if (login && !sameLogin(basicLogin(lines), login)) {
    return httpError(socket, "407 Proxy Authentication Required", 'Proxy-Authenticate: Basic realm="foxhole-vpn"\r\n');
  }
  const [method, url, version = "HTTP/1.1"] = lines[0].split(" ");
  const rest = head.subarray(end + 4);

  let target: Target;
  let request: Buffer | null = null; // what to send upstream; null = tunnel (CONNECT)
  if (method === "CONNECT") {
    const m = url?.match(/^(?:\[([^\]]+)\]|([^:]+)):(\d+)$/);
    if (!m) return httpError(socket, "400 Bad Request");
    target = { host: m[1] ?? m[2], port: Number(m[3]) };
    if (blocked(target.host)) return httpError(socket, "403 Forbidden"); // Shield
    if (conn.relay) {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      return relayOpen(conn, socket, target, rest);
    }
  } else {
    let u: URL;
    try {
      u = new URL(url ?? "");
    } catch {
      return httpError(socket, "400 Bad Request");
    }
    if (u.protocol !== "http:") return httpError(socket, "400 Bad Request");
    target = { host: u.hostname.replace(/^\[|\]$/g, ""), port: Number(u.port || 80) };
    if (blocked(target.host)) return httpError(socket, "403 Forbidden"); // Shield
    // relay mode: the request as it came, absolute URL and all (it says where each one on this connection goes)
    if (conn.relay && !LOCAL.test(target.host) && (OWN_HOSTS.has(target.host) || route(target.host, undefined, await appOf(socket, target)) !== "direct")) {
      return relayServe(conn, socket, head, { ...target, tls: false });
    }
    const headers = lines.slice(1).filter((l) => !/^(proxy-[^:]*|connection|keep-alive):/i.test(l));
    request = Buffer.concat([
      Buffer.from(`${method} ${u.pathname}${u.search} ${version}\r\n${[...headers, "Connection: close"].join("\r\n")}\r\n\r\n`, "latin1"),
      rest,
    ]);
  }

  const yt = !request && target.port === 443 && TAKEN_OVER.has(target.host) && youtubeHere(socket); // Shield's YouTube switch
  if (yt || (!request && !conn.relay && probeOn() && (target.port === 443 || target.port === 80))) {
    // saving data: the client's first bytes try the direct way (probe), and they come only after the 200; YouTube's say
    // whether it's taken over
    const app = await appOf(socket, target);
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    let hello = rest;
    if (!hello.length) {
      const got = firstBytes(socket);
      socket.resume();
      hello = await got;
    }
    if (socket.destroyed) return;
    const name = sniffHost(hello) ?? undefined;
    if (yt && takesOver(hello, name)) return youtube(conn, socket, hello, name!, app);
    const up = await open(conn, target, name, app, hello);
    if (!up) return void socket.destroy();
    return splice(socket, up);
  }
  const up = conn.relay ? await relayDirect(conn, target, target.host) : await open(conn, target, undefined, await appOf(socket, target), request);
  if (!up) return httpError(socket, "502 Bad Gateway");
  if (request) {
    if (conn.relay) up.write(request); // open sent it already
  } else {
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (rest.length) up.write(rest);
  }
  splice(socket, up);
}

export interface ProxyHandle {
  port: number;
  /** The port Foxhole's own window comes in at (startProxy's `own`); 0: there's none. */
  own: number;
  close(): Promise<void>;
  /** Drops every client connection, so each reconnects the new way (a switch between Firefox VPN and the relay). */
  reset(): void;
}

/**
 * Starts the local SOCKS5 + HTTP proxy. Resolves once it is listening. `login` gives the
 * username/password a client (by its address) must sign in with, or null for none. `own`: it listens at a second
 * port too, of its own choosing and for this device alone, where what comes in is carried as it is (youtube.ts asIs):
 * the desktop app's window plays the news' videos through it.
 */
export async function startProxy(
  conn: Connection,
  host = "127.0.0.1",
  port = 1080,
  login: (address: string | undefined) => ProxyLogin | null = () => null,
  own = false,
): Promise<ProxyHandle> {
  // macOS and Windows let 127.0.0.1:port be taken while another program listens on *:port, which then silently
  // loses this computer's connections to us: refuse a port something already answers on
  if (port && (await answers(port))) {
    throw Object.assign(new Error(`port ${port} is already in use by another program (or another Foxhole)`), { code: "EADDRINUSE" });
  }
  const isLocal = (a: string | undefined) => !a || a.startsWith("127.") || a === "::1" || a.startsWith("::ffff:127.");
  const shared = host !== "127.0.0.1" && host !== "::1";
  if (shared) {
    const probe = login("198.51.100.1");
    if (!probe || (!probe.username && !probe.password)) {
      throw new Error("Refusing to start shared proxy without authentication credentials");
    }
  }
  const sockets = new Set<net.Socket>();
  const accept = (socket: net.Socket) => {
    const required = login(socket.remoteAddress);
    if (shared && !isLocal(socket.remoteAddress) && (!required || (!required.username && !required.password))) {
      socket.destroy();
      return;
    }
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    handleClient(socket, conn, required).catch(() => socket.destroy());
  };
  const server = net.createServer(accept);
  const door = own ? net.createServer((socket) => (asIs.add(socket), accept(socket))) : null;
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, async () => {
      const addr = server.address() as net.AddressInfo;
      // the window's port: without it (none to be had) its videos come the way the system has, and the VPN's on all the same
      const ownPort = !door
        ? 0
        : await new Promise<number>((res) => {
            door.on("error", () => res(0)); // (and whatever it says once it's open: a connection of the window's, lost)
            door.listen(0, "127.0.0.1", () => res((door.address() as net.AddressInfo).port));
          });
      const selfLogin = login("127.0.0.1"); // Raman Fox: a phone's own proxy asks its login of this device too
      listsVia({ host: host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host, port: addr.port, ...(selfLogin && { login: selfLogin }) }); // smart's new lists come through the VPN
      const tunnel = (h: string, p: number) => ownTunnel(conn, { host: h, port: p });
      useTunnel(tunnel); // Mozilla's calls too, while it runs
      resolve({
        port: addr.port,
        own: ownPort,
        // server.close() alone waits for every client to hang up, and browsers keep
        // connections open, so drop them (each one's tunnel closes with it).
        close: () =>
          new Promise<void>((res) => {
            server.close(() => res());
            if (ownPort) door!.close();
            if (tunnelInUse() === tunnel) useTunnel(null); // not a newer proxy's
            for (const s of sockets) s.destroy();
            closeWarm();
            closeUdp();
            closeDoh();
            saveTraffic(); // the closed connections' data is in now
          }),
        reset: () => {
          for (const s of sockets) s.destroy();
        },
      });
    });
  });
}
