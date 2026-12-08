// Per-operator auto-learning profiles, Domain Fronting rotation, and speed/stability server scoring.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  activeNetworkKey,
  activeOperatorLabel,
  detectOperator,
  flushNetProfiles,
  getLearnedFragment,
  getLearnedFront,
  isManualOperator,
  operatorPrefersRelay,
  operatorSummary,
  recordDirectBlocked,
  recordDpiVerdict,
  recordLearnedFragment,
  recordLearnedFront,
  recordServerMetric,
  resetNetProfiles,
  resetOperatorProfile,
  scoreServerStats,
  serverQualityPercent,
  serverScoreOnOperator,
  setActiveNetwork,
  setManualOperator,
  setNetProfilePath,
} from "../dist/netprofile.js";
import { FRONT_HOSTS, activeFront, fronted, resetFront, rotateFront } from "../dist/relaymode.js";

const dir = mkdtempSync(path.join(os.tmpdir(), "ramanfox-netprofile-"));
const file = path.join(dir, "netprofiles.json");

try {
  // 1. Operator detection (English, Persian, ASN, Wi-Fi SSID)
  assert.deepEqual(detectOperator("Irancell 5G"), { key: "op:irancell", label: "Irancell (MTN)" });
  assert.deepEqual(detectOperator("Mobile data", "AS44244 MTN Irancell"), { key: "op:irancell", label: "Irancell (MTN)" });
  assert.deepEqual(detectOperator("ایرانسل"), { key: "op:irancell", label: "Irancell (MTN)" });
  assert.deepEqual(detectOperator("همراه اول"), { key: "op:mci", label: "Hamrah-e Aval (MCI)" });
  assert.deepEqual(detectOperator(null, "AS197207 Mobile Communication Company of Iran"), { key: "op:mci", label: "Hamrah-e Aval (MCI)" });
  assert.deepEqual(detectOperator("Rightel LTE"), { key: "op:rightel", label: "Rightel" });
  assert.deepEqual(detectOperator("Wi-Fi · Shatel"), { key: "op:shatel", label: "Shatel" });
  assert.deepEqual(detectOperator("مخابرات"), { key: "op:tci", label: "TCI (Mokhaberat)" });
  assert.deepEqual(detectOperator("Mobinnet-5G"), { key: "op:mobinnet", label: "Mobinnet" });
  assert.equal(detectOperator("Wi-Fi · MyHome").key, "net:wi-fi_myhome");
  assert.equal(detectOperator("Wi-Fi").key, "default");

  // 2. Per-operator isolated learning & disk persistence
  resetNetProfiles();
  setNetProfilePath(file);

  setActiveNetwork("Irancell");
  assert.equal(activeNetworkKey(), "op:irancell");
  assert.equal(activeOperatorLabel(), "Irancell (MTN)");
  recordLearnedFragment("p.m1.fastly-masque.net", { mode: "tlshello", minLength: 2, maxLength: 6, minIntervalMs: 6, maxIntervalMs: 18, splitSni: true, name: "tlshello-sni-split" });
  recordLearnedFront("dl.google.com");
  recordDirectBlocked(true);
  recordDpiVerdict("sni-dpi", "tlshello-sni-split");

  setActiveNetwork("همراه اول");
  assert.equal(activeNetworkKey(), "op:mci");
  assert.equal(getLearnedFragment("p.m1.fastly-masque.net"), null, "MCI profile is isolated from Irancell");
  assert.equal(operatorPrefersRelay(), false);
  recordLearnedFragment("p.m1.fastly-masque.net", { mode: "tcp", minLength: 10, maxLength: 30, minIntervalMs: 5, maxIntervalMs: 15, splitSni: true, name: "tcp" });

  // Flush and reload from disk to prove persistence
  flushNetProfiles();
  resetNetProfiles();
  setNetProfilePath(file);

  setActiveNetwork("Irancell");
  assert.equal(getLearnedFragment("p.m1.fastly-masque.net")?.name, "tlshello-sni-split", "Irancell learned strategy survived reload");
  assert.equal(getLearnedFront(), "dl.google.com", "Irancell fronting host survived reload");
  assert.equal(operatorPrefersRelay(), true, "Irancell relay preference survived reload");

  setActiveNetwork("همراه اول");
  assert.equal(getLearnedFragment("p.m1.fastly-masque.net")?.name, "tcp", "MCI learned strategy survived reload");

  // 3. Domain Fronting multi-front pool and rotation
  resetFront();
  setActiveNetwork("Shatel");
  assert.equal(activeFront(), FRONT_HOSTS[0]);
  const f1 = rotateFront(FRONT_HOSTS[0]);
  assert.equal(f1, FRONT_HOSTS[1]);
  assert.equal(activeFront(), FRONT_HOSTS[1], "rotated front is persisted on active operator");
  assert.equal(fronted("fonts.gstatic.com"), true, "expanded fronting domain list includes Google static/CDN hosts");
  assert.equal(fronted("storage.googleapis.com"), true);

  // 4. Composite speed + stability server scoring
  const fastStable = scoreServerStats({ emaMs: 180, jitterMs: 10, kbps: 2500, ok: 10, fail: 0, at: Date.now() });
  const fastFlaky = scoreServerStats({ emaMs: 170, jitterMs: 80, kbps: 100, ok: 5, fail: 5, at: Date.now() });
  const dead = scoreServerStats({ emaMs: 400, jitterMs: 0, kbps: 0, ok: 0, fail: 3, at: Date.now() });
  assert.ok(fastStable < fastFlaky, `fast+stable (${fastStable}) beats fast+flaky (${fastFlaky})`);
  assert.ok(fastFlaky < dead, `flaky (${fastFlaky}) beats dead (${dead})`);

  recordServerMetric("de1.fastly-masque.net:2499", { ok: true, ms: 200, kbps: 3000 });
  recordServerMetric("us1.fastly-masque.net:2499", { ok: true, ms: 210 });
  recordServerMetric("us1.fastly-masque.net:2499", { ok: false });
  assert.ok(serverScoreOnOperator("de1.fastly-masque.net:2499") < serverScoreOnOperator("us1.fastly-masque.net:2499"));

  // 5. Smart server quality percentage (1-100) for Locations UI
  const qFast = serverQualityPercent({ emaMs: 120, jitterMs: 8, kbps: 2000, ok: 10, fail: 0, at: Date.now() });
  const qSlow = serverQualityPercent({ emaMs: 550, jitterMs: 60, kbps: 100, ok: 5, fail: 5, at: Date.now() });
  const qDead = serverQualityPercent({ emaMs: 400, jitterMs: 0, kbps: 0, ok: 0, fail: 3, at: Date.now() });
  const qLive = serverQualityPercent(undefined, 180);
  assert.ok(qFast >= 85 && qFast <= 100, `fast server quality high: ${qFast}`);
  assert.ok(qFast > qSlow && qSlow > qDead, `quality order ${qFast} > ${qSlow} > ${qDead}`);
  assert.ok(qLive >= 80 && qLive <= 100, `live-only ms produces valid score: ${qLive}`);

  // 6. Manual operator override, operatorSummary(), and resetOperatorProfile()
  setManualOperator("shatel");
  assert.equal(isManualOperator(), true);
  assert.equal(activeNetworkKey(), "op:shatel");
  recordLearnedFragment("p.m1.fastly-masque.net", { mode: "tlshello", minLength: 1, maxLength: 7, minIntervalMs: 18, maxIntervalMs: 55, splitSni: true, name: "tlshello-stealth" });
  const sum = operatorSummary();
  assert.equal(sum.manual, true);
  assert.equal(sum.manualId, "shatel");
  assert.equal(sum.learnedStrategy, "tlshello-stealth");
  // Network changes do not override a manual operator selection
  setActiveNetwork("Irancell");
  assert.equal(activeNetworkKey(), "op:shatel");
  // Resetting active operator profile clears learned strategy
  resetOperatorProfile();
  assert.equal(operatorSummary().learnedStrategy, null);
  // Restoring auto returns to the latest detected operator (Irancell)
  setManualOperator("auto");
  assert.equal(isManualOperator(), false);
  assert.equal(activeNetworkKey(), "op:irancell");
} finally {
  resetNetProfiles();
  setNetProfilePath(null);
  rmSync(dir, { recursive: true, force: true });
}

console.log("ok - per-operator learning profiles, manual override/reset, Domain Fronting rotation, and smart server scoring");
