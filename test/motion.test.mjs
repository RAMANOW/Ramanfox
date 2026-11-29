// Reduce Motion (motion.ts): the device's tier by its GPU and the rest, which devices reduce motion by themselves,
// the system's ask, the user's choice winning, the one-time notice, and settings.json's motion. No network.
import assert from "node:assert";
import { gpuTier, tierOf, deviceReduces, deviceOf, parseMotion, motionView, withEnv, withChoice, withNoticeSeen, systemWas } from "../dist/motion.js";
import { parseSettings } from "../dist/settings.js";

// GPUs by name, as OpenGL and WebGL give them
const tiers = {
  low: [
    "Adreno (TM) 505", "Adreno (TM) 308", "Adreno (TM) 512", "Mali-450 MP", "Mali-T830", "Mali-G31 MP2", "Mali-G52 MC2",
    "PowerVR Rogue GE8320", "PowerVR SGX 544MP", "VideoCore IV HW", "Google SwiftShader", "llvmpipe (LLVM 15.0.7, 256 bits)",
    "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)", "Microsoft Basic Render Driver",
    "Mesa Intel(R) HD Graphics 4000 (IVB GT2)", "ANGLE (Intel, Intel(R) HD Graphics 4600 (0x00000412) Direct3D11 vs_5_0 ps_5_0, D3D11)",
    "Intel(R) HD Graphics", "Android Emulator OpenGL ES Translator (Google SwiftShader)",
  ],
  mid: ["Adreno (TM) 610", "Adreno (TM) 618", "Adreno (TM) 702", "Mali-G57 MC2", "Mali-G68 MC4", "PowerVR B-Series BXM-8-256", "Mesa Intel(R) UHD Graphics 620 (KBL GT2)", "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)", "Intel(R) HD Graphics 620"],
  high: ["Adreno (TM) 640", "Adreno (TM) 730", "Mali-G78 MP14", "Mali-G710 MC10", "Immortalis-G715", "NVIDIA Tegra X1", "ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)", "NVIDIA GeForce RTX 3060/PCIe/SSE2", "AMD Radeon RX 6600 (radeonsi, navi23, LLVM 15.0.7, DRM 3.49)"],
  unknown: ["", "  ", null, undefined, "Some New GPU 9000"],
};
for (const [tier, names] of Object.entries(tiers)) for (const g of names) assert.equal(gpuTier(g), tier, `${JSON.stringify(g)}: ${tier}`);

// the rest: no GPU, little memory, few cores make it low; they never make it higher
assert.equal(tierOf({ type: "phone", gpu: "Adreno (TM) 640", memGb: 2.8 }), "low", "a strong GPU in 3 GB is still low");
assert.equal(tierOf({ type: "phone", gpu: "Adreno (TM) 640", lowRam: true }), "low");
assert.equal(tierOf({ type: "desktop", gpu: "NVIDIA GeForce RTX 3060", software: true }), "low", "WebGL refused it: drawn in software");
assert.equal(tierOf({ type: "desktop", gpu: "Apple M1", cores: 2 }), "low");
assert.equal(tierOf({ type: "desktop", gpu: "Apple M1", cores: 8, memGb: 8 }), "high");
assert.equal(tierOf({ type: "desktop", gpu: null, memGb: null, cores: null }), "unknown");
// the Nokia 6 (2017): Adreno 505, 2.8 GB
assert.deepEqual(deviceOf({ type: "phone", gpu: " Adreno (TM) 505 ", memGb: 2.76, cores: 8 }), { type: "phone", tier: "low", gpu: "Adreno (TM) 505" });

// who reduces motion by itself: low ones, and TVs that aren't known strong
assert.equal(deviceReduces({ type: "phone", tier: "low" }), true);
for (const tier of ["mid", "high", "unknown"]) assert.equal(deviceReduces({ type: "phone", tier }), false, `a ${tier} phone`);
for (const tier of ["low", "mid", "unknown"]) assert.equal(deviceReduces({ type: "tv", tier }), true, `a ${tier} TV`);
assert.equal(deviceReduces({ type: "tv", tier: "high" }), false);
assert.equal(deviceReduces({ type: "desktop", tier: "low" }), true);
assert.equal(deviceReduces({ type: "desktop", tier: "unknown" }), false);
assert.equal(deviceReduces(undefined), false, "not looked at yet");

// the first start: a weak device reduces it, the notice waiting, why: the device
const weak = { type: "phone", gpu: "Adreno (TM) 505", memGb: 2.8 };
let m = withEnv(undefined, weak, false);
assert.deepEqual(m, { device: { type: "phone", tier: "low", gpu: "Adreno (TM) 505" }, auto: true, notice: "device" });
assert.deepEqual(motionView(m, false), { reduced: true, chosen: null, why: "device", notice: "device", device: m.device });
// once seen, not again; looked at again (another start), still not
m = withNoticeSeen(m);
assert.equal(m.notice, undefined);
m = withEnv(m, weak, false);
assert.equal(motionView(m, false).notice, null, "already reduced: nothing new to say");
assert.equal(motionView(m, false).reduced, true);
// the device as first found is kept: what's said later is ignored
assert.equal(withEnv(m, { type: "desktop", gpu: "Apple M1" }, false).device.tier, "low");

// a strong device: nothing reduced, nothing kept but the device
const strong = { type: "phone", gpu: "Adreno (TM) 730", memGb: 8 };
m = withEnv(undefined, strong, false);
assert.deepEqual(m, { device: { type: "phone", tier: "high", gpu: "Adreno (TM) 730" } });
assert.deepEqual(motionView(m, false), { reduced: false, chosen: null, why: null, notice: null, device: m.device });
// the system asks later (Remove animations, reduce motion): newly reduced, and said so
m = withEnv(m, null, true);
assert.equal(m.notice, "system");
assert.equal(motionView(m, true).reduced, true);
assert.equal(systemWas(m), true, "kept: the next start knows before the screens say");
// it stops asking before the notice was seen: back to full motion, nothing to say
const back = withEnv(m, null, false);
assert.equal(back.notice, undefined);
assert.equal(back.auto, undefined);
assert.equal(motionView(back, false).reduced, false);
// seen, then the system stops and asks again: newly reduced again, said again
m = withEnv(withEnv(withNoticeSeen(m), null, false), null, true);
assert.equal(m.notice, "system");

// the user's choice wins, whatever the device and the system; and with one, no notice
let c = withChoice(withEnv(undefined, weak, false), false);
assert.deepEqual(motionView(c, true), { reduced: false, chosen: false, why: "device", notice: null, device: c.device });
c = withEnv(withChoice(withEnv(undefined, strong, false), false), null, true);
assert.equal(c.notice, undefined, "the system asking doesn't override a choice, nor say so");
assert.equal(motionView(c, true).reduced, false);
c = withChoice(withEnv(undefined, strong, false), true);
assert.deepEqual(motionView(c, false), { reduced: true, chosen: true, why: null, notice: null, device: c.device });

// before the screens have looked: full motion, nothing kept
assert.deepEqual(motionView(undefined, false), { reduced: false, chosen: null, why: null, notice: null, device: null });
assert.equal(withEnv(undefined, null, false), undefined, "the file stays clean");
assert.equal(withEnv(undefined, { type: "fridge" }, false), undefined, "an unknown kind isn't kept");

// settings.json's motion: each part checked, no key while empty
assert.deepEqual(parseMotion({ device: { type: "tv", tier: "mid", gpu: "Mali-G57" }, reduce: false, auto: true, notice: "device" }), { device: { type: "tv", tier: "mid", gpu: "Mali-G57" }, reduce: false, auto: true, notice: "device" });
assert.deepEqual(parseMotion({ device: { type: "tv", tier: "fast" }, reduce: "yes", auto: 1, notice: "why" }), undefined);
assert.equal(parseMotion(null), undefined);
assert.deepEqual(parseSettings(JSON.stringify({ motion: { reduce: true } })).motion, { reduce: true });
assert.ok(!("motion" in parseSettings(JSON.stringify({ motion: {} }))), "empty: no key");
assert.ok(!("motion" in parseSettings("{}")));
console.log("ok - Reduce Motion: tiers, who reduces it by itself, the system, the user's choice, the notice, the file");
