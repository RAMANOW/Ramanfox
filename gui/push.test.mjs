// node push.test.mjs: Split tunneling's "Notifications around the VPN" (controller.js setPush; the phone's switch):
// off as it comes, kept in the settings file when picked, through the other split choices, and gone when turned off.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.HOME = mkdtempSync(join(tmpdir(), "foxhole-gui-push-")); // userHome()
const { Controller } = await import("./controller.js");
const { pushOn, currentSplit } = await import("./dist/split.js");
const c = new Controller({ copy: () => {}, updates: { state: () => ({}), on() {} } });
const kept = () => JSON.parse(readFileSync(join(process.env.HOME, ".config", "foxhole-vpn", "settings.json"), "utf8")).split;

assert.equal(c.state().split.push, false, "off as it comes: everything through the VPN");
c.setPush(true);
assert.equal(c.state().split.push, true);
assert.equal(kept().push, true, "kept");
c.setSmart("ir", true); // a country's sites direct, and save data: its own switches
c.addRule("example.com");
assert.deepEqual([c.state().split.push, c.state().split.smart, c.state().split.probe], [true, "ir", true], "through the other choices");
assert.equal(kept().push, true);
c.setPush(false);
assert.equal(c.state().split.push, false);
assert.equal("push" in kept(), false, "not kept when off");
assert.deepEqual([c.state().split.smart, c.state().split.probe, c.state().split.rules.map((r) => r.match)], ["ir", true, ["example.com"]], "the rest as it was");
c.setPush("yes"); // only its switch turns it on
assert.equal(c.state().split.push, false);
// with everything direct, it decides nothing
assert.equal(pushOn({ default: "vpn", rules: [], push: true }), true);
assert.equal(pushOn({ default: "direct", rules: [], push: true }), false);
assert.equal(pushOn({ default: "vpn", rules: [] }), false);
console.log("ok - notifications around the VPN: off as it comes, kept when picked, through the other split choices");
process.exit(0);
