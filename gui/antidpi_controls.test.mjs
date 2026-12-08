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

  // Kurdish Sorani (ckb.js) covers every new Settings control key
  const ckb = globalThis.CKB;
  for (const key of [
    "Smart Learning (AI)", "Stealth Fast", "Success rate: {}% · {} tries{}",
    "Anti-DPI & Fragmentation", "Operator profile", "Auto-failover", "Route order",
    "Kill Switch", "Auto-reconnect", "Post-connect network check", "DPI test & diagnostics",
    "Run live DPI test", "Copy diagnostic report", "Stealth", "Reset profile",
  ]) {
    assert.ok(typeof ckb[key] === "string" && ckb[key].length > 0, `ckb.js translates "${key}"`);
  }

  console.log("ok - Controller Anti-DPI, Smart Learning (AI), operator, failover, stability, diagnostics & Kurdish Sorani coverage");
} finally {
  resetNetProfiles();
  setNetProfilePath(null);
  rmSync(home, { recursive: true, force: true });
}
