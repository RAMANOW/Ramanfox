// On-device statistical Multi-Armed Bandit learner for Raman Fox "Smart Learning (AI)" mode.
//
// 100% local & privacy-preserving: zero cloud calls, zero telemetry, zero data leaves the device.
// Maintains separate arm statistics per network fingerprint (operator + network/ASN + SHA-256-hashed SSID).
// Each arm is a composite tuple: (fragmentation strategy & parameter variant) x (Domain Fronting host) x (route order).
// Supports Thompson Sampling (Beta posterior with Marsaglia-Tsang Gamma sampling) and UCB1,
// deterministic seeded PRNG for tests, DPI-aware prior initialization (SNI DPI, Iran 10.10.34.x DNS poisoning,
// TCP RST injection, full direct block), legacy netprofiles.json seeding, and bounded exploration.

import { createHash } from "node:crypto";

export type BanditRouteOrder = "direct-relay-fronting" | "direct-fronting-relay" | "relay-fronting-direct";
export type DpiFilterKind = "clean" | "sni-dpi" | "dns-poison" | "rst-dpi" | "blocked";
export type BanditAlgorithm = "thompson" | "ucb";

export interface FragmentParamSpec {
  mode: "tlshello" | "tcp";
  minLength: number;
  maxLength: number;
  minIntervalMs: number;
  maxIntervalMs: number;
  splitSni: boolean;
  strategy: "standard" | "sni-ultra" | "ch-head" | "iran-2026";
  name: string;
  /** RFC 7685 OpenSSL ClientHello padding (see FragmentConfig.pad). */
  pad?: boolean;
}

export interface ArmSpec {
  id: string;
  fragmentName: string;
  fragmentParams: Readonly<FragmentParamSpec>;
  frontHost: string;
  routeOrder: BanditRouteOrder;
}

export interface ArmStats {
  id: string;
  fragmentName: string;
  frontHost: string;
  routeOrder: BanditRouteOrder;
  tries: number;
  successes: number;
  avgHandshakeMs: number;
  errorRate: number;
  lastUsedAt: number;
  /** Beta distribution alpha parameter (prior + weighted successes). */
  alpha: number;
  /** Beta distribution beta parameter (prior + weighted failures). */
  beta: number;
}

export interface BanditState {
  fingerprint: string;
  arms: Record<string, ArmStats>;
  totalTries: number;
  totalSuccesses: number;
  filterHints?: DpiFilterKind[];
  updatedAt: number;
}

export interface BanditSummary {
  fingerprint: string | null;
  bestArmId: string | null;
  bestStrategy: string | null;
  bestFront: string | null;
  bestRouteOrder: BanditRouteOrder | null;
  /** Percentage 0–100, or null when no real attempts have been recorded yet. */
  successRate: number | null;
  /** Total attempts recorded on this network fingerprint. */
  tries: number;
  /** Total successful attempts recorded on this network fingerprint. */
  successes: number;
  /** Average handshake duration (ms) of the best arm, or null. */
  avgHandshakeMs: number | null;
}

/** Parameterized fragmentation variants available to the bandit arms. */
export const BANDIT_FRAGMENTS: Readonly<Record<string, Readonly<FragmentParamSpec>>> = Object.freeze({
  tlshello: Object.freeze({
    mode: "tlshello", minLength: 10, maxLength: 40, minIntervalMs: 5, maxIntervalMs: 15,
    splitSni: true, strategy: "standard", name: "tlshello",
  }),
  "tlshello-micro": Object.freeze({
    mode: "tlshello", minLength: 4, maxLength: 14, minIntervalMs: 10, maxIntervalMs: 25,
    splitSni: true, strategy: "standard", name: "tlshello-micro",
  }),
  "tlshello-sni-split": Object.freeze({
    mode: "tlshello", minLength: 2, maxLength: 6, minIntervalMs: 6, maxIntervalMs: 18,
    splitSni: true, strategy: "sni-ultra", name: "tlshello-sni-split",
  }),
  "tlshello-ch-split": Object.freeze({
    mode: "tlshello", minLength: 2, maxLength: 12, minIntervalMs: 8, maxIntervalMs: 20,
    splitSni: true, strategy: "ch-head", name: "tlshello-ch-split",
  }),
  "tlshello-stealth": Object.freeze({
    mode: "tlshello", minLength: 1, maxLength: 7, minIntervalMs: 18, maxIntervalMs: 55,
    splitSni: true, strategy: "sni-ultra", name: "tlshello-stealth",
  }),
  "tlshello-stealth-fast": Object.freeze({
    mode: "tlshello", minLength: 2, maxLength: 8, minIntervalMs: 12, maxIntervalMs: 30,
    splitSni: true, strategy: "sni-ultra", name: "tlshello-stealth-fast",
  }),
  "tlshello-padded": Object.freeze({
    mode: "tlshello", minLength: 10, maxLength: 40, minIntervalMs: 5, maxIntervalMs: 15,
    splitSni: true, strategy: "standard", name: "tlshello-padded", pad: true,
  }),
  "tlshello-stealth-padded": Object.freeze({
    mode: "tlshello", minLength: 1, maxLength: 7, minIntervalMs: 18, maxIntervalMs: 55,
    splitSni: true, strategy: "sni-ultra", name: "tlshello-stealth-padded", pad: true,
  }),
  "tlshello-iran2026": Object.freeze({
    mode: "tlshello", minLength: 1, maxLength: 5, minIntervalMs: 12, maxIntervalMs: 42,
    splitSni: true, strategy: "iran-2026", name: "tlshello-iran2026", pad: true,
  }),
  tcp: Object.freeze({
    mode: "tcp", minLength: 10, maxLength: 30, minIntervalMs: 5, maxIntervalMs: 15,
    splitSni: true, strategy: "standard", name: "tcp",
  }),
  "tcp-micro": Object.freeze({
    mode: "tcp", minLength: 2, maxLength: 8, minIntervalMs: 8, maxIntervalMs: 18,
    splitSni: true, strategy: "sni-ultra", name: "tcp-micro",
  }),
});

export function makeArmId(fragmentName: string, frontHost: string, routeOrder: BanditRouteOrder): string {
  return `${fragmentName}|${frontHost}|${routeOrder}`;
}

function spec(fragmentName: string, frontHost: string, routeOrder: BanditRouteOrder): Readonly<ArmSpec> {
  const fragmentParams = BANDIT_FRAGMENTS[fragmentName] ?? BANDIT_FRAGMENTS.tlshello;
  return Object.freeze({
    id: makeArmId(fragmentParams.name, frontHost, routeOrder),
    fragmentName: fragmentParams.name,
    fragmentParams,
    frontHost,
    routeOrder,
  });
}

/**
 * Curated composite arm catalog spanning fragmentation strategies & parameter variants x fronting hosts x route orders.
 * Compact enough (16 arms) to converge rapidly within a handful of real connections on mobile networks.
 */
export const BANDIT_ARMS: readonly Readonly<ArmSpec>[] = Object.freeze([
  spec("tlshello", "www.google.com", "direct-relay-fronting"),
  spec("tlshello-micro", "www.google.com", "direct-relay-fronting"),
  spec("tlshello-sni-split", "www.google.com", "direct-relay-fronting"),
  spec("tlshello-ch-split", "www.gstatic.com", "direct-relay-fronting"),
  spec("tlshello-stealth", "www.google.com", "direct-relay-fronting"),
  spec("tlshello-stealth-fast", "www.gstatic.com", "direct-relay-fronting"),
  spec("tcp", "dl.google.com", "direct-relay-fronting"),
  spec("tcp-micro", "www.gstatic.com", "direct-relay-fronting"),
  spec("tlshello-sni-split", "www.gstatic.com", "direct-fronting-relay"),
  spec("tlshello-stealth", "dl.google.com", "direct-fronting-relay"),
  spec("tlshello-stealth", "www.gstatic.com", "relay-fronting-direct"),
  spec("tlshello", "fonts.googleapis.com", "relay-fronting-direct"),
  spec("tlshello-padded", "www.google.com", "direct-relay-fronting"),
  spec("tlshello-stealth-padded", "www.gstatic.com", "direct-fronting-relay"),
  spec("tlshello-iran2026", "www.gstatic.com", "direct-fronting-relay"),
  spec("tlshello-iran2026", "dl.google.com", "relay-fronting-direct"),
]);

/** Deterministic Mulberry32 PRNG in [0, 1) for reproducible unit tests. Pure. */
export function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Non-reversible local SHA-256 hash prefix for a Wi-Fi SSID (never stores raw SSID in fingerprint keys). Pure. */
export function hashSsid(ssid: string): string {
  return createHash("sha256").update(ssid.trim().toLowerCase()).digest("hex").slice(0, 10);
}

/**
 * Builds a stable, privacy-preserving local network fingerprint from:
 * operator key + network/ASN identifier + SHA-256-hashed SSID (when on Wi-Fi). Pure.
 */
export function networkFingerprint(operatorKey: string, netName?: string | null, ispOrAsn?: string | null): string {
  const op = (operatorKey || "default").trim();
  const net = (netName ?? "").trim();
  const isp = (ispOrAsn ?? "").trim();

  const parts: string[] = [op];

  // Include ASN if present (e.g. AS44244), otherwise a compact sanitized ISP tag when distinct from operator
  const asnMatch = `${isp} ${net}`.match(/\b(AS\d{2,8})\b/i);
  if (asnMatch) {
    parts.push(asnMatch[1].toUpperCase());
  } else if (isp) {
    const slug = isp.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 24);
    if (slug && !op.includes(slug)) parts.push(`isp:${slug}`);
  }

  // Transport & hashed SSID
  if (/^Wi-Fi\s*·\s*/i.test(net)) {
    const ssid = net.replace(/^Wi-Fi\s*·\s*/i, "").trim();
    if (ssid && !/^name hidden$/i.test(ssid)) parts.push(`wifi:${hashSsid(ssid)}`);
    else parts.push("wifi:hidden");
  } else if (/^Wi-Fi$/i.test(net)) {
    parts.push("wifi");
  } else if (/mobile|cellular/i.test(net)) {
    parts.push("mobile");
  } else if (/ethernet|wired/i.test(net)) {
    parts.push("wired");
  } else if (net && !/^online$/i.test(net)) {
    parts.push(`net:${hashSsid(net)}`);
  }

  return parts.join("|");
}

// ── Sampling & Scoring (Thompson Sampling + UCB1) ───────────────────────────────────────────────────────────────

function sampleNormal(rng: () => number): number {
  let u = 0;
  let v = 0;
  while (u <= 1e-12) u = rng();
  while (v <= 1e-12) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Marsaglia-Tsang Gamma(shape, 1) sampler with Ahrens-Dieter boost for shape < 1. */
function sampleGamma(shape: number, rng: () => number): number {
  const a = Math.max(0.05, shape);
  if (a < 1) {
    let u = 0;
    while (u <= 1e-12) u = rng();
    return sampleGamma(a + 1, rng) * Math.pow(u, 1 / a);
  }
  const d = a - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (let iter = 0; iter < 64; iter++) {
    let x: number;
    let v: number;
    do {
      x = sampleNormal(rng);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v;
    if (Math.log(Math.max(u, 1e-12)) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
  return a;
}

/** Draws a sample in [0, 1] from Beta(alpha, beta) using `rng`. Pure given `rng`. */
export function sampleBeta(alpha: number, beta: number, rng: () => number = Math.random): number {
  const x = sampleGamma(alpha, rng);
  const y = sampleGamma(beta, rng);
  if (x + y <= 0) return 0.5;
  return x / (x + y);
}

/** Posterior mean of an arm with small latency tie-breaker (fast handshakes preferred on equal success rate). Pure. */
export function armQuality(arm: ArmStats): number {
  const mean = arm.alpha / Math.max(1e-6, arm.alpha + arm.beta);
  const latencyPenalty = arm.avgHandshakeMs > 0 ? Math.min(0.08, (arm.avgHandshakeMs / 2500) * 0.08) : 0;
  return mean - latencyPenalty;
}

/** UCB1 score with latency adjustment for an arm. Pure. */
export function ucbScore(arm: ArmStats, totalTries: number): number {
  const mean = arm.alpha / Math.max(1e-6, arm.alpha + arm.beta);
  const latencyPenalty = arm.avgHandshakeMs > 0 ? Math.min(0.08, (arm.avgHandshakeMs / 2500) * 0.08) : 0;
  const n = Math.max(1, arm.tries);
  const t = Math.max(2, totalTries + 1);
  const bonus = Math.sqrt((1.5 * Math.log(t)) / n);
  return mean - latencyPenalty + bonus;
}

function makeFreshArm(s: Pick<ArmSpec, "id" | "fragmentName" | "frontHost" | "routeOrder">): ArmStats {
  return {
    id: s.id,
    fragmentName: s.fragmentName,
    frontHost: s.frontHost,
    routeOrder: s.routeOrder,
    tries: 0,
    successes: 0,
    avgHandshakeMs: 0,
    errorRate: 0,
    lastUsedAt: 0,
    alpha: 1,
    beta: 1,
  };
}

/** Ensures `armId` exists in `state.arms` (registering dynamic combinations if needed). */
export function ensureArm(state: BanditState, fragmentName: string, frontHost: string, routeOrder: BanditRouteOrder): ArmStats {
  const frag = BANDIT_FRAGMENTS[fragmentName] ? fragmentName : "tlshello";
  const front = frontHost || "www.google.com";
  const id = makeArmId(frag, front, routeOrder);
  let arm = state.arms[id];
  if (!arm) {
    arm = makeFreshArm({ id, fragmentName: frag, frontHost: front, routeOrder });
    state.arms[id] = arm;
  }
  return arm;
}

/**
 * Applies informative Beta priors based on detected filtering signatures:
 * - "sni-dpi": boosts SNI-splitting & stealth strategies
 * - "dns-poison": boosts stealth + Domain Fronting / Relay-first combinations (Iran 10.10.34.x DNS sinkhole)
 * - "rst-dpi": boosts wide timing jitter stealth & ClientHello header split against TCP RST injection
 * - "blocked": boosts Relay + Domain Fronting route orders
 * - "clean": boosts low-latency standard tlshello
 * Idempotent per filter hint so repeated probes never skew counts unboundedly.
 */
export function applyDpiPriors(state: BanditState, kinds: readonly DpiFilterKind[], now = Date.now()): void {
  state.filterHints ??= [];
  let changed = false;
  for (const kind of kinds) {
    if (state.filterHints.includes(kind)) continue;
    state.filterHints.push(kind);
    changed = true;
    for (const arm of Object.values(state.arms)) {
      if (kind === "sni-dpi") {
        if (arm.fragmentName === "tlshello-iran2026") {
          arm.alpha += 1.8;
        } else if (arm.fragmentName === "tlshello-sni-split" || arm.fragmentName === "tlshello-stealth" || arm.fragmentName === "tlshello-stealth-fast") {
          arm.alpha += 1.5;
        } else if (arm.fragmentName === "tlshello-stealth-padded") {
          arm.alpha += 1.2;
        } else if (arm.fragmentName === "tlshello-ch-split") {
          arm.alpha += 1.0;
        }
      } else if (kind === "rst-dpi") {
        if (arm.fragmentName === "tlshello-iran2026") arm.alpha += 2.2;
        else if (arm.fragmentName === "tlshello-stealth") arm.alpha += 2.0;
        else if (arm.fragmentName === "tlshello-stealth-padded") arm.alpha += 1.4;
        else if (arm.fragmentName === "tlshello-stealth-fast" || arm.fragmentName === "tlshello-ch-split" || arm.fragmentName === "tcp-micro") arm.alpha += 1.2;
        else if (arm.fragmentName === "tlshello") arm.beta += 1.0;
      } else if (kind === "dns-poison") {
        if (arm.routeOrder !== "direct-relay-fronting") arm.alpha += 1.2;
        if (arm.fragmentName === "tlshello-iran2026") arm.alpha += 1.5;
        else if (arm.fragmentName === "tlshello-stealth" || arm.fragmentName === "tlshello-sni-split") arm.alpha += 1.0;
      } else if (kind === "blocked") {
        if (arm.routeOrder === "relay-fronting-direct") arm.alpha += 2.5;
        else if (arm.routeOrder === "direct-fronting-relay") arm.alpha += 1.2;
        else arm.beta += 1.5;
      } else if (kind === "clean") {
        if (arm.fragmentName === "tlshello" && arm.routeOrder === "direct-relay-fronting") arm.alpha += 1.5;
      }
    }
  }
  if (changed) state.updatedAt = now;
}

/**
 * Creates a new BanditState for `fingerprint`, optionally seeded from legacy netprofiles.json data
 * (`bestFragment`, `bestFront`, `preferRelay`, `dpiVerdict`, `dnsPoisoned`). Pure.
 */
export function createBanditState(
  fingerprint: string,
  legacy?: {
    bestFragment?: string | null;
    bestFront?: string | null;
    preferRelay?: boolean;
    dpiVerdict?: string | null;
    dnsPoisoned?: boolean;
  },
  now = Date.now(),
): BanditState {
  const arms: Record<string, ArmStats> = {};
  for (const s of BANDIT_ARMS) arms[s.id] = makeFreshArm(s);
  const state: BanditState = {
    fingerprint,
    arms,
    totalTries: 0,
    totalSuccesses: 0,
    updatedAt: now,
  };

  // Seed from legacy bestFragment / bestFront / preferRelay so upgrades preserve learned behavior
  if (legacy && (legacy.bestFragment || legacy.bestFront || legacy.preferRelay)) {
    const frag = legacy.bestFragment && BANDIT_FRAGMENTS[legacy.bestFragment] ? legacy.bestFragment : "tlshello";
    const front = legacy.bestFront || "www.google.com";
    const route: BanditRouteOrder = legacy.preferRelay ? "relay-fronting-direct" : "direct-relay-fronting";
    const seeded = ensureArm(state, frag, front, route);
    seeded.alpha += 2.0; // warm prior without inflating real observed try counts
    seeded.lastUsedAt = now;
  }

  const hints: DpiFilterKind[] = [];
  if (legacy?.dpiVerdict === "sni-dpi") hints.push("sni-dpi");
  else if (legacy?.dpiVerdict === "blocked") hints.push("blocked");
  else if (legacy?.dpiVerdict === "clean") hints.push("clean");
  else if (legacy?.dpiVerdict === "rst-dpi") hints.push("rst-dpi");
  if (legacy?.dnsPoisoned) hints.push("dns-poison");
  if (hints.length) applyDpiPriors(state, hints, now);

  return state;
}

/** Returns the best known arm by posterior quality (preferring arms with empirical tries when available). Pure. */
export function bestArmOf(state: BanditState): ArmStats {
  const list = Object.values(state.arms);
  const tried = list.filter((a) => a.tries > 0);
  const pool = tried.length ? tried : list;
  let best = pool[0];
  let bestScore = armQuality(best);
  for (let i = 1; i < pool.length; i++) {
    const s = armQuality(pool[i]);
    if (s > bestScore || (s === bestScore && pool[i].tries > best.tries)) {
      best = pool[i];
      bestScore = s;
    }
  }
  return best;
}

/**
 * Selects an arm using Thompson Sampling (default) or UCB1.
 * When `explore` is false (non-fresh retries or after the 1-attempt exploration budget is spent),
 * deterministically returns the best known arm without exploration.
 */
export function selectArm(
  state: BanditState,
  opts: {
    algorithm?: BanditAlgorithm;
    explore?: boolean;
    rng?: () => number;
    filterByRoute?: BanditRouteOrder | null;
  } = {},
): { arm: ArmStats; explored: boolean; bestArm: ArmStats } {
  const all = Object.values(state.arms);
  const candidates = opts.filterByRoute ? all.filter((a) => a.routeOrder === opts.filterByRoute) : all;
  const pool = candidates.length ? candidates : all;

  // Best known arm within the eligible pool
  const tried = pool.filter((a) => a.tries > 0);
  const bestPool = tried.length ? tried : pool;
  let bestArm = bestPool[0];
  let bestQ = armQuality(bestArm);
  for (let i = 1; i < bestPool.length; i++) {
    const q = armQuality(bestPool[i]);
    if (q > bestQ || (q === bestQ && bestPool[i].tries > bestArm.tries)) {
      bestArm = bestPool[i];
      bestQ = q;
    }
  }

  if (opts.explore === false) {
    return { arm: bestArm, explored: false, bestArm };
  }

  const algo = opts.algorithm ?? "thompson";
  const rng = opts.rng ?? Math.random;

  // On cold start with an informative DPI or legacy migration prior (alpha > 1.5),
  // test the prior-recommended arm first before exploring random arms.
  if (algo === "thompson" && state.totalTries === 0 && bestArm.alpha > 1.5) {
    return { arm: bestArm, explored: false, bestArm };
  }

  // Satisficing exploration throttle: once a proven arm achieves >= 80% empirical success,
  // gate exploration with a decaying probability so extreme-value draws from many untried arms
  // never degrade real connection reliability, while cold-start or flaky networks explore immediately.
  if (algo === "thompson" && bestArm.tries >= 1 && bestArm.successes / bestArm.tries >= 0.8) {
    const exploreProb = Math.max(0.03, 0.25 / (1 + bestArm.tries));
    if (rng() >= exploreProb) {
      return { arm: bestArm, explored: false, bestArm };
    }
  }

  let chosen = pool[0];
  let topScore = -Infinity;
  for (const arm of pool) {
    let score: number;
    if (algo === "ucb") {
      score = ucbScore(arm, state.totalTries);
    } else {
      const sample = sampleBeta(arm.alpha, arm.beta, rng);
      const latencyPenalty = arm.avgHandshakeMs > 0 ? Math.min(0.06, (arm.avgHandshakeMs / 2500) * 0.06) : 0;
      score = sample - latencyPenalty;
    }
    if (score > topScore) {
      topScore = score;
      chosen = arm;
    }
  }
  return { arm: chosen, explored: chosen.id !== bestArm.id, bestArm };
}

/** Computes a normalized [0, 1] reward from a connection / network check outcome. Pure. */
export function computeReward(outcome: { ok: boolean; handshakeMs?: number; reward?: number }): number {
  if (typeof outcome.reward === "number" && Number.isFinite(outcome.reward)) {
    return Math.max(0, Math.min(1, outcome.reward));
  }
  if (!outcome.ok) return 0;
  const ms = outcome.handshakeMs ?? 350;
  const speedFactor = Math.max(0, Math.min(1, 1 - ms / 2500));
  return 0.65 + 0.35 * speedFactor;
}

/**
 * Updates an arm's statistics and Beta posterior from a real connection, post-connect check, or DPI probe outcome.
 * Applies gentle non-stationary discounting when an arm accumulates > 40 effective samples so the learner
 * adapts quickly when an operator updates its DPI rules.
 */
export function updateArm(
  state: BanditState,
  armId: string,
  outcome: { ok: boolean; handshakeMs?: number; reward?: number; rstDetected?: boolean; weight?: number },
  now = Date.now(),
): ArmStats {
  let arm = state.arms[armId];
  if (!arm) {
    const [frag = "tlshello", front = "www.google.com", route = "direct-relay-fronting"] = armId.split("|");
    const validRoute: BanditRouteOrder =
      route === "direct-fronting-relay" || route === "relay-fronting-direct" ? route : "direct-relay-fronting";
    arm = ensureArm(state, frag, front, validRoute);
  }

  const weight = Math.max(0.25, Math.min(2, outcome.weight ?? 1));
  const reward = computeReward(outcome);

  // Count full attempts (weight >= 0.9); fractional post-connect reinforcement updates posterior without double-counting tries
  if (weight >= 0.9) {
    arm.tries += 1;
    state.totalTries += 1;
    if (outcome.ok) {
      arm.successes += 1;
      state.totalSuccesses += 1;
    }
    arm.errorRate = arm.tries > 0 ? Number(((arm.tries - arm.successes) / arm.tries).toFixed(4)) : 0;
  }

  if (outcome.ok && typeof outcome.handshakeMs === "number" && outcome.handshakeMs > 0) {
    arm.avgHandshakeMs = arm.avgHandshakeMs > 0
      ? Math.round(arm.avgHandshakeMs * 0.65 + outcome.handshakeMs * 0.35)
      : Math.round(outcome.handshakeMs);
  }

  // Non-stationary discounting so sudden ISP DPI rule changes are learned rapidly
  if (arm.alpha + arm.beta > 40) {
    arm.alpha = Math.max(1, arm.alpha * 0.95);
    arm.beta = Math.max(1, arm.beta * 0.95);
  }
  arm.alpha = Number((arm.alpha + reward * weight).toFixed(4));
  arm.beta = Number((arm.beta + (1 - reward) * weight).toFixed(4));
  arm.lastUsedAt = now;
  state.updatedAt = now;

  if (outcome.rstDetected) {
    applyDpiPriors(state, ["rst-dpi"], now);
  }

  return arm;
}

/** Validates and hydrates a parsed BanditState from disk (keeping full backwards compatibility). Pure. */
export function normalizeBanditState(raw: unknown, fingerprint: string): BanditState | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Partial<BanditState>;
  const base = createBanditState(fingerprint);
  if (o.arms && typeof o.arms === "object") {
    for (const [id, v] of Object.entries(o.arms)) {
      if (!v || typeof v !== "object") continue;
      const a = v as Partial<ArmStats>;
      const tries = Number.isFinite(a.tries) && a.tries! >= 0 ? Math.floor(a.tries!) : 0;
      const successes = Number.isFinite(a.successes) && a.successes! >= 0 ? Math.min(tries, Math.floor(a.successes!)) : 0;
      const routeOrder: BanditRouteOrder =
        a.routeOrder === "direct-fronting-relay" || a.routeOrder === "relay-fronting-direct"
          ? a.routeOrder
          : "direct-relay-fronting";
      const fragmentName = typeof a.fragmentName === "string" && BANDIT_FRAGMENTS[a.fragmentName] ? a.fragmentName : "tlshello";
      const frontHost = typeof a.frontHost === "string" && a.frontHost ? a.frontHost : "www.google.com";
      base.arms[id] = {
        id,
        fragmentName,
        frontHost,
        routeOrder,
        tries,
        successes,
        avgHandshakeMs: Number.isFinite(a.avgHandshakeMs) && a.avgHandshakeMs! >= 0 ? Math.round(a.avgHandshakeMs!) : 0,
        errorRate: tries > 0 ? Number(((tries - successes) / tries).toFixed(4)) : 0,
        lastUsedAt: Number.isFinite(a.lastUsedAt) ? a.lastUsedAt! : 0,
        alpha: Number.isFinite(a.alpha) && a.alpha! > 0 ? a.alpha! : 1,
        beta: Number.isFinite(a.beta) && a.beta! > 0 ? a.beta! : 1,
      };
    }
  }
  base.totalTries = Number.isFinite(o.totalTries) && o.totalTries! >= 0
    ? Math.floor(o.totalTries!)
    : Object.values(base.arms).reduce((s, a) => s + a.tries, 0);
  base.totalSuccesses = Number.isFinite(o.totalSuccesses) && o.totalSuccesses! >= 0
    ? Math.min(base.totalTries, Math.floor(o.totalSuccesses!))
    : Object.values(base.arms).reduce((s, a) => s + a.successes, 0);
  if (Array.isArray(o.filterHints)) {
    base.filterHints = o.filterHints.filter(
      (h): h is DpiFilterKind => h === "clean" || h === "sni-dpi" || h === "dns-poison" || h === "rst-dpi" || h === "blocked",
    );
  }
  if (Number.isFinite(o.updatedAt)) base.updatedAt = o.updatedAt!;
  return base;
}

/** Builds a concise summary of the bandit learner for the Settings UI. Pure. */
export function banditSummary(state: BanditState | undefined): BanditSummary {
  if (!state) {
    return {
      fingerprint: null,
      bestArmId: null,
      bestStrategy: null,
      bestFront: null,
      bestRouteOrder: null,
      successRate: null,
      tries: 0,
      successes: 0,
      avgHandshakeMs: null,
    };
  }
  const best = bestArmOf(state);
  const hasReal = state.totalTries > 0;
  const bestHasTries = best.tries > 0;
  const successRate = bestHasTries
    ? Math.round((best.successes / best.tries) * 100)
    : hasReal
      ? Math.round((state.totalSuccesses / state.totalTries) * 100)
      : null;
  return {
    fingerprint: state.fingerprint,
    bestArmId: hasReal || best.alpha > 1.5 ? best.id : null,
    bestStrategy: hasReal || best.alpha > 1.5 ? best.fragmentName : null,
    bestFront: hasReal || best.alpha > 1.5 ? best.frontHost : null,
    bestRouteOrder: hasReal || best.alpha > 1.5 ? best.routeOrder : null,
    successRate,
    tries: state.totalTries,
    successes: state.totalSuccesses,
    avgHandshakeMs: best.avgHandshakeMs > 0 ? best.avgHandshakeMs : null,
  };
}
