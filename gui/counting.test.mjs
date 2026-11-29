// The Data sheet's Usage monitor (controller.js setCounting, traffic): off till Foxhole restarts, no list and
// nothing counted, and the next start counts again, the month's list kept; off always, kept in settings.json, the
// month's list forgotten (traffic.json too), still off on the next start; on again, the key gone, counted from then.
import assert from "node:assert";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = (process.env.HOME = mkdtempSync(join(tmpdir(), "foxhole-gui-counting-"))); // userHome()
const { Controller } = await import("./controller.js");
const { count, counting, save } = await import("./dist/traffic.js");
const make = () => new Controller({ copy: () => {}, updates: { state: () => ({}), on() {} } });
const settingsFile = join(home, ".config", "foxhole-vpn", "settings.json");
const settings = () => (existsSync(settingsFile) ? JSON.parse(readFileSync(settingsFile, "utf8")) : {});
const book = join(home, ".config", "foxhole-vpn", "traffic.json");
const listed = (c) => c.traffic().sites.map((x) => x.site);

let c = make();
count("big.example", "vpn", 5e6);
assert.equal(c.traffic().counting, "on");
assert.deepEqual(listed(c), ["big.example"]);
assert.equal(await c.setCounting("sometimes"), false, "only on, paused or off");

// till Foxhole restarts
assert.equal(await c.setCounting("paused"), true);
assert.equal(counting(), false, "nothing's counted");
count("more.example", "vpn", 1e6);
assert.deepEqual(c.traffic(), { counting: "paused", since: "", direct: "", canSend: false, hidden: 0, sites: [] }, "paused: no list");
assert.ok(!("countSites" in settings()), "not kept");
c = make(); // started again
assert.equal(c.traffic().counting, "on", "started again: counting");
assert.deepEqual(listed(c), ["big.example"], "the month's list kept, without what came while paused");

// always
save();
assert.ok(existsSync(book));
assert.equal(await c.setCounting("off"), true);
assert.equal(settings().countSites, false, "kept");
assert.equal(counting(), false);
assert.ok(!existsSync(book), "the month's list forgotten, its file too");
assert.equal(c.traffic().counting, "off");
c = make();
assert.equal(c.traffic().counting, "off", "started again: still off");

// on again
assert.equal(await c.setCounting("on"), true);
assert.ok(!("countSites" in settings()), "the key gone");
assert.equal(counting(), true);
assert.deepEqual(listed(c), [], "the old list gone");
count("new.example", "vpn", 1e3);
assert.deepEqual(listed(c), ["new.example"], "counted from then");
console.log("ok - Usage monitor: off till Foxhole restarts, off always (the month's list forgotten), on again");
process.exit(0);
