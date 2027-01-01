import dgram from "node:dgram";
import dns from "node:dns";
import net from "node:net";
import tls from "node:tls";
import { viaOf } from "./split.js";
import { blocked } from "./blocker.js";
import { caPem } from "./mitm.js";
import { hot } from "./hot.js";
import { connectFragmentedTls, currentFragment } from "./fragment.js";
import { cleanIpFor } from "./netprofile.js";

// A local DNS resolver that forwards every query as DNS-over-HTTPS (RFC 8484)
// *through the SOCKS proxy*. This keeps name resolution inside the tunnel on
// port 443 (the VPN forbids port 53 and can't carry UDP), so lookups aren't
// visible to — or blockable by — the local network. The DoH wire format is the
// same bytes as a UDP DNS message, so queries pass through opaquely.

const SOCKS_V = 0x05;

export const DOH_HOST = "cloudflare-dns.com";

// ── Mozilla's addresses the local network drops ─────────────────────────────────────────────────────────────────
// Iran's networks (seen on Shatel, 2026-11) drop connections to Fastly's 146.75.0.0/16, where their DNS puts Mozilla's
// hosts: the VPN token (api.accounts.firefox.com) and the server list (firefox.settings.services.mozilla.com) time out.
// Fastly serves the same hosts on its 151.101.0.0/16 anycast at the same last octet: those go after the answer's own,
// for Node to try in turn (guardian.ts dialFirst: all at once). Those four are dropped too, a different few from one
// minute to the next (2026-11-16), so an answer that's one of them, as vpn.mozilla.org's only one, gets the other three
// after it. A hot config (hot.ts) can replace these rules when the network changes.

const MOZILLA = /(^|\.)(firefox\.com|mozilla\.(com|org|net))$/i;
const MASQUE_SERVER = /(^|\.)fastly-masque\.net$/i;
const LOCAL_SUFFIX = /(^localhost$|\.(local|localhost|internal|lan|home|arpa)$)/i;
const ANYCAST = ["151.101.1.", "151.101.65.", "151.101.129.", "151.101.193."];
const FALLBACK = { "146.75.": ANYCAST, "151.101.": ANYCAST };
type LookupCb = (err: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void;

/** The addresses to try after `address` by `rules` (hot.ts Hot.fallback): a value ending in "." gets its last number. Pure. */
export function alternatives(address: string, rules: Record<string, string[]>): string[] {
  const last = address.split(".").pop();
  return Object.entries(rules)
    .flatMap(([from, to]) => (address.startsWith(from) ? to.map((t) => (t.endsWith(".") ? t + last : t)) : []))
    .filter((a) => net.isIP(a));
}

// ── Poisoned answers & the encrypted bootstrap resolver ─────────────────────────────────────────────────────────
// Iran's resolvers answer blocked names with 10.10.34.34-36 (the "peyvandha" block page) or other private/bogon
// addresses. Such an answer is as good as none: the name is then asked again over DNS-over-HTTPS, straight to the
// providers' own IPs (no DNS needed to reach them), with the ClientHello fragmented like any other Anti-DPI dial.

/** True specifically for Iran's national gateway DNS sinkhole (10.10.34.0/24) or unspecified blackhole (0.0.0.0 / ::). Pure. */
export function isIranSinkholeIp(ip: string): boolean {
  const t = ip.trim();
  return /^10\.10\.34\.\d{1,3}$/.test(t) || t === "0.0.0.0" || t === "::";
}

/** True for an address no public host has: Iran's 10.10.34.x DNS sinkhole, private, loopback, link-local, CGNAT, 0/8, multicast. Pure. */
export function isPoisonedDnsIp(ip: string): boolean {
  if (net.isIP(ip) !== 4) return ip === "::" || ip === "::1" || /^(fe80|fc|fd)/i.test(ip);
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}

/** DoH providers, each reachable by IP (for the bootstrap) and by name (through the tunnel), tried in this order. */
export const DOH_PROVIDERS: readonly { host: string; ips: readonly string[] }[] = Object.freeze([
  Object.freeze({ host: "cloudflare-dns.com", ips: Object.freeze(["1.1.1.1", "1.0.0.1"]) }),
  Object.freeze({ host: "dns.quad9.net", ips: Object.freeze(["9.9.9.9", "149.112.112.112"]) }),
  Object.freeze({ host: "dns.google", ips: Object.freeze(["8.8.8.8", "8.8.4.4"]) }),
  // Cloudflare web-CDN anycast range (104.16.0.0/12) serving Firefox's official DoH endpoint — survives when 1.1.1.1 is IP-blocked
  Object.freeze({ host: "mozilla.cloudflare-dns.com", ips: Object.freeze(["104.16.248.249", "104.16.249.249"]) }),
  Object.freeze({ host: "unfiltered.adguard-dns.com", ips: Object.freeze(["94.140.14.140", "94.140.14.141"]) }),
  Object.freeze({ host: "doh.opendns.com", ips: Object.freeze(["208.67.222.222", "208.67.220.220"]) }),
]);

/** A DNS query (RD set, one question) for `host`'s `type` records (1: A), with `id`. Pure. */
export function buildDnsQuery(host: string, type = 1, id = 0x4242): Buffer {
  const labels = host.replace(/\.$/, "").split(".").filter(Boolean);
  const qname = Buffer.concat([...labels.map((l) => Buffer.concat([Buffer.from([Math.min(63, l.length)]), Buffer.from(l.slice(0, 63), "latin1")])), Buffer.from([0])]);
  const head = Buffer.alloc(12);
  head.writeUInt16BE(id & 0xffff, 0);
  head.writeUInt16BE(0x0100, 2); // recursion desired
  head.writeUInt16BE(1, 4);
  const tail = Buffer.alloc(4);
  tail.writeUInt16BE(type, 0);
  tail.writeUInt16BE(1, 2); // IN
  return Buffer.concat([head, qname, tail]);
}

/** One DoH POST over a fresh TLS connection to `ip` (SNI `host`), fragmented as Anti-DPI says; rejects after `timeoutMs` or `signal`. */
function dohDirect(ip: string, host: string, q: Buffer, timeoutMs: number, signal?: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const raw = net.connect(443, ip);
    const sock = connectFragmentedTls(raw, { servername: host, ALPNProtocols: ["http/1.1"] }, currentFragment());
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => done(new Error("DoH bootstrap timeout")), timeoutMs);
    timer.unref?.();
    const onAbort = () => done(new Error("DoH bootstrap aborted"));
    const done = (err: Error | null, out?: Buffer) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      sock.destroy();
      raw.destroy();
      if (err) reject(err);
      else resolve(out!);
    };
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    raw.once("error", (e) => done(e));
    sock.once("error", (e) => done(e));
    sock.once("secureConnect", () =>
      sock.end(Buffer.concat([
        Buffer.from(`POST /dns-query HTTP/1.1\r\nHost: ${host}\r\nContent-Type: application/dns-message\r\nAccept: application/dns-message\r\nContent-Length: ${q.length}\r\nConnection: close\r\n\r\n`),
        q,
      ])),
    );
    sock.on("data", (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      const i = buf.indexOf("\r\n\r\n");
      if (i < 0) return;
      const head = buf.toString("latin1", 0, i);
      if (Number(head.split(" ")[1]) !== 200) return done(new Error(`DoH HTTP ${head.split(" ")[1]}`));
      const m = head.match(/content-length:\s*(\d+)/i);
      if (m && buf.length >= i + 4 + Number(m[1])) done(null, buf.subarray(i + 4, i + 4 + Number(m[1])));
    });
    sock.once("end", () => {
      const i = buf.indexOf("\r\n\r\n");
      if (i >= 0) done(null, buf.subarray(i + 4));
      else done(new Error("DoH bootstrap: no answer"));
    });
  });
}

const BOOTSTRAP_TTL_MS = 5 * 60_000;
const bootstrapCache = new Map<string, { ips: string[]; at: number }>();

/** Clears the pre-tunnel encrypted DoH bootstrap cache (for tests or network resets). */
export function clearBootstrapCache(): void {
  bootstrapCache.clear();
}

/** A resolver of `host`'s IPv4 addresses that never asks the local network. */
export type BootstrapResolver = (host: string) => Promise<string[]>;

/**
 * `host`'s IPv4 addresses over DNS-over-HTTPS, racing censorship-resilient DoH endpoints in parallel waves (including
 * the operator's clean Cloudflare edge IP and Mozilla's 104.16.x.x DoH endpoint when 1.1.1.1 / 8.8.8.8 / 9.9.9.9 are
 * blocked), skipping poisoned answers; [] when none of them answers cleanly.
 */
export const bootstrapResolve4: BootstrapResolver = async (host) => {
  const key = host.toLowerCase();
  const hit = bootstrapCache.get(key);
  if (hit && Date.now() - hit.at < BOOTSTRAP_TTL_MS) return hit.ips;

  const q = buildDnsQuery(host, 1, Math.floor(Math.random() * 0xffff));
  const cleanCf = cleanIpFor("cloudflare");
  const wave1: { ip: string; host: string }[] = [
    ...(cleanCf ? [{ ip: cleanCf, host: "mozilla.cloudflare-dns.com" }] : []),
    { ip: "104.16.248.249", host: "mozilla.cloudflare-dns.com" },
    { ip: "1.1.1.1", host: "cloudflare-dns.com" },
    { ip: "9.9.9.9", host: "dns.quad9.net" },
  ];
  const wave2: { ip: string; host: string }[] = [
    { ip: "8.8.8.8", host: "dns.google" },
    { ip: "94.140.14.140", host: "unfiltered.adguard-dns.com" },
    { ip: "208.67.222.222", host: "doh.opendns.com" },
    { ip: "104.16.249.249", host: "mozilla.cloudflare-dns.com" },
    { ip: "149.112.112.112", host: "dns.quad9.net" },
  ];

  const tryWave = async (endpoints: readonly { ip: string; host: string }[], timeoutMs: number): Promise<string[]> => {
    const ctrl = new AbortController();
    try {
      const winner = await Promise.any(
        endpoints.map(async (ep) => {
          const ans = await dohDirect(ep.ip, ep.host, q, timeoutMs, ctrl.signal);
          const ips = answerAddrs(ans).map((a) => a.ip).filter((a) => !isPoisonedDnsIp(a));
          if (!ips.length) throw new Error("empty/poisoned DoH answer");
          return [...new Set(ips)];
        }),
      );
      bootstrapCache.set(key, { ips: winner, at: Date.now() });
      return winner;
    } finally {
      ctrl.abort();
    }
  };

  try {
    return await tryWave(wave1, 3200);
  } catch {
    try {
      return await tryWave(wave2, 3600);
    } catch {
      return [];
    }
  }
};

const FASTLY = /^(146\.75\.|151\.101\.)/;

/**
 * `lookup`, hardened against Iranian DNS poisoning and Fastly IP blackholing:
 * 1. Mozilla control hosts (`firefox.com`, `mozilla.{com,org,net}`): prepends `cleanIpFor("fastly")`, appends Fastly's
 *    `151.101.{1,65,129,193}.x` anycast alternatives, and rescues poisoned/failed local answers via encrypted `bootstrap`.
 * 2. Regional Mozilla VPN data servers (`*.fastly-masque.net`): preserves regional exit IPs (no global anycast override),
 *    while rescuing poisoned (`10.10.34.x` / bogon) or dropped local UDP:53 answers via encrypted `bootstrap`.
 * 3. All other external domains (e.g. `script.google.com`, Shadowsocks servers, Cloudflare Workers): strips Iran's
 *    `10.10.34.x` / `0.0.0.0` sinkhole answers and rescues via encrypted `bootstrap`, while leaving localhost (`127.0.0.1`)
 *    and valid public records untouched.
 */
export function withFastlyFallback(lookup: typeof dns.lookup, bootstrap: BootstrapResolver = bootstrapResolve4): typeof dns.lookup {
  return ((host: string, options: dns.LookupOptions | number | LookupCb, cb?: LookupCb) => {
    if (typeof options === "function") [cb, options] = [options, {}];
    const opts: dns.LookupOptions = typeof options === "number" ? { family: options } : (options ?? {});
    const isMozilla = MOZILLA.test(host);
    const isMasque = !isMozilla && MASQUE_SERVER.test(host);

    if (!isMozilla && !isMasque) {
      if (!host || net.isIP(host) || !host.includes(".") || LOCAL_SUFFIX.test(host)) {
        return lookup(host, options as dns.LookupAllOptions, cb as never);
      }
      // General external domain: rescue only if local DNS returns Iran's 10.10.34.x / 0.0.0.0 sinkhole
      lookup(host, { ...opts, all: true }, (err, found) => {
        if (!err && Array.isArray(found)) {
          const clean = found.filter(({ address }) => !isIranSinkholeIp(address));
          if (clean.length === found.length && clean.length > 0) {
            if (opts.all) cb!(null, clean);
            else cb!(null, clean[0].address, clean[0].family);
            return;
          }
          if (clean.length > 0) {
            if (opts.all) cb!(null, clean);
            else cb!(null, clean[0].address, clean[0].family);
            return;
          }
          // All returned records were Iran sinkhole IPs -> rescue via encrypted DoH bootstrap!
          bootstrap(host).then(
            (ips) => {
              if (!ips.length) return cb!(Object.assign(new Error(`poisoned DNS answer for ${host}`), { code: "ENOTFOUND" }), []);
              const list = ips.map((address) => ({ address, family: 4 }));
              if (opts.all) cb!(null, list);
              else cb!(null, list[0].address, list[0].family);
            },
            () => cb!(Object.assign(new Error(`poisoned DNS answer for ${host}`), { code: "ENOTFOUND" }), []),
          );
          return;
        }
        return lookup(host, options as dns.LookupAllOptions, cb as never);
      });
      return;
    }

    const finish = (found: dns.LookupAddress[]) => {
      if (isMasque) {
        const unique = found.filter((a, i, list) => list.findIndex((b) => b.address === a.address) === i);
        if (opts.all) cb!(null, unique);
        else cb!(null, unique[0].address, unique[0].family);
        return;
      }
      const rules = hot()?.fallback ?? FALLBACK;
      const clean = found.some(({ address }) => FASTLY.test(address)) ? cleanIpFor("fastly") : null;
      const all = [
        ...(clean ? [{ address: clean, family: 4 }] : []),
        ...found,
        ...found.flatMap(({ address }) => alternatives(address, rules).map((a) => ({ address: a, family: net.isIP(a) }))),
      ].filter((a, i, list) => list.findIndex((b) => b.address === a.address) === i); // each once, the answer's own first
      if (opts.all) cb!(null, all);
      else cb!(null, all[0].address, all[0].family);
    };
    lookup(host, { ...opts, all: true }, (err, found) => {
      const good = err ? [] : found.filter(({ address }) => !isPoisonedDnsIp(address));
      if (good.length) return finish(good);
      bootstrap(host).then(
        (ips) => (ips.length ? finish(ips.map((address) => ({ address, family: 4 }))) : cb!(err ?? Object.assign(new Error(`poisoned DNS answer for ${host}`), { code: "ENOTFOUND" }), [])),
        () => cb!(err ?? Object.assign(new Error(`poisoned DNS answer for ${host}`), { code: "ENOTFOUND" }), []),
      );
    });
  }) as typeof dns.lookup;
}

/** Puts withFastlyFallback() under every connection the process makes by name (fetch() too), each address tried in turn. */
export function useFastlyFallback(): void {
  net.setDefaultAutoSelectFamily(true); // off by default on Node 18 (the phones'): it would try the first address only
  (dns as { lookup: typeof dns.lookup }).lookup = withFastlyFallback(dns.lookup);
}

/** Reads a (maybe compressed) name at `off`: [lowercase name, offset after it]. Throws if malformed. */
function readName(m: Buffer, off: number): [string, number] {
  const labels: string[] = [];
  let end = -1; // after the first pointer: where the name ends in the message
  for (let jumps = 0; ; ) {
    const len = m[off];
    if (len === undefined) throw new RangeError("truncated");
    if ((len & 0xc0) === 0xc0) {
      if (end < 0) end = off + 2;
      if (++jumps > 16) throw new RangeError("pointer loop");
      off = m.readUInt16BE(off) & 0x3fff;
    } else if (len === 0) {
      return [labels.join(".").toLowerCase(), end < 0 ? off + 1 : end];
    } else {
      labels.push(m.toString("latin1", off + 1, off + 1 + len));
      off += 1 + len;
    }
  }
}

/** The (first) name a DNS message asks about, or null if malformed. Pure. */
export function questionName(msg: Buffer): string | null {
  return question(msg)?.name ?? null;
}

/** A DNS message's (first) question: the name, its type (1 A, 28 AAAA…), and where the question ends; null if malformed. Pure. */
export function question(msg: Buffer): { name: string; type: number; end: number } | null {
  try {
    if (!msg.readUInt16BE(4)) return null;
    const [name, off] = readName(msg, 12);
    return { name, type: msg.readUInt16BE(off), end: off + 4 };
  } catch {
    return null;
  }
}

/**
 * The answer to query `q` (its question ending at `end`) that its name doesn't exist (NXDOMAIN): Shield's, for a
 * blocked site. Without an SOA it isn't cached, so a site allowed again opens at once. Pure.
 */
export function nxdomain(q: Buffer, end: number): Buffer {
  const a = Buffer.from(q.subarray(0, end));
  a.writeUInt16BE(0x8083 | (q.readUInt16BE(2) & 0x7900), 2); // a response, recursion as asked and available, rcode 3
  a.writeUInt16BE(0, 6);
  a.writeUInt32BE(0, 8); // no answers, authority or additional records (the query's EDNS dropped)
  return a;
}

/** The IPv4 addresses in a DNS answer, with their TTLs (what parses of a cut-off one). Pure. */
export function answerAddrs(msg: Buffer): { ip: string; ttl: number }[] {
  const out: { ip: string; ttl: number }[] = [];
  try {
    let off = 12;
    for (let q = msg.readUInt16BE(4); q > 0; q--) off = readName(msg, off)[1] + 4;
    for (let a = msg.readUInt16BE(6); a > 0; a--) {
      off = readName(msg, off)[1];
      const type = msg.readUInt16BE(off), ttl = msg.readUInt32BE(off + 4), len = msg.readUInt16BE(off + 8);
      if (type === 1 && len === 4 && off + 14 <= msg.length) out.push({ ip: [...msg.subarray(off + 10, off + 14)].join("."), ttl });
      off += 10 + len;
    }
  } catch {
    /* cut off: what was read */
  }
  return out;
}

// Which site each address was looked up for: global mode's tun2socks gives the proxy only
// addresses, and split tunneling decides by name. The newest lookup of an address wins.
const names = new Map<string, { name: string; until: number }>();

/** The site a recent lookup through this forwarder gave `ip` for. */
export function nameOf(ip: string): string | undefined {
  const e = names.get(ip);
  return e && e.until > Date.now() ? e.name : undefined;
}

function remember(answer: Buffer): void {
  const name = questionName(answer);
  if (!name) return;
  for (const { ip, ttl } of answerAddrs(answer)) {
    names.delete(ip); // re-added last: the oldest go first
    names.set(ip, { name, until: Date.now() + Math.max(ttl, 300) * 1000 }); // apps keep an address past its TTL
  }
  for (const ip of names.keys()) {
    if (names.size <= 10_000) break;
    names.delete(ip);
  }
}

/** Asks the local network's resolver over UDP, from `from` (global mode routes that out the uplink). Rejects on a timeout or a cut-off answer. */
function askLocal(q: Buffer, server: string, from: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const s = dgram.createSocket("udp4");
    let open = true;
    const done = (err: Error | null, m?: Buffer) => {
      if (!open) return;
      open = false;
      clearTimeout(timer);
      s.close();
      if (err) reject(err);
      else resolve(m!);
    };
    const timer = setTimeout(() => done(new Error("timed out")), 2000);
    s.on("error", (e) => done(e));
    s.on("message", (m) => m.readUInt16BE(0) === q.readUInt16BE(0) && done(m[2] & 0x02 ? new Error("truncated") : null, m));
    s.bind(0, from, () => s.send(q, 53, server));
  });
}

/** Opens a TCP tunnel to host:port through a SOCKS5 proxy, using a DOMAIN name
 * (so the proxy resolves it server-side — no bootstrap IP needed). */
function socksConnect(socksHost: string, socksPort: number, host: string, port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const s = net.connect(socksPort, socksHost);
    let stage = 0;
    const onData = (d: Buffer) => {
      if (stage === 0) {
        if (d[0] !== SOCKS_V || d[1] !== 0x00) return reject(new Error("SOCKS5 no-auth refused"));
        const h = Buffer.from(host, "ascii");
        s.write(Buffer.concat([Buffer.from([SOCKS_V, 0x01, 0x00, 0x03, h.length]), h, Buffer.from([port >> 8, port & 0xff])]));
        stage = 1;
      } else {
        s.removeListener("data", onData);
        if (d[1] !== 0x00) return reject(new Error(`SOCKS5 connect failed (reply ${d[1]})`));
        resolve(s);
      }
    };
    s.on("data", onData);
    s.once("error", reject);
    s.once("connect", () => s.write(Buffer.from([SOCKS_V, 0x01, 0x00])));
  });
}

/** Keeps one reusable TLS connection to a DoH endpoint over the SOCKS proxy and
 * serialises queries over it (reconnecting on failure). */
export class DohClient {
  readonly #socksHost: string;
  readonly #socksPort: number;
  /** The providers to fail over to, the asked one first (multi-DoH failover). */
  readonly #hosts: string[];
  #at = 0;
  #sock: tls.TLSSocket | null = null;
  #chain: Promise<unknown> = Promise.resolve();

  constructor(socksHost: string, socksPort: number, dohHost: string) {
    this.#socksHost = socksHost;
    this.#socksPort = socksPort;
    this.#hosts = [dohHost, ...DOH_PROVIDERS.map((p) => p.host).filter((h) => h !== dohHost)];
  }

  /** The DoH provider asked now (moves to the next one after a provider fails twice in a row). */
  get host(): string {
    return this.#hosts[this.#at % this.#hosts.length];
  }

  /** Resolves a raw DNS query to a raw DNS answer. Serialised. */
  query(q: Buffer): Promise<Buffer> {
    const run = () => this.#doQuery(q);
    const p = this.#chain.then(run, run);
    this.#chain = p.catch(() => {});
    return p;
  }

  async #doQuery(q: Buffer): Promise<Buffer> {
    // twice on the provider in use (a stale keep-alive), then once on each of the others
    const tries = 1 + this.#hosts.length;
    let last: unknown;
    for (let attempt = 0; attempt < tries; attempt++) {
      try {
        return await this.#request(await this.#ensure(), q);
      } catch (err) {
        last = err;
        this.#sock?.destroy();
        this.#sock = null;
        if (attempt >= 1) this.#at++;
      }
    }
    throw last;
  }

  async #ensure(): Promise<tls.TLSSocket> {
    if (this.#sock && !this.#sock.destroyed) return this.#sock;
    const host = this.host;
    const raw = await socksConnect(this.#socksHost, this.#socksPort, host, 443);
    // in relay mode the proxy answers DoH itself, with a certificate from its own CA (mitm.ts), as made by then
    const ca = caPem();
    const sock = tls.connect({ socket: raw, servername: host, ALPNProtocols: ["http/1.1"], ...(ca && { ca: [...tls.rootCertificates, ca] }) });
    await new Promise<void>((res, rej) => {
      sock.once("secureConnect", res);
      sock.once("error", rej);
    });
    this.#sock = sock;
    return sock;
  }

  #request(sock: tls.TLSSocket, q: Buffer): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      let buf = Buffer.alloc(0);
      let bodyStart = -1;
      let bodyLen = -1;
      const timer = setTimeout(() => done(new Error("DoH timeout")), 10000);
      const done = (err?: Error, out?: Buffer) => {
        clearTimeout(timer);
        sock.removeListener("data", onData);
        sock.removeListener("error", onErr);
        if (err) reject(err);
        else resolve(out!);
      };
      const onErr = (e: Error) => done(e);
      const onData = (d: Buffer) => {
        buf = Buffer.concat([buf, d]);
        if (bodyStart < 0) {
          const i = buf.indexOf("\r\n\r\n");
          if (i < 0) return;
          const head = buf.toString("latin1", 0, i);
          const status = Number(head.split(" ")[1]);
          if (status !== 200) return done(new Error(`DoH HTTP ${status}`));
          const m = head.match(/content-length:\s*(\d+)/i);
          if (!m) return done(new Error("DoH response had no content-length"));
          bodyLen = Number(m[1]);
          bodyStart = i + 4;
        }
        if (buf.length >= bodyStart + bodyLen) done(undefined, buf.subarray(bodyStart, bodyStart + bodyLen));
      };
      sock.on("data", onData);
      sock.once("error", onErr);
      sock.write(
        `POST /dns-query HTTP/1.1\r\nHost: ${this.host}\r\n` +
          `Content-Type: application/dns-message\r\nAccept: application/dns-message\r\n` +
          `Content-Length: ${q.length}\r\nConnection: keep-alive\r\n\r\n`,
      );
      sock.write(q);
    });
  }

  close(): void {
    this.#sock?.destroy();
    this.#sock = null;
  }
}

export interface DnsForwarder {
  port: number; // the port it listens on, UDP and TCP (the one picked, when asked for 0)
  close(): Promise<void>;
}

export interface DnsForwarderOptions {
  socksHost: string;
  socksPort: number;
  dohHost: string;
  host: string;
  port: number; // 0: any port free for both UDP and TCP
  /** Parallel DoH connections; each serialises its queries. Default 1. */
  connections?: number;
  /** Split tunneling: the local network's resolver for sites that go direct, and the address to ask it from. */
  local?: () => { server: string; from: string } | null;
  /** Each answer's name and IPv4 addresses, awaited before it's returned (macOS routes direct sites then). */
  onAnswer?: (name: string, ips: string[]) => Promise<void>;
}

/** Starts a UDP+TCP DNS listener that forwards every query via DoH-over-SOCKS. */
export async function startDnsForwarder(o: DnsForwarderOptions): Promise<DnsForwarder> {
  const pool = Array.from({ length: o.connections ?? 1 }, () => ({
    doh: new DohClient(o.socksHost, o.socksPort, o.dohHost),
    busy: 0,
  }));
  // Send each query down the least-busy connection.
  const doh = async (q: Buffer): Promise<Buffer> => {
    const c = pool.reduce((a, b) => (b.busy < a.busy ? b : a));
    c.busy++;
    try {
      return await c.doh.query(q);
    } finally {
      c.busy--;
    }
  };
  // A site that goes direct is looked up where it'll be reached, on the local network (local
  // answers, no VPN data), else through the tunnel. Every answer is remembered for the proxy.
  const query = async (q: Buffer): Promise<Buffer> => {
    const qi = question(q);
    if (qi && blocked(qi.name)) return nxdomain(q, qi.end); // Shield: before the tunnel's asked, or macOS routes it
    const name = qi?.name ?? null;
    const local = name && viaOf(name) === "direct" ? o.local?.() : null;
    const ans = (local && (await askLocal(q, local.server, local.from).catch(() => null))) || (await doh(q));
    remember(ans);
    if (name && o.onAnswer) await o.onAnswer(name, answerAddrs(ans).map((a) => a.ip)).catch(() => {});
    return ans;
  };

  // Only this computer may ask: Linux takes any of its addresses on any interface, so a neighbour could
  // reach a non-loopback listener (global mode's, on the tun) and look things up through the user's VPN.
  const local = (addr = "") => addr === o.host || addr.startsWith("127.");

  // close() hangs them up: a server's close waits for every client, and resolved keeps its connection open, whose own
  // close can't come once global mode's tun is gone, with the address both ends are on
  const clients = new Set<net.Socket>();
  const onTcp = (sock: net.Socket) => {
    if (!local(sock.remoteAddress)) return void sock.destroy();
    clients.add(sock);
    sock.once("close", () => clients.delete(sock));
    let buf = Buffer.alloc(0);
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      // DNS-over-TCP frames each message with a 2-byte length prefix.
      while (buf.length >= 2 && buf.length >= 2 + buf.readUInt16BE(0)) {
        const len = buf.readUInt16BE(0);
        const q = buf.subarray(2, 2 + len);
        buf = buf.subarray(2 + len);
        query(q)
          .then((ans) => {
            const out = Buffer.alloc(2 + ans.length);
            out.writeUInt16BE(ans.length, 0);
            ans.copy(out, 2);
            sock.write(out);
          })
          .catch(() => sock.destroy());
      }
    });
    sock.on("error", () => sock.destroy());
  };

  for (let attempt = 1; ; attempt++) {
    const tcp = net.createServer(onTcp);
    const udp = dgram.createSocket("udp4");
    udp.on("message", (msg, rinfo) => {
      if (!local(rinfo.address)) return;
      query(msg)
        .then((ans) => udp.send(ans, rinfo.port, rinfo.address))
        .catch(() => {});
    });
    try {
      await new Promise<void>((res, rej) => {
        tcp.once("error", rej);
        tcp.listen(o.port, o.host, res);
      });
      const port = (tcp.address() as net.AddressInfo).port;
      await new Promise<void>((res, rej) => {
        udp.once("error", rej);
        udp.bind(port, o.host, res);
      });
      return {
        port,
        close: async () => {
          for (const c of pool) c.doh.close();
          udp.close();
          const closed = new Promise<void>((r) => tcp.close(() => r()));
          for (const s of clients) s.destroy();
          await closed;
        },
      };
    } catch (err) {
      tcp.close();
      try {
        udp.close();
      } catch {
        /* never bound */
      }
      // A free TCP port's UDP twin can still be taken (e.g. by mDNS on 5353): pick another.
      if (o.port !== 0 || attempt >= 5) throw err;
    }
  }
}
