// node signinpage.test.mjs: Foxhole's part in Mozilla's sign-in page (signinpage.js), run on a stand-in for the page (a
// window, a document that keeps what's put in it, the browser's list of what the page loaded): when it covers Mozilla's
// page and asks Foxhole to look ("One moment…"), what Foxhole's word does to it ("Signed in"; Mozilla's page again),
// and that the page is as it was once the cover's gone. On the desktop window's way out (a function) and the phone's
// (postMessage), and in a WebView with none of what it draws with.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("signinpage.js", import.meta.url), "utf8");
// the oldest WebView that runs Mozilla's page (Chrome 80) reads it: nothing newer than it knows
assert.ok(!/\?\?=|\|\|=|&&=|\.replaceAll\(|\.at\(|#[a-z]\w*\s*[=(;]|\bstatic \{/.test(source), "no syntax a WebView of 2020 can't read");

const API = "https://api.accounts.firefox.com/v1";

/** An element that keeps what's done to it. */
function element(tag, bare = false) {
  const e = {
    tag, style: {}, attrs: {}, children: [], parent: null, textContent: "", animations: [], shadow: null,
    setAttribute: (k, v) => (e.attrs[k] = String(v)),
    getAttribute: (k) => e.attrs[k] ?? null,
    appendChild: (c) => (e.children.push(c), (c.parent = e), c),
    remove: () => e.parent && (e.parent.children.splice(e.parent.children.indexOf(e), 1), (e.parent = null)),
  };
  if (!bare) {
    e.attachShadow = () => (e.shadow = element("#shadow"));
    e.animate = (frames, options) => {
      const a = { frames, options, onfinish: null };
      e.animations.push(a);
      return a;
    };
  }
  return e;
}

/** A page at `origin`, with Foxhole's part put in it; `bridge`: its way out, "function" (the desktop's) or "object" (the phone's). */
function pageAt(origin, { bridge = "function", bare = false, observer = true } = {}) {
  const posted = [], timers = [], observers = [], keys = [];
  const html = element("html"), body = { inert: false }, focused = { blurred: 0, blur: () => focused.blurred++ };
  html.style.overflow = "auto"; // the page's own
  const win = {
    location: { origin },
    document: { documentElement: html, body, activeElement: focused, createElement: (t) => element(t, bare), createElementNS: (_ns, t) => element(t, bare) },
    setTimeout: (fn, ms) => timers.push({ fn, ms }),
    clearTimeout: (id) => id && (timers[id - 1] = null),
    addEventListener: (type, fn, capture) => keys.push({ type, fn, capture }),
    removeEventListener: (type, fn) => keys.splice(keys.findIndex((k) => k.type === type && k.fn === fn), 1),
    foxholeSignIn: bridge === "function" ? (json) => posted.push(JSON.parse(json)) : { postMessage: (json) => posted.push(JSON.parse(json)) },
  };
  if (observer)
    win.PerformanceObserver = class {
      constructor(cb) {
        this.cb = cb;
      }
      observe(o) {
        assert.equal(JSON.stringify(o), '{"entryTypes":["resource"]}'); // (the page's own object: not this file's kind)
        observers.push(this.cb);
      }
    };
  win.window = win;
  const run = () => vm.runInNewContext(source, win);
  run();
  const host = () => html.children[0] ?? null;
  const panel = () => (host()?.shadow ?? host())?.children[0];
  return {
    win, posted, timers, keys, html, body, focused, run,
    /** The page has heard from Mozilla: an answer ended. */
    heard: (path, status) => observers.forEach((cb) => cb({ getEntries: () => [{ name: path.startsWith("http") ? path : API + path, responseStatus: status }] })),
    say: (m) => win.foxholeSignInPage(m),
    /** What covers Mozilla's page: null, or its state and words. */
    cover: () => (host() ? { state: host().attrs["data-foxhole-signin"], title: panel().children[1].textContent, text: panel().children[2].style.visibility === "visible" ? panel().children[2].textContent : "", dir: panel().attrs.dir } : null),
    host, panel,
  };
}

// not on any page but Mozilla's sign-in (the Google and Apple sign-ins it offers open in the window too)
for (const origin of ["https://accounts.google.com", "https://appleid.apple.com", "https://www.mozilla.org", "http://accounts.firefox.com", "https://accounts.firefox.com.evil.example"]) {
  const other = pageAt(origin);
  assert.equal(other.win.foxholeSignInPage, undefined, origin);
  other.heard("/session/verify_code", 200);
  assert.deepEqual(other.posted, []);
}

for (const bridge of ["function", "object"]) {
  const p = pageAt("https://accounts.firefox.com", { bridge });
  assert.equal(typeof p.win.foxholeSignInPage, "function");
  assert.equal(p.cover(), null, "nothing over Mozilla's page to begin with");

  // what isn't the end of the user's part: other answers, a wrong code, other hosts
  p.heard("/account/status", 200);
  p.heard("/account/login?keys=true", 200);
  p.heard("/session/resend_code", 200);
  p.heard("/totp/exists", 200);
  p.heard("/session/verify_code", 400); // "Invalid or expired confirmation code": Mozilla's page says so itself
  p.heard("/session/verify_code", 0); // an answer the browser won't speak of
  p.heard("/session/verify_code", undefined); // a WebView before Chrome 109: it isn't known
  p.heard("https://accounts.firefox.com/v1/session/verify_code", 200);
  p.heard("https://api.accounts.firefox.com.evil.example/v1/session/verify_code", 200);
  p.heard(`${"https://example.com/".padEnd(API.length, "x")}/session/verify_code`, 200); // (as long as Mozilla's, up to its path)
  assert.deepEqual(p.posted, [], "nothing asked");
  assert.equal(p.cover(), null);

  // the code's right: covered at once, and Foxhole asked to look
  p.heard("/session/verify_code", 200);
  assert.deepEqual(p.posted, [{ t: "wait", n: 1 }]);
  assert.deepEqual(p.cover(), { state: "wait", title: "One moment…", text: "", dir: "ltr" });
  assert.equal(p.host().parent, p.html, "outside the page's <body>");
  assert.match(p.host().style.cssText, /position: fixed;.*z-index: 2147483647/);
  assert.ok(p.host().shadow, "in a shadow root: the page's styles don't reach it");
  // what's under it is out of reach, and doesn't scroll
  assert.equal(p.body.inert, true);
  assert.equal(p.focused.blurred, 1);
  assert.equal(p.html.style.overflow, "hidden");
  assert.deepEqual(p.keys.map((k) => [k.type, k.capture]), [["keydown", true]]);
  let swallowed = 0;
  p.keys[0].fn({ stopPropagation: () => swallowed++, preventDefault: () => swallowed++ });
  assert.equal(swallowed, 2, "an Enter doesn't send Mozilla's form again");

  // the page's last step ends (failed: its red alert is under the cover): asked again, the one cover stays
  p.heard("/oauth/authorization", 400);
  assert.deepEqual(p.posted.at(-1), { t: "wait", n: 2 });
  assert.equal(p.html.children.length, 1);
  // an answer from before the page's latest news doesn't take the cover away; nor one with no number
  p.say({ state: "none", n: 1 });
  p.say({ state: "none" });
  assert.equal(p.cover().state, "wait");
  // Foxhole's words, in Settings' language, as they come
  p.say({ words: { wait: "یک لحظه…", done: "وارد شدید", doneText: "تمام", junk: "x", title: 7 }, rtl: true, calm: true });
  assert.deepEqual(p.cover(), { state: "wait", title: "یک لحظه…", text: "", dir: "rtl" });
  // confirmed: "Signed in", till the window closes
  p.say({ state: "done" });
  assert.deepEqual(p.cover(), { state: "done", title: "وارد شدید", text: "تمام", dir: "rtl" });
  assert.equal(p.timers.filter(Boolean).length, 0, "nothing left to give up on");
  // ...whatever comes after: the page's last step ending, an old answer, junk
  p.heard("/oauth/authorization", 200);
  p.say({ state: "none", n: 99 });
  p.say(null);
  p.say("done");
  assert.equal(p.cover().state, "done");
  assert.equal(p.posted.length, 2, "nothing more asked");
  assert.equal(p.body.inert, true);
}

// not confirmed after all (Mozilla wants more): Mozilla's page again, as it was
{
  const p = pageAt("https://accounts.firefox.com");
  p.heard("/oauth/authorization", undefined); // its last step over, on a WebView that doesn't say how it ended
  assert.deepEqual(p.posted, [{ t: "wait", n: 1 }]);
  assert.equal(p.cover().state, "wait");
  p.say({ state: "none", n: 1 });
  assert.equal(p.panel().animations.at(-1).options.fill, "forwards", "it fades out");
  p.panel().animations.at(-1).onfinish();
  assert.equal(p.cover(), null);
  assert.equal(p.body.inert, false);
  assert.equal(p.html.style.overflow, "auto", "the page's own scrolling back");
  assert.deepEqual(p.keys, []);
  // and covered anew the next time
  p.heard("/session/verify_code", 204);
  assert.deepEqual(p.posted.at(-1), { t: "wait", n: 2 });
  assert.equal(p.cover().state, "wait");
  // no word from Foxhole (it can't reach Mozilla): the page isn't left covered
  const giveUp = p.timers.filter(Boolean);
  assert.deepEqual(giveUp.map((t) => t.ms), [20000]);
  giveUp[0].fn();
  p.panel()?.animations.at(-1).onfinish?.();
  assert.equal(p.cover(), null);
  assert.equal(p.body.inert, false);
  // Foxhole's word comes after all: "Signed in"
  p.say({ state: "done" });
  assert.deepEqual(p.cover(), { state: "done", title: "Signed in", text: "Foxhole is finishing up. This page closes by itself.", dir: "ltr" });
}

// "Signed in" with nothing asked first (a sign-in confirmed as the password's in, or by its second step)
{
  const p = pageAt("https://accounts.firefox.com");
  p.say({ words: { done: "Signed in!" }, state: "done" });
  assert.equal(p.cover().title, "Signed in!");
  assert.deepEqual(p.posted, []);
  // with Reduce Motion nothing moves into place: the check fades in where it is (the spinner still turns)
  const moves = (page) => JSON.stringify(page.panel().children.flatMap((c) => [c, ...c.children.flatMap((s) => [s, ...s.children])]).flatMap((e) => e.animations.map((a) => a.frames)));
  assert.match(moves(p), /translateY|strokeDashoffset/);
  const calm = pageAt("https://accounts.firefox.com");
  calm.say({ calm: true, state: "done" });
  assert.doesNotMatch(moves(calm), /translateY|strokeDashoffset/);
  assert.match(moves(calm), /rotate\(360deg\)/);
}

// put in twice (each page of the sign-in gets it; one may get it again): once
{
  const p = pageAt("https://accounts.firefox.com");
  const first = p.win.foxholeSignInPage;
  p.run();
  assert.equal(p.win.foxholeSignInPage, first);
  p.heard("/session/verify_code", 200);
  assert.deepEqual(p.posted, [{ t: "wait", n: 1 }], "asked once");
}

// a WebView with none of it (no shadow roots, no animations, no list of what it loaded; no way out): still "Signed in" when told
{
  const p = pageAt("https://accounts.firefox.com", { bare: true, observer: false });
  delete p.win.foxholeSignIn;
  p.say({ state: "done" });
  assert.equal(p.html.children.length, 1);
  assert.equal(p.html.children[0].children[0].children[1].textContent, "Signed in");
  p.say({ state: "none", n: 5 });
  assert.equal(p.html.children.length, 1, "it stays");
}
console.log("ok - signinpage.js: covers Mozilla's page once its code's right or its last step is over, asks Foxhole to look, says Signed in when told, and gives the page back when Mozilla hasn't confirmed");
