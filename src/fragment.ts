// Anti-DPI TLS ClientHello fragmentation (Raman Fox).
//
// Censorship DPI inspects the first outgoing TLS ClientHello packet to read the plaintext SNI
// (e.g. p.m1.fastly-masque.net, vpn.mozilla.org, api.accounts.firefox.com) and drops or resets
// connections whose SNI matches a blocklist.
//
// Node's native TLSWrap binds directly to a net.Socket's libuv handle (bypassing JS socket.write),
// while wrapping a JS Duplex triggers Node's JSStreamSocket which can stall under nested TLS-in-TLS
// backpressure (e.g. HTTPS updates tunnelled through the VPN). Instead, connectFragmentedTls()
// hands tls.connect() a real native loopback net.Socket paired strictly by ephemeral localPort to a
// local unref'd bridge on 127.0.0.1. The bridge intercepts only the initial TLS ClientHello write,
// splits it across multiple RFC-valid TLS Handshake records (or raw TCP segments) with a guaranteed
// split inside the SNI hostname, transmits each fragment to the remote socket with TCP_NODELAY and
// a short jittered delay, and then pipes both native sockets directly with zero JSStreamSocket
// overhead.

import { randomBytes, randomInt } from "node:crypto";
import net from "node:net";
import { Duplex } from "node:stream";
import tls from "node:tls";
import {
  BANDIT_FRAGMENTS,
  makeArmId,
  type ArmStats,
  type BanditAlgorithm,
  type BanditRouteOrder,
} from "./bandit.js";
import {
  activeNetworkKey,
  getLearnedFragment,
  pickSmartArm,
  recordLearnedFragment,
  recordSmartArmOutcome,
} from "./netprofile.js";

export type FragmentMode = "tlshello" | "tcp" | "off";
export type FragmentStrategy = "standard" | "sni-ultra" | "ch-head";

export interface FragmentConfig {
  /** Whether Anti-DPI fragmentation is active. */
  enabled: boolean;
  /**
   * "tlshello": splits the TLS ClientHello into multiple valid TLS Handshake records sent in
   *   separate TCP segments (defeats both single-packet and record-reassembling DPI).
   * "tcp": splits the first write into separate TCP segments without rewriting TLS headers.
   * "off": disables fragmentation completely.
   */
  mode: FragmentMode;
  /** Minimum chunk size in bytes. */
  minLength: number;
  /** Maximum chunk size in bytes. */
  maxLength: number;
  /** Minimum delay between consecutive fragments in milliseconds. */
  minIntervalMs: number;
  /** Maximum delay between consecutive fragments in milliseconds. */
  maxIntervalMs: number;
  /** When true, guarantees a split point strictly inside the TLS SNI hostname if present. */
  splitSni: boolean;
  /** Optional specialized cut strategy: "standard", "sni-ultra" (multi-cut inside SNI), or "ch-head" (cut at ClientHello header byte 2 + SNI). */
  strategy?: FragmentStrategy;
  /** Human-readable preset name for logs and diagnostics. */
  name?: string;
  /** When true, attempt 0 uses this config before consulting learned operator history (user-selected mode/strategy). */
  pinned?: boolean;
  /** When true, uses the on-device statistical Multi-Armed Bandit learner ("Smart Learning (AI)" mode). */
  smart?: boolean;
}

/** Upper bound on fragments per ClientHello so large post-quantum handshakes stay snappy. */
const MAX_FRAGMENTS = 12;

export const DEFAULT_FRAGMENT: Readonly<FragmentConfig> = Object.freeze({
  enabled: true,
  mode: "tlshello",
  minLength: 10,
  maxLength: 40,
  minIntervalMs: 5,
  maxIntervalMs: 15,
  splitSni: true,
  strategy: "standard",
  name: "tlshello",
});

function envDefault(): FragmentConfig {
  const raw = (process.env.RAMANFOX_ANTI_DPI ?? process.env.FOXHOLE_FRAGMENT ?? "").trim().toLowerCase();
  if (raw === "0" || raw === "false" || raw === "off") return { ...DEFAULT_FRAGMENT, enabled: false, mode: "off", name: "off" };
  if (raw === "tcp") return { ...DEFAULT_FRAGMENT, enabled: true, mode: "tcp", name: "tcp" };
  return { ...DEFAULT_FRAGMENT };
}

/** Clamps and normalizes a FragmentConfig so invalid bounds can never stall or loop. Pure. */
export function normalizeFragment(cfg: Partial<FragmentConfig> | undefined): FragmentConfig {
  const base = DEFAULT_FRAGMENT;
  const mode: FragmentMode = cfg?.mode === "tlshello" || cfg?.mode === "tcp" || cfg?.mode === "off" ? cfg.mode : base.mode;
  const enabled = typeof cfg?.enabled === "boolean" ? cfg.enabled : base.enabled;
  const minLength = Math.max(1, Math.min(1024, Math.floor(Number.isFinite(cfg?.minLength) ? cfg!.minLength! : base.minLength)));
  const maxLength = Math.max(minLength, Math.min(4096, Math.floor(Number.isFinite(cfg?.maxLength) ? cfg!.maxLength! : base.maxLength)));
  const minIntervalMs = Math.max(0, Math.min(500, Math.floor(Number.isFinite(cfg?.minIntervalMs) ? cfg!.minIntervalMs! : base.minIntervalMs)));
  const maxIntervalMs = Math.max(minIntervalMs, Math.min(1000, Math.floor(Number.isFinite(cfg?.maxIntervalMs) ? cfg!.maxIntervalMs! : base.maxIntervalMs)));
  const splitSni = typeof cfg?.splitSni === "boolean" ? cfg.splitSni : base.splitSni;
  const strategy: FragmentStrategy = cfg?.strategy === "sni-ultra" || cfg?.strategy === "ch-head" ? cfg.strategy : "standard";
  const name = typeof cfg?.name === "string" && cfg.name ? cfg.name : !enabled || mode === "off" ? "off" : strategy !== "standard" ? `${mode}-${strategy}` : mode;
  const pinned = cfg?.pinned === true;
  const smart = cfg?.smart === true;
  return {
    enabled,
    mode,
    minLength,
    maxLength,
    minIntervalMs,
    maxIntervalMs,
    splitSni,
    strategy,
    name,
    ...(pinned ? { pinned: true } : {}),
    ...(smart ? { smart: true } : {}),
  };
}

let source: () => FragmentConfig = envDefault;

/** Sets the live Anti-DPI fragmentation config provider (CLI, controller.js, tests). */
export function useFragment(next: (() => FragmentConfig) | FragmentConfig): void {
  source = typeof next === "function" ? next : () => normalizeFragment(next);
}

/** The active Anti-DPI configuration. */
export function currentFragment(): FragmentConfig {
  return normalizeFragment(source());
}

/** True when Anti-DPI fragmentation is active. */
export function fragmentOn(cfg: FragmentConfig = currentFragment()): boolean {
  return cfg.enabled && cfg.mode !== "off";
}

/** Convenience toggle for enabling or disabling Anti-DPI while keeping other parameters. */
export function setAntiDpi(enabled: boolean): void {
  const prev = currentFragment();
  source = () => ({ ...prev, enabled, mode: enabled ? (prev.mode === "off" ? "tlshello" : prev.mode) : prev.mode });
}

/** Whether Anti-DPI fragmentation is currently turned on. */
export const antiDpiOn = (): boolean => fragmentOn();

// ── Adaptive multi-strategy escalation (per operator & host) ─────────────────────────────────────────────────────
// Different DPI middleboxes across Iranian operators respond differently: standard TLS record
// splitting works on most, stricter boxes need ultra-fine multi-splits across the SNI or a 2-byte
// ClientHello header split, some edge boxes prefer raw TCP segment splitting (keeping a single TLS
// record header), and non-DPI networks with hostile middleboxes can fall back to unfragmented TLS.
// Winning strategies are cached in memory and persisted per operator via src/netprofile.ts.

export const FRAGMENT_PROFILES: readonly Readonly<FragmentConfig>[] = Object.freeze([
  DEFAULT_FRAGMENT, // 0: standard TLS record split + mid-SNI cut (10-40 B, 5-15 ms)
  Object.freeze({ enabled: true, mode: "tlshello", minLength: 4, maxLength: 14, minIntervalMs: 10, maxIntervalMs: 25, splitSni: true, strategy: "standard", name: "tlshello-micro" }),
  Object.freeze({ enabled: true, mode: "tlshello", minLength: 2, maxLength: 6, minIntervalMs: 6, maxIntervalMs: 18, splitSni: true, strategy: "sni-ultra", name: "tlshello-sni-split" }),
  Object.freeze({ enabled: true, mode: "tlshello", minLength: 2, maxLength: 12, minIntervalMs: 8, maxIntervalMs: 20, splitSni: true, strategy: "ch-head", name: "tlshello-ch-split" }),
  // Iran 2026 stateful/timing DPI bypass: uneven 1-7 B slices across SNI with wide 18-55 ms randomized jitter
  Object.freeze({ enabled: true, mode: "tlshello", minLength: 1, maxLength: 7, minIntervalMs: 18, maxIntervalMs: 55, splitSni: true, strategy: "sni-ultra", name: "tlshello-stealth" }),
  Object.freeze({ enabled: true, mode: "tcp", minLength: 10, maxLength: 30, minIntervalMs: 5, maxIntervalMs: 15, splitSni: true, strategy: "standard", name: "tcp" }),
  Object.freeze({ enabled: true, mode: "tcp", minLength: 2, maxLength: 8, minIntervalMs: 8, maxIntervalMs: 18, splitSni: true, strategy: "sni-ultra", name: "tcp-micro" }),
  Object.freeze({ enabled: false, mode: "off", minLength: 10, maxLength: 40, minIntervalMs: 0, maxIntervalMs: 0, splitSni: false, strategy: "standard", name: "off" }),
]);

/**
 * Resolves user-selected Anti-DPI mode ("smart" | "auto" | "standard" | "strong" | "off") and optional
 * fragmentation strategy ("auto" | named profile) into a live FragmentConfig. Pure.
 */
export function resolveFragmentConfig(mode?: string | null, strategy?: string | null): FragmentConfig {
  if (mode === "off") return { ...DEFAULT_FRAGMENT, enabled: false, mode: "off", name: "off", pinned: true };
  if (strategy && strategy !== "auto") {
    const picked = FRAGMENT_PROFILES.find((p) => p.name === strategy);
    if (picked) return mode === "smart" ? { ...picked, pinned: true, smart: true } : { ...picked, pinned: true };
  }
  if (mode === "smart") return { ...DEFAULT_FRAGMENT, smart: true };
  if (mode === "strong") {
    const stealth = FRAGMENT_PROFILES.find((p) => p.name === "tlshello-stealth")!;
    return { ...stealth, pinned: true };
  }
  if (mode === "standard") return { ...DEFAULT_FRAGMENT, pinned: true };
  return { ...DEFAULT_FRAGMENT };
}

/** Converts a bandit arm's fragment variant name into an executable FragmentConfig. Pure. */
export function armToFragmentConfig(arm: Pick<ArmStats, "fragmentName">): FragmentConfig {
  const spec = BANDIT_FRAGMENTS[arm.fragmentName];
  if (spec) {
    return {
      enabled: true,
      mode: spec.mode,
      minLength: spec.minLength,
      maxLength: spec.maxLength,
      minIntervalMs: spec.minIntervalMs,
      maxIntervalMs: spec.maxIntervalMs,
      splitSni: spec.splitSni,
      strategy: spec.strategy,
      name: spec.name,
    };
  }
  return { ...DEFAULT_FRAGMENT };
}

export interface SmartDecision {
  arm: ArmStats;
  bestArm: ArmStats;
  explored: boolean;
  fragCfg: FragmentConfig;
  bestFragCfg: FragmentConfig;
}

let activeSmart: SmartDecision | null = null;

/**
 * Starts a fresh Smart Learning connection decision using Thompson Sampling / UCB1.
 * Exploration is allowed ONLY when `fresh !== false` and at most once (attempt 0);
 * attempt 1 immediately falls back to `bestArm`, followed by the existing FRAGMENT_PROFILES safety net.
 */
export function beginSmartConnect(opts: {
  fresh?: boolean;
  algorithm?: BanditAlgorithm;
  rng?: () => number;
  filterByRoute?: BanditRouteOrder | null;
} = {}): SmartDecision {
  const { arm, bestArm, explored } = pickSmartArm({
    explore: opts.fresh !== false,
    algorithm: opts.algorithm,
    rng: opts.rng,
    filterByRoute: opts.filterByRoute,
  });
  activeSmart = {
    arm,
    bestArm,
    explored,
    fragCfg: armToFragmentConfig(arm),
    bestFragCfg: armToFragmentConfig(bestArm),
  };
  return activeSmart;
}

/** Current Smart Learning arm decision for the ongoing/active connection, if any. */
export const currentSmartDecision = (): SmartDecision | null => activeSmart;

/** Clears the active Smart Learning decision (e.g. on mode switch or disconnect). */
export function clearSmartDecision(): void {
  activeSmart = null;
}

/** Benign decoy SNIs used for Fake-SNI DPI probes and comparisons. */
export const DECOY_SNIS: readonly string[] = Object.freeze([
  "www.google.com",
  "www.cloudflare.com",
  "dl.google.com",
  "www.gstatic.com",
  "cdn.jsdelivr.net",
]);

/**
 * Builds a syntactically valid TLS ClientHello record carrying `decoySni` (used by live DPI
 * diagnostics to compare decoy-SNI vs real-SNI handling and verify SNI-based filtering). Pure.
 */
export function buildFakeClientHello(decoySni = DECOY_SNIS[0]): Buffer {
  const nameBuf = Buffer.from(decoySni, "ascii");
  const entry = Buffer.alloc(3 + nameBuf.length);
  entry[0] = 0x00;
  entry.writeUInt16BE(nameBuf.length, 1);
  nameBuf.copy(entry, 3);
  const sniExt = Buffer.alloc(6 + entry.length);
  sniExt.writeUInt16BE(0x0000, 0);
  sniExt.writeUInt16BE(2 + entry.length, 2);
  sniExt.writeUInt16BE(entry.length, 4);
  entry.copy(sniExt, 6);
  // supported_versions extension (TLS 1.3 + TLS 1.2)
  const verExt = Buffer.from([0x00, 0x2b, 0x00, 0x05, 0x04, 0x03, 0x04, 0x03, 0x03]);
  const exts = Buffer.concat([sniExt, verExt]);
  const body = Buffer.concat([
    Buffer.from([0x03, 0x03]),
    randomBytes(32),
    Buffer.from([0x00]),
    Buffer.from([0x00, 0x06, 0x13, 0x01, 0x13, 0x02, 0x13, 0x03]),
    Buffer.from([0x01, 0x00]),
    Buffer.from([exts.length >> 8, exts.length & 0xff]),
    exts,
  ]);
  const hs = Buffer.alloc(4 + body.length);
  hs[0] = 0x01;
  hs[1] = (body.length >> 16) & 0xff;
  hs[2] = (body.length >> 8) & 0xff;
  hs[3] = body.length & 0xff;
  body.copy(hs, 4);
  const rec = Buffer.alloc(5 + hs.length);
  rec[0] = 0x16;
  rec[1] = 0x03;
  rec[2] = 0x01;
  rec.writeUInt16BE(hs.length, 3);
  hs.copy(rec, 5);
  return rec;
}

const MEMORY_TTL_MS = 5 * 60_000;
const MEMORY_MAX_HOSTS = 128;
const winningProfile = new Map<string, { cfg: FragmentConfig; at: number }>();

const profileKey = (c: FragmentConfig) => `${c.enabled}:${c.mode}:${c.minLength}:${c.maxLength}:${c.minIntervalMs}:${c.maxIntervalMs}:${c.splitSni}:${c.strategy ?? "standard"}`;

/**
 * Picks the Anti-DPI strategy for `attempt` (0, 1, 2, …) to `host` on the active operator:
 * - If Anti-DPI is disabled globally, always returns the disabled config.
 * - In Smart Learning mode (`base.smart && !base.pinned`):
 *   attempt 0 uses the bandit-selected arm (exploring ONLY on fresh connections),
 *   attempt 1 immediately falls back to the best known arm if attempt 0 explored,
 *   and subsequent attempts escalate through the FRAGMENT_PROFILES safety-net ladder.
 * - If the user pinned a mode or strategy, starts with `base` on attempt 0 and escalates on retries.
 * - Otherwise starts with the last winning strategy for `(operator, host)` from in-memory cache or
 *   persisted operator profile, then escalates through the remaining FRAGMENT_PROFILES on retries.
 */
export function fragmentForAttempt(
  host: string,
  attempt: number,
  now = Date.now(),
  opts?: { fresh?: boolean; rng?: () => number },
): FragmentConfig {
  const base = currentFragment();
  if (!fragmentOn(base)) return base;

  if (base.smart && !base.pinned) {
    // Only allow exploration when explicitly starting a fresh connect (beginSmartConnect or opts.fresh=true)
    const decision = activeSmart && opts?.fresh !== true
      ? activeSmart
      : beginSmartConnect({ fresh: opts?.fresh === true, rng: opts?.rng });
    const order: FragmentConfig[] = [decision.fragCfg];
    const seen = new Set<string>([profileKey(decision.fragCfg)]);
    if (decision.explored) {
      const bk = profileKey(decision.bestFragCfg);
      if (!seen.has(bk)) {
        seen.add(bk);
        order.push(decision.bestFragCfg);
      }
    }
    for (const p of FRAGMENT_PROFILES) {
      const pk = profileKey(p);
      if (!seen.has(pk)) {
        seen.add(pk);
        order.push(p);
      }
    }
    const idx = Math.max(0, Math.floor(attempt)) % order.length;
    return order[idx];
  }

  let preferred: FragmentConfig = base;
  if (!base.pinned) {
    const netKey = activeNetworkKey();
    const key = `${netKey}:${host.toLowerCase()}`;
    const cached = winningProfile.get(key);
    if (cached && now - cached.at < MEMORY_TTL_MS) {
      preferred = cached.cfg;
    } else {
      const learned = getLearnedFragment(host, undefined, now);
      if (learned) {
        preferred = normalizeFragment({
          ...learned,
          enabled: learned.mode !== "off",
          strategy:
            learned.name?.includes("sni-split") || learned.name?.includes("stealth") || learned.name?.includes("tcp-micro")
              ? "sni-ultra"
              : learned.name?.includes("ch-split")
                ? "ch-head"
                : "standard",
        });
      }
    }
  }

  const order: FragmentConfig[] = [preferred];
  const seen = new Set<string>([profileKey(preferred)]);
  for (const p of [base, ...FRAGMENT_PROFILES]) {
    const pk = profileKey(p);
    if (!seen.has(pk)) {
      seen.add(pk);
      order.push(p);
    }
  }
  const idx = Math.max(0, Math.floor(attempt)) % order.length;
  return order[idx];
}

function armIdForConfig(cfg: FragmentConfig): string | null {
  const name = cfg.name ?? (cfg.enabled ? cfg.mode : "off");
  if (!BANDIT_FRAGMENTS[name]) return null;
  if (activeSmart && activeSmart.arm.fragmentName === name) return activeSmart.arm.id;
  if (activeSmart && activeSmart.bestArm.fragmentName === name) return activeSmart.bestArm.id;
  const front = activeSmart?.arm.frontHost ?? "www.google.com";
  const route = activeSmart?.arm.routeOrder ?? "direct-relay-fronting";
  return makeArmId(name, front, route);
}

/** Records that `cfg` completed a TLS handshake to `host` on the active operator, updating both legacy memory and the bandit learner. */
export function noteFragmentSuccess(host: string, cfg: FragmentConfig, now = Date.now(), handshakeMs?: number): void {
  if (!host) return;
  const norm = normalizeFragment(cfg);
  const key = `${activeNetworkKey()}:${host.toLowerCase()}`;
  winningProfile.delete(key);
  winningProfile.set(key, { cfg: norm, at: now });
  if (winningProfile.size > MEMORY_MAX_HOSTS) {
    const oldest = winningProfile.keys().next().value;
    if (oldest !== undefined) winningProfile.delete(oldest);
  }
  recordLearnedFragment(
    host,
    {
      mode: norm.enabled ? norm.mode : "off",
      minLength: norm.minLength,
      maxLength: norm.maxLength,
      minIntervalMs: norm.minIntervalMs,
      maxIntervalMs: norm.maxIntervalMs,
      splitSni: norm.splitSni,
      name: norm.name,
    },
    now,
  );
  if (currentFragment().smart || activeSmart) {
    const armId = armIdForConfig(norm);
    if (armId) recordSmartArmOutcome(armId, { ok: true, handshakeMs }, now);
  }
}

/** Records a failed TLS handshake attempt for `cfg`, detecting fast TCP RST injection for bandit priors. */
export function noteFragmentFailure(
  host: string,
  cfg: FragmentConfig,
  opts: { error?: Error | string; handshakeMs?: number } = {},
  now = Date.now(),
): void {
  if (!host) return;
  if (!currentFragment().smart && !activeSmart) return;
  const norm = normalizeFragment(cfg);
  const armId = armIdForConfig(norm);
  if (!armId) return;
  const msg = opts.error instanceof Error ? opts.error.message : String(opts.error ?? "");
  const code = (opts.error as { code?: string } | undefined)?.code ?? "";
  const rstDetected =
    (/ECONNRESET|ERR_SSL|socket hang up|reset|alert/i.test(`${code} ${msg}`)) &&
    (opts.handshakeMs === undefined || opts.handshakeMs < 1500);
  recordSmartArmOutcome(armId, { ok: false, handshakeMs: opts.handshakeMs, rstDetected }, now);
}

/** Clears cached per-host Anti-DPI strategy memory (mainly for tests or network resets). */
export function resetFragmentMemory(): void {
  winningProfile.clear();
  activeSmart = null;
}

/** Inclusive integer in [min, max]. */
export type RandFn = (min: number, max: number) => number;
const defaultRand: RandFn = (min, max) => (min >= max ? min : randomInt(min, max + 1));

export interface SniRange {
  /** Start offset of the SNI hostname inside the TLS handshake payload (bytes after the 5-byte record header). */
  start: number;
  /** End offset (exclusive) of the SNI hostname inside the TLS handshake payload. */
  end: number;
  /** Extracted SNI hostname. */
  hostname: string;
}

/**
 * Finds the SNI (server_name) hostname byte range inside a TLS ClientHello record.
 * Returned offsets are relative to the TLS record payload (i.e. byte 5 of `record`).
 * Returns null if `record` is not a well-formed TLS ClientHello or has no SNI extension. Pure.
 */
export function findSniRange(record: Buffer): SniRange | null {
  if (record.length < 48) return null;
  if (record[0] !== 0x16 || record[1] !== 0x03 || record[2] > 0x04) return null;
  const recordLen = record.readUInt16BE(3);
  const recordEnd = 5 + recordLen;
  if (recordLen < 42 || recordEnd > record.length) return null;

  // Handshake header: type=0x01 (ClientHello), 24-bit length
  if (record[5] !== 0x01) return null;
  const hsLen = (record[6] << 16) | (record[7] << 8) | record[8];
  if (hsLen < 38 || 9 + hsLen > recordEnd) return null;
  const hsEnd = 9 + hsLen;

  // Skip legacy_version (2) + random (32)
  let p = 9 + 2 + 32;
  if (p + 1 > hsEnd) return null;

  // session_id
  const sessionIdLen = record[p];
  p += 1 + sessionIdLen;
  if (p + 2 > hsEnd) return null;

  // cipher_suites
  const cipherLen = record.readUInt16BE(p);
  p += 2 + cipherLen;
  if (p + 1 > hsEnd) return null;

  // compression_methods
  const compLen = record[p];
  p += 1 + compLen;
  if (p + 2 > hsEnd) return null;

  // extensions
  const extTotalLen = record.readUInt16BE(p);
  p += 2;
  const extEnd = Math.min(hsEnd, p + extTotalLen);

  while (p + 4 <= extEnd) {
    const extType = record.readUInt16BE(p);
    const extLen = record.readUInt16BE(p + 2);
    p += 4;
    if (p + extLen > extEnd) return null;

    if (extType === 0x0000) {
      // server_name extension: 2-byte list length, then entries (1-byte type, 2-byte len, bytes)
      if (extLen < 5) return null;
      const listLen = record.readUInt16BE(p);
      let ep = p + 2;
      const listEnd = Math.min(p + extLen, ep + listLen);
      while (ep + 3 <= listEnd) {
        const nameType = record[ep];
        const nameLen = record.readUInt16BE(ep + 1);
        ep += 3;
        if (ep + nameLen > listEnd) return null;
        if (nameType === 0x00 && nameLen > 0) {
          return {
            start: ep - 5,
            end: ep + nameLen - 5,
            hostname: record.toString("ascii", ep, ep + nameLen),
          };
        }
        ep += nameLen;
      }
      return null;
    }
    p += extLen;
  }
  return null;
}

/**
 * Computes sorted cut offsets inside `(0, payloadLen)` that fragment the header prefix and,
 * when `sni` is present and `cfg.splitSni` is enabled, guarantee a cut strictly inside the SNI
 * hostname while bounding the total fragment count to MAX_FRAGMENTS. Pure.
 */
function planCuts(payloadLen: number, sni: SniRange | null, cfg: FragmentConfig, rand: RandFn): number[] {
  if (payloadLen <= 1) return [];
  const cuts: number[] = [];
  const pushCut = (offset: number) => {
    if (offset > 0 && offset < payloadLen && (cuts.length === 0 || offset > cuts[cuts.length - 1])) {
      cuts.push(offset);
    }
  };

  const maxCuts = MAX_FRAGMENTS - 1;
  const strategy = cfg.strategy ?? "standard";

  // "ch-head": split immediately after byte 2 of the handshake header so DPI never sees the full header in record 0.
  if (strategy === "ch-head" && payloadLen > 4) {
    pushCut(2);
  }

  // "sni-ultra": slice the SNI hostname itself into 3+ micro-fragments (1-4 bytes each) plus header/tail cuts.
  if (strategy === "sni-ultra" && cfg.splitSni && sni && sni.end - sni.start >= 4) {
    if (sni.start > 4) pushCut(Math.min(sni.start - 1, rand(2, Math.min(20, sni.start - 1))));
    if (sni.start > 1) pushCut(sni.start);
    let sp = sni.start;
    while (cuts.length < maxCuts - 2 && sp + 2 < sni.end) {
      const step = rand(Math.max(1, cfg.minLength), Math.max(2, Math.min(cfg.maxLength, 5)));
      if (sp + step >= sni.end) break;
      sp += step;
      pushCut(sp);
    }
    if (sni.end < payloadLen) pushCut(sni.end);
    if (sni.end + cfg.maxLength < payloadLen && cuts.length < maxCuts) {
      pushCut(sni.end + rand(cfg.minLength, cfg.maxLength));
    }
    return cuts;
  }

  const sniCut = cfg.splitSni && sni && sni.end - sni.start >= 2 ? rand(sni.start + 1, sni.end - 1) : null;

  if (sniCut !== null) {
    // Reserve room for: a boundary just before SNI (if far away), the mid-SNI cut itself, and up to 2 cuts after SNI.
    const prefixBudget = Math.max(1, maxCuts - 4);
    let pos = cuts.length ? cuts[cuts.length - 1] : 0;
    while (cuts.length < prefixBudget && pos < sniCut) {
      const step = rand(cfg.minLength, cfg.maxLength);
      if (pos + step >= sniCut) break;
      pos += step;
      pushCut(pos);
    }
    // If SNI sits deep inside a large (e.g. post-quantum) ClientHello, place a cut shortly before SNI so the SNI chunk stays small.
    if (sni!.start - pos > cfg.maxLength && cuts.length < maxCuts - 2) {
      const preSni = Math.max(pos + 1, sni!.start - rand(1, Math.min(8, cfg.minLength)));
      if (preSni < sniCut) pushCut(preSni);
    }
    pushCut(sniCut);
    pos = sniCut;
    // Split the second half of SNI and immediate trailing bytes as well.
    let post = 0;
    while (post < 2 && cuts.length < maxCuts && pos < payloadLen) {
      const step = rand(cfg.minLength, cfg.maxLength);
      if (pos + step >= payloadLen) break;
      pos += step;
      pushCut(pos);
      post++;
    }
    return cuts;
  }

  let pos = cuts.length ? cuts[cuts.length - 1] : 0;
  while (cuts.length < maxCuts && pos < payloadLen) {
    const step = rand(cfg.minLength, cfg.maxLength);
    if (pos + step >= payloadLen) break;
    pos += step;
    pushCut(pos);
  }
  return cuts;
}

/**
 * Splits a TLS ClientHello plaintext record into multiple RFC-compliant TLS Handshake records.
 * Each emitted buffer is a standalone 5-byte TLS record header + payload slice. Any bytes after
 * the first TLS record are preserved intact as the final buffer. Non-ClientHello data is returned
 * unchanged as `[record]`. Pure.
 */
export function splitTlsClientHello(record: Buffer, cfg: FragmentConfig = DEFAULT_FRAGMENT, rand: RandFn = defaultRand): Buffer[] {
  if (!cfg.enabled || cfg.mode === "off") return [record];
  if (record.length < 10 || record[0] !== 0x16 || record[1] !== 0x03 || record[2] > 0x04) return [record];
  const recordLen = record.readUInt16BE(3);
  if (recordLen < 2 || 5 + recordLen > record.length) return [record];
  if (record[5] !== 0x01) return [record]; // only fragment ClientHello handshake records

  const vMajor = record[1];
  const vMinor = record[2];
  const payload = record.subarray(5, 5 + recordLen);
  const trailing = record.subarray(5 + recordLen);
  const sni = cfg.splitSni ? findSniRange(record) : null;
  const cuts = planCuts(payload.length, sni, cfg, rand);
  if (cuts.length === 0) return [record];

  const out: Buffer[] = [];
  let prev = 0;
  for (const cut of [...cuts, payload.length]) {
    const part = payload.subarray(prev, cut);
    const frame = Buffer.allocUnsafe(5 + part.length);
    frame[0] = 0x16;
    frame[1] = vMajor;
    frame[2] = vMinor;
    frame.writeUInt16BE(part.length, 3);
    part.copy(frame, 5);
    out.push(frame);
    prev = cut;
  }
  if (trailing.length > 0) out.push(trailing);
  return out;
}

/**
 * Splits a buffer into TCP chunks without modifying TLS record headers. When `buf` is a TLS
 * ClientHello and `cfg.splitSni` is enabled, places a chunk boundary inside the SNI hostname. Pure.
 */
export function splitTcpChunks(buf: Buffer, cfg: FragmentConfig = DEFAULT_FRAGMENT, rand: RandFn = defaultRand): Buffer[] {
  if (!cfg.enabled || cfg.mode === "off" || buf.length <= 1) return [buf];
  const sni = cfg.splitSni ? findSniRange(buf) : null;
  const adjustedSni = sni ? { start: sni.start + 5, end: sni.end + 5, hostname: sni.hostname } : null;
  const cuts = planCuts(buf.length, adjustedSni, cfg, rand);
  if (cuts.length === 0) return [buf];

  const out: Buffer[] = [];
  let prev = 0;
  for (const cut of [...cuts, buf.length]) {
    out.push(buf.subarray(prev, cut));
    prev = cut;
  }
  return out;
}

/**
 * Writes `parts` to `raw` one fragment at a time with TCP_NODELAY and jittered delays, waiting for
 * `raw` to finish TCP connect if needed. Returns a cancel function that stops any pending timer.
 */
function sendFragmented(
  raw: net.Socket,
  parts: Buffer[],
  cfg: FragmentConfig,
  rand: RandFn,
  done: (err?: Error | null) => void,
): () => void {
  let timer: NodeJS.Timeout | null = null;
  let cancelled = false;

  const cancel = () => {
    cancelled = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const sendAt = (index: number) => {
    if (cancelled || raw.destroyed) return;
    const part = parts[index];
    if (index === parts.length - 1) {
      raw.write(part, (err) => {
        if (!cancelled) done(err ?? null);
      });
      return;
    }
    const scheduleNext = () => {
      if (cancelled || raw.destroyed) return;
      const delay = rand(cfg.minIntervalMs, cfg.maxIntervalMs);
      timer = setTimeout(() => {
        timer = null;
        sendAt(index + 1);
      }, Math.max(0, delay));
      timer.unref?.();
    };
    if (raw.write(part)) scheduleNext();
    else raw.once("drain", scheduleNext);
  };

  const begin = () => {
    if (cancelled || raw.destroyed) return;
    try {
      raw.setNoDelay(true);
    } catch {
      /* ignore */
    }
    sendAt(0);
  };

  if (raw.connecting) raw.once("connect", begin);
  else begin();

  return cancel;
}

// ── Native loopback fragment bridge ──────────────────────────────────────────────────────────────────────────────
// Gives tls.connect() a real native net.Socket (avoiding Node's JSStreamSocket) while still
// intercepting and fragmenting the initial TLS ClientHello on the way to `raw`.

interface BridgeEntry {
  raw: net.Socket;
  client: net.Socket;
  cfg: FragmentConfig;
  rand: RandFn;
  paired: boolean;
}

let bridgeServer: net.Server | null = null;
let bridgePort = 0;
let bridgeStarting: Promise<number> | null = null;
const pendingByPort = new Map<number, BridgeEntry>();
const waitingSideByPort = new Map<number, { side: net.Socket; timer: NodeJS.Timeout }>();

function wireBridge(side: net.Socket, entry: BridgeEntry): void {
  entry.paired = true;
  const { raw, client, cfg, rand } = entry;
  if (raw.destroyed || client.destroyed || side.destroyed) {
    side.destroy();
    raw.destroy();
    return;
  }

  try {
    side.setNoDelay(true);
    raw.setNoDelay(true);
  } catch {
    /* ignore */
  }
  raw.once("connect", () => {
    try {
      raw.setNoDelay(true);
    } catch {
      /* ignore */
    }
  });

  let cancelFrag: (() => void) | null = null;
  const tearDown = (err?: Error) => {
    cancelFrag?.();
    cancelFrag = null;
    if (!side.destroyed) side.destroy();
    if (!raw.destroyed) raw.destroy();
    if (err && !client.destroyed) client.destroy(err);
  };

  raw.on("error", (err) => tearDown(err));
  raw.on("close", () => tearDown());
  side.on("error", () => tearDown());
  side.on("close", () => tearDown());

  // Server -> Client: direct native pipe immediately.
  raw.pipe(side);

  // Client -> Server: intercept only the first chunk (TLS ClientHello), fragment it, then native pipe.
  side.once("data", (first: Buffer) => {
    if (raw.destroyed || side.destroyed) return;
    side.pause();
    const parts = cfg.mode === "tlshello" ? splitTlsClientHello(first, cfg, rand) : splitTcpChunks(first, cfg, rand);
    if (parts.length <= 1) {
      raw.write(first);
      side.pipe(raw);
      side.resume();
      return;
    }
    cancelFrag = sendFragmented(raw, parts, cfg, rand, (err) => {
      cancelFrag = null;
      if (err || raw.destroyed || side.destroyed) {
        tearDown(err ?? undefined);
        return;
      }
      side.pipe(raw);
      side.resume();
    });
  });

  side.resume();
}

/** Starts (once) the unref'd 127.0.0.1 loopback bridge used by connectFragmentedTls(). */
export function ensureFragmentBridge(): Promise<number> {
  if (bridgePort) return Promise.resolve(bridgePort);
  if (bridgeStarting) return bridgeStarting;

  const srv = net.createServer((side) => {
    const addr = side.remoteAddress ?? "";
    if (addr !== "127.0.0.1" && addr !== "::ffff:127.0.0.1") {
      side.destroy();
      return;
    }
    const rport = side.remotePort;
    if (!rport) {
      side.destroy();
      return;
    }
    side.pause();
    const entry = pendingByPort.get(rport);
    if (entry) {
      pendingByPort.delete(rport);
      wireBridge(side, entry);
      return;
    }
    // Bridge accept raced ahead of localClient's "connect" event: hold briefly until localClient pairs.
    const timer = setTimeout(() => {
      waitingSideByPort.delete(rport);
      side.destroy();
    }, 2_000);
    timer.unref?.();
    side.once("close", () => {
      clearTimeout(timer);
      waitingSideByPort.delete(rport);
    });
    waitingSideByPort.set(rport, { side, timer });
  });

  bridgeStarting = new Promise<number>((resolve, reject) => {
    srv.once("error", (err) => {
      bridgeStarting = null;
      reject(err);
    });
    srv.listen(0, "127.0.0.1", () => {
      bridgeServer = srv;
      bridgePort = (srv.address() as net.AddressInfo).port;
      srv.unref(); // never keeps Node running on exit
      resolve(bridgePort);
    });
  });
  return bridgeStarting;
}

/** Closes the local fragment bridge (mainly for tests). */
export function closeFragmentBridge(): void {
  bridgePort = 0;
  bridgeStarting = null;
  for (const w of waitingSideByPort.values()) {
    clearTimeout(w.timer);
    w.side.destroy();
  }
  waitingSideByPort.clear();
  for (const e of pendingByPort.values()) {
    e.client.destroy();
    e.raw.destroy();
  }
  pendingByPort.clear();
  bridgeServer?.close();
  bridgeServer = null;
}

/**
 * Duplex wrapper over a raw `net.Socket` that fragments only the very first outgoing write
 * (the TLS ClientHello) and passes all subsequent reads/writes directly through.
 */
export class FragmentDuplex extends Duplex {
  readonly #raw: net.Socket;
  readonly #cfg: FragmentConfig;
  readonly #rand: RandFn;
  #fragmented = false;
  #cancelFrag: (() => void) | null = null;
  #pendingCb: ((err?: Error | null) => void) | null = null;

  constructor(raw: net.Socket, cfg: FragmentConfig = currentFragment(), rand: RandFn = defaultRand) {
    super();
    this.#raw = raw;
    this.#cfg = normalizeFragment(cfg);
    this.#rand = rand;

    try {
      raw.setNoDelay(true);
    } catch {
      /* socket may not be bound yet; set again on connect */
    }
    raw.once("connect", () => {
      try {
        raw.setNoDelay(true);
      } catch {
        /* ignore */
      }
    });

    raw.on("data", (chunk: Buffer) => {
      if (!this.destroyed && !this.push(chunk)) raw.pause();
    });
    raw.on("end", () => {
      if (!this.destroyed) this.push(null);
    });
    raw.on("error", (err: Error) => {
      this.#abortPending(err);
      if (!this.destroyed) this.destroy(err);
    });
    raw.on("close", () => {
      this.#abortPending(new Error("socket closed"));
      if (!this.destroyed) this.destroy();
    });
  }

  #abortPending(err: Error): void {
    this.#cancelFrag?.();
    this.#cancelFrag = null;
    const cb = this.#pendingCb;
    this.#pendingCb = null;
    if (cb) cb(err);
  }

  override _read(): void {
    if (!this.#raw.destroyed) this.#raw.resume();
  }

  override _write(chunk: Buffer | string, encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    if (this.destroyed || this.#raw.destroyed) {
      callback(new Error("socket closed"));
      return;
    }
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding);
    if (this.#fragmented || !fragmentOn(this.#cfg)) {
      this.#raw.write(buf, callback);
      return;
    }
    this.#fragmented = true;
    const parts = this.#cfg.mode === "tlshello" ? splitTlsClientHello(buf, this.#cfg, this.#rand) : splitTcpChunks(buf, this.#cfg, this.#rand);
    if (parts.length <= 1) {
      this.#raw.write(buf, callback);
      return;
    }

    this.#pendingCb = callback;
    this.#cancelFrag = sendFragmented(this.#raw, parts, this.#cfg, this.#rand, (err) => {
      this.#cancelFrag = null;
      const cb = this.#pendingCb;
      this.#pendingCb = null;
      cb?.(err ?? null);
    });
  }

  override _final(callback: (error?: Error | null) => void): void {
    if (this.#raw.destroyed) callback();
    else this.#raw.end(callback);
  }

  override _destroy(error: Error | null, callback: (error?: Error | null) => void): void {
    this.#cancelFrag?.();
    this.#cancelFrag = null;
    const cb = this.#pendingCb;
    this.#pendingCb = null;
    if (cb) cb(error ?? new Error("socket destroyed"));
    if (!this.#raw.destroyed) this.#raw.destroy(error ?? undefined);
    callback(error);
  }
}

/** Wraps `raw` in a FragmentDuplex when Anti-DPI is active; returns `raw` unchanged when off. */
export function fragmentSocket(raw: net.Socket, cfg: FragmentConfig = currentFragment()): Duplex {
  return fragmentOn(cfg) ? new FragmentDuplex(raw, cfg) : raw;
}

/**
 * Opens a TLS connection over `raw`, fragmenting the initial TLS ClientHello when Anti-DPI is
 * enabled. Uses the native 127.0.0.1 loopback bridge once started (so nested TLS-in-TLS avoids
 * Node's JSStreamSocket backpressure stalls), falling back to FragmentDuplex only if called
 * synchronously before ensureFragmentBridge() has bound.
 */
export function connectFragmentedTls(
  raw: net.Socket,
  opts: tls.ConnectionOptions,
  cfg: FragmentConfig = currentFragment(),
  rand: RandFn = defaultRand,
): tls.TLSSocket {
  const norm = normalizeFragment(cfg);
  if (!fragmentOn(norm)) return tls.connect({ ...opts, socket: raw });

  if (!bridgePort) {
    // Kick off the loopback bridge for subsequent connections; use FragmentDuplex for this sync call.
    void ensureFragmentBridge().catch(() => {});
    return tls.connect({ ...opts, socket: new FragmentDuplex(raw, norm, rand) });
  }

  const client = net.connect(bridgePort, "127.0.0.1");
  try {
    client.setNoDelay(true);
  } catch {
    /* ignore */
  }
  const entry: BridgeEntry = { raw, client, cfg: norm, rand, paired: false };

  let port = 0;
  client.once("connect", () => {
    try {
      client.setNoDelay(true);
    } catch {
      /* ignore */
    }
    port = client.localPort ?? 0;
    if (!port || raw.destroyed || client.destroyed) {
      client.destroy();
      raw.destroy();
      return;
    }
    const waiting = waitingSideByPort.get(port);
    if (waiting) {
      clearTimeout(waiting.timer);
      waitingSideByPort.delete(port);
      wireBridge(waiting.side, entry);
      return;
    }
    pendingByPort.set(port, entry);
  });

  client.once("close", () => {
    if (port) pendingByPort.delete(port);
    if (!entry.paired && !raw.destroyed) raw.destroy();
  });
  raw.once("error", (err) => {
    if (!entry.paired) {
      if (port) pendingByPort.delete(port);
      if (!client.destroyed) client.destroy(err);
    }
  });
  raw.once("close", () => {
    if (!entry.paired) {
      if (port) pendingByPort.delete(port);
      if (!client.destroyed) client.destroy();
    }
  });

  return tls.connect({ ...opts, socket: client });
}
