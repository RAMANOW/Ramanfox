// Sharing Foxhole (share.ts): the settings link there and back, what an import makes of this device's settings, links
// that aren't one (or a page's zip bomb) refused, and the page with the APK served on the local network: a phone's, and a
// computer's for a phone, as its APK comes, in the app's language.
import assert from "node:assert";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { DEFAULTS } from "../dist/settings.js";
import { importPlan, parseShared, serveShare, shareData, shareLink, sharedWhat } from "../dist/share.js";

const relay = { deploymentId: "AKfycbx" + "a1B2-c3_D4".repeat(6) + "Zz", authKey: "k".repeat(32) };
const split = {
  default: "vpn",
  rules: [{ match: "bbc.co.uk", via: "vpn" }, { match: "app:Telegram", via: "direct" }, { match: "digikala.com", via: "direct" }],
  smart: true,
};
const mine = { ...DEFAULTS, relay, split };

// there and back: sites, not apps; the relay only when asked for
const data = shareData(mine, false);
assert.deepEqual(parseShared(shareLink(data)), { split: { ...split, rules: [split.rules[0], split.rules[2]] } }, "sites only, no relay");
const both = shareData(mine, true);
assert.deepEqual(parseShared(shareLink(both)).relay, relay);
assert.deepEqual(parseShared(`http://192.168.1.5:47534/#${both}`), parseShared(shareLink(both)), "the page's link");
assert.deepEqual(parseShared(` ${both.slice(0, 20)}\n${both.slice(20)} `), parseShared(both), "its data alone, broken into lines");
assert.equal(shareData(DEFAULTS, true), null, "nothing to share");
assert.deepEqual(parseShared(shareData({ ...DEFAULTS, relay }, true)), { relay }, "the relay alone");
const length = shareLink(shareData({ ...mine, split: { ...split, rules: Array.from({ length: 20 }, (_, i) => ({ match: `site${i}.example.com`, via: "direct" })) } }, true)).length;
assert.ok(length < 700, `20 sites and the relay in a short link (${length})`);

// not a link
for (const bad of ["", "hello", "foxhole://settings?d=", "foxhole://settings?d=%%%", shareLink(Buffer.from("not deflated").toString("base64url"))]) assert.equal(parseShared(bad), null, bad);
const z = (o) => shareLink(deflateRawSync(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url"));
assert.equal(parseShared(z({ relay: { deploymentId: "x", authKey: 5 } })), null, "a relay that can't be one");
assert.equal(parseShared(z({ relay: { deploymentId: "short", authKey: "k".repeat(32) } })), null, "an ID the setup wouldn't take");
assert.equal(parseShared(z({ relay: { deploymentId: relay.deploymentId + "/../x", authKey: "k".repeat(32) } })), null, "nor one that leaves its path");
assert.equal(parseShared(z({ relay: { ...relay, authKey: "with spaces in it, quite long" } })), null, "a key the script can't hold");
assert.equal(parseShared(z("[1,2]")), null);
assert.equal(parseShared(z({})), null, "nothing in it");
assert.deepEqual(parseShared(z({ split: { default: "nope", rules: [{ match: "x.com", via: "maybe" }, { match: "y.com", via: "direct" }] } })).split, { default: "vpn", rules: [{ match: "y.com", via: "direct" }] }, "checked as the settings file is");
assert.equal(parseShared(z(`{"split":{"rules":[],"x":"${"a".repeat(2 << 20)}"}}`)), null, "a zip bomb's 2 MB isn't read");

// importing: its sites with mine (its own win), its switches on but mine not off, its relay instead of mine
const theirs = { split: { default: "vpn", rules: [{ match: "bbc.co.uk", via: "direct" }, { match: "x.com", via: "vpn" }], probe: true }, relay: { ...relay, authKey: "q".repeat(32) } };
const plan = importPlan(mine, theirs);
assert.deepEqual(plan.split, {
  default: "vpn",
  rules: [{ match: "app:Telegram", via: "direct" }, { match: "digikala.com", via: "direct" }, { match: "bbc.co.uk", via: "direct" }, { match: "x.com", via: "vpn" }],
  smart: true,
  probe: true,
});
assert.deepEqual(plan.relay, theirs.relay);
// notifications around the VPN: each device's own choice, not shared, not taken from a link, and kept through an import
assert.equal(parseShared(shareLink(shareData({ ...mine, split: { ...split, push: true } }, false))).split.push, undefined, "not shared");
assert.equal(importPlan(mine, { split: { ...theirs.split, push: true } }).split.push, undefined, "not taken from a link");
assert.equal(importPlan({ ...mine, split: { ...mine.split, push: true } }, theirs).split.push, true, "mine kept");
assert.deepEqual(plan.what, ["VPN relay AKfycbxa…D4Zz, in place of yours", "Split tunneling: Save data, 2 sites"]);
assert.deepEqual(importPlan(mine, { relay }).what, ["VPN relay AKfycbxa…D4Zz, yours already"]);
assert.equal(importPlan(mine, { relay }).split, undefined, "no split tunneling: mine as it is");
assert.deepEqual(importPlan(DEFAULTS, { split: { default: "direct", rules: [{ match: "x.com", via: "vpn" }] } }).what, ["Split tunneling: only the sites listed use the VPN, 1 site"]);
assert.deepEqual(sharedWhat({ split: { ...split, rules: [split.rules[0]] } }), ["Split tunneling: Iranian sites direct, 1 site"], "the sharer's own view");
assert.deepEqual(sharedWhat({ split: { default: "vpn", rules: [split.rules[0]] } }, mine), ["Split tunneling: 1 site (0 new)"]);

// Russia's sites direct: there and back, said, and in place of Iran's (a link with neither leaves mine); save data
// kept for Iran's, unsaid while Russia's are picked
const ru = { default: "vpn", rules: [{ match: "vk.com", via: "direct" }], smart: "ru" };
assert.deepEqual(parseShared(shareLink(shareData({ ...DEFAULTS, split: ru }, false))), { split: ru }, "Russia's there and back");
assert.deepEqual(parseShared(shareLink(shareData({ ...DEFAULTS, split: { default: "vpn", rules: [], smart: "ru" } }, false))), { split: { default: "vpn", rules: [], smart: "ru" } }, "Russia's alone is worth a link");
assert.equal(parseShared(z({ split: { default: "vpn", rules: [], smart: "xx" } })), null, "no other country: nothing in it");
assert.deepEqual(sharedWhat({ split: ru }), ["Split tunneling: Russian sites direct, 1 site"]);
assert.deepEqual(sharedWhat({ split: { ...ru, probe: true } }), ["Split tunneling: Russian sites direct, 1 site"], "save data isn't Russia's");
assert.deepEqual(importPlan(mine, { split: ru }).split, { default: "vpn", rules: [...split.rules, ru.rules[0]], smart: "ru" }, "Russia's in place of my Iran's");
assert.deepEqual(importPlan(mine, { split: ru }).what, ["Split tunneling: Russian sites direct, 1 site"]);
const mineRu = { ...DEFAULTS, split: ru };
assert.deepEqual(importPlan(mineRu, { split: { default: "vpn", rules: [], probe: true } }).split, { default: "vpn", rules: ru.rules, smart: "ru", probe: true }, "a link without a country: mine stays");
assert.deepEqual(importPlan(mineRu, { split: { default: "vpn", rules: [], probe: true } }).what, ["Split tunneling: as yours is"], "its save data kept, unsaid with Russia's here");
assert.deepEqual(importPlan(mineRu, { split: { default: "vpn", rules: [], smart: true } }).split, { default: "vpn", rules: ru.rules, smart: true }, "Iran's in place of my Russia's");

// the page, and the APK
const dir = mkdtempSync(join(tmpdir(), "foxhole-share-"));
const apk = join(dir, "base.apk");
writeFileSync(apk, Buffer.alloc(3_000_000, 7));
const server = await serveShare({ name: "Sara's <phone>", version: "9.8.7", apk, port: 47598 });
const home = await fetch("http://127.0.0.1:47598/");
const html = await home.text();
assert.equal(home.status, 200);
assert.match(html, /Foxhole from Sara&#39;s &#60;phone&#62;/, "its name, escaped");
assert.match(html, /href="\/RamanFox-9\.8\.7\.apk">Download Foxhole 9\.8\.7/);
assert.match(html, /3 MB/);
assert.match(html, /intent:\/\/settings\?d="\+d\+"#Intent;scheme=foxhole;package=com\.ramanow\.ramanfox;/, "Android opens Raman Fox with the settings");
assert.doesNotMatch(html, /id="ios"/, "a phone's page has no word for an iPhone");
assert.match(html, /else if\(false\)setTimeout/, "nor asks again");
assert.match(html, /<html lang="en">/);
const got = await fetch("http://127.0.0.1:47598/RamanFox-9.8.7.apk");
assert.equal(got.headers.get("content-type"), "application/vnd.android.package-archive");
assert.match(got.headers.get("content-disposition"), /filename="RamanFox-9\.8\.7\.apk"/);
assert.equal((await got.arrayBuffer()).byteLength, 3_000_000);
assert.equal((await fetch("http://127.0.0.1:47598/base.apk")).status, 404, "only by its name");
assert.equal((await fetch("http://127.0.0.1:47598/", { method: "POST" })).status, 405);
server.close();

const desktop = await serveShare({ name: "", version: "9.8.7", apk: null, port: 47597 });
const page = await (await fetch("http://127.0.0.1:47597/")).text();
assert.doesNotMatch(page, /Download Foxhole/, "a computer has no APK to give");
assert.match(page, /releases\/latest/);
assert.equal((await fetch("http://127.0.0.1:47597/RamanFox-9.8.7.apk")).status, 404);
desktop.close();

// A computer's page for a phone (the desktop app's "Foxhole on your phone"): the APK as it is at each ask, on its way to
// the computer, not got, then there, with how the phone signs in from the computer after
let now = { file: null, version: null, getting: true, progress: null };
const forPhone = await serveShare({ name: "Dier's laptop", apk: () => now, computer: true, port: 47596 });
const at = async () => (await fetch("http://127.0.0.1:47596/")).text();
let p = await at();
assert.match(p, /<b>Dier&#39;s laptop<\/b> is getting Foxhole for this phone…/, "the page waits while the computer gets it");
assert.match(p, /else if\(true\)setTimeout\(function\(\)\{location\.reload\(\)\},3000\)/, "asking again every few seconds");
now = { file: null, version: "9.9.9", getting: true, progress: 42 };
assert.match(await at(), /is getting Foxhole for this phone: 42%/, "how far it's come");
now = { file: null, version: null, getting: false, error: "the disk is full" };
assert.match(await at(), /<b>Dier&#39;s laptop<\/b> couldn't get Foxhole for this phone\. See why there/, "or that it couldn't");
now = { file: apk, version: "9.9.9" };
p = await at();
assert.match(p, /href="\/RamanFox-9\.9\.9\.apk">Download Foxhole 9\.9\.9/, "then its download");
assert.match(p, /<li>Open Foxhole and tap <b>Sign in from another device<\/b>: <b>Dier&#39;s laptop<\/b> signs it in\.<\/li>/, "and how the phone signs in after");
assert.match(p, /3 MB, from <b>Dier&#39;s laptop<\/b> over this Wi-Fi/);
assert.match(p, /else if\(false\)setTimeout/, "no more asking");
assert.match(p, /<p id="ios" hidden>There's no Foxhole for iPhone\./, "an iPhone's told what works for it");
assert.equal((await (await fetch("http://127.0.0.1:47596/RamanFox-9.9.9.apk")).arrayBuffer()).byteLength, 3_000_000);
now = { file: join(dir, "gone.apk"), version: "9.9.9" };
assert.equal((await fetch("http://127.0.0.1:47596/RamanFox-9.9.9.apk")).status, 404, "a file gone meanwhile isn't given");
forPhone.close();

// in the app's language: its words (fa.js foxholeWords's tag; a stand-in here), and Persian right to left
now = { file: apk, version: "9.9.9" };
const loud = (strings, ...values) => strings.map((s, i) => (i ? String(values[i - 1]) : "") + s.toUpperCase()).join("");
const persian = await serveShare({ name: "Dier", apk: () => now, computer: true, t: loud, lang: "fa", port: 47595 });
p = await (await fetch("http://127.0.0.1:47595/")).text();
assert.match(p, /<html lang="fa" dir="rtl">/);
assert.match(p, />DOWNLOAD FOXHOLE 9\.9\.9</, "the page's words by the tag");
assert.match(p, /: <b>Dier<\/b> SIGNS IT IN\./, "with their values as they are");
assert.match(p, /this\.textContent="COPIED"/, "the script's too");
persian.close();
const russian = await serveShare({ name: "", apk: null, lang: "ru", port: 47594 });
assert.match(await (await fetch("http://127.0.0.1:47594/")).text(), /<html lang="ru">/);
russian.close();
console.log("ok - sharing: settings links, imports, the page and the APK");
