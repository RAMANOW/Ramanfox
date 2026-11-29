// Reduce Motion through the Controller (controller.js motionEnv, setReduceMotion, motionNoticeSeen): the state's
// motion, settings.json's, kept between starts, the device looked at once, the system's ask live, the user's choice.
import assert from "node:assert";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = (process.env.HOME = mkdtempSync(join(tmpdir(), "foxhole-gui-motion-"))); // userHome()
const { Controller } = await import("./controller.js");
const make = () => new Controller({ copy: () => {}, updates: { state: () => ({}), on() {} } });
const settingsFile = join(home, ".config", "foxhole-vpn", "settings.json");
const settings = () => (existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, "utf8")) : {});

let c = make();
assert.deepEqual(c.state().motion, { reduced: false, chosen: null, why: null, notice: null, device: null }, "not looked at yet");
assert.ok(!("motion" in settings()));

// the window's first look: a computer drawing in software
let v = await c.motionEnv({ facts: { type: "desktop", gpu: "llvmpipe (LLVM 15.0.7, 256 bits)", software: true, cores: 8 }, system: false });
assert.deepEqual(v, { reduced: true, chosen: null, why: "device", notice: "device", device: { type: "desktop", tier: "low", gpu: "llvmpipe (LLVM 15.0.7, 256 bits)" } });
assert.deepEqual(settings().motion, { device: v.device, auto: true, notice: "device" }, "kept");
c = make(); // started again
assert.equal(c.state().motion.notice, "device", "not seen yet: still to show");
await c.motionNoticeSeen();
assert.equal(c.state().motion.notice, null);
assert.ok(!("notice" in settings().motion));
c = make();
await c.motionEnv({ system: false }); // a start: the screens say the system's ask, not the device again
assert.deepEqual(c.state().motion, { reduced: true, chosen: null, why: "device", notice: null, device: v.device }, "reduced, not said again");

// turned off in Settings: full motion from then on, whatever the device or the system
assert.equal(await c.setReduceMotion("no"), false, "only true or false");
assert.equal(await c.setReduceMotion(false), true);
await c.motionEnv({ system: true });
assert.deepEqual(c.state().motion, { reduced: false, chosen: false, why: "device", notice: null, device: v.device });
c = make();
assert.equal(c.state().motion.reduced, false, "kept between starts");
assert.equal(await c.setReduceMotion(true), true);
assert.equal(c.state().motion.reduced, true);

// a strong computer whose system asks for less motion after a while
const home2 = (process.env.HOME = mkdtempSync(join(tmpdir(), "foxhole-gui-motion2-")));
const settings2 = () => JSON.parse(readFileSync(join(home2, ".config", "foxhole-vpn", "settings.json"), "utf8"));
c = make();
await c.motionEnv({ facts: { type: "desktop", gpu: "ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)", cores: 8, memGb: 8 }, system: false });
assert.deepEqual(c.state().motion, { reduced: false, chosen: null, why: null, notice: null, device: { type: "desktop", tier: "high", gpu: "ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)" } });
await c.motionEnv({ system: true });
assert.equal(c.state().motion.reduced, true);
assert.equal(c.state().motion.notice, "system", "newly reduced: said");
c = make(); // started again, before the window says: the system's ask as it last was
assert.equal(c.state().motion.reduced, true);
assert.equal(settings2().motion.notice, "system");
await c.motionEnv({ system: false });
assert.deepEqual(c.state().motion, { reduced: false, chosen: null, why: null, notice: null, device: c.state().motion.device }, "it stopped asking: back, nothing to say");
console.log("ok - Reduce Motion: looked at once, kept, the system's ask, the notice once, the user's choice");
process.exit(0);
