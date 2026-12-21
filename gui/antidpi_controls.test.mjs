// End-to-end test for Controller's Anti-DPI, Operator Profile, Failover, Stability, and Diagnostic controls.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const home = mkdtempSync(path.join(os.tmpdir(), "ramanfox-ctrl-"));
process.env.HOME = home;
process.env.FOXHOLE_NO_AUTO_CHECK = "1";

const { Controller } = await import("./controller.js");
const { currentFragment, resolveFragmentConfig, useFragment } = await import("./dist/fragment.js");
const { setNetProfilePath, resetNetProfiles, recordLearnedFragment } = await import("./dist/netprofile.js");
await import("./renderer/fa.js");
await import("./renderer/ckb.js");

setNetProfilePath(path.join(home, "netprofiles.json"));

try {
  let copied = "";
  const c = new Controller({ copy: (text) => (copied = text) });

  // Defaults
  const s0 = c.state();
  assert.equal(s0.settings.antiDpiMode, undefined);
  assert.equal(s0.settings.fragmentStrategy, undefined);
  assert.equal(s0.settings.autoFailover, undefined);
  assert.equal(s0.settings.killSwitch, undefined);
  assert.equal(s0.settings.autoReconnect, undefined);
  assert.equal(s0.settings.postConnectCheck, undefined);
  assert.ok(s0.operator && typeof s0.operator.label === "string");
  assert.deepEqual(s0.netCheck, { running: false, report: null });
  assert.deepEqual(s0.dpiTest, { running: false, report: null });

  // Anti-DPI mode & fragmentation strategy (including Smart Learning AI)
  useFragment(() => resolveFragmentConfig(c.state().settings.antiDpiMode, c.state().settings.fragmentStrategy));
  assert.equal(await c.setAntiDpiMode("smart"), true);
  assert.equal(c.state().settings.antiDpiMode, "smart");
  assert.equal(currentFragment().smart, true);
  assert.equal(await c.setAntiDpiMode("strong"), true);
  assert.equal(c.state().settings.antiDpiMode, "strong");
  assert.equal(currentFragment().name, "tlshello-stealth");

  assert.equal(await c.setFragmentStrategy("tlshello-ch-split"), true);
  assert.equal(c.state().settings.fragmentStrategy, "tlshello-ch-split");
  assert.equal(currentFragment().name, "tlshello-ch-split");

  assert.equal(await c.setAntiDpiMode("off"), true);
  assert.equal(currentFragment().enabled, false);
  assert.equal(await c.setAntiDpiMode("auto"), true);
  assert.equal(await c.setFragmentStrategy("auto"), true);
  assert.equal(c.state().settings.antiDpiMode, undefined);
  assert.equal(c.state().settings.fragmentStrategy, undefined);

  // Operator profile manual override + reset (clears bandit stats too)
  assert.equal(await c.setOperator("irancell"), true);
  assert.equal(c.state().settings.operatorOverride, "irancell");
  assert.equal(c.state().operator.manual, true);
  assert.equal(c.state().operator.key, "op:irancell");
  recordLearnedFragment("p.m1.fastly-masque.net", { mode: "tlshello", minLength: 2, maxLength: 6, minIntervalMs: 6, maxIntervalMs: 18, splitSni: true, name: "tlshello-sni-split" });
  assert.equal(c.state().operator.learnedStrategy, "tlshello-sni-split");
  assert.equal(c.resetOperatorProfile(), true);
  assert.equal(c.state().operator.learnedStrategy, null);
  assert.equal(c.state().operator.tries, 0);
  assert.equal(c.state().operator.successRate, null);
  assert.equal(await c.setOperator("auto"), true);
  assert.equal(c.state().operator.manual, false);

  // Auto-failover, Route Order, Kill Switch, Auto-Reconnect, Post-Connect Check
  assert.equal(await c.setAutoFailover(false), true);
  assert.equal(c.state().settings.autoFailover, false);
  assert.equal(await c.setFailoverOrder("relay-fronting-direct"), true);
  assert.equal(c.state().settings.failoverOrder, "relay-fronting-direct");
  assert.equal(await c.setKillSwitch(false), true);
  assert.equal(c.state().settings.killSwitch, false);
  assert.equal(await c.setAutoReconnect(false), true);
  assert.equal(c.state().settings.autoReconnect, false);
  assert.equal(await c.setPostConnectCheck(false), true);
  assert.equal(c.state().settings.postConnectCheck, false);

  // Shareable sanitized diagnostics copy
  assert.equal(c.copyDiagnostics(), true);
  assert.match(copied, /=== Raman Fox Diagnostics ===/);

  // v2.3.0 controls: padded strategies, watchdog, auto-account-switch, start-on-boot, Worker script, profile export/import
  assert.equal(await c.setFragmentStrategy("tlshello-padded"), true);
  assert.equal(c.state().settings.fragmentStrategy, "tlshello-padded");
  assert.equal(await c.setFragmentStrategy("tlshello-stealth-padded"), true);
  assert.equal(c.state().settings.fragmentStrategy, "tlshello-stealth-padded");

  assert.equal(await c.setTunnelWatchdog(false), true);
  assert.equal(c.state().settings.tunnelWatchdog, false);
  assert.equal(await c.setTunnelWatchdog(true), true);
  assert.equal(c.state().settings.tunnelWatchdog, undefined);

  assert.equal(await c.setAutoAccountSwitch(false), true);
  assert.equal(c.state().settings.autoAccountSwitch, false);
  assert.equal(await c.setAutoAccountSwitch(true), true);
  assert.equal(c.state().settings.autoAccountSwitch, undefined);

  assert.equal(await c.setStartOnBoot(true), true);
  assert.equal(c.state().settings.startOnBoot, true);
  assert.equal(await c.setStartOnBoot(false), true);
  assert.equal(c.state().settings.startOnBoot, undefined);

  const wres = c.copyWorkerScript("TEST_WORKER_KEY_12345");
  assert.equal(wres.copied, true);
  assert.match(copied, /TEST_WORKER_KEY_12345/);

  recordLearnedFragment("vpn.mozilla.org", { mode: "tlshello", minLength: 4, maxLength: 14, minIntervalMs: 5, maxIntervalMs: 15, splitSni: true, name: "tlshello-padded" });
  const expLink = c.exportOperatorProfiles();
  assert.ok(expLink && expLink.startsWith("foxhole://settings?d="), "exports Smart AI profiles link");
  assert.equal(await c.importOperatorProfiles(expLink), 0, "re-importing own profiles is a safe no-op");

  // v2.4.0 Hiddify-style controls: theme, region preset, custom TLS fragment, live speed bar, auto-clean-ip, clearLogs
  assert.equal(await c.setTheme("amoled"), true);
  assert.equal(c.state().settings.theme, "amoled");
  assert.equal(await c.setTheme("ocean"), true);
  assert.equal(c.state().settings.theme, "ocean");
  assert.equal(await c.setTheme("classic"), true);
  assert.equal(c.state().settings.theme, undefined);

  assert.equal(await c.setShowSpeedBar(false), true);
  assert.equal(c.state().settings.showSpeedBar, false);
  assert.equal(await c.setShowSpeedBar(true), true);
  assert.equal(c.state().settings.showSpeedBar, undefined);

  assert.equal(await c.setAutoCleanIp(true), true);
  assert.equal(c.state().settings.autoCleanIp, true);
  assert.equal(await c.setAutoCleanIp(false), true);
  assert.equal(c.state().settings.autoCleanIp, undefined);

  assert.equal(await c.setCustomFragment("8-24", "4-12"), true);
  assert.equal(c.state().settings.customFragLength, "8-24");
  assert.equal(c.state().settings.customFragInterval, "4-12");
  assert.equal(await c.setCustomFragment("bad", ""), false, "invalid fragment range rejected");
  assert.equal(await c.setCustomFragment("", ""), true);
  assert.equal(c.state().settings.customFragLength, undefined);

  assert.equal(await c.applyRegionPreset("ir"), true);
  assert.equal(c.state().settings.regionPreset, "ir");
  assert.equal(c.state().settings.antiDpiMode, "smart");
  assert.equal(await c.applyRegionPreset("cn"), true);
  assert.equal(c.state().settings.fragmentStrategy, "tlshello-stealth-padded");
  assert.equal(c.clearLogs(), true);

  // Task 1: enabling share auto-generates strong credentials; clearing creds while shared is refused; regenerate & copy work
  assert.equal(await c.setShare(true), true);
  assert.ok(c.state().settings.username.startsWith("rf-"), "share=true auto-generates username");
  assert.ok(c.state().settings.password.length >= 20, "share=true auto-generates password");
  const firstPass = c.state().settings.password;
  assert.equal(await c.setLogin("", ""), undefined, "cannot clear credentials while sharing is enabled");
  assert.equal(await c.regenerateProxyLogin(), true);
  assert.notEqual(c.state().settings.password, firstPass, "regenerate produces new password");
  assert.equal(c.copyProxyLogin(), true);
  assert.equal(await c.setShare(false), true);

  // Task 2: Shadowsocks ss:// import, mode switching, password masked in state(), clear resets to mozilla
  assert.equal(await c.setOutboundMode("shadowsocks"), false, "cannot select shadowsocks without server");
  const ssLink = `ss://${Buffer.from("aes-256-gcm:super-secret-pass").toString("base64")}@ss.example.com:8388#MySS`;
  assert.equal(await c.importShadowsocks(ssLink), true);
  assert.equal(c.state().settings.shadowsocks.host, "ss.example.com");
  assert.equal("password" in c.state().settings.shadowsocks, false, "Shadowsocks password never exposed in state()");
  assert.equal(await c.setOutboundMode("chain"), true);
  assert.equal(c.state().settings.outboundMode, "chain");
  assert.equal(await c.clearShadowsocks(), true);
  assert.equal(c.state().settings.shadowsocks, null);
  assert.equal(c.state().settings.outboundMode, undefined);

  // Task 3: speedTest never runs when disconnected; clearSpeedHistory works
  assert.equal(await c.runSpeedTest(), null, "speed test refuses to run outside the tunnel when disconnected");
  assert.equal(c.clearSpeedHistory(), true);

  // Kurdish Sorani (ckb.js) covers every new Settings control key
  const ckb = globalThis.CKB;
  for (const key of [
    "Smart Learning (AI)", "Stealth Fast", "Success rate: {}% · {} tries{}",
    "Anti-DPI & Fragmentation", "Operator profile", "Auto-failover", "Route order",
    "Kill Switch", "Auto-reconnect", "Post-connect network check", "DPI test & diagnostics",
    "Run live DPI test", "Copy diagnostic report", "Stealth", "Reset profile",
    "TLS Padded", "Stealth Padded", "Scan Clean IPs", "Export profiles", "Import profiles",
    "Dead-tunnel watchdog", "Auto-connect on boot", "Copy Cloudflare Worker", "Auto-switch on quota limit",
  ]) {
    assert.ok(typeof ckb[key] === "string" && ckb[key].length > 0, `ckb.js translates "${key}"`);
  }

  console.log("ok - Controller Anti-DPI, Smart Learning (AI), operator, failover, stability, diagnostics & Kurdish Sorani coverage");
} finally {
  resetNetProfiles();
  setNetProfilePath(null);
  rmSync(home, { recursive: true, force: true });
}
