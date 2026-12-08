// In-app live DPI testing, automatic post-connect network check, and sanitized shareable diagnostics.
import assert from "node:assert/strict";
import {
  checkDnsPoisoning,
  checkServices,
  formatDiagnosticReport,
  isPoisonedIranIp,
  lastDpiProbeReport,
  lastPostConnectReport,
  postConnectCheck,
  probeDpi,
  resetDiagnostics,
  sanitizeLogText,
} from "../dist/diagnostics.js";
import { resetFragmentMemory } from "../dist/fragment.js";
import { resetNetProfiles, setActiveNetwork, setNetProfilePath } from "../dist/netprofile.js";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = mkdtempSync(path.join(os.tmpdir(), "ramanfox-diag-"));
setNetProfilePath(path.join(dir, "netprofiles.json"));

try {
  resetDiagnostics();
  resetFragmentMemory();
  resetNetProfiles();
  setActiveNetwork("Irancell");

  // 1. Live DPI probe: SNI-DPI detected (direct fails, tlshello-sni-split wins)
  const sniDpiReport = await probeDpi(
    { host: "p.m1.fastly-masque.net", port: 2499 },
    {
      dialer: async (_target, cfg) => {
        if (!cfg.enabled || cfg.mode === "off") throw new Error("ECONNRESET");
        if (cfg.name === "tlshello-sni-split") return 110;
        if (cfg.name === "tlshello") return 220;
        throw new Error("timed out");
      },
      echLookup: async () => ({
        host: "p.m1.fastly-masque.net",
        configList: Buffer.from([1, 2]),
        base64: "AQI=",
        configs: [{ version: 0xfe0d, configId: 1, kemId: 0x0020, publicName: "ech.fastly.net", raw: Buffer.from([1]) }],
        at: Date.now(),
      }),
    },
  );
  assert.equal(sniDpiReport.verdict, "sni-dpi");
  assert.equal(sniDpiReport.recommended, "tlshello-sni-split");
  assert.equal(sniDpiReport.echAvailable, true);
  assert.equal(sniDpiReport.echPublicName, "ech.fastly.net");
  assert.equal(lastDpiProbeReport()?.verdict, "sni-dpi");

  // Clean network verdict
  const cleanReport = await probeDpi(
    { host: "clean.example.com", port: 443 },
    { dialer: async () => 50, echLookup: async () => null },
  );
  assert.equal(cleanReport.verdict, "clean");

  // Fully blocked verdict
  const blockedDpi = await probeDpi(
    { host: "blocked.example.com", port: 443 },
    { dialer: async () => { throw new Error("timed out"); }, echLookup: async () => null },
  );
  assert.equal(blockedDpi.verdict, "blocked");
  assert.equal(blockedDpi.recommended, "relay-fronting");

  // 2. Service reachability & speed check
  const svc = await checkServices(async (url) => {
    if (url.includes("github")) throw new Error("timeout");
    return "x".repeat(2048);
  });
  assert.equal(svc.ok, 3);
  assert.equal(svc.total, 4);
  assert.ok(svc.speedKbps > 0);

  // 3. Automatic post-connect check: OK, Leak, and Blocked verdicts
  const okFetch = async (url) => {
    if (url.includes("ipleak.net")) return JSON.stringify({ ip: "151.101.1.1", country_code: "DE", country_name: "Germany", as_number: 54113, isp_name: "Fastly" });
    if (url.includes("cloudflare.com/cdn-cgi/trace")) return "ip=151.101.1.1\nloc=DE\n";
    if (url.includes("bash.ws/id")) return "abc12345";
    if (url.includes("bash.ws/dnsleak")) return JSON.stringify([{ ip: "151.101.1.1", country: "de", type: "ip" }, { ip: "1.1.1.1", country: "de", type: "dns" }]);
    return "ok";
  };
  const okPost = await postConnectCheck({ fetch: okFetch, expectedCountry: "DE", routeLabel: "Germany", serverHost: "p.m1.fastly-masque.net" });
  assert.equal(okPost.status, "ok");
  assert.equal(okPost.needsSwitch, false);
  assert.match(okPost.summary, /Network OK.*4\/4 sites.*No IP\/DNS leak/);
  assert.equal(lastPostConnectReport()?.status, "ok");

  const leakFetch = async (url) => {
    if (url.includes("ipleak.net")) return JSON.stringify({ ip: "151.101.1.1", country_code: "DE" });
    if (url.includes("cloudflare.com/cdn-cgi/trace")) return "ip=151.101.1.1\nloc=DE\n";
    if (url.includes("bash.ws/id")) return "abc12345";
    if (url.includes("bash.ws/dnsleak")) return JSON.stringify([{ ip: "151.101.1.1", country: "de", type: "ip" }, { ip: "5.200.200.200", country: "ir", type: "dns" }]);
    return "ok";
  };
  const leakPost = await postConnectCheck({ fetch: leakFetch, expectedCountry: "DE", routeLabel: "Germany", serverHost: "p.m1.fastly-masque.net" });
  assert.equal(leakPost.status, "leak");
  assert.equal(leakPost.needsSwitch, true);
  assert.match(leakPost.summary, /Leak detected \(dns-iran\)/);

  const blockedPost = await postConnectCheck({
    fetch: async () => { throw new Error("ECONNRESET"); },
    expectedCountry: "DE",
    routeLabel: "Germany",
    serverHost: "p.m1.fastly-masque.net",
  });
  assert.equal(blockedPost.status, "blocked");
  assert.equal(blockedPost.needsSwitch, true);

  // 4. Privacy sanitization & shareable diagnostic report
  const dirty = 'Proxy-Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.secret.sig {"authKey":"my-secret","password":"pw1"} ?token=abc123';
  const clean = sanitizeLogText(dirty);
  assert.ok(!clean.includes("secret") && !clean.includes("my-secret") && !clean.includes("pw1") && !clean.includes("abc123"));
  const report = formatDiagnosticReport({
    version: "2.2.0",
    platform: "android",
    activeRoute: "Germany",
    relayOn: false,
    lines: ["12:00:00  connect: ok", dirty],
  });
  assert.match(report, /=== Raman Fox Diagnostics ===/);
  assert.match(report, /Irancell \(MTN\)/);
  assert.match(report, /Post-Connect Check:/);
  assert.match(report, /DNS poison:/);
  assert.ok(!report.includes("my-secret"));

  // 5. Iran DNS poisoning detector (10.10.34.34-36 / 10.10.34.0/24)
  assert.equal(isPoisonedIranIp("10.10.34.35"), true);
  assert.equal(isPoisonedIranIp("10.10.34.36"), true);
  assert.equal(isPoisonedIranIp("1.1.1.1"), false);
  const poisonedCheck = await checkDnsPoisoning(["twitter.com"], async () => ["10.10.34.35"]);
  assert.equal(poisonedCheck.poisoned, true);
  const cleanCheck = await checkDnsPoisoning(["twitter.com"], async () => ["104.244.42.1"]);
  assert.equal(cleanCheck.poisoned, false);
  const dpiWithPoison = await probeDpi(
    { host: "p.m1.fastly-masque.net", port: 2499 },
    {
      dialer: async (_t, cfg) => {
        if (cfg.name === "tlshello-stealth") return 95;
        throw new Error("reset");
      },
      echLookup: async () => null,
      dnsCheck: async () => ({ poisoned: true, ips: ["10.10.34.35"] }),
    },
  );
  assert.equal(dpiWithPoison.verdict, "sni-dpi");
  assert.equal(dpiWithPoison.recommended, "tlshello-stealth");
  assert.equal(dpiWithPoison.dnsPoisoned, true);
} finally {
  resetDiagnostics();
  resetFragmentMemory();
  resetNetProfiles();
  setNetProfilePath(null);
  rmSync(dir, { recursive: true, force: true });
}

console.log("ok - live DPI probe, Iran DNS poisoning detector, automatic post-connect network check, and sanitized diagnostic report");
