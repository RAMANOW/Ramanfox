// In-app diagnostics, live DPI testing, automatic post-connect network verification, and
// privacy-sanitized shareable diagnostic reports (Raman Fox).

import dns from "node:dns";
import net from "node:net";
import { fetchEchConfig, runtimeSupportsEch, type EchLookupResult } from "./ech.js";
import {
  FRAGMENT_PROFILES,
  connectFragmentedTls,
  ensureFragmentBridge,
  fragmentForAttempt,
  noteFragmentSuccess,
  type FragmentConfig,
} from "./fragment.js";
import { leakTest, viaProxy, type Fetch, type LeakProxy, type LeakResult } from "./leaktest.js";
import { log } from "./log.js";
import { activeOperatorLabel, currentOperatorProfile, operatorSummary, recordDpiVerdict } from "./netprofile.js";
import { activeFront } from "./relaymode.js";

/** Iran's national filtering gateway poisons DNS queries for blocked domains to 10.10.34.34-36 (10.10.34.0/24). Pure. */
export function isPoisonedIranIp(ip: string | null | undefined): boolean {
  return typeof ip === "string" && /^10\.10\.34\.\d{1,3}$/.test(ip.trim());
}

const DNS_POISON_PROBES = ["twitter.com", "telegram.org"] as const;

/** Checks whether local system DNS returns Iran's sinkhole IPs (10.10.34.x) for known filtered domains. */
export async function checkDnsPoisoning(
  hosts: readonly string[] = DNS_POISON_PROBES,
  resolver?: (host: string) => Promise<string[]>,
  timeoutMs = 2_500,
): Promise<{ poisoned: boolean; ips: string[] }> {
  const resolveHost =
    resolver ??
    ((h: string) =>
      Promise.race([
        dns.promises.resolve4(h),
        new Promise<string[]>((_, rej) => setTimeout(() => rej(new Error("dns timeout")), timeoutMs).unref?.()),
      ]));
  const ips: string[] = [];
  await Promise.all(
    hosts.map(async (h) => {
      try {
        const res = await resolveHost(h);
        if (Array.isArray(res)) ips.push(...res);
      } catch {
        /* ignore resolution failure */
      }
    }),
  );
  return { poisoned: ips.some((ip) => isPoisonedIranIp(ip)), ips };
}

export interface ServiceProbeTarget {
  name: string;
  url: string;
}

export const KEY_SERVICES: readonly ServiceProbeTarget[] = Object.freeze([
  { name: "Cloudflare", url: "https://www.cloudflare.com/cdn-cgi/trace" },
  { name: "Google", url: "https://www.google.com/generate_204" },
  { name: "Mozilla", url: "https://firefox.settings.services.mozilla.com/v1/" },
  { name: "GitHub", url: "https://api.github.com/zen" },
]);

export interface ServiceResult {
  name: string;
  url: string;
  ok: boolean;
  ms: number;
  bytes: number;
  error?: string;
}

export interface ServicesSummary {
  ok: number;
  total: number;
  avgMs: number;
  speedKbps: number;
  results: ServiceResult[];
}

export interface DpiStrategyResult {
  strategy: string;
  mode: string;
  ok: boolean;
  ms: number;
  error?: string;
}

export interface DpiProbeReport {
  host: string;
  port: number;
  verdict: "clean" | "sni-dpi" | "blocked";
  recommended: string;
  echAvailable: boolean;
  echPublicName: string | null;
  echRuntimeSupported: boolean;
  dnsPoisoned: boolean;
  results: DpiStrategyResult[];
  at: number;
}

export interface PostConnectReport {
  status: "ok" | "degraded" | "blocked" | "leak";
  operator: string;
  route: string;
  dpiStrategy: string;
  services: ServicesSummary;
  leak: LeakResult;
  needsSwitch: boolean;
  summary: string;
  at: number;
}

let lastPostConnect: PostConnectReport | null = null;
let lastDpiProbe: DpiProbeReport | null = null;

/** Most recent automatic post-connect network check report, if any. */
export const lastPostConnectReport = (): PostConnectReport | null => lastPostConnect;

/** Most recent live DPI probe report, if any. */
export const lastDpiProbeReport = (): DpiProbeReport | null => lastDpiProbe;

/** Clears cached diagnostic reports (for unit tests). */
export function resetDiagnostics(): void {
  lastPostConnect = null;
  lastDpiProbe = null;
}

/** Tests a single TLS connection to `target` using a specific FragmentConfig. */
export type StrategyDialer = (target: { host: string; port: number; ip?: string }, cfg: FragmentConfig, timeoutMs: number) => Promise<number>;

async function defaultStrategyDialer(target: { host: string; port: number; ip?: string }, cfg: FragmentConfig, timeoutMs: number): Promise<number> {
  if (cfg.enabled && cfg.mode !== "off") await ensureFragmentBridge();
  const t0 = Date.now();
  return new Promise<number>((resolve, reject) => {
    let settled = false;
    const raw = net.connect({ host: target.ip ?? target.host, port: target.port });
    let sock: net.Socket = raw;
    const done = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.destroy();
      raw.destroy();
      if (err) reject(err);
      else resolve(Math.max(1, Date.now() - t0));
    };
    const timer = setTimeout(() => done(new Error("timed out")), timeoutMs);
    raw.once("error", (err) => done(err));
    raw.once("connect", () => {
      if (settled) return;
      sock = connectFragmentedTls(raw, { servername: target.host, ALPNProtocols: ["http/1.1"] }, cfg);
      sock.once("secureConnect", () => done());
      sock.once("error", (err) => done(err));
    });
  });
}

/**
 * Live DPI test: probes `target` with unfragmented TLS and multiple Anti-DPI strategies
 * (tlshello, tlshello-micro, tlshello-sni-split, tcp), checks ECH HTTPS-record presence via DoH,
 * classifies whether SNI-based DPI is active, and learns the fastest working strategy.
 */
export async function probeDpi(
  target: { host: string; port: number; ip?: string },
  opts: {
    timeoutMs?: number;
    dialer?: StrategyDialer;
    echLookup?: (host: string) => Promise<EchLookupResult | null>;
    dnsCheck?: () => Promise<{ poisoned: boolean; ips: string[] }>;
    strategies?: readonly FragmentConfig[];
  } = {},
): Promise<DpiProbeReport> {
  const timeoutMs = opts.timeoutMs ?? 4_000;
  const dialer = opts.dialer ?? defaultStrategyDialer;
  const strategies = opts.strategies ?? [
    FRAGMENT_PROFILES.find((p) => p.mode === "off")!,
    FRAGMENT_PROFILES.find((p) => p.name === "tlshello")!,
    FRAGMENT_PROFILES.find((p) => p.name === "tlshello-sni-split")!,
    FRAGMENT_PROFILES.find((p) => p.name === "tlshello-stealth")!,
    FRAGMENT_PROFILES.find((p) => p.name === "tcp")!,
  ].filter(Boolean);

  const echPromise = (opts.echLookup ?? ((h: string) => fetchEchConfig(h)))(target.host).catch(() => null);
  const dnsPromise = (opts.dnsCheck ?? (() => checkDnsPoisoning()))().catch(() => ({ poisoned: false, ips: [] }));
  const results: DpiStrategyResult[] = [];
  let directOk = false;
  let bestFrag: { cfg: FragmentConfig; ms: number } | null = null;

  for (const cfg of strategies) {
    const name = cfg.name ?? (cfg.enabled ? cfg.mode : "off");
    const t0 = Date.now();
    try {
      const ms = await dialer(target, cfg, timeoutMs);
      results.push({ strategy: name, mode: cfg.mode, ok: true, ms });
      if (!cfg.enabled || cfg.mode === "off") {
        directOk = true;
      } else if (!bestFrag || ms < bestFrag.ms) {
        bestFrag = { cfg, ms };
      }
    } catch (err) {
      results.push({
        strategy: name,
        mode: cfg.mode,
        ok: false,
        ms: Date.now() - t0,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const [ech, dnsInfo] = await Promise.all([echPromise, dnsPromise]);
  const verdict: DpiProbeReport["verdict"] = directOk ? "clean" : bestFrag ? "sni-dpi" : "blocked";
  const recommended = bestFrag ? (bestFrag.cfg.name ?? bestFrag.cfg.mode) : directOk ? "off" : "relay-fronting";
  const rstDetected = results.some((r) => !r.ok && /ECONNRESET|reset|hang up|ERR_SSL/i.test(r.error ?? ""));

  if (bestFrag) noteFragmentSuccess(target.host, bestFrag.cfg, Date.now(), bestFrag.ms);
  recordDpiVerdict(verdict, recommended, Date.now(), { dnsPoisoned: dnsInfo.poisoned, rstDetected });

  const report: DpiProbeReport = {
    host: target.host,
    port: target.port,
    verdict,
    recommended,
    echAvailable: !!ech,
    echPublicName: ech?.configs[0]?.publicName ?? null,
    echRuntimeSupported: runtimeSupportsEch(),
    dnsPoisoned: dnsInfo.poisoned,
    results,
    at: Date.now(),
  };
  lastDpiProbe = report;
  log(`dpi: ${target.host} -> ${verdict} (best: ${recommended}, ECH: ${report.echAvailable ? report.echPublicName : "none"}, DNS poison: ${report.dnsPoisoned ? "yes" : "no"})`);
  return report;
}

/** Checks reachability and real speed of key sites/services through `get` (usually viaProxy(proxy)). */
export async function checkServices(
  get: Fetch,
  targets: readonly ServiceProbeTarget[] = KEY_SERVICES,
  timeoutMs = 7_000,
): Promise<ServicesSummary> {
  const results = await Promise.all(
    targets.map(async (t): Promise<ServiceResult> => {
      const t0 = Date.now();
      try {
        const body = await get(t.url, timeoutMs);
        const ms = Math.max(1, Date.now() - t0);
        return { name: t.name, url: t.url, ok: true, ms, bytes: Buffer.byteLength(body, "utf8") };
      } catch (err) {
        return {
          name: t.name,
          url: t.url,
          ok: false,
          ms: Math.max(1, Date.now() - t0),
          bytes: 0,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }),
  );

  const passed = results.filter((r) => r.ok);
  const avgMs = passed.length ? Math.round(passed.reduce((sum, r) => sum + r.ms, 0) / passed.length) : 0;
  const totalBytes = passed.reduce((sum, r) => sum + r.bytes, 0);
  const totalSec = passed.reduce((sum, r) => sum + r.ms, 0) / 1000;
  const speedKbps = totalBytes > 0 && totalSec > 0 ? Math.max(1, Math.round(totalBytes / 1024 / totalSec)) : 0;
  return { ok: passed.length, total: results.length, avgMs, speedKbps, results };
}

/**
 * Automatic post-connect network check:
 * Verifies key websites/services, active Anti-DPI/filtering status, and IP + DNS leak status
 * through the live VPN proxy, returning a concise verdict and whether an alternative route should
 * be activated or suggested.
 */
export async function postConnectCheck(opts: {
  proxy?: LeakProxy;
  fetch?: Fetch;
  expectedCountry: string | null;
  routeLabel: string;
  serverHost?: string | null;
  relayMode?: boolean;
  services?: readonly ServiceProbeTarget[];
  timeoutMs?: number;
}): Promise<PostConnectReport> {
  const get: Fetch = opts.fetch ?? (opts.proxy ? viaProxy(opts.proxy) : (() => Promise.reject(new Error("no proxy"))));
  const timeoutMs = opts.timeoutMs ?? 8_000;
  const operator = activeOperatorLabel();
  const dpiStrategy = opts.relayMode
    ? `relay+fronting (${activeFront()})`
    : (opts.serverHost ? fragmentForAttempt(opts.serverHost, 0).name : "tlshello") ?? "tlshello";

  const [services, leak] = await Promise.all([
    checkServices(get, opts.services ?? KEY_SERVICES, timeoutMs),
    leakTest(get, opts.expectedCountry, timeoutMs),
  ]);

  let status: PostConnectReport["status"];
  if (services.ok === 0 && leak.status === "error") status = "blocked";
  else if (leak.status === "leak") status = "leak";
  else if (services.ok < Math.ceil(services.total / 2)) status = services.ok === 0 ? "blocked" : "degraded";
  else status = "ok";

  const cc = leak.ip?.country ? ` · ${leak.ip.country}` : "";
  const msText = services.avgMs ? ` · ${services.avgMs} ms` : "";
  const summary =
    status === "ok"
      ? `Network OK · ${services.ok}/${services.total} sites${msText} · Anti-DPI (${dpiStrategy}) · No IP/DNS leak${cc}`
      : status === "leak"
        ? `Leak detected (${leak.reasons.join(", ")}) · ${services.ok}/${services.total} sites · try another location`
        : status === "degraded"
          ? `Route degraded (${services.ok}/${services.total} sites) · Anti-DPI (${dpiStrategy})`
          : `Route blocked (0/${services.total} sites) · finding a better route`;

  const report: PostConnectReport = {
    status,
    operator,
    route: opts.routeLabel,
    dpiStrategy,
    services,
    leak,
    needsSwitch: status === "blocked" || status === "leak" || (status === "degraded" && services.ok <= 1),
    summary,
    at: Date.now(),
  };
  lastPostConnect = report;
  log(`netcheck: ${report.summary} [op=${operator}]`);
  return report;
}

/** Redacts bearer tokens, proxy credentials, and relay secrets from log output before sharing. Pure. */
export function sanitizeLogText(text: string): string {
  return text
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, "$1[REDACTED]")
    .replace(/(Basic\s+)[A-Za-z0-9+/=]+/gi, "$1[REDACTED]")
    .replace(/("(?:authKey|password|pass|token|key|k)"\s*:\s*")[^"]*"/gi, '$1[REDACTED]"')
    .replace(/([?&](?:key|token|pass|password)=)[^&\s]+/gi, "$1[REDACTED]");
}

/** Formats a concise, privacy-sanitized shareable diagnostic report + recent logs. Pure. */
export function formatDiagnosticReport(ctx: {
  version: string;
  platform: string;
  activeRoute?: string | null;
  relayOn?: boolean;
  lines: readonly string[];
}): string {
  const op = currentOperatorProfile();
  const sum = operatorSummary();
  const header: string[] = [
    `=== Raman Fox Diagnostics ===`,
    `Version: ${ctx.version} (${ctx.platform})`,
    `Operator/Network: ${op.label} (${op.key})`,
    `Route: ${ctx.activeRoute ?? "disconnected"}${ctx.relayOn ? ` (Relay + Fronting: ${activeFront()})` : ""}`,
    `Learned Anti-DPI: ${op.bestFragment ? `${op.bestFragment.name ?? op.bestFragment.mode} (${op.bestFragment.minLength}-${op.bestFragment.maxLength}B, ${op.bestFragment.minIntervalMs}-${op.bestFragment.maxIntervalMs}ms)` : "default (tlshello)"}`,
  ];
  if (sum.tries > 0) {
    header.push(
      `Smart Learner (on-device): best=${sum.learnedStrategy ?? "auto"}, success=${sum.successRate ?? 0}% (${sum.tries} tries${sum.avgHandshakeMs ? `, avg ${sum.avgHandshakeMs} ms` : ""})`,
    );
  }
  if (lastDpiProbe) {
    header.push(
      `Live DPI Test: ${lastDpiProbe.verdict} on ${lastDpiProbe.host} -> recommended ${lastDpiProbe.recommended} (ECH: ${lastDpiProbe.echAvailable ? lastDpiProbe.echPublicName : "none"}, DNS poison: ${lastDpiProbe.dnsPoisoned ? "detected (10.10.34.x)" : "none"})`,
    );
  }
  if (lastPostConnect) {
    header.push(
      `Post-Connect Check: ${lastPostConnect.status.toUpperCase()} — ${lastPostConnect.services.ok}/${lastPostConnect.services.total} sites (${lastPostConnect.services.avgMs} ms, ${lastPostConnect.services.speedKbps} KB/s), IP/DNS leak: ${lastPostConnect.leak.status}${lastPostConnect.leak.reasons.length ? ` (${lastPostConnect.leak.reasons.join(", ")})` : ""}`,
    );
  }
  header.push(`=== Recent Logs (${ctx.lines.length}) ===`);
  return sanitizeLogText([...header, ...ctx.lines].join("\n")) + "\n";
}
