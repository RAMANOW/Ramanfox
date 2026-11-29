// node phoneapk.test.mjs (after `npm run core`): "Foxhole on your phone"'s download (phoneapk.js) from a fake GitHub: the
// latest release's APK by the ways in turn, carried on after a break, the older one given while the newest comes, then
// gone; GitHub out of reach, a release without an APK, a page in its place, and the dialog closed and opened at once.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; // self-signed localhost cert

import https from "node:https";
import assert from "node:assert";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

setTimeout(() => {
  console.error("FAIL - test timed out");
  process.exit(1);
}, 20000).unref();

const dir = mkdtempSync(path.join(os.tmpdir(), "foxhole-phone-"));
const key = path.join(dir, "k.pem");
const cert = path.join(dir, "c.pem");
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=localhost"], { stdio: "ignore" });

// the releases' APKs: a ZIP's first bytes, then anything (9.9.11 has none; 9.9.12's is a Wi-Fi's sign-in page)
const apkOf = () => Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), randomBytes(200_000)]);
const files = { "9.9.9": apkOf(), "9.9.10": apkOf(), "9.9.13": apkOf() };
let latestV = "9.9.9"; // where /releases/latest redirects
let down = false; // GitHub answers no way
let cut = true; // the next download breaks off halfway
let stall = false; // the next download sends a little, then nothing more
const ranges = []; // the Range header of each request for an APK
const gh = https.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
  if (down) return req.socket.destroy();
  if (req.url === "/releases/latest") return res.writeHead(302, { location: `https://127.0.0.1:${gh.address().port}/releases/tag/v${latestV}` }).end();
  const asked = /^\/releases\/download\/v([\d.]+)\/raman-fox-([\d.]+)\.apk$/.exec(req.url);
  if (asked && asked[1] === asked[2]) {
    if (asked[1] === "9.9.12") {
      const page = "<html>Sign in to this Wi-Fi</html>";
      return res.writeHead(200, { "content-type": "text/html", "content-length": page.length }).end(page);
    }
    return files[asked[1]] ? res.writeHead(302, { location: `/cdn/${asked[1]}` }).end() : res.writeHead(404).end(); // GitHub sends files from elsewhere
  }
  const blob = files[/^\/cdn\/([\d.]+)$/.exec(req.url)?.[1]];
  if (!blob) return res.writeHead(404).end();
  ranges.push(req.headers.range ?? null);
  const from = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? "")?.[1] ?? 0);
  if (!from) res.writeHead(200, { "content-length": blob.length });
  else res.writeHead(206, { "content-length": blob.length - from, "content-range": `bytes ${from}-${blob.length - 1}/${blob.length}` });
  if (cut) return void ((cut = false), res.write(blob.subarray(0, blob.length / 2), () => res.destroy()));
  if (stall) return void ((stall = false), res.write(blob.subarray(from, from + 50_000)));
  res.end(blob.subarray(from));
});
await new Promise((r) => gh.listen(0, "127.0.0.1", r));

process.env.FOXHOLE_RELEASES = `https://127.0.0.1:${gh.address().port}/releases`;
const { PhoneApk } = await import("./phoneapk.js");
const { ASSET } = await import("./updater.js");

const direct = { via: "direct" };
const dead = { via: "vpn", proxy: { host: "127.0.0.1", port: 1 } }; // Firefox VPN's proxy, down: the next way takes it
const phone = path.join(dir, "phone");
const named = (v) => path.join(phone, ASSET.apk(v));
const until = async (ok) => {
  while (!ok()) await new Promise((r) => setTimeout(r, 10));
};
const seen = []; // the state the window saw at each change
const apk = new PhoneApk({ dir: phone, ways: () => [dead, direct], changed: () => seen.push(apk.now()) });

assert.deepEqual(apk.now(), { file: null, version: null, size: null, getting: false, progress: null, via: null, error: null }, "nothing here yet");
apk.stop(); // nothing under way: nothing to stop

// The first try breaks off halfway (directly, as Firefox VPN's proxy is down): it fails, and what came stays
mkdirSync(phone);
writeFileSync(`${named("1.0.0")}.part`, "an older version's try");
const first = apk.get();
assert.equal(apk.get(), first, "a try under way is the one");
assert.equal(await first, false, "a download broken off fails the try");
assert.equal(apk.now().error, "the download broke off; try again and it carries on where it stopped", "and says it carries on");
assert.ok(seen.some((s) => s.getting && s.version === null), "GitHub's asked which is the latest first");
assert.ok(seen.some((s) => s.getting && s.version === "9.9.9" && s.via === "vpn") && seen.some((s) => s.via === "direct" && s.progress > 0), "the window sees it come, by one way, then the next");
assert.equal(existsSync(`${named("1.0.0")}.part`), false, "another version's try goes");
const kept = statSync(`${named("9.9.9")}.part`).size;
assert.ok(kept > 0, "what came is kept");

// The next one asks for the rest only, and the APK's here, whole, by its own name
assert.equal(await apk.get(), true, "the next try carries on");
assert.deepEqual(ranges, [null, `bytes=${kept}-`], "from where it stopped");
assert.deepEqual(apk.now(), { file: named("9.9.9"), version: "9.9.9", size: files["9.9.9"].length, getting: false, progress: null, via: null, error: null }, "the phone's page gives it");
assert.ok(readFileSync(named("9.9.9")).equals(files["9.9.9"]), "the pieces make the APK");
assert.deepEqual(readdirSync(phone), [ASSET.apk("9.9.9")], "no .part left");
assert.equal(await apk.get(), true, "the latest is here already");
assert.equal(ranges.length, 2, "so nothing's downloaded");

// A newer release: the older one waits while it comes (the page shows its progress), then goes
latestV = "9.9.10";
seen.length = 0;
assert.equal(await apk.get(), true);
assert.ok(seen.some((s) => s.getting && s.version === "9.9.10" && s.file === null && s.progress > 0), "the newest is what the page waits for");
assert.deepEqual(readdirSync(phone), [ASSET.apk("9.9.10")], "the older one goes");

// GitHub out of reach by every way: the one here will do
down = true;
assert.equal(await apk.get(), true);
assert.deepEqual(apk.now(), { file: named("9.9.10"), version: "9.9.10", size: files["9.9.10"].length, getting: false, progress: null, via: null, error: null }, "GitHub out of reach: the one here, with nothing to say");
down = false;

// A release without an APK, and one with a page in its place: the one here is given, with why it's not the newest
latestV = "9.9.11";
assert.equal(await apk.get(), true, "a release without an APK: the one here");
assert.equal(apk.now().file, named("9.9.10"));
assert.equal(apk.now().error, "this release has no Android app yet");
latestV = "9.9.12";
assert.equal(await apk.get(), true);
assert.equal(apk.now().error, "the download isn't an Android app", "a page that came in its place isn't given");
assert.deepEqual(readdirSync(phone), [ASSET.apk("9.9.10")], "and goes");

// The dialog closed mid-way and opened again at once: the stopped try ends, and the next carries on where it stopped
latestV = "9.9.13";
stall = true;
const stopped = apk.get();
const part = `${named("9.9.13")}.part`;
await until(() => existsSync(part) && statSync(part).size > 0);
apk.stop();
const again = apk.get();
assert.notEqual(again, stopped, "after a stop, a new try");
assert.equal(await stopped, false, "the stopped one fails");
assert.equal(apk.now().error, null, "and a stop isn't an error");
const had = statSync(part).size;
assert.equal(await again, true, "the next one ends with the APK");
assert.equal(ranges.at(-1), `bytes=${had}-`, "from where the stopped one left it");
assert.ok(readFileSync(named("9.9.13")).equals(files["9.9.13"]), "whole");
assert.deepEqual(readdirSync(phone), [ASSET.apk("9.9.13")], "the newest only");

gh.closeAllConnections();
gh.close();
console.log("ok - Foxhole on your phone: the latest APK by the ways, carried on, the newest kept, failures said");
