// Foxhole's news (news.ts, sign-news.mjs): a feed only its key signed, its posts as they should be; who a post is for,
// in which language, and the one that comes up by itself, once; the posts written in a folder built into a feed, and
// what's wrong with one said; then from a mirror (a stand-in here) to ~/.config in a throwaway HOME, a post's pictures
// only if they're the ones the feed has, and what's been shown kept.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; // the stand-in mirror's self-signed localhost cert
import assert from "node:assert";
import { execFile, execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import https from "node:https";
import { gzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const home = mkdtempSync(join(tmpdir(), "foxhole-news-"));
process.env.HOME = home; // userHome(): what's kept goes here, not in ~/.config
delete process.env.FOXHOLE_NEWS;
const { GAP_MS, LIMITS, NEWS_MIRRORS, SIGNED_AS, TERMINAL, withKept, feedOf, firstOf, firstLook, readerKey, shownTo, linksOf, news, newsLink, newsState, onNews, parseFeed, parseSeen, popupOf, postImages, postList, postOf, postSeen, postUp, postsFor, refreshNews, textIn, trustForTest, viewOf, withSeen } =
  await import("../dist/news.js");
const { buildFeed, exifTurn, pictureOf } = await import("../sign-news.mjs");
const { parseHot } = await import("../dist/hot.js");
const { MISSING, fetchAnswer, fetchBytes } = await import("../dist/smart.js");

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const signed = (data, key = privateKey, as = SIGNED_AS) => JSON.stringify({ data, sig: sign(null, Buffer.from(as + JSON.stringify(data)), key).toString("base64") });
const sha = (b) => createHash("sha256").update(b).digest("hex");

// pictures, as small as they come: what tells their kind and size is there
const png = (w, h, more = 0) => {
  const b = Buffer.alloc(33 + more);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(b);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
};
const gif = Buffer.concat([Buffer.from("GIF89a"), Buffer.from([0x40, 0x01, 0xf0, 0x00, 0, 0, 0, 0])]); // 320×240
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.alloc(14), Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x68, 0x02, 0x80]), Buffer.alloc(12)]); // 640×360
const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8X"), Buffer.from([10, 0, 0, 0, 0, 0, 0, 0, 0x1f, 0x03, 0x00, 0x57, 0x02, 0x00])]); // 800×600
assert.deepEqual(pictureOf(png(1200, 630)), { type: "png", w: 1200, h: 630 });
assert.deepEqual(pictureOf(gif), { type: "gif", w: 320, h: 240 });
assert.deepEqual(pictureOf(jpeg), { type: "jpeg", w: 640, h: 360 });
assert.deepEqual(pictureOf(webp), { type: "webp", w: 800, h: 600 });
assert.equal(pictureOf(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/> and some more of it")), null);
// a camera's photo says how it was held: a browser turns it so, the phone app doesn't, so it isn't one to publish
const exif = (little, turn) => {
  const tiff = Buffer.alloc(26);
  tiff.write(little ? "II" : "MM", 0, "latin1");
  const u16 = (v, o) => (little ? tiff.writeUInt16LE(v, o) : tiff.writeUInt16BE(v, o));
  const u32 = (v, o) => (little ? tiff.writeUInt32LE(v, o) : tiff.writeUInt32BE(v, o));
  u16(42, 2), u32(8, 4), u16(1, 8), u16(0x0112, 10), u16(3, 12), u32(1, 14), u16(turn, 18);
  const part = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(part.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), head, part, jpeg.subarray(2)]);
};
assert.deepEqual([exifTurn(jpeg), exifTurn(exif(true, 6)), exifTurn(exif(false, 8)), exifTurn(exif(true, 1)), exifTurn(exif(false, 99)), exifTurn(png(4, 4)), exifTurn(exif(true, 6).subarray(0, 20))], [1, 6, 8, 1, 1, 1, 1]);
assert.deepEqual(pictureOf(exif(true, 6)), { type: "jpeg", w: 640, h: 360 });

// ── a post, and a feed, as they should be ──
const tg = {
  id: "telegram", date: "2026-11-20",
  title: { en: "Foxhole is on Telegram", fa: "Foxhole در تلگرام" },
  description: { en: "Join **Fox Knocks**.\n\n![The channel](media/tg.png)\n\n[![Watch](media/poster.jpg)](https://youtu.be/aqz-KE-bpKQ)\n\nMore on [GitHub](https://github.com/Diercohen/foxhole-vpn).", fa: "به **Fox Knocks** بپیوندید.\n\n![کانال](media/tg.png)" },
  submitText: { en: "Open Telegram", fa: "باز کردن تلگرام" }, submitUrl: "https://t.me/FoxKnocks",
  closeText: { en: "Not now" },
};
assert.deepEqual(postOf(tg), tg);
assert.deepEqual(postOf({ id: "a", date: "2026-11-01", title: " Plain ", description: "Everyone's.", more: 1, submitText: "Go", closeText: 5, platforms: ["tv", "watch"], expires: "soon", popup: true }),
  { id: "a", date: "2026-11-01", title: { en: "Plain" }, description: { en: "Everyone's." }, platforms: ["tv"] }, "a plain text is the English; a button with no address, and what isn't known, dropped");
assert.deepEqual(postOf({ ...tg, submitUrl: "http://t.me/FoxKnocks" }).submitText, undefined, "a button opens an https address, or there's none");
assert.deepEqual(postOf({ ...tg, popup: false, expires: "2027-01-01", platforms: ["desktop"] }), { ...tg, platforms: ["desktop"], expires: "2027-01-01", popup: false });
for (const bad of [null, "x", {}, { ...tg, id: "Has Spaces" }, { ...tg, id: undefined }, { ...tg, date: "20 Nov" }, { ...tg, date: "2026-13-40" }, { ...tg, title: {} }, { ...tg, title: { de: "Nur" } },
  { ...tg, description: "" }, { ...tg, title: "x".repeat(LIMITS.title + 1) }, { ...tg, description: "x".repeat(LIMITS.description + 1) }])
  assert.equal(postOf(bad), null, JSON.stringify(bad)?.slice(0, 60));

const pics = {
  "media/tg.png": { sha256: sha(png(1200, 630)), type: "png", size: 33, w: 1200, h: 630 },
  "media/poster.jpg": { sha256: sha(jpeg), type: "jpeg", size: jpeg.length, w: 640, h: 360 },
};
const older = { id: "hello", date: "2026-10-02", title: { en: "Hello" }, description: { en: "The first one." } };
const forTv = { id: "tv-remote", date: "2026-11-25", title: { en: "On your TV" }, description: { en: "Use the remote." }, platforms: ["tv"] };
const data = { issued: "2026-11-27T10:00:00.000Z", posts: [forTv, tg, older], images: pics };
assert.deepEqual(feedOf(data), data);
assert.deepEqual(feedOf({ ...data, posts: [tg, { id: "no title", date: "x" }, { ...older, id: "telegram" }, older, 5], images: { ...pics, "../etc/passwd": pics["media/tg.png"], "media/a.svg": pics["media/tg.png"], "media/b.png": { ...pics["media/tg.png"], sha256: "abc" }, "media/c.png": { ...pics["media/tg.png"], size: LIMITS.picture + 1 }, "media/d.png": { ...pics["media/tg.png"], w: 0 } } }),
  { ...data, posts: [tg, older] }, "a post that isn't one, a second with an id, a picture that isn't one of news/media's: dropped");
assert.equal(feedOf({ posts: [tg] }), null, "no issued");
assert.equal(feedOf({ issued: "soon", posts: [tg] }), null);
assert.deepEqual(feedOf({ issued: data.issued }), { issued: data.issued, posts: [], images: {} });

// only what the key signed
assert.deepEqual(parseFeed(signed(data), publicKey), data);
const forged = JSON.parse(signed(data));
forged.data.posts[1].submitUrl = "https://example.com/another-app";
assert.equal(parseFeed(JSON.stringify(forged), publicKey), null, "a button's address changed after signing");
assert.equal(parseFeed(signed(data, generateKeyPairSync("ed25519").privateKey), publicKey), null, "another key");
assert.equal(parseFeed(signed(data)), null, "not the key Foxhole trusts");
for (const bad of [null, "", "{}", "<html>a captive portal</html>", JSON.stringify({ data })]) assert.equal(parseFeed(bad, publicKey), null, String(bad));

// ── who it's for, in which language ──
const feed = feedOf(data);
assert.deepEqual(postsFor(feed, ["desktop", "linux"]).map((p) => p.id), ["telegram", "hello"], "the newest first; the TV's isn't a computer's");
assert.deepEqual(postsFor(feed, ["tv"]).map((p) => p.id), ["tv-remote", "telegram", "hello"]);
assert.deepEqual(postsFor(feedOf({ ...data, posts: [{ ...tg, platforms: ["windows", "mac"] }, { ...older, platforms: [] }] }), ["terminal", "mac"]).map((p) => p.id), ["telegram"], "a system's, app or terminal; for no platform, no one's");
assert.deepEqual(textIn({ en: "Hi", fa: "سلام" }, "fa"), { text: "سلام", lang: "fa" });
assert.deepEqual(textIn({ en: "Hi", fa: "سلام" }, "ru"), { text: "Hi", lang: "en" }, "not in theirs: the English");
assert.deepEqual(textIn({ fa: "سلام" }, "ru"), { text: "سلام", lang: "fa" }, "nor in English: whichever there is");
assert.equal(textIn(undefined, "en"), null);

const en = viewOf(feed, tg, "en", true);
assert.deepEqual({ ...en, blocks: null }, { id: "telegram", date: "2026-11-20", lang: "en", title: "Foxhole is on Telegram", blocks: null, submit: "Open Telegram", url: "https://t.me/FoxKnocks", close: "Not now", fresh: true });
assert.deepEqual(en.blocks.map((b) => b.kind), ["p", "img", "video", "p"]);
assert.deepEqual(en.blocks[1], { kind: "img", depth: 0, spans: [], alt: "The channel", src: pics["media/tg.png"].sha256, w: 1200, h: 630 }, "a picture by the SHA-256 the feed has for it, with its size");
assert.deepEqual(en.blocks[2], { kind: "video", depth: 0, spans: [], site: "youtube", id: "aqz-KE-bpKQ", href: "https://www.youtube.com/watch?v=aqz-KE-bpKQ", alt: "Watch", src: pics["media/poster.jpg"].sha256, w: 640, h: 360 });
const fa = viewOf(feed, tg, "fa", false);
assert.deepEqual([fa.lang, fa.title, fa.submit, fa.close, fa.fresh], ["fa", "Foxhole در تلگرام", "باز کردن تلگرام", "Not now", false], "its words in Persian; a button that has none, in English");
assert.equal(viewOf(feed, tg, "ru", true).lang, "en", "Russian's reader, of a post that has none: the English, all of it");
const bare = viewOf(feedOf({ ...data, images: {} }), tg, "en", true);
assert.deepEqual(bare.blocks.map((b) => [b.kind, b.src]), [["p", undefined], ["video", undefined], ["p", undefined]], "a picture the feed doesn't have isn't shown; a video stays, without its poster");
assert.deepEqual(viewOf(feed, older, "en", true), { id: "hello", date: "2026-10-02", lang: "en", title: "Hello", blocks: [{ kind: "p", depth: 0, spans: [{ text: "The first one." }] }], submit: null, url: null, close: null, fresh: true });
assert.deepEqual([...linksOf(feed)].sort(), ["https://github.com/Diercohen/foxhole-vpn", "https://t.me/FoxKnocks", "https://www.youtube.com/watch?v=aqz-KE-bpKQ"]);

// the feed and hot.json are signed with one key, each as what it is: neither is taken for the other, at the other's address
assert.equal(parseFeed(signed(data, privateKey, ""), publicKey), null, "signed as hot.json is: not the news");
assert.equal(parseHot(signed(data), publicKey), null, "the news' feed isn't a hot.json");
assert.deepEqual(parseHot(signed({ issued: data.issued }, privateKey, ""), publicKey), { issued: data.issued });

// ── the one that comes up by itself ──
const NOW = Date.parse("2026-11-27T12:00:00Z");
const none = { ids: [], at: 0 };
const pc = ["desktop", "linux"];
assert.equal(popupOf(feed, pc, none, NOW).id, "telegram", "the newest for them");
assert.equal(popupOf(feed, ["tv"], none, NOW).id, "tv-remote");
assert.equal(popupOf(feed, pc, { ids: ["telegram"], at: 0 }, NOW).id, "hello", "shown: the next");
assert.equal(popupOf(feed, pc, { ids: ["telegram", "hello"], at: 0 }, NOW), null, "all shown");
assert.equal(popupOf(feed, pc, { ids: ["telegram"], at: NOW - GAP_MS + 1 }, NOW), null, "one was closed lately: the next waits");
assert.equal(popupOf(feed, pc, { ids: ["telegram"], at: NOW - GAP_MS }, NOW).id, "hello");
assert.equal(popupOf(feed, pc, { ids: ["telegram"], at: NOW + 60_000 }, NOW).id, "hello", "a clock set back since: no wait");
const quiet = feedOf({ ...data, posts: [{ ...tg, popup: false }, { ...older, expires: "2026-11-27" }, { ...forTv, platforms: undefined, id: "soon", expires: "2026-11-28" }] });
assert.equal(popupOf(quiet, pc, none, NOW).id, "soon", "not one only for the list, nor one past its day");
assert.equal(popupOf(quiet, pc, none, Date.parse("2026-11-28T00:00:00Z")), null);
// a reader's first look: its newest comes up, its others from before count as shown to it
assert.deepEqual(firstLook(feed, pc, [], NOW), ["hello"], "the TV's post isn't the computer's to have seen");
assert.equal(popupOf(feed, pc, { ids: firstLook(feed, pc, [], NOW), at: 0 }, NOW).id, "telegram");
assert.deepEqual(firstLook(feed, ["tv"], [], NOW), ["telegram", "hello"], "the TV's newest is its own");
assert.deepEqual(firstLook(feed, pc, ["telegram"], NOW), ["telegram"], "the device has shown the newest already, in another Foxhole: the next one comes up");
assert.deepEqual(firstLook(quiet, pc, [], Date.parse("2026-11-29T00:00:00Z")), ["soon", "telegram", "hello"], "none to come up: all shown");
assert.deepEqual(withSeen({ ids: ["hello"], at: 5 }, "telegram", NOW, true), { ids: ["hello", "telegram"], at: NOW });
assert.deepEqual(withSeen({ ids: ["hello"], at: 5, first: { tv: ["a"] } }, "hello", NOW, false), { ids: ["hello"], at: 5, first: { tv: ["a"] } }, "read from the list: the next doesn't wait for it");
assert.deepEqual(parseSeen(JSON.stringify({ ids: ["hello", 5, "Not An Id", "telegram"], at: 7, more: 1 })), { ids: ["hello", "telegram"], at: 7, first: {} });
assert.deepEqual(parseSeen(JSON.stringify({ ids: [], first: { "desktop+linux": ["hello", 5, "No Id"], "Not A Reader": ["a"], tv: "hello", terminal: [] } })), { ids: [], at: 0, first: { "desktop+linux": ["hello"], terminal: [] } });
for (const bad of [null, "", "[]", "{}", JSON.stringify({ ids: "hello" })]) assert.equal(parseSeen(bad), null, String(bad));
// what a reader has been shown: what the device has, in any Foxhole on it, and what was there before its own first look
assert.equal(readerKey(pc), "desktop+linux");
assert.deepEqual(shownTo({ ids: ["a"], at: 3, first: { "desktop+linux": ["b"], tv: ["c"] } }, pc), { ids: ["a", "b"], at: 3 });
assert.deepEqual(shownTo({ ids: ["a"], at: 3, first: {} }, ["tv"]), { ids: ["a"], at: 3 });
// two Foxholes on one computer (the app, and the terminal's) keep what they show in one file: what either has shown, the later closing, each one's first look
assert.deepEqual(withKept({ ids: ["hello", "mine"], at: 5, first: { app: ["x"], both: ["m"] } }, { ids: ["hello", "theirs"], at: 9, first: { term: ["y"], both: ["t"] } }),
  { ids: ["hello", "theirs", "mine"], at: 9, first: { term: ["y"], both: ["t", "m"], app: ["x"] } });
assert.deepEqual(withKept({ ids: ["mine"], at: 9, first: {} }, { ids: [], at: 5, first: {} }), { ids: ["mine"], at: 9, first: {} });
assert.deepEqual(withKept(null, { ids: ["theirs"], at: 1, first: {} }), { ids: ["theirs"], at: 1, first: {} });
assert.deepEqual(withKept({ ids: ["mine"], at: 5, first: {} }, null), { ids: ["mine"], at: 5, first: {} });
assert.equal(withKept(null, null), null);
// a computer's app and its terminal, the newest post for one of them alone: each one's first look brings up its own newest, whichever looks first
{
  const both = feedOf({ ...data, posts: [{ ...older, id: "app-only", date: "2026-11-26", platforms: ["desktop"] }, { ...older, id: "everyone", date: "2026-11-24" }, older] });
  const term = ["terminal", "linux"];
  for (const order of [[term, pc], [pc, term]]) {
    const kept = { ids: [], at: 0, first: {} };
    for (const on of order) kept.first[readerKey(on)] = firstLook(both, on, kept.ids, NOW);
    assert.equal(popupOf(both, pc, shownTo(kept, pc), NOW).id, "app-only", `the app's, ${readerKey(order[0])} first`);
    assert.equal(popupOf(both, term, shownTo(kept, term), NOW).id, "everyone", `the terminal's, ${readerKey(order[0])} first`);
  }
}

// the first of several that's good, each given a while before the next begins
const later = (v, ms) => () => new Promise((r) => setTimeout(() => r(v), ms));
assert.equal(await firstOf([later(null, 5), later("b", 5), later("c", 5)], Boolean, 500), "b", "one that fails: the next at once");
assert.equal(await firstOf([later("slow", 80), later("quick", 5)], Boolean, 20), "quick", "one that's slow: the next meanwhile");
assert.equal(await firstOf([later("only", 5), () => assert.fail("not asked")], Boolean, 500), "only");
assert.equal(await firstOf([later(null, 5), () => Promise.reject(new Error("down"))], Boolean, 10), null);
assert.equal(await firstOf([], Boolean), null);

// ── the posts written in a folder, built into a feed (sign-news.mjs) ──
const dir = mkdtempSync(join(tmpdir(), "foxhole-news-dir-"));
mkdirSync(join(dir, "media"));
mkdirSync(join(dir, "drafts"));
const put = (name, v) => writeFileSync(join(dir, name), typeof v === "string" || Buffer.isBuffer(v) ? v : JSON.stringify(v, null, 2));
put("media/tg.png", png(1200, 630));
put("media/poster.jpg", jpeg);
put("media/unused.gif", gif);
put("telegram.json", { date: tg.date, title: { fa: tg.title.fa, en: tg.title.en }, description: { en: tg.description.en.split("\n"), fa: tg.description.fa }, submitText: tg.submitText, submitUrl: tg.submitUrl, closeText: tg.closeText });
put("hello.json", { id: "hello", date: older.date, title: "Hello" }); // its description beside it, as Markdown
put("hello.md", "The first one.\n");
put("tv-remote.json", { date: forTv.date, title: forTv.title, description: forTv.description.en, platforms: ["tv"] });
put("drafts/later.json", { date: "2027-01-01", title: "Later", description: "Not yet." });
put("feed.json", "what was signed before: not a post");
let built = buildFeed(dir);
assert.deepEqual(built.problems, []);
assert.deepEqual(built.notes, ["media/unused.gif: no post shows it"]);
assert.deepEqual({ issued: data.issued, posts: built.posts, images: built.images }, { ...data, images: { "media/poster.jpg": pics["media/poster.jpg"], "media/tg.png": pics["media/tg.png"] } },
  "each file a post (its name the id), newest first, its texts by language; the pictures they show, by what they are");
assert.deepEqual(buildFeed(dir, { drafts: true }).posts.map((p) => p.id), ["later", "tv-remote", "telegram", "hello"]);
// what's wrong with one is said, with its file
put("media/big.png", png(100, 100, LIMITS.picture));
put("media/really.png", gif);
put("media/text.png", "not a picture at all, whatever its name says of it");
put("bad.json", { date: "27 Nov", title: { en: "T", de: "T" }, description: { fa: "متن ![a](media/missing.png) ![b](https://example.com/b.png) ![c](media/big.png) ![d](media/really.png) ![e](media/text.png)" },
  submitText: "Go", submitURL: "https://example.com", platforms: ["ios"], expires: "never", popup: "no" });
put("Bad Name.json", { date: "2026-11-01", title: "T", description: "D", submitText: "Go", submitUrl: "http://example.com" });
put("telegram-again.json", { id: "telegram", date: "2026-11-01", title: "T", description: "<b>D</b> [x](http://example.com)" });
put("broken.json", "{ not json");
put("list.json", "[]");
built = buildFeed(dir);
const wrong = (file, what) => assert.ok(built.problems.some((p) => p.startsWith(`${file}: `) && p.includes(what)), `${file}: ${what}\n${built.problems.join("\n")}`);
wrong("bad.json", `"submitURL" isn't something a post has`);
wrong("bad.json", `"date" must be its day`);
wrong("bad.json", `"title" has "de"`);
wrong("bad.json", "its title is in en and its description in fa");
wrong("bad.json", `"submitText" and "submitUrl" go together`);
wrong("bad.json", `"platforms" must be a list of`);
wrong("bad.json", `"expires" must be a day`);
wrong("bad.json", `"popup" must be true or false`);
wrong("bad.json", "the picture news/media/missing.png (fa) isn't there");
wrong("bad.json", `the picture "https://example.com/b.png" (fa) must be a file in news/media/`);
wrong("bad.json", "news/media/big.png is 601 KB: 600 KB at most");
wrong("bad.json", "news/media/really.png is a GIF picture: name it .gif");
wrong("bad.json", "news/media/text.png isn't a PNG, JPEG, GIF or WebP picture");
wrong("Bad Name.json", `its id "Bad Name"`);
wrong("Bad Name.json", `"submitUrl" must be an https address`);
wrong("telegram.json", `telegram-again.json has the id "telegram" too`);
wrong("broken.json", "isn't JSON");
wrong("list.json", "isn't a JSON object");
assert.ok(built.notes.includes("telegram-again.json: its description (en) has HTML, which shows as the text it is: Markdown only"));
assert.ok(built.notes.includes(`telegram-again.json: "http://example.com" (en) isn't a link in the apps: only https addresses are`));

// the repo's own: what's signed there is its key's, and is what its posts come to (one changed since isn't signed yet)
const repo = new URL("../news/", import.meta.url);
const repoDir = fileURLToPath(repo);
const ours = buildFeed(repoDir, { drafts: true });
assert.deepEqual(ours.problems, [], "the repo's posts, its drafts too, are as they should be");
if (existsSync(new URL("feed.json", repo))) {
  const kept = parseFeed(readFileSync(new URL("feed.json", repo), "utf8"));
  assert.ok(kept, "the repo's news/feed.json is signed with the key src/hot.ts trusts");
  const now = buildFeed(repoDir);
  assert.deepEqual({ posts: kept.posts, images: kept.images }, { posts: now.posts, images: now.images }, "news/feed.json is its posts as they are now: run node sign-news.mjs");
} else assert.deepEqual(buildFeed(repoDir).posts, [], "the repo has posts and no news/feed.json: run node sign-news.mjs");

// ── from a mirror to ~/.config, as it came; a post's pictures; what's been shown ──
const tls = mkdtempSync(join(tmpdir(), "foxhole-news-tls-"));
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(tls, "k.pem"), "-out", join(tls, "c.pem"), "-days", "1", "-subj", "/CN=localhost"], { stdio: "ignore" });
let served = signed(data);
const asked = [];
const files = { "/news/media/tg.png": png(1200, 630), "/news/media/poster.jpg": jpeg, "/old/media/tg.png": png(1, 1), "/old/media/poster.jpg": Buffer.from("a page that says it isn't there") };
const trickles = new Set(); // answers sent a byte at a time, without end
const mirror = https.createServer({ key: readFileSync(join(tls, "k.pem")), cert: readFileSync(join(tls, "c.pem")) }, (req, res) => {
  asked.push(req.url);
  if (req.url === "/news/feed.json") res.end(served);
  else if (files[req.url]) res.end(files[req.url]);
  else if (req.url === "/big") res.end(Buffer.alloc(50_000, 1));
  else if (req.url === "/bomb") res.writeHead(200, { "content-encoding": "gzip" }).end(gzipSync(Buffer.alloc(5_000_000))); // 5 MB of nothing, 5 KB on the way
  else if (req.url === "/trickle") {
    const timer = setInterval(() => res.write("x"), 50);
    trickles.add(timer);
    res.on("close", () => (clearInterval(timer), trickles.delete(timer)));
  } else res.writeHead(404).end();
});
await new Promise((r) => mirror.listen(0, "127.0.0.1", r));
const at = `https://127.0.0.1:${mirror.address().port}`;
// a small file's server can't fill the memory, nor keep the asking open: no more than `max` bytes, as sent or unpacked, and all of it `within` its time
assert.equal((await fetchBytes(`${at}/big`, { max: 50_000 })).length, 50_000);
assert.equal(await fetchBytes(`${at}/big`, { max: 49_999 }), null, "more than it may be");
assert.equal(await fetchBytes(`${at}/bomb`, { max: 100_000 }), null, "small on the way, too much unpacked");
assert.equal((await fetchBytes(`${at}/bomb`, { max: 5_000_000 })).length, 5_000_000);
const began = Date.now();
assert.equal(await fetchBytes(`${at}/trickle`, { within: 400 }), null, "a byte now and then, never the end: given up in its time");
assert.ok(Date.now() - began < 3000, `${Date.now() - began} ms`);
await new Promise((r) => setTimeout(r, 200));
assert.equal(trickles.size, 0, "and its connection closed");
assert.equal(await fetchAnswer(`${at}/no/such/file`), MISSING, "the server says it has none: told apart from no answer");
assert.equal(await fetchAnswer("https://127.0.0.1:9/none"), null);
asked.length = 0;
// the first mirror is behind: no feed yet, and other files where the pictures should be
NEWS_MIRRORS.splice(0, NEWS_MIRRORS.length, `${at}/old/feed.json`, `${at}/news/feed.json`);
trustForTest(publicKey);
const config = join(home, ".config", "foxhole-vpn");
const reader = { lang: "en", on: pc };
assert.equal(news(), null, "none yet");
assert.equal(newsState(reader), null);
assert.deepEqual(postList(reader), []);
assert.equal(newsLink("https://t.me/FoxKnocks"), false);
let told = 0;
onNews(() => told++);
await refreshNews();
assert.equal(told, 1, "a new one is told of");
assert.deepEqual(news(), data);
assert.equal(readFileSync(join(config, "news.json"), "utf8"), served, "kept as it came, signature and all");

// its newest post comes up once its pictures are here; the ones before it count as shown
let changed;
const ready = new Promise((r) => (changed = r));
let s = newsState(reader, changed);
const latest = { id: "telegram", date: "2026-11-20", lang: "en", title: "Foxhole is on Telegram" };
assert.deepEqual(s, { at: data.issued, count: 2, fresh: 1, latest, popup: null }, "its pictures first");
assert.deepEqual(JSON.parse(readFileSync(join(config, "news-seen.json"), "utf8")), { ids: [], at: 0, first: { "desktop+linux": ["hello"] } }, "the first look, kept: the app's, on this computer");
await ready;
s = newsState(reader, () => assert.fail("asked for once"));
assert.equal(s.popup.id, "telegram");
assert.deepEqual(s.popup, { ...en, fresh: true });
assert.deepEqual(postList(reader).map((p) => [p.id, p.fresh]), [["telegram", true], ["hello", false]]);
assert.deepEqual(postList({ lang: "fa", on: ["tv"] }).map((p) => [p.id, p.lang]), [["tv-remote", "en"], ["telegram", "fa"], ["hello", "en"]]);
const got = await postImages("telegram", "en");
assert.deepEqual(got, { [pics["media/tg.png"].sha256]: `data:image/png;base64,${png(1200, 630).toString("base64")}`, [pics["media/poster.jpg"].sha256]: `data:image/jpeg;base64,${jpeg.toString("base64")}` },
  "only the files the feed has the SHA-256 of: the first mirror's aren't them");
assert.deepEqual(readdirSync(join(config, "news")).sort(), Object.values(pics).map((p) => p.sha256).sort(), "kept, by what they are");
const before = asked.length;
assert.deepEqual(Object.keys(await postImages("telegram", "fa")), [pics["media/tg.png"].sha256], "the Persian shows one of them");
assert.equal(asked.length, before, "not got again");
assert.deepEqual(await postImages("hello", "en"), {});
assert.deepEqual(await postImages("no such post", "en"), {});
// what the apps may open of it
for (const url of ["https://t.me/FoxKnocks", "https://www.youtube.com/watch?v=aqz-KE-bpKQ", "https://github.com/Diercohen/foxhole-vpn"]) assert.equal(newsLink(url), true, url);
for (const url of ["https://t.me/Another", "https://example.com/", "t.me/FoxKnocks", null, 5]) assert.equal(newsLink(url), false, String(url));

// closed, or its button pressed: not again, and the next waits
postSeen("no such post", reader);
postSeen(5, reader);
assert.equal(newsState(reader).popup.id, "telegram");
// the terminal's foxhole tells of the same post (it shows no pictures: none waited for), in English, on this system
assert.deepEqual(TERMINAL.on, ["terminal", { win32: "windows", darwin: "mac" }[process.platform] ?? "linux"]);
assert.deepEqual(postUp(TERMINAL), { ...en, fresh: true });
assert.equal(postUp({ lang: "fa", on: ["terminal"] }).title, tg.title.fa);
const t0 = Date.now();
postSeen("telegram", reader);
const kept = JSON.parse(readFileSync(join(config, "news-seen.json"), "utf8"));
assert.deepEqual(kept.ids, ["telegram"]);
assert.deepEqual(kept.first, { "desktop+linux": ["hello"], tv: ["telegram", "hello"], "terminal+linux": ["hello"], terminal: ["hello"] }, "each reader's first look its own (in a test they're all on one device)");
assert.ok(kept.at >= t0 && kept.at <= Date.now());
assert.ok(!readdirSync(config).some((f) => f.endsWith(".new")), "written beside it, then put in its place");
assert.deepEqual(newsState(reader), { at: data.issued, count: 2, fresh: 0, latest, popup: null });
assert.equal(postUp(TERMINAL), null, "closed in the app: the terminal doesn't tell of it either");
// another Foxhole here kept one of its own meanwhile: it's still in the file as this one keeps another
writeFileSync(join(config, "news-seen.json"), JSON.stringify({ ids: [...kept.ids, "theirs"], at: kept.at + 5, first: { ...kept.first, "terminal+mac": ["theirs"] } }));
postSeen("hello", reader);
assert.deepEqual(JSON.parse(readFileSync(join(config, "news-seen.json"), "utf8")), { ids: [...kept.ids, "theirs", "hello"], at: kept.at + 5, first: { ...kept.first, "terminal+mac": ["theirs"] } });
assert.deepEqual(newsState({ lang: "fa", on: ["tv"] }).latest, { id: "tv-remote", date: "2026-11-25", lang: "en", title: "On your TV" }, "the newest for them, in the language they read it in");
assert.deepEqual(postList(reader).map((p) => p.fresh), [false, false]);

// a newer feed: a post since comes up once the last one's wait is over; the pictures no post shows any more are gone
const newer = { issued: "2026-11-28T09:00:00.000Z", posts: [{ id: "youtube", date: "2026-11-28", title: { en: "Now on YouTube" }, description: { en: "https://www.aparat.com/v/jipxd7j" } }, { ...tg, description: { en: "Join us.\n\n![The channel](media/tg.png)" } }, older], images: { "media/tg.png": pics["media/tg.png"] } };
served = signed(newer);
await refreshNews();
assert.equal(told, 1, "not asked again within the hour");
assert.equal(news().issued, data.issued);

// ── in a terminal (tui.ts postLines): a post's words as lines, a picture as what it's said to show, a video as its address ──
const { postLines } = await import("../dist/tui.js");
const wordy = feedOf({
  issued: data.issued,
  posts: [{
    id: "wordy", date: "2026-11-28", title: "T",
    description: "One **bold** [link](https://example.com/a) and a line's end  \nits next line, long enough to wrap around.\n\n![The fox](media/a.png)\n\n![](media/a.png)\n\n[![Step by step](media/a.png)](https://youtu.be/aqz-KE-bpKQ)\n\n" +
      "https://www.aparat.com/v/jipxd7j\n\n# In short\n\n1. First, with words enough to go round the end of the line\\\n   and a line of its own\n   - inside\n2. Second\n\n```\ncode --here\n```\n\nEnd\x1b[31m\x07.",
  }],
  images: { "media/a.png": { sha256: "ab".repeat(32), type: "png", size: 10, w: 4, h: 2 } },
});
const lines = postLines(viewOf(wordy, wordy.posts[0], "en", true), 40);
assert.deepEqual(lines.map((l) => l.replace(/\x1b\]8;;[^\x1b]*\x1b\\|\x1b\[[0-9;]*m/g, "")), [
  "One bold link and a line's end", "its next line, long enough to wrap", "around.", "",
  "[The fox]", "", // a picture is what it shows; one that says nothing isn't there
  "Step by step", "▶ YouTube: https://www.youtube.com/wat…", "", "▶ Aparat: https://www.aparat.com/v/ji…", "",
  "In short", "",
  "1. First, with words enough to go round", "   the end of the line", "   and a line of its own", "  • inside", "2. Second", "",
  "  code --here", "",
  "End[31m.", // nothing that would set the terminal's colors, or ring its bell
]);
assert.deepEqual(lines.flatMap((l) => [...l.matchAll(/\x1b\]8;;([^\x1b]+)\x1b\\/g)].map((m) => m[1])), ["https://example.com/a", "https://www.youtube.com/watch?v=aqz-KE-bpKQ", "https://www.aparat.com/v/jipxd7j"], "its links, whole, to click");
assert.ok(lines.every((l) => l.replace(/\x1b\]8;;[^\x1b]*\x1b\\|\x1b\[[0-9;]*m/g, "").length <= 40), "none wider than asked");
// a word longer than a line (an address) goes on over the next ones, each part of it the whole link
const long = `https://example.com/${"b".repeat(70)}`;
const over = feedOf({ issued: data.issued, posts: [{ id: "long", date: "2026-11-28", title: "T", description: `See ${long} now.` }] });
const cut = postLines(viewOf(over, over.posts[0], "en", true), 40);
assert.deepEqual(cut.map((l) => l.replace(/\x1b\]8;;[^\x1b]*\x1b\\|\x1b\[[0-9;]*m/g, "")), ["See", long.slice(0, 40), long.slice(40, 80), `${long.slice(80)} now.`]);
assert.deepEqual(cut.map((l) => [...l.matchAll(/\x1b\]8;;([^\x1b]+)\x1b\\/g)].map((m) => m[1])), [[], [long], [long], [long]]);
console.log("ok - news: signed, its posts checked, for whom and in which language, once each; built from its folder; kept, its pictures by their SHA-256; in a terminal, as lines");

// the rest in a run of its own (the hour between two looks at the mirrors is the module's): a feed kept from before, what was shown, a newer feed
const child = `
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  const assert = (await import("node:assert")).default;
  const { readFileSync, readdirSync, writeFileSync } = await import("node:fs");
  const { NEWS_MIRRORS, news, newsState, postList, postSeen, refreshNews, trustForTest, GAP_MS } = await import(${JSON.stringify(new URL("../dist/news.js", import.meta.url).href)});
  const { createPublicKey } = await import("node:crypto");
  trustForTest(createPublicKey(${JSON.stringify(publicKey.export({ type: "spki", format: "pem" }))}));
  NEWS_MIRRORS.splice(0, NEWS_MIRRORS.length, ${JSON.stringify(`${at}/news/feed.json`)});
  const reader = { lang: "en", on: ["desktop", "linux"] };
  assert.equal(news().issued, ${JSON.stringify(data.issued)}, "kept from the run before");
  assert.deepEqual(postList(reader).map((p) => p.fresh), [false, false]);
  await refreshNews();
  assert.equal(news().issued, ${JSON.stringify(newer.issued)});
  assert.deepEqual(postList(reader).map((p) => [p.id, p.fresh]), [["youtube", true], ["telegram", false], ["hello", false]]);
  assert.equal(newsState(reader).popup, null, "the last one was closed just now");
  assert.equal(newsState(reader, () => {}, Date.now() + GAP_MS).popup.id, "youtube");
  assert.deepEqual(readdirSync(${JSON.stringify(join(config, "news"))}), [${JSON.stringify(pics["media/tg.png"].sha256)}], "the poster no post shows any more is gone");
  // it was given as the one to bring up: closed, the next waits from then, though by this clock it isn't the one to bring up (as when a newer feed came while it was open)
  const seenFile = ${JSON.stringify(join(config, "news-seen.json"))};
  const before = JSON.parse(readFileSync(seenFile, "utf8")).at;
  await new Promise((r) => setTimeout(r, 20));
  postSeen("youtube", reader);
  const after = JSON.parse(readFileSync(seenFile, "utf8"));
  assert.ok(after.at > before && after.ids.includes("youtube"), "the wait begins at its closing");
  console.log("ok");
`;
/** A script in a Node of its own, while the stand-in mirror here goes on answering: what it printed. */
const run = (script, env) => new Promise((resolve, reject) => execFile(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, ...env }, encoding: "utf8" }, (err, out, errOut) => (err ? reject(new Error(errOut)) : resolve(out.trim()))));
assert.equal(await run(child, { HOME: home }), "ok");

// before the first post there's no feed.json: the mirrors say so, and that's an answer (the next look is in 6 hours, not 10 minutes, and no relay is asked)
const emptyHome = mkdtempSync(join(tmpdir(), "foxhole-news-none-"));
const none404 = `
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  const assert = (await import("node:assert")).default;
  const { logLines } = await import(${JSON.stringify(new URL("../dist/log.js", import.meta.url).href)});
  const { NEWS_MIRRORS, news, newsState, postList, refreshNews } = await import(${JSON.stringify(new URL("../dist/news.js", import.meta.url).href)});
  NEWS_MIRRORS.splice(0, NEWS_MIRRORS.length, ${JSON.stringify(`${at}/none/feed.json`)}, ${JSON.stringify(`${at}/nowhere/feed.json`)});
  await refreshNews();
  await refreshNews(); // it was answered: not asked again within the hour
  assert.equal(news(), null);
  assert.equal(newsState({ lang: "en", on: ["desktop", "linux"] }), null);
  assert.deepEqual(postList({ lang: "en", on: ["desktop", "linux"] }), []);
  assert.deepEqual(logLines.filter((l) => /news/.test(l)), [], "nothing amiss to write down");
  console.log("ok");
`;
asked.length = 0;
assert.equal(await run(none404, { HOME: emptyHome }), "ok");
assert.deepEqual(asked.sort(), ["/none/feed.json", "/nowhere/feed.json"], "each mirror asked once");

// FOXHOLE_NEWS: a folder's signed feed in place of the mirrors', its pictures from there, and nothing kept of what's shown
const previewHome = mkdtempSync(join(tmpdir(), "foxhole-news-preview-"));
const folder = mkdtempSync(join(tmpdir(), "foxhole-news-folder-"));
mkdirSync(join(folder, "media"));
writeFileSync(join(folder, "feed.json"), signed(data));
writeFileSync(join(folder, "media", "tg.png"), png(1200, 630));
const preview = `
  const assert = (await import("node:assert")).default;
  const { existsSync } = await import("node:fs");
  const { news, newsState, postImages, postSeen, refreshNews, trustForTest } = await import(${JSON.stringify(new URL("../dist/news.js", import.meta.url).href)});
  const { createPublicKey } = await import("node:crypto");
  trustForTest(createPublicKey(${JSON.stringify(publicKey.export({ type: "spki", format: "pem" }))}));
  const reader = { lang: "fa", on: ["android"] };
  await refreshNews(); // asks no mirror
  assert.equal(news().issued, ${JSON.stringify(data.issued)});
  await new Promise((r) => newsState(reader, r));
  assert.equal(newsState(reader).popup.title, ${JSON.stringify(tg.title.fa)});
  assert.deepEqual(Object.keys(await postImages("telegram", "fa")), [${JSON.stringify(pics["media/tg.png"].sha256)}]);
  postSeen("telegram", reader);
  assert.equal(newsState(reader).popup, null);
  assert.ok(!existsSync(${JSON.stringify(join(previewHome, ".config", "foxhole-vpn", "news-seen.json"))}), "nothing kept: it comes up again on the next start");
  assert.ok(!existsSync(${JSON.stringify(join(previewHome, ".config", "foxhole-vpn", "news.json"))}));
  console.log("ok");
`;
assert.equal(await run(preview, { HOME: previewHome, FOXHOLE_NEWS: folder }), "ok");
mirror.close();
console.log("ok - news: a newer feed after a restart, a folder's in place of the mirrors'");
