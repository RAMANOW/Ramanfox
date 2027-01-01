// On-device Clean IP Scanner (Raman Fox).
//
// Iranian ISPs selectively blackhole or throttle specific Fastly, Google, and Cloudflare anycast IP
// subnets while leaving neighboring edge IPs completely open and fast. This module probes curated
// edge IP candidates directly from the user's device (100% local, zero cloud telemetry) using a
// real TLS handshake (with the active Anti-DPI fragmentation config), ranks them by handshake RTT,
// and persists the fastest clean IP per CDN in the active operator profile (netprofile.ts).

import net from "node:net";
import { connectFragmentedTls, currentFragment, type FragmentConfig } from "./fragment.js";
import { recordCleanIps, type CleanIpKind, type CleanIpRecord } from "./netprofile.js";

/** Curated Fastly anycast edge IPs serving Mozilla / Firefox VPN control & settings APIs across diverse /16 & /24 subnets. */
export const FASTLY_CANDIDATES: readonly string[] = Object.freeze([
  "151.101.1.91",
  "151.101.65.91",
  "151.101.129.91",
  "151.101.193.91",
  "151.101.1.69",
  "151.101.65.69",
  "151.101.129.69",
  "151.101.193.69",
  "151.101.2.132",
  "151.101.66.132",
  "199.232.69.91",
  "199.232.21.91",
  "146.75.117.91",
  "146.75.33.91",
]);

/** Curated Google edge IPs reachable for Domain Fronting (www.gstatic.com / www.google.com) across multiple Google blocks. */
export const GOOGLE_CANDIDATES: readonly string[] = Object.freeze([
  "142.250.185.195",
  "142.250.186.35",
  "142.250.187.195",
  "142.251.36.99",
  "142.251.39.35",
  "172.217.16.195",
  "172.217.18.3",
  "216.58.208.35",
  "216.58.212.195",
  "74.125.133.94",
  "74.125.206.94",
]);

/** Curated Cloudflare anycast edge IPs for Cloudflare Worker relays, WS+TLS Shadowsocks, and DoH bootstrap. */
export const CLOUDFLARE_CANDIDATES: readonly string[] = Object.freeze([
  "188.114.96.3",
  "188.114.97.3",
  "104.16.248.249",
  "104.16.132.229",
  "104.16.133.229",
  "104.17.175.85",
  "104.18.32.7",
  "104.19.144.33",
  "104.21.48.1",
  "172.64.80.1",
  "172.67.128.1",
  "162.159.135.42",
  "162.159.136.42",
  "1.1.1.1",
  "1.0.0.1",
]);

const DEFAULT_SNI: Record<CleanIpKind, string> = {
  fastly: "vpn.mozilla.org",
  google: "www.gstatic.com",
  cloudflare: "mozilla.cloudflare-dns.com",
};

const CANDIDATES: Record<CleanIpKind, readonly string[]> = {
  fastly: FASTLY_CANDIDATES,
  google: GOOGLE_CANDIDATES,
  cloudflare: CLOUDFLARE_CANDIDATES,
};

export interface ProbeResult {
  ip: string;
  ok: boolean;
  ms: number;
  error?: string;
}

export interface CleanIpScanResult {
  fastly: ProbeResult | null;
  google: ProbeResult | null;
  cloudflare: ProbeResult | null;
  tested: number;
  succeeded: number;
  at: number;
  record: CleanIpRecord | null;
}

export type ProbeFn = (ip: string, sni: string, timeoutMs: number, port?: number) => Promise<ProbeResult>;

/**
 * Probes a single edge `ip` on `port` (default 443) with a real TLS handshake using `sni` and the
 * active Anti-DPI fragmentation config, PLUS a real encrypted HTTP application-data round-trip
 * (`verifyHttp !== false`) so post-handshake DPI blackholes / 6-packet grey quotas are rejected.
 * Resolves (never rejects) with `{ ip, ok, ms }`.
 */
export function probeCleanIp(
  ip: string,
  sni: string,
  timeoutMs = 3200,
  port = 443,
  fragCfg: FragmentConfig = currentFragment(),
  verifyHttp = true,
): Promise<ProbeResult> {
  return new Promise((resolve) => {
    const started = Date.now();
    let settled = false;
    const raw = net.connect(port, ip);
    const sock = connectFragmentedTls(raw, { servername: sni, ALPNProtocols: ["http/1.1"] }, fragCfg);
    let rx = "";

    const finish = (ok: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.destroy();
      raw.destroy();
      resolve({ ip, ok, ms: Math.max(1, Date.now() - started), ...(error ? { error } : {}) });
    };

    const timer = setTimeout(() => finish(false, rx ? "invalid http reply" : "timeout"), timeoutMs);
    timer.unref?.();
    sock.once("secureConnect", () => {
      if (!verifyHttp) return finish(true);
      sock.write(`HEAD / HTTP/1.1\r\nHost: ${sni}\r\nUser-Agent: Mozilla/5.0\r\nConnection: close\r\n\r\n`);
    });
    sock.on("data", (chunk: Buffer) => {
      rx += chunk.toString("latin1", 0, Math.min(chunk.length, 64));
      if (/^HTTP\/1\.[01]\s+\d{3}/i.test(rx)) finish(true);
      else if (rx.length >= 16 && !rx.startsWith("HTTP/")) finish(false, "non-http reply");
    });
    sock.once("end", () => {
      if (!settled) finish(false, "post-handshake drop");
    });
    sock.once("error", (err) => finish(false, err.message));
    raw.once("error", (err) => finish(false, err.message));
  });
}

/** Runs `items` through `fn` with at most `concurrency` in flight at once. */
async function mapBounded<T, R>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * Scans candidate edge IPs for Fastly, Google, and Cloudflare in parallel (bounded concurrency),
 * picks the fastest reachable IP for each CDN, and saves the winners to the active operator profile
 * unless `save === false`.
 */
export async function scanCleanIps(opts: {
  kinds?: readonly CleanIpKind[];
  candidates?: Partial<Record<CleanIpKind, readonly string[]>>;
  probe?: ProbeFn;
  timeoutMs?: number;
  concurrency?: number;
  save?: boolean;
  now?: number;
} = {}): Promise<CleanIpScanResult> {
  const kinds: readonly CleanIpKind[] = opts.kinds ?? ["fastly", "google", "cloudflare"];
  const probe: ProbeFn = opts.probe ?? ((ip, sni, t) => probeCleanIp(ip, sni, t));
  const timeoutMs = opts.timeoutMs ?? 2800;
  const concurrency = Math.max(1, Math.min(8, opts.concurrency ?? 6));
  const at = opts.now ?? Date.now();

  const tasks: { kind: CleanIpKind; ip: string; sni: string }[] = [];
  for (const kind of kinds) {
    const list = opts.candidates?.[kind] ?? CANDIDATES[kind];
    const sni = DEFAULT_SNI[kind];
    for (const ip of list) tasks.push({ kind, ip, sni });
  }

  const results = await mapBounded(tasks, concurrency, async (t) => ({
    kind: t.kind,
    res: await probe(t.ip, t.sni, timeoutMs),
  }));

  const best: Record<CleanIpKind, ProbeResult | null> = { fastly: null, google: null, cloudflare: null };
  let succeeded = 0;
  for (const { kind, res } of results) {
    if (!res.ok) continue;
    succeeded++;
    if (!best[kind] || res.ms < best[kind]!.ms) best[kind] = res;
  }

  const found: Partial<Record<CleanIpKind, { ip: string; ms: number }>> = {};
  for (const kind of ["fastly", "google", "cloudflare"] as const) {
    if (best[kind]) found[kind] = { ip: best[kind]!.ip, ms: best[kind]!.ms };
  }

  let record: CleanIpRecord | null = null;
  if (opts.save !== false && Object.keys(found).length > 0) {
    record = recordCleanIps(found, at);
  }

  return {
    fastly: best.fastly,
    google: best.google,
    cloudflare: best.cloudflare,
    tested: results.length,
    succeeded,
    at,
    record,
  };
}
