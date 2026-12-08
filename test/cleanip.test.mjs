// Tests for the on-device Clean IP Scanner (cleanip.ts), Clean IP persistence & Smart AI profile export/import (netprofile.ts, share.ts).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { scanCleanIps, FASTLY_CANDIDATES, GOOGLE_CANDIDATES, CLOUDFLARE_CANDIDATES } from "../dist/cleanip.js";
import {
  setNetProfilePath,
  resetNetProfiles,
  setActiveNetwork,
  recordCleanIps,
  getCleanIps,
  cleanIpFor,
  CLEAN_IP_TTL_MS,
  recordLearnedFragment,
  recordLearnedFront,
  exportNetProfiles,
  sanitizeImportedProfiles,
  importNetProfiles,
  operatorSummary,
} from "../dist/netprofile.js";
import { exportProfilesLink, parseShared, sharedWhat, importPlan } from "../dist/share.js";
import { DEFAULTS } from "../dist/settings.js";

const dir = mkdtempSync(path.join(os.tmpdir(), "ramanfox-cleanip-"));
const file = path.join(dir, "netprofiles.json");

try {
  setNetProfilePath(file);
  resetNetProfiles();
  setActiveNetwork("Irancell 4G", "AS44244");

  assert.ok(FASTLY_CANDIDATES.length >= 6, "curated Fastly candidates present");
  assert.ok(GOOGLE_CANDIDATES.length >= 6, "curated Google candidates present");
  assert.ok(CLOUDFLARE_CANDIDATES.length >= 6, "curated Cloudflare candidates present");

  // 1. scanCleanIps picks fastest reachable IP per CDN and persists to active operator
  const latencies = new Map([
    ["151.101.1.91", { ok: true, ms: 180 }],
    ["151.101.65.91", { ok: true, ms: 72 }],
    ["142.250.185.195", { ok: false, ms: 2800 }],
    ["142.250.186.35", { ok: true, ms: 95 }],
    ["104.16.132.229", { ok: true, ms: 64 }],
    ["1.1.1.1", { ok: true, ms: 110 }],
  ]);
  const now = 1_750_000_000_000;
  const res = await scanCleanIps({
    candidates: {
      fastly: ["151.101.1.91", "151.101.65.91"],
      google: ["142.250.185.195", "142.250.186.35"],
      cloudflare: ["104.16.132.229", "1.1.1.1"],
    },
    probe: async (ip) => ({ ip, ...(latencies.get(ip) ?? { ok: false, ms: 2800 }) }),
    now,
  });

  assert.equal(res.tested, 6);
  assert.equal(res.succeeded, 5);
  assert.equal(res.fastly?.ip, "151.101.65.91");
  assert.equal(res.fastly?.ms, 72);
  assert.equal(res.google?.ip, "142.250.186.35");
  assert.equal(res.cloudflare?.ip, "104.16.132.229");
  assert.equal(cleanIpFor("fastly", now), "151.101.65.91");
  assert.equal(cleanIpFor("google", now), "142.250.186.35");
  assert.equal(cleanIpFor("cloudflare", now), "104.16.132.229");
  assert.equal(getCleanIps(now + CLEAN_IP_TTL_MS + 1), null, "expired clean IPs return null");

  // 2. recordCleanIps rejects malformed IPs
  recordCleanIps({ fastly: { ip: "not-an-ip", ms: 10 }, google: { ip: "142.250.187.195", ms: 55 } }, now + 1000);
  assert.equal(cleanIpFor("fastly", now + 1000), "151.101.65.91", "invalid IP ignored, previous kept");
  assert.equal(cleanIpFor("google", now + 1000), "142.250.187.195", "valid IP updated");

  // 3. Export / Import Smart AI profiles via foxhole://settings?d=… link
  recordLearnedFragment("vpn.mozilla.org", {
    mode: "tlshello",
    minLength: 1,
    maxLength: 7,
    minIntervalMs: 18,
    maxIntervalMs: 55,
    splitSni: true,
    name: "tlshello-stealth-padded",
  }, now + 2000);
  recordLearnedFront("www.gstatic.com", now + 2000);

  const exported = exportNetProfiles();
  assert.equal(exported.length, 1);
  assert.equal(exported[0].key, "op:irancell");
  assert.equal("hostFragments" in exported[0], false, "visited hostnames never exported");
  assert.equal("servers" in exported[0], false, "server history never exported");

  const link = exportProfilesLink(exported);
  assert.ok(link && link.startsWith("foxhole://settings?d="));

  const parsed = parseShared(link);
  assert.ok(parsed?.profiles && parsed.profiles.length === 1);
  assert.equal(parsed.profiles[0].key, "op:irancell");
  assert.equal(parsed.profiles[0].cleanIps?.cloudflare?.ip, "104.16.132.229");
  assert.deepEqual(sharedWhat(parsed, DEFAULTS), ["Smart profiles: 1 operator"]);
  assert.equal(importPlan(DEFAULTS, parsed).profiles?.length, 1);

  // Import into a clean device
  const file2 = path.join(dir, "netprofiles-device2.json");
  setNetProfilePath(file2);
  resetNetProfiles();
  setActiveNetwork("Irancell 4G", "AS44244");
  const updated = importNetProfiles(parsed.profiles, now + 5000);
  assert.equal(updated, 1);
  const sum = operatorSummary();
  assert.equal(sum.learnedStrategy, "tlshello-stealth-padded");
  assert.equal(sum.learnedFront, "www.gstatic.com");
  assert.equal(cleanIpFor("cloudflare", now + 5000), "104.16.132.229");

  // Re-importing with a different strategy does NOT overwrite this device's own learned strategy
  const tampered = sanitizeImportedProfiles([
    { key: "op:irancell", label: "Irancell", bestFragment: { mode: "tcp", minLength: 10, maxLength: 30, minIntervalMs: 5, maxIntervalMs: 15, splitSni: true, name: "tcp" } },
    { key: "bad key with spaces", label: "Nope" },
  ]);
  assert.equal(tampered.length, 1, "malformed operator keys rejected");
  assert.equal(importNetProfiles(tampered, now + 6000), 0, "local learned strategy preserved");
  assert.equal(operatorSummary().learnedStrategy, "tlshello-stealth-padded");

  console.log("ok - Clean IP Scanner, TTL/IPv4 validation, and Smart AI profile export/import");
} finally {
  setNetProfilePath(null);
  resetNetProfiles();
  rmSync(dir, { recursive: true, force: true });
}
