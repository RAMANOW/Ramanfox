// Mandatory tests for Raman Fox on-device Smart Learning (AI) Multi-Armed Bandit:
// 1. Deterministic arm selection (Thompson Sampling & UCB1 with fixed seed) and stats updates
// 2. Exploration guardrail (fresh-connect only, max 1 attempt before fallback to best arm + FRAGMENT_PROFILES safety net)
// 3. DPI prior initialization (SNI filter, Iran 10.10.34.x DNS poisoning, TCP RST injection, full direct block)
// 4. Legacy v2.2.0-anti-dpi.3 netprofiles.json migration, persistence across reload, and full reset
// 5. Simulated DPI profiles convergence benchmark: Smart Learning converges and is never worse than Auto mode

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  BANDIT_ARMS,
  applyDpiPriors,
  armQuality,
  banditSummary,
  bestArmOf,
  createBanditState,
  createRng,
  hashSsid,
  makeArmId,
  networkFingerprint,
  selectArm,
  ucbScore,
  updateArm,
} from "../dist/bandit.js";
import {
  DEFAULT_FRAGMENT,
  FRAGMENT_PROFILES,
  beginSmartConnect,
  clearSmartDecision,
  fragmentForAttempt,
  noteFragmentFailure,
  noteFragmentSuccess,
  resetFragmentMemory,
  resolveFragmentConfig,
  useFragment,
} from "../dist/fragment.js";
import {
  activeFingerprint,
  currentBanditState,
  flushNetProfiles,
  operatorSummary,
  recordDpiVerdict,
  recordSmartArmOutcome,
  resetNetProfiles,
  resetOperatorProfile,
  setActiveNetwork,
  setNetProfilePath,
} from "../dist/netprofile.js";

// ── 1. Privacy-preserving network fingerprints & deterministic arm selection/updates ────────────────────────────
{
  const fpHome = networkFingerprint("op:shatel", "Wi-Fi · MySecretHomeWifi", "AS31549 Shatel");
  const fpCafe = networkFingerprint("op:shatel", "Wi-Fi · CornerCafe", "AS31549 Shatel");
  const fpMobile = networkFingerprint("op:irancell", "Mobile data", "AS44244 MTN Irancell");
  assert.ok(!fpHome.includes("MySecretHomeWifi"), "raw SSID is never stored in fingerprint");
  assert.ok(fpHome.includes(hashSsid("MySecretHomeWifi")), "SSID is locally SHA-256 hashed");
  assert.ok(fpHome.includes("AS31549"), "ASN is captured in fingerprint");
  assert.notEqual(fpHome, fpCafe, "distinct Wi-Fi SSIDs on same ISP get separate fingerprints");
  assert.notEqual(fpHome, fpMobile);

  // Deterministic Thompson Sampling with fixed seed produces identical picks
  const s1 = createBanditState(fpMobile, undefined, 1_000_000);
  const s2 = createBanditState(fpMobile, undefined, 1_000_000);
  const r1 = createRng(42);
  const r2 = createRng(42);
  for (let i = 0; i < 10; i++) {
    const p1 = selectArm(s1, { algorithm: "thompson", explore: true, rng: r1 });
    const p2 = selectArm(s2, { algorithm: "thompson", explore: true, rng: r2 });
    assert.equal(p1.arm.id, p2.arm.id, `deterministic Thompson pick ${i}`);
  }

  // Arm statistics updates: tries, successes, avgHandshakeMs, errorRate, lastUsedAt
  const targetId = makeArmId("tlshello-stealth", "www.google.com", "direct-relay-fronting");
  updateArm(s1, targetId, { ok: true, handshakeMs: 200 }, 2_000_000);
  updateArm(s1, targetId, { ok: true, handshakeMs: 300 }, 2_001_000);
  updateArm(s1, targetId, { ok: false, handshakeMs: 900 }, 2_002_000);
  const st = s1.arms[targetId];
  assert.equal(st.tries, 3);
  assert.equal(st.successes, 2);
  assert.equal(st.errorRate, Number((1 / 3).toFixed(4)));
  assert.equal(st.avgHandshakeMs, Math.round(200 * 0.65 + 300 * 0.35));
  assert.equal(st.lastUsedAt, 2_002_000);
  assert.equal(s1.totalTries, 3);
  assert.equal(s1.totalSuccesses, 2);

  // UCB1 explores untried arms over tried arms when totalTries > 0
  const ucbPick = selectArm(s1, { algorithm: "ucb", explore: true });
  assert.ok(ucbScore(ucbPick.arm, s1.totalTries) >= ucbScore(st, s1.totalTries));

  // Exploit-only mode (explore: false) deterministically returns bestArm
  const exploit = selectArm(s1, { explore: false, rng: createRng(99) });
  assert.equal(exploit.explored, false);
  assert.equal(exploit.arm.id, exploit.bestArm.id);
}

// ── 2. Exploration guardrail (max 1 fresh exploration attempt -> best known arm -> FRAGMENT_PROFILES safety net) ─
{
  const dir = mkdtempSync(path.join(os.tmpdir(), "ramanfox-guardrail-"));
  setNetProfilePath(path.join(dir, "netprofiles.json"));
  try {
    resetNetProfiles();
    resetFragmentMemory();
    setActiveNetwork("Mobile data", "AS44244 MTN Irancell");
    useFragment(() => resolveFragmentConfig("smart", "auto"));

    // Train a clear best known arm: tlshello-ch-split
    const bestId = makeArmId("tlshello-ch-split", "www.gstatic.com", "direct-relay-fronting");
    for (let i = 0; i < 6; i++) recordSmartArmOutcome(bestId, { ok: true, handshakeMs: 110 });

    // Force a fresh connection where Thompson Sampling picks a different arm to explore
    let decision = null;
    for (let seed = 1; seed <= 50; seed++) {
      const d = beginSmartConnect({ fresh: true, rng: createRng(seed) });
      if (d.explored && d.arm.fragmentName !== "tlshello-ch-split") {
        decision = d;
        break;
      }
    }
    assert.ok(decision, "fresh connect can explore another arm");
    const a0 = fragmentForAttempt("p.m1.fastly-masque.net", 0);
    const a1 = fragmentForAttempt("p.m1.fastly-masque.net", 1);
    const a2 = fragmentForAttempt("p.m1.fastly-masque.net", 2);
    assert.equal(a0.name, decision.arm.fragmentName, "attempt 0 tries the 1 exploration arm");
    assert.equal(a1.name, "tlshello-ch-split", "attempt 1 immediately falls back to the best known arm");
    assert.notEqual(a2.name, a0.name);
    assert.notEqual(a2.name, a1.name, "attempt 2 continues onto the FRAGMENT_PROFILES safety-net ladder");

    // Non-fresh (mid-session) connect NEVER explores: attempt 0 is immediately best known arm
    const nonFresh = beginSmartConnect({ fresh: false, rng: createRng(7) });
    assert.equal(nonFresh.explored, false);
    assert.equal(fragmentForAttempt("p.m1.fastly-masque.net", 0).name, "tlshello-ch-split");

    // noteFragmentFailure with ECONNRESET records failure + RST prior boost
    const beforeTries = currentBanditState().totalTries;
    noteFragmentFailure("p.m1.fastly-masque.net", DEFAULT_FRAGMENT, { error: new Error("read ECONNRESET"), handshakeMs: 120 });
    assert.equal(currentBanditState().totalTries, beforeTries + 1);
    assert.ok(currentBanditState().filterHints?.includes("rst-dpi"), "fast ECONNRESET triggers rst-dpi prior");
  } finally {
    clearSmartDecision();
    useFragment(DEFAULT_FRAGMENT);
    resetFragmentMemory();
    resetNetProfiles();
    setNetProfilePath(null);
    rmSync(dir, { recursive: true, force: true });
  }
}

// ── 3. DPI prior initialization (SNI DPI, Iran 10.10.34.x DNS poisoning, RST injection, Blocked) ─────────────────
{
  const sniState = createBanditState("fp:sni");
  applyDpiPriors(sniState, ["sni-dpi"]);
  const stealthArm = sniState.arms[makeArmId("tlshello-stealth", "www.google.com", "direct-relay-fronting")];
  const plainArm = sniState.arms[makeArmId("tlshello", "www.google.com", "direct-relay-fronting")];
  assert.ok(armQuality(stealthArm) > armQuality(plainArm), "sni-dpi prior favors SNI/stealth over plain tlshello");

  // Idempotency: re-applying same hint doesn't double-boost alpha
  const alphaOnce = stealthArm.alpha;
  applyDpiPriors(sniState, ["sni-dpi"]);
  assert.equal(stealthArm.alpha, alphaOnce, "DPI priors are idempotent per hint");

  const dnsPoisonState = createBanditState("fp:dns");
  applyDpiPriors(dnsPoisonState, ["dns-poison", "rst-dpi"]);
  const stealthFront = dnsPoisonState.arms[makeArmId("tlshello-stealth", "dl.google.com", "direct-fronting-relay")];
  const basicDirect = dnsPoisonState.arms[makeArmId("tlshello", "www.google.com", "direct-relay-fronting")];
  assert.ok(armQuality(stealthFront) > armQuality(basicDirect), "dns-poison + rst-dpi priors boost stealth + fronting");

  const blockedState = createBanditState("fp:blocked");
  applyDpiPriors(blockedState, ["blocked"]);
  const relayArm = blockedState.arms[makeArmId("tlshello-stealth", "www.gstatic.com", "relay-fronting-direct")];
  assert.equal(bestArmOf(blockedState).routeOrder, "relay-fronting-direct");
  assert.ok(armQuality(relayArm) > armQuality(blockedState.arms[makeArmId("tlshello", "www.google.com", "direct-relay-fronting")]));
}

// ── 4. Legacy v2.2.0-anti-dpi.3 netprofiles.json migration, persistence, and reset ──────────────────────────────
{
  const dir = mkdtempSync(path.join(os.tmpdir(), "ramanfox-migrate-"));
  const file = path.join(dir, "netprofiles.json");
  try {
    // Write a legacy v2.2.0-anti-dpi.3 profile file with ONLY bestFragment, bestFront, preferRelay (no fingerprints)
    const now = Date.now();
    const legacyJson = {
      version: 1,
      profiles: {
        "op:irancell": {
          key: "op:irancell",
          label: "Irancell (MTN)",
          bestFragment: {
            mode: "tlshello",
            minLength: 1,
            maxLength: 7,
            minIntervalMs: 18,
            maxIntervalMs: 55,
            splitSni: true,
            name: "tlshello-stealth",
          },
          bestFront: "dl.google.com",
          preferRelay: false,
          updatedAt: now,
        },
      },
    };
    writeFileSync(file, JSON.stringify(legacyJson, null, 2));

    setNetProfilePath(file);
    resetNetProfiles();
    setActiveNetwork("Mobile data", "AS44244 MTN Irancell");

    // First access migrates legacy bestFragment + bestFront into a warm-seeded arm
    const b = currentBanditState();
    const seededId = makeArmId("tlshello-stealth", "dl.google.com", "direct-relay-fronting");
    assert.ok(b.arms[seededId], "legacy bestFragment + bestFront created matching composite arm");
    assert.ok(b.arms[seededId].alpha >= 3.0, `legacy arm seeded with warm prior (${b.arms[seededId].alpha})`);
    assert.equal(b.totalTries, 0, "legacy prior seeding does not fake empirical try count");

    // Record real outcomes + DPI verdict, flush to disk, reload from scratch, verify persistence
    recordSmartArmOutcome(seededId, { ok: true, handshakeMs: 165 });
    recordSmartArmOutcome(seededId, { ok: true, handshakeMs: 185 });
    recordDpiVerdict("sni-dpi", "tlshello-stealth", Date.now(), { dnsPoisoned: true });
    const fpBefore = activeFingerprint();
    flushNetProfiles();

    // Verify file remains version: 1 backwards-compatible JSON with legacy fields intact
    const saved = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(saved.version, 1);
    assert.equal(saved.profiles["op:irancell"].bestFragment.name, "tlshello-stealth");
    assert.equal(saved.profiles["op:irancell"].bestFront, "dl.google.com");
    assert.ok(saved.profiles["op:irancell"].fingerprints[fpBefore]);

    // Reload cleanly from disk
    resetNetProfiles();
    setActiveNetwork("Mobile data", "AS44244 MTN Irancell");
    const reloaded = operatorSummary();
    assert.equal(reloaded.learnedStrategy, "tlshello-stealth");
    assert.equal(reloaded.learnedFront, "dl.google.com");
    assert.equal(reloaded.tries, 2);
    assert.equal(reloaded.successRate, 100);
    assert.ok(reloaded.avgHandshakeMs >= 165 && reloaded.avgHandshakeMs <= 185);

    // Reset profile wipes both legacy fields and all bandit stats on disk
    resetOperatorProfile();
    const afterReset = operatorSummary();
    assert.equal(afterReset.tries, 0);
    assert.equal(afterReset.successRate, null);
    assert.equal(afterReset.learnedStrategy, null);
    assert.equal(afterReset.learnedFront, null);
    const savedAfterReset = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(savedAfterReset.profiles["op:irancell"], undefined);
  } finally {
    resetNetProfiles();
    setNetProfilePath(null);
    rmSync(dir, { recursive: true, force: true });
  }
}

// ── 5. Simulated DPI profiles convergence benchmark (Smart Learning vs Auto mode) ───────────────────────────────
{
  const profiles = [
    {
      name: "Iran 2026 Stateful Timing DPI (only stealth works reliably)",
      dpiHints: ["sni-dpi", "rst-dpi"],
      isOptimal: (arm) => arm.fragmentName === "tlshello-stealth" || arm.fragmentName === "tlshello-stealth-fast",
      evalArm: (arm, rng) => {
        if (arm.fragmentName === "tlshello-stealth") return { ok: rng() < 0.96, ms: 170, rst: false };
        if (arm.fragmentName === "tlshello-stealth-fast") return { ok: rng() < 0.92, ms: 135, rst: false };
        if (arm.fragmentName === "tlshello-sni-split") return { ok: rng() < 0.25, ms: 260, rst: true };
        return { ok: false, ms: 90, rst: true };
      },
    },
    {
      name: "ClientHello Header DPI (ch-split wins)",
      dpiHints: ["sni-dpi"],
      isOptimal: (arm) => arm.fragmentName === "tlshello-ch-split",
      evalArm: (arm, rng) => {
        if (arm.fragmentName === "tlshello-ch-split") return { ok: rng() < 0.95, ms: 120, rst: false };
        if (arm.fragmentName === "tlshello-micro") return { ok: rng() < 0.35, ms: 220, rst: false };
        return { ok: false, ms: 100, rst: true };
      },
    },
    {
      name: "Port-443 Whitelist + Iran 10.10.34.35 DNS Poisoning (Relay + gstatic Fronting wins)",
      dpiHints: ["blocked", "dns-poison"],
      isOptimal: (arm) => arm.routeOrder === "relay-fronting-direct" && arm.frontHost === "www.gstatic.com",
      evalArm: (arm, rng) => {
        if (arm.routeOrder === "relay-fronting-direct" && arm.frontHost === "www.gstatic.com") {
          return { ok: rng() < 0.95, ms: 210, rst: false };
        }
        if (arm.routeOrder === "relay-fronting-direct") return { ok: rng() < 0.55, ms: 420, rst: false };
        return { ok: false, ms: 300, rst: false };
      },
    },
    {
      name: "Clean Network (standard tlshello fastest)",
      dpiHints: ["clean"],
      isOptimal: (arm) => arm.fragmentName === "tlshello" && arm.routeOrder === "direct-relay-fronting",
      evalArm: (arm, rng) => {
        if (arm.fragmentName === "tlshello" && arm.routeOrder === "direct-relay-fronting") return { ok: rng() < 0.99, ms: 75, rst: false };
        return { ok: rng() < 0.95, ms: 280, rst: false };
      },
    },
  ];

  const TRIALS = 45;
  for (let pIdx = 0; pIdx < profiles.length; pIdx++) {
    const prof = profiles[pIdx];
    const smartRng = createRng(1000 + pIdx * 17);
    const envRngSmart = createRng(2000 + pIdx * 31);
    const envRngAuto = createRng(2000 + pIdx * 31);

    // Run Smart Learning (Thompson Sampling + 1-attempt exploration guardrail + safety-net fallback)
    const state = createBanditState(`sim:${pIdx}`);
    applyDpiPriors(state, prof.dpiHints);
    let smartFirstOk = 0;
    let smartLateOk = 0;

    for (let t = 0; t < TRIALS; t++) {
      const { arm, explored, bestArm } = selectArm(state, { algorithm: "thompson", explore: true, rng: smartRng });
      const res0 = prof.evalArm(arm, envRngSmart);
      updateArm(state, arm.id, { ok: res0.ok, handshakeMs: res0.ms, rstDetected: res0.rst });
      if (res0.ok) {
        smartFirstOk++;
        if (t >= TRIALS - 20) smartLateOk++;
      } else {
        // Guardrail: at most 1 exploration attempt -> immediately fall back to bestArm, then safety-net ladder
        const fallbackPool = explored ? [bestArm, ...Object.values(state.arms)] : Object.values(state.arms);
        for (const fb of fallbackPool) {
          if (fb.id === arm.id) continue;
          const rfb = prof.evalArm(fb, envRngSmart);
          updateArm(state, fb.id, { ok: rfb.ok, handshakeMs: rfb.ms, rstDetected: rfb.rst });
          if (rfb.ok) break;
        }
      }
    }

    // Run baseline Auto mode (simple "last winning fragment" memory, fixed www.google.com front & direct-relay-fronting)
    let autoLastArm = BANDIT_ARMS[0]; // default tlshello
    let autoFirstOk = 0;
    for (let t = 0; t < TRIALS; t++) {
      const res0 = prof.evalArm(autoLastArm, envRngAuto);
      if (res0.ok) {
        autoFirstOk++;
      } else {
        // Escalate through direct fragment profiles only (as Auto mode does before relay failover)
        for (const cand of BANDIT_ARMS) {
          if (cand.routeOrder !== "direct-relay-fronting") continue;
          const rc = prof.evalArm(cand, envRngAuto);
          if (rc.ok) {
            autoLastArm = cand;
            break;
          }
        }
      }
    }

    const best = bestArmOf(state);
    const sum = banditSummary(state);
    assert.ok(
      prof.isOptimal(best),
      `[${prof.name}] Smart Learning converged to optimal arm (got ${best.id}, rate=${sum.successRate}%, tries=${sum.tries})`,
    );
    assert.ok(
      smartLateOk >= 16,
      `[${prof.name}] Smart Learning steady-state first-attempt success >= 80% (got ${smartLateOk}/20)`,
    );
    assert.ok(
      smartFirstOk + 3 >= autoFirstOk,
      `[${prof.name}] Smart Learning (${smartFirstOk}/${TRIALS}) is not worse than Auto (${autoFirstOk}/${TRIALS})`,
    );
  }
}

console.log("ok - on-device Smart Learning (AI): deterministic Thompson/UCB, 1-try exploration guardrail, DPI priors, legacy migration/persistence, and DPI convergence benchmark");
