// Foxhole's news through the Controller (controller.js posts, postImages, postSeen, newsLink; the state's posts): a
// folder's signed feed (FOXHOLE_NEWS, as a post is looked at before it's pushed) read by the core in a throwaway HOME,
// with a test's own key in place of the developer's.
import assert from "node:assert";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = (process.env.HOME = mkdtempSync(join(tmpdir(), "foxhole-gui-news-"))); // userHome()
const folder = (process.env.FOXHOLE_NEWS = mkdtempSync(join(tmpdir(), "foxhole-gui-news-folder-")));
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
// a picture, as small as one comes: a PNG's first bytes
const png = Buffer.alloc(33);
Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x03, 0xc0, 0, 0, 0x01, 0xe0]).copy(png);
const sha = createHash("sha256").update(png).digest("hex");
const data = {
  issued: "2026-11-27T10:00:00.000Z",
  posts: [
    { id: "telegram", date: "2026-11-20", title: { en: "Foxhole is on Telegram", fa: "Foxhole در تلگرام" },
      description: { en: "Join **Fox Knocks**.\n\n![The channel](media/tg.png)\n\nhttps://www.aparat.com/v/jipxd7j\n\nMore on [GitHub](https://github.com/Diercohen/foxhole-vpn).", fa: "به **Fox Knocks** بپیوندید.\n\n![کانال](media/tg.png)" },
      submitText: { en: "Open Telegram", fa: "باز کردن تلگرام" }, submitUrl: "https://t.me/FoxKnocks", closeText: { en: "Not now", fa: "الان نه" } },
    { id: "hello", date: "2026-10-02", title: { en: "Hello" }, description: { en: "The first one." } },
    { id: "for-tv", date: "2026-11-25", title: { en: "On your TV" }, description: { en: "Use the remote." }, platforms: ["tv"] },
    { id: "for-terminal", date: "2026-11-26", title: { en: "In your terminal" }, description: { en: "Press e." }, platforms: ["terminal"] },
  ],
  images: { "media/tg.png": { sha256: sha, type: "png", size: png.length, w: 960, h: 480 } },
};
mkdirSync(join(folder, "media"));
const core = await import("./dist/news.js");
writeFileSync(join(folder, "feed.json"), JSON.stringify({ data, sig: sign(null, Buffer.from(core.SIGNED_AS + JSON.stringify(data)), privateKey).toString("base64") }));
writeFileSync(join(folder, "media", "tg.png"), png);
core.trustForTest(publicKey); // before the core reads anything

const { Controller } = await import("./controller.js");
const make = (android = null) => new Controller({ copy: () => {}, updates: { state: () => ({}), on() {} }, ...(android && { android }) });
const c = make();
let changes = 0;
c.on("change", () => changes++);

// the state's news: the desktop app's posts (not the TV's, nor the terminal's), the newest one to bring up once its picture is here
let s = c.state().posts;
assert.deepEqual({ ...s, popup: null }, { at: data.issued, count: 2, fresh: 1, latest: { id: "telegram", date: "2026-11-20", lang: "en", title: "Foxhole is on Telegram" }, popup: null });
if (!s.popup) await new Promise((r) => c.once("change", r)); // its picture first: the state says so by itself
s = c.state().posts;
assert.equal(s.popup.id, "telegram");
assert.deepEqual([s.popup.title, s.popup.submit, s.popup.url, s.popup.close, s.popup.lang, s.popup.fresh], ["Foxhole is on Telegram", "Open Telegram", "https://t.me/FoxKnocks", "Not now", "en", true]);
assert.deepEqual(s.popup.blocks.map((b) => b.kind), ["p", "img", "video", "p"]);
assert.deepEqual(s.popup.blocks[1], { kind: "img", depth: 0, spans: [], alt: "The channel", src: sha, w: 960, h: 480 });
assert.deepEqual(s.popup.blocks[2], { kind: "video", depth: 0, spans: [], site: "aparat", id: "jipxd7j", href: "https://www.aparat.com/v/jipxd7j" });
assert.doesNotThrow(() => JSON.stringify(c.state()), "the state goes to the window as JSON");

// Settings → News: every post, the newest first; a post's pictures, as data: URLs by their blocks' src
assert.deepEqual(c.posts().map((p) => [p.id, p.fresh]), [["telegram", true], ["hello", false]], "a device's first look: only the newest hasn't been shown");
assert.deepEqual(await c.postImages("telegram"), { [sha]: `data:image/png;base64,${png.toString("base64")}` });
assert.deepEqual(await c.postImages("hello"), {});
assert.deepEqual(await c.postImages("no such post"), {});
assert.deepEqual(await c.postImages({}), {});

// what the window may open of them: the addresses its posts link, nothing else
for (const url of ["https://t.me/FoxKnocks", "https://www.aparat.com/v/jipxd7j", "https://github.com/Diercohen/foxhole-vpn"]) assert.equal(c.newsLink(url), true, url);
for (const url of ["https://t.me/Another", "https://example.com/", "http://t.me/FoxKnocks", "javascript:alert(1)", "", null, undefined, {}]) assert.equal(c.newsLink(url), false, String(url));
// and what a TV without a browser shows of them: the address as a QR code, for a phone's camera
const code = c.postQr("https://t.me/FoxKnocks");
assert.ok(code.size >= 21 && /^M\d/.test(code.path), "a QR code, as the screens draw one");
for (const url of ["https://t.me/Another", "https://example.com/", "", null, undefined, {}]) assert.equal(c.postQr(url), null, String(url));

// closed, or its button pressed: not again, here or after a restart of the window
changes = 0;
c.postSeen("telegram");
assert.ok(changes >= 1, "the window's told");
assert.deepEqual(c.state().posts, { at: data.issued, count: 2, fresh: 0, latest: s.latest, popup: null });
assert.deepEqual(c.posts().map((p) => p.fresh), [false, false]);
c.postSeen("no such post");
c.postSeen(null);
assert.ok(!existsSync(join(home, ".config", "foxhole-vpn", "news-seen.json")), "a folder's news being looked at: nothing kept of what's shown");

// in Settings' language: Persian's reader gets the post's Persian, the English where a post has none
await c.setLang("fa");
assert.deepEqual(c.posts().map((p) => [p.id, p.lang, p.title]), [["telegram", "fa", "Foxhole در تلگرام"], ["hello", "en", "Hello"]]);
assert.deepEqual(Object.keys(await c.postImages("telegram")), [sha]);
assert.equal(c.state().posts.latest.title, "Foxhole در تلگرام");

// a TV has its own, and a phone neither's
assert.deepEqual(make({ tv: true }).posts().map((p) => p.id), ["for-tv", "telegram", "hello"]);
assert.deepEqual(make({ tv: false }).posts().map((p) => p.id), ["telegram", "hello"]);
// ── the window's frames (videoframes.js): what a player may ask for, and how it reaches its site
{
  const { VIDEO_FRAMES, frameProxy, frameRouter, guardFrames } = await import("./videoframes.js");
  const calls = [];
  const ses = {
    setPermissionRequestHandler: (h) => (ses.request = h),
    setPermissionCheckHandler: (h) => (ses.check = h),
    webRequest: { onBeforeSendHeaders: (filter, h) => ((ses.filter = filter), (ses.headers = h)) },
    clearStorageData: (o) => (calls.push(["clear", o]), Promise.resolve()),
    setProxy: (o) => (calls.push(["proxy", o]), Promise.resolve()),
    closeAllConnections: () => (calls.push(["closed"]), Promise.resolve()),
  };
  guardFrames(ses, "https://github.com/Diercohen/foxhole-vpn/");
  const page = "file:///opt/Foxhole/resources/app.asar/renderer/index.html";
  const asks = (permission, details) => new Promise((r) => ses.request(null, permission, r, details));
  assert.equal(await asks("media", { isMainFrame: true, requestingUrl: page }), true, "the page's own camera (a QR code)");
  for (const requestingUrl of ["https://www.youtube-nocookie.com/embed/x", "about:blank", "blob:https://www.aparat.com/1", "data:text/html,x", "file:///etc/passwd", page, undefined]) {
    assert.equal(await asks("media", { isMainFrame: false, requestingUrl }), false, `a frame's camera: ${requestingUrl}`);
    assert.equal(await asks("fullscreen", { isMainFrame: false, requestingUrl }), true, `a frame's full screen: ${requestingUrl}`);
  }
  assert.equal(await asks("geolocation", { isMainFrame: true, requestingUrl: "https://www.aparat.com/" }), false, "the window somewhere else (it never is)");
  assert.equal(await asks("notifications", undefined), false);
  assert.equal(ses.check(null, "media", "file:///", { isMainFrame: true }), true);
  assert.equal(ses.check(null, "media", "https://www.aparat.com", { isMainFrame: false }), false);
  assert.equal(ses.check(null, "clipboard-read", "file:///", { isMainFrame: false }), false, "a frame of a file's origin, were there one");
  assert.equal(ses.check(null, "media", null, undefined), false);
  assert.equal(ses.check(null, "fullscreen", "https://www.youtube-nocookie.com", { isMainFrame: false }), true);
  // YouTube's player is told who shows it; Aparat's isn't asked that
  assert.deepEqual(ses.filter, { urls: [`${VIDEO_FRAMES.youtube}/embed/*`] });
  ses.headers({ requestHeaders: { Accept: "*/*" } }, (r) => assert.deepEqual(r, { requestHeaders: { Accept: "*/*", Referer: "https://github.com/Diercohen/foxhole-vpn/" } }));
  assert.deepEqual(calls.filter(([what]) => what === "clear").map(([, o]) => o), [{ storages: ["cookies"] }, { origin: VIDEO_FRAMES.youtube }, { origin: VIDEO_FRAMES.aparat }]);
  // through the VPN while it's on, the names looked up there; the connections of the other way aren't used again
  assert.deepEqual(frameProxy(null), { mode: "system" });
  assert.deepEqual(frameProxy({ host: "127.0.0.1", port: 40123 }), { mode: "fixed_servers", proxyRules: "socks5://127.0.0.1:40123" });
  assert.deepEqual(frameProxy({ host: "::1", port: 1080 }), { mode: "fixed_servers", proxyRules: "socks5://[::1]:1080" });
  calls.length = 0;
  const route = frameRouter(ses);
  route(null); // as it started: nothing to set
  route({ host: "127.0.0.1", port: 40123 });
  route({ host: "127.0.0.1", port: 40123 });
  await new Promise((r) => setTimeout(r, 10));
  route(null);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(calls, [["proxy", { mode: "fixed_servers", proxyRules: "socks5://127.0.0.1:40123" }], ["closed"], ["proxy", { mode: "system" }], ["closed"]]);
}

console.log("ok - the news through the Controller: the state's posts, the list, a post's pictures, what's shown, its links, by language and device");
process.exit(0);
