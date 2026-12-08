// Per-operator and per-network auto-learning profiles (Raman Fox).
//
// Different Iranian carriers and ISPs (Irancell/MTN, Hamrah-e Aval/MCI, Rightel, Shatel,
// Mokhaberat/TCI, Mobinnet, Asiatech, HiWEB, ParsOnline, Wi-Fi networks) apply different DPI
// rules, drop different Fastly IP ranges, and have very different latencies to each VPN exit.
// This module learns and persists the best Anti-DPI fragmentation strategy, best Domain Fronting
// host, direct-vs-relay preference, and real server speed/stability metrics separately per
// operator/network in ~/.config/foxhole-vpn/netprofiles.json (mode 0600).

import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  BANDIT_FRAGMENTS,
  applyDpiPriors,
  banditSummary,
  createBanditState,
  networkFingerprint,
  normalizeBanditState,
  selectArm,
  updateArm,
  type ArmStats,
  type BanditAlgorithm,
  type BanditRouteOrder,
  type BanditState,
  type DpiFilterKind,
} from "./bandit.js";
import { userHome } from "./profile.js";

export interface LearnedFragment {
  mode: "tlshello" | "tcp" | "off";
  minLength: number;
  maxLength: number;
  minIntervalMs: number;
  maxIntervalMs: number;
  splitSni: boolean;
  /** Optional preset name for diagnostics (e.g. "tlshello", "tlshello-micro", "tlshello-sni-split"). */
  name?: string;
}

export interface ServerStats {
  /** Exponential moving average handshake latency in ms. */
  emaMs: number;
  /** Exponential moving average latency jitter in ms. */
  jitterMs: number;
  /** Last measured sustained download throughput in KB/s (0 if not measured yet). */
  kbps: number;
  /** Consecutive or total successful connections/knocks. */
  ok: number;
  /** Total failed connections/knocks. */
  fail: number;
  /** Epoch ms of last update. */
  at: number;
}

export interface OperatorProfile {
  /** Normalized operator/network key (e.g. "op:irancell", "op:mci", "wifi:Home"). */
  key: string;
  /** Human-readable operator or network label. */
  label: string;
  /** Last winning Anti-DPI strategy on this operator (default fallback for any host). */
  bestFragment?: LearnedFragment;
  /** Per-hostname winning Anti-DPI strategies on this operator. */
  hostFragments?: Record<string, { cfg: LearnedFragment; at: number }>;
  /** Healthiest Google/CDN Domain Fronting host on this operator. */
  bestFront?: string;
  /** Learned when all direct Firefox VPN locations are blocked on this operator. */
  preferRelay?: boolean;
  /** Per-server real speed and stability measurements on this operator. */
  servers?: Record<string, ServerStats>;
  /** Summary of the last live DPI probe on this operator. */
  lastDpi?: { verdict: string; strategy: string; at: number; dnsPoisoned?: boolean; rstDetected?: boolean };
  /** On-device statistical bandit learner states keyed by network fingerprint (operator + network/ASN + hashed SSID). */
  fingerprints?: Record<string, BanditState>;
  /** Last updated timestamp (ms). */
  updatedAt: number;
}

interface ProfileStore {
  version: 1;
  profiles: Record<string, OperatorProfile>;
}

const MAX_PROFILES = 32;
const MAX_HOSTS_PER_PROFILE = 32;
const MAX_SERVERS_PER_PROFILE = 64;
const MAX_FINGERPRINTS_PER_PROFILE = 16;
const PROFILE_TTL_MS = 14 * 24 * 3600_000; // 14 days

const OPERATORS: readonly { id: string; label: string; pattern: RegExp }[] = [
  { id: "irancell", label: "Irancell (MTN)", pattern: /irancell|mtn\s*irancell|iran\s*cell|ایرانسل|AS44244/i },
  { id: "mci", label: "Hamrah-e Aval (MCI)", pattern: /hamrah|mci\b|mobile communication.*iran|همراه\s*اول|AS197207/i },
  { id: "rightel", label: "Rightel", pattern: /rightel|رایتل|AS57218/i },
  { id: "shatel", label: "Shatel", pattern: /shatel|شاتل|AS31549|AS48159/i },
  { id: "tci", label: "TCI (Mokhaberat)", pattern: /\btci\b|mokhaberat|telecommunication company of iran|مخابرات|AS58224|AS12880/i },
  { id: "mobinnet", label: "Mobinnet", pattern: /mobin\s*net|مبین\s*نت|AS50810/i },
  { id: "asiatech", label: "Asiatech", pattern: /asiatech|آسیاتک|AS43754/i },
  { id: "parsonline", label: "ParsOnline", pattern: /pars\s*online|پارس\s*آنلاین|AS16322/i },
  { id: "hiweb", label: "HiWEB", pattern: /hiweb|های\s*وب|AS25124/i },
  { id: "zitel", label: "Zitel", pattern: /zitel|زیتل|AS60976/i },
  { id: "respina", label: "Respina", pattern: /respina|رسپینا|AS42337/i },
  { id: "afranet", label: "Afranet", pattern: /afranet|افرانت|AS25184/i },
];

export const KNOWN_OPERATORS: readonly { id: string; label: string }[] = Object.freeze(
  OPERATORS.map(({ id, label }) => Object.freeze({ id, label })),
);

/**
 * Classifies a network name and/or ISP/ASN string into a stable operator/network key and display label.
 * Pure.
 */
export function detectOperator(netName?: string | null, ispOrAsn?: string | null): { key: string; label: string } {
  const combined = `${ispOrAsn ?? ""} ${netName ?? ""}`.trim();
  for (const op of OPERATORS) {
    if (op.pattern.test(combined)) return { key: `op:${op.id}`, label: op.label };
  }
  const cleanNet = (netName ?? "").trim();
  if (cleanNet && !/^(Wi-Fi|Wi-Fi · name hidden|Online)$/i.test(cleanNet)) {
    const slug = cleanNet.toLowerCase().replace(/[^a-z0-9\u0600-\u06ff._-]+/g, "_").slice(0, 64);
    if (slug) return { key: `net:${slug}`, label: cleanNet.slice(0, 80) };
  }
  const cleanIsp = (ispOrAsn ?? "").trim();
  if (cleanIsp) {
    const slug = cleanIsp.toLowerCase().replace(/[^a-z0-9._-]+/g, "_").slice(0, 48);
    if (slug) return { key: `isp:${slug}`, label: cleanIsp.slice(0, 80) };
  }
  return { key: "default", label: "Default" };
}

/** Computes a composite speed + stability score (lower is better, ms-equivalent) from ServerStats. Pure. */
export function scoreServerStats(s: ServerStats | undefined): number | null {
  if (!s || (s.ok === 0 && s.fail === 0)) return null;
  const total = s.ok + s.fail;
  const failRate = total > 0 ? s.fail / total : 0;
  // Base latency + jitter penalty + reliability penalty (each 10% failure adds ~60 ms; 100% failure => huge penalty)
  const failPenalty = s.ok === 0 ? 10_000 : Math.round(failRate * 600);
  const jitterPenalty = Math.round(Math.min(300, s.jitterMs * 0.5));
  // Real sustained speed bonus: up to -80 ms for fast (>2 MB/s) servers
  const speedBonus = s.kbps > 0 ? Math.min(80, Math.round(Math.log2(1 + s.kbps / 128) * 18)) : 0;
  return Math.max(1, Math.round(s.emaMs + jitterPenalty + failPenalty - speedBonus));
}

/**
 * Converts server latency, jitter, reliability, and measured throughput into a 1–100 smart server
 * quality score for display in the Locations list (higher is better). Pure.
 */
export function serverQualityPercent(s: ServerStats | undefined, liveMs?: number): number | null {
  const ms = s && s.ok > 0 ? s.emaMs : liveMs;
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return null;
  let score = Math.max(10, Math.min(100, Math.round(108 - ms * 0.1)));
  if (s) {
    const total = s.ok + s.fail;
    const failRate = total > 0 ? s.fail / total : 0;
    if (s.ok === 0 && s.fail > 0) return 5;
    score -= Math.min(15, Math.round(s.jitterMs * 0.1));
    score -= Math.round(failRate * 45);
    if (s.kbps > 0) score += Math.min(10, Math.round(Math.log2(1 + s.kbps / 128) * 3));
  }
  return Math.max(1, Math.min(100, Math.round(score)));
}

let customFile: string | null = null;
const profileFile = () => customFile ?? join(userHome(), ".config", "foxhole-vpn", "netprofiles.json");

/** Overrides the persistence path (tests only). Pass null to restore default. */
export function setNetProfilePath(path: string | null): void {
  customFile = path;
  loaded = false;
  store = { version: 1, profiles: {} };
}

let loaded = false;
let store: ProfileStore = { version: 1, profiles: {} };
let autoKey = "default";
let autoLabel = "Default";
let manualOpId: string | null = null;
let activeKey = "default";
let activeLabel = "Default";
let lastNetName: string | null = null;
let lastIspOrAsn: string | null = null;
let activeFp = "default";
let saveTimer: NodeJS.Timeout | null = null;

function refreshFingerprint(): void {
  activeFp = networkFingerprint(activeKey, lastNetName, lastIspOrAsn);
}

function ensureLoaded(): void {
  if (loaded) return;
  loaded = true;
  try {
    const raw = JSON.parse(readFileSync(profileFile(), "utf8")) as Partial<ProfileStore>;
    if (raw && raw.version === 1 && raw.profiles && typeof raw.profiles === "object") {
      const now = Date.now();
      const fresh: Record<string, OperatorProfile> = {};
      for (const [k, p] of Object.entries(raw.profiles)) {
        if (p && typeof p === "object" && typeof p.key === "string" && now - (p.updatedAt ?? 0) < PROFILE_TTL_MS) {
          if (p.fingerprints && typeof p.fingerprints === "object") {
            const normFps: Record<string, BanditState> = {};
            for (const [fp, b] of Object.entries(p.fingerprints)) {
              const nb = normalizeBanditState(b, fp);
              if (nb && now - nb.updatedAt < PROFILE_TTL_MS) normFps[fp] = nb;
            }
            p.fingerprints = Object.keys(normFps).length ? normFps : undefined;
          }
          fresh[k] = p;
        }
      }
      store = { version: 1, profiles: fresh };
    }
  } catch {
    store = { version: 1, profiles: {} };
  }
}

/** Persists profiles immediately (called on shutdown or tests). */
export function flushNetProfiles(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  ensureLoaded();
  // Prune to MAX_PROFILES most recently updated
  const entries = Object.entries(store.profiles).sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0)).slice(0, MAX_PROFILES);
  store.profiles = Object.fromEntries(entries);
  try {
    const file = profileFile();
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file, JSON.stringify(store, null, 2) + "\n", { mode: 0o600 });
    chmodSync(file, 0o600);
  } catch {
    /* non-fatal: in-memory profiles still work */
  }
}

function scheduleSave(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushNetProfiles();
  }, 500);
  saveTimer.unref?.();
}

function getOrCreate(key = activeKey, label = activeLabel): OperatorProfile {
  ensureLoaded();
  let p = store.profiles[key];
  if (!p) {
    p = { key, label, updatedAt: Date.now() };
    store.profiles[key] = p;
  }
  return p;
}

/** Gets or initializes (migrating legacy bestFragment/bestFront/lastDpi) the BanditState for the active fingerprint. */
export function currentBanditState(now = Date.now()): BanditState {
  const p = getOrCreate();
  p.fingerprints ??= {};
  let b = p.fingerprints[activeFp];
  if (!b) {
    b = createBanditState(
      activeFp,
      {
        bestFragment: p.bestFragment?.name ?? p.bestFragment?.mode ?? null,
        bestFront: p.bestFront ?? null,
        preferRelay: p.preferRelay === true,
        dpiVerdict: p.lastDpi?.verdict ?? null,
        dnsPoisoned: p.lastDpi?.dnsPoisoned === true,
      },
      now,
    );
    p.fingerprints[activeFp] = b;
    const keys = Object.keys(p.fingerprints);
    if (keys.length > MAX_FINGERPRINTS_PER_PROFILE) {
      keys.sort((x, y) => (p.fingerprints![x].updatedAt ?? 0) - (p.fingerprints![y].updatedAt ?? 0));
      for (const old of keys.slice(0, keys.length - MAX_FINGERPRINTS_PER_PROFILE)) delete p.fingerprints[old];
    }
  }
  return b;
}

/** Switches the active operator/network profile and refreshes the hashed-SSID network fingerprint. */
export function setActiveNetwork(netName?: string | null, ispOrAsn?: string | null): OperatorProfile {
  lastNetName = netName ?? null;
  lastIspOrAsn = ispOrAsn ?? null;
  const detected = detectOperator(netName, ispOrAsn);
  autoKey = detected.key;
  autoLabel = detected.label;
  if (!manualOpId) {
    activeKey = autoKey;
    activeLabel = autoLabel;
  }
  refreshFingerprint();
  return getOrCreate(activeKey, activeLabel);
}

/** Manually pins a known operator profile (e.g. "irancell", "mci"), or passes null/"auto" to restore auto-detection. */
export function setManualOperator(opId: string | null | undefined): OperatorProfile {
  if (!opId || opId === "auto") {
    manualOpId = null;
    activeKey = autoKey;
    activeLabel = autoLabel;
    refreshFingerprint();
    return getOrCreate(activeKey, activeLabel);
  }
  const found = OPERATORS.find((o) => o.id === opId);
  if (!found) return getOrCreate(activeKey, activeLabel);
  manualOpId = found.id;
  activeKey = `op:${found.id}`;
  activeLabel = found.label;
  refreshFingerprint();
  return getOrCreate(activeKey, activeLabel);
}

/** True when the user manually selected an operator instead of auto-detection. */
export const isManualOperator = (): boolean => manualOpId !== null;

/** Active normalized operator/network key (e.g. "op:irancell", "default"). */
export const activeNetworkKey = (): string => activeKey;

/** Active privacy-preserving network fingerprint (operator + network/ASN + hashed SSID). */
export const activeFingerprint = (): string => activeFp;

/** Active human-readable operator/network label. */
export const activeOperatorLabel = (): string => activeLabel;

/** Returns a read-only snapshot of the current operator profile (if any). */
export function currentOperatorProfile(): OperatorProfile {
  return getOrCreate(activeKey, activeLabel);
}

/** Selects a composite arm on the active network fingerprint using Thompson Sampling or UCB1. */
export function pickSmartArm(opts: {
  explore?: boolean;
  algorithm?: BanditAlgorithm;
  rng?: () => number;
  filterByRoute?: BanditRouteOrder | null;
} = {}): { arm: ArmStats; explored: boolean; bestArm: ArmStats } {
  return selectArm(currentBanditState(), opts);
}

/** Records a real connection / post-connect check / DPI outcome for `armId` and keeps legacy fields in sync. */
export function recordSmartArmOutcome(
  armId: string,
  outcome: { ok: boolean; handshakeMs?: number; reward?: number; rstDetected?: boolean; weight?: number },
  now = Date.now(),
): ArmStats {
  const b = currentBanditState(now);
  const arm = updateArm(b, armId, outcome, now);
  const p = getOrCreate();
  if (outcome.ok) {
    const spec = BANDIT_FRAGMENTS[arm.fragmentName];
    if (spec) {
      p.bestFragment = {
        mode: spec.mode,
        minLength: spec.minLength,
        maxLength: spec.maxLength,
        minIntervalMs: spec.minIntervalMs,
        maxIntervalMs: spec.maxIntervalMs,
        splitSni: spec.splitSni,
        name: spec.name,
      };
    }
    if (arm.frontHost) p.bestFront = arm.frontHost;
    if (arm.routeOrder === "relay-fronting-direct") p.preferRelay = true;
  }
  p.updatedAt = now;
  scheduleSave();
  return arm;
}

export interface OperatorSummary {
  key: string;
  label: string;
  fingerprint: string;
  manual: boolean;
  manualId: string | null;
  learnedStrategy: string | null;
  learnedFront: string | null;
  bestRouteOrder: BanditRouteOrder | null;
  preferRelay: boolean;
  successRate: number | null;
  tries: number;
  successes: number;
  avgHandshakeMs: number | null;
  updatedAt: number;
}

/** Concise snapshot of the active operator and on-device learner stats (for Settings UI). */
export function operatorSummary(): OperatorSummary {
  ensureLoaded();
  const p = store.profiles[activeKey];
  const b = p?.fingerprints?.[activeFp];
  const bs = banditSummary(b);
  return {
    key: activeKey,
    label: activeLabel,
    fingerprint: activeFp,
    manual: manualOpId !== null,
    manualId: manualOpId,
    learnedStrategy: bs.bestStrategy ?? (p?.bestFragment ? (p.bestFragment.name ?? p.bestFragment.mode) : null),
    learnedFront: bs.bestFront ?? p?.bestFront ?? null,
    bestRouteOrder: bs.bestRouteOrder,
    preferRelay: p?.preferRelay === true,
    successRate: bs.successRate,
    tries: bs.tries,
    successes: bs.successes,
    avgHandshakeMs: bs.avgHandshakeMs,
    updatedAt: p?.updatedAt ?? 0,
  };
}

/** Clears learned Anti-DPI, fronting, relay, bandit stats, and server metrics for `key` (default: active operator) and persists. */
export function resetOperatorProfile(key = activeKey): void {
  ensureLoaded();
  delete store.profiles[key];
  flushNetProfiles();
}

/** Records a winning Anti-DPI strategy for `host` on the active operator/network. */
export function recordLearnedFragment(host: string, cfg: LearnedFragment, now = Date.now()): void {
  const p = getOrCreate();
  p.bestFragment = { ...cfg };
  p.hostFragments ??= {};
  const h = host.toLowerCase();
  p.hostFragments[h] = { cfg: { ...cfg }, at: now };
  const keys = Object.keys(p.hostFragments);
  if (keys.length > MAX_HOSTS_PER_PROFILE) {
    keys.sort((a, b) => (p.hostFragments![a].at ?? 0) - (p.hostFragments![b].at ?? 0));
    for (const old of keys.slice(0, keys.length - MAX_HOSTS_PER_PROFILE)) delete p.hostFragments[old];
  }
  p.updatedAt = now;
  scheduleSave();
}

/** Returns the learned winning Anti-DPI strategy for `host` (or operator default) on the active network. */
export function getLearnedFragment(host: string, maxAgeMs = 7 * 24 * 3600_000, now = Date.now()): LearnedFragment | null {
  ensureLoaded();
  const p = store.profiles[activeKey];
  if (!p) return null;
  const specific = p.hostFragments?.[host.toLowerCase()];
  if (specific && now - specific.at < maxAgeMs) return specific.cfg;
  if (p.bestFragment && now - p.updatedAt < maxAgeMs) return p.bestFragment;
  return null;
}

/** Records the healthiest Domain Fronting host for the active operator. */
export function recordLearnedFront(frontHost: string, now = Date.now()): void {
  if (!frontHost) return;
  const p = getOrCreate();
  p.bestFront = frontHost;
  p.updatedAt = now;
  scheduleSave();
}

/** Returns the learned Domain Fronting host for the active operator, if any. */
export function getLearnedFront(): string | null {
  ensureLoaded();
  return store.profiles[activeKey]?.bestFront ?? null;
}

/** Records whether all direct Firefox VPN servers appeared blocked on the active operator. */
export function recordDirectBlocked(blocked: boolean, now = Date.now()): void {
  const p = getOrCreate();
  p.preferRelay = blocked;
  if (blocked) applyDpiPriors(currentBanditState(now), ["blocked"], now);
  p.updatedAt = now;
  scheduleSave();
}

/** Returns whether this operator previously required Relay/Fronting failover. */
export function operatorPrefersRelay(): boolean {
  ensureLoaded();
  return store.profiles[activeKey]?.preferRelay === true;
}

/** Records a live DPI diagnostic verdict on the active operator profile and seeds bandit filtering priors. */
export function recordDpiVerdict(
  verdict: string,
  strategy: string,
  now = Date.now(),
  opts?: { dnsPoisoned?: boolean; rstDetected?: boolean },
): void {
  const p = getOrCreate();
  p.lastDpi = {
    verdict,
    strategy,
    at: now,
    ...(opts?.dnsPoisoned ? { dnsPoisoned: true } : {}),
    ...(opts?.rstDetected ? { rstDetected: true } : {}),
  };
  const hints: DpiFilterKind[] = [];
  if (verdict === "sni-dpi") hints.push("sni-dpi");
  else if (verdict === "blocked") hints.push("blocked");
  else if (verdict === "clean") hints.push("clean");
  else if (verdict === "rst-dpi") hints.push("rst-dpi");
  if (opts?.dnsPoisoned) hints.push("dns-poison");
  if (opts?.rstDetected) hints.push("rst-dpi");
  if (hints.length) applyDpiPriors(currentBanditState(now), hints, now);
  p.updatedAt = now;
  scheduleSave();
}

/**
 * Updates real speed & stability stats for `serverId` (`hostname:port`) on the active operator.
 * Uses exponential moving average for RTT and jitter so recent network conditions dominate while
 * avoiding single-sample noise.
 */
export function recordServerMetric(serverId: string, sample: { ok: boolean; ms?: number; kbps?: number }, now = Date.now()): ServerStats {
  const p = getOrCreate();
  p.servers ??= {};
  const prev = p.servers[serverId];
  let next: ServerStats;
  if (!prev) {
    next = {
      emaMs: sample.ms ?? 400,
      jitterMs: 0,
      kbps: sample.kbps ?? 0,
      ok: sample.ok ? 1 : 0,
      fail: sample.ok ? 0 : 1,
      at: now,
    };
  } else {
    const ms = sample.ms ?? prev.emaMs;
    const diff = Math.abs(ms - prev.emaMs);
    next = {
      emaMs: sample.ok && sample.ms !== undefined ? Math.round(prev.emaMs * 0.65 + ms * 0.35) : prev.emaMs,
      jitterMs: sample.ok && sample.ms !== undefined ? Math.round(prev.jitterMs * 0.7 + diff * 0.3) : prev.jitterMs,
      kbps: sample.kbps !== undefined && sample.kbps > 0 ? Math.round(prev.kbps ? prev.kbps * 0.6 + sample.kbps * 0.4 : sample.kbps) : prev.kbps,
      ok: prev.ok + (sample.ok ? 1 : 0),
      fail: prev.fail + (sample.ok ? 0 : 1),
      at: now,
    };
  }
  p.servers[serverId] = next;
  const keys = Object.keys(p.servers);
  if (keys.length > MAX_SERVERS_PER_PROFILE) {
    keys.sort((a, b) => (p.servers![a].at ?? 0) - (p.servers![b].at ?? 0));
    for (const old of keys.slice(0, keys.length - MAX_SERVERS_PER_PROFILE)) delete p.servers[old];
  }
  p.updatedAt = now;
  scheduleSave();
  return next;
}

/** Returns stored speed & stability stats for `serverId` on the active operator, if any. */
export function getServerMetric(serverId: string): ServerStats | undefined {
  ensureLoaded();
  return store.profiles[activeKey]?.servers?.[serverId];
}

/** Returns the composite speed+stability score for `serverId` on the active operator (lower is better). */
export function serverScoreOnOperator(serverId: string): number | null {
  return scoreServerStats(getServerMetric(serverId));
}

/** Resets all in-memory state (for unit tests). */
export function resetNetProfiles(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  loaded = false;
  store = { version: 1, profiles: {} };
  autoKey = "default";
  autoLabel = "Default";
  manualOpId = null;
  activeKey = "default";
  activeLabel = "Default";
  lastNetName = null;
  lastIspOrAsn = null;
  activeFp = "default";
}
