// Foxhole's part in Mozilla's sign-in page, in the page's own world: the desktop's sign-in window puts it there
// (signinwindow.js), and the phone's page (mobile's ui/SignIn.kt, as its app's signinpage.js). Once the code from the
// email is in, the user's part is over, but Mozilla's page doesn't say so: its own last step fails there (an OAuth code
// no one would use) and it shows a red alert, "Something went wrong. Please close this tab and try again.", while
// Foxhole is still asking Mozilla whether the sign-in's confirmed, then signing in with it. So this covers Mozilla's
// page with Foxhole's own: "One moment…" from when the page has heard from Mozilla that the code's right (or its last
// step is over), and Foxhole's asked to look at once (fxalogin.ts PageSignIn look); then "Signed in", once Foxhole says
// the session's confirmed, till the window closes by itself. Not confirmed after all, Mozilla's page is shown again.
//
// What the page hears from Mozilla is only watched (the browser's list of what it loaded): nothing of Mozilla's page is
// changed, nor its own requests. The cover is drawn outside its <body>, in a shadow root, styled from here (the page's
// policy allows no style sheets of others). Written for the oldest WebView that runs Mozilla's page (Chrome 80).
(() => {
  "use strict";
  if (location.origin !== "https://accounts.firefox.com" || window.foxholeSignInPage) return;

  /** The way out to Foxhole: the desktop window's (signin.cjs, a function), the phone's (SignIn.kt, with postMessage). */
  const post = (m) => {
    try {
      const out = window.foxholeSignIn;
      const json = JSON.stringify(m);
      if (typeof out === "function") out(json);
      else if (out && typeof out.postMessage === "function") out.postMessage(json);
    } catch (e) {
      // no way out: Foxhole asks Mozilla every few seconds anyway
    }
  };

  const API = "https://api.accounts.firefox.com/v1";
  const WAIT_MS = 20000; // "One moment…" with no word from Foxhole: Mozilla's page again (Foxhole can't reach Mozilla, say)
  const words = { wait: "One moment…", done: "Signed in", doneText: "Foxhole is finishing up. This page closes by itself." };
  let rtl = false; // the words are Persian
  let calm = false; // Settings → Reduce Motion: what comes and goes fades in place; the spinner still turns
  let state = "none"; // what covers Mozilla's page: none, wait ("One moment…"), done ("Signed in")
  let asked = 0; // the last question to Foxhole that "One moment…" waits on
  let giveUp = 0;

  /** "One moment…": the user's part is over as far as the page knows, and Foxhole's asked whether Mozilla agrees. */
  const wait = () => {
    if (state === "done") return;
    post({ t: "wait", n: ++asked });
    clearTimeout(giveUp);
    giveUp = setTimeout(() => state === "wait" && show("none"), WAIT_MS);
    if (state !== "wait") show("wait");
  };

  /** What the page has heard from Mozilla's account server, each answer as it ends. */
  const heard = (entry) => {
    const url = String(entry.name);
    if (url.indexOf(API + "/") !== 0) return;
    const path = url.slice(API.length).split("?")[0];
    const ok = entry.responseStatus >= 200 && entry.responseStatus < 300; // not said by a WebView before Chrome 109
    // the code from the email was right; or the page's last step is over, whichever way: there's nothing more to type
    // (a sign-in with a second step is confirmed to Foxhole by the page itself, before that last step)
    if ((path === "/session/verify_code" && ok) || path === "/oauth/authorization") wait();
  };
  try {
    new PerformanceObserver((list) => list.getEntries().forEach(heard)).observe({ entryTypes: ["resource"] });
  } catch (e) {
    // a WebView without it: the cover comes once Foxhole has asked Mozilla by itself
  }

  // ── The cover ────────────────────────────────────────────────────────────────────────────────────────────
  const SVG = "http://www.w3.org/2000/svg";
  const INK = "#f6f3fb", FOX = "#ff7a1a", MINT = "#2ef2b0"; // the window's own (style.css)
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", Vazirmatn, sans-serif';
  const OUT = "cubic-bezier(0.16, 1, 0.3, 1)";
  let cover = null; // its parts, while it's there

  const el = (tag, css, text) => {
    const e = document.createElement(tag);
    e.style.cssText = css;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const svg = (tag, attrs) => {
    const e = document.createElementNS(SVG, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  };
  /** An animation, where the WebView has them; its end state stays either way (set by the caller). */
  const animate = (e, frames, options) => {
    try {
      return e.animate(frames, options);
    } catch (err) {
      return null;
    }
  };

  /** Keys go nowhere while the page is covered: an Enter would send Mozilla's form again. */
  const swallow = (e) => {
    e.stopPropagation();
    e.preventDefault();
  };

  function build() {
    const host = el("div", "all: initial; position: fixed; top: 0; right: 0; bottom: 0; left: 0; z-index: 2147483647; display: block;");
    const root = host.attachShadow ? host.attachShadow({ mode: "closed" }) : host;
    const panel = el(
      "div",
      "position: absolute; top: 0; right: 0; bottom: 0; left: 0; box-sizing: border-box; padding: 32px 28px; display: flex; flex-direction: column;" +
        " align-items: center; justify-content: center; text-align: center; overflow: hidden; cursor: default; -webkit-user-select: none; user-select: none;" +
        " background: radial-gradient(120% 80% at 50% 0%, #1c1230 0%, #0d0916 46%, #07060c 100%); color: " + INK + "; font: 16px/1.5 " + FONT + ";",
    );
    panel.setAttribute("role", "status");
    panel.setAttribute("aria-live", "polite");
    // the ring: a track, the arc that turns round it while Foxhole works, and the check once it's signed in
    const ring = el("div", "position: relative; width: 88px; height: 88px; flex: none;");
    const still = svg("svg", { width: 88, height: 88, viewBox: "0 0 88 88", "aria-hidden": "true" });
    still.style.cssText = "position: absolute; top: 0; left: 0; display: block;";
    const track = svg("circle", { cx: 44, cy: 44, r: 38, fill: "none", "stroke-width": 4 });
    const check = svg("path", { d: "M29 45.5l10.5 10.5L60 34", fill: "none", stroke: MINT, "stroke-width": 5, "stroke-linecap": "round", "stroke-linejoin": "round" });
    still.appendChild(track);
    still.appendChild(check);
    const turning = svg("svg", { width: 88, height: 88, viewBox: "0 0 88 88", "aria-hidden": "true" });
    turning.style.cssText = "position: absolute; top: 0; left: 0; display: block;";
    const arc = svg("circle", { cx: 44, cy: 44, r: 38, fill: "none", "stroke-width": 4, "stroke-linecap": "round", "stroke-dasharray": "58 181" });
    turning.appendChild(arc);
    ring.appendChild(still);
    ring.appendChild(turning);
    const title = el("div", "margin: 26px 0 0; max-width: 420px; font-size: 24px; line-height: 1.25; font-weight: 700; letter-spacing: -0.01em; text-wrap: balance;");
    title.setAttribute("role", "heading");
    title.setAttribute("aria-level", "1");
    const text = el("div", "margin: 10px 0 0; max-width: 360px; font-size: 15.5px; line-height: 1.55; color: rgba(246, 243, 251, 0.7); text-wrap: balance;");
    panel.appendChild(ring);
    panel.appendChild(title);
    panel.appendChild(text);
    root.appendChild(panel);
    animate(turning, [{ transform: "rotate(0deg)" }, { transform: "rotate(360deg)" }], { duration: 1000, iterations: Infinity, easing: "linear" });
    animate(panel, [{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: "ease-out" }); // quick: Mozilla's alert may be a moment away
    return { host, panel, track, check, arc, title, text, was: "", scroll: "" };
  }

  /** The cover, as `to` has it; none: Mozilla's page again. */
  function show(to) {
    state = to;
    if (to === "none") {
      const c = cover;
      cover = null;
      if (!c) return;
      window.removeEventListener("keydown", swallow, true);
      if (document.body) document.body.inert = false;
      document.documentElement.style.overflow = c.scroll;
      const gone = animate(c.panel, [{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: "ease-in", fill: "forwards" });
      if (gone) gone.onfinish = () => c.host.remove();
      else c.host.remove();
      return;
    }
    if (!cover) {
      cover = build();
      // what's under it is out of reach: no click, no key, no focus (inert: Chrome 102; the keys either way), and
      // nothing to scroll (the page's scroll bar would show beside the cover)
      window.addEventListener("keydown", swallow, true);
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      if (document.body) document.body.inert = true;
      cover.scroll = document.documentElement.style.overflow;
      document.documentElement.style.overflow = "hidden";
      document.documentElement.appendChild(cover.host);
    }
    const c = cover;
    const done = to === "done";
    c.host.setAttribute("data-foxhole-signin", to); // (a test reads it)
    c.panel.setAttribute("dir", rtl ? "rtl" : "ltr");
    c.title.textContent = done ? words.done : words.wait;
    c.text.textContent = words.doneText; // its room is kept while waiting: the ring stays where it is as the words come
    c.text.style.visibility = done ? "visible" : "hidden";
    c.track.setAttribute("stroke", done ? "rgba(46, 242, 176, 0.22)" : "rgba(255, 255, 255, 0.1)");
    c.arc.setAttribute("stroke", done ? MINT : FOX);
    c.check.style.opacity = done ? "1" : "0";
    if (done && c.was !== "done") {
      // the check: drawn, and the words up into place; with Reduce Motion, it fades in where it is
      if (calm) animate(c.check, [{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: "ease-out" });
      else {
        c.check.style.strokeDasharray = "45";
        animate(c.check, [{ strokeDashoffset: 45 }, { strokeDashoffset: 0 }], { duration: 420, easing: OUT });
        animate(c.title, [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 320, easing: OUT });
      }
      animate(c.text, [{ opacity: 0 }, { opacity: 1 }], { duration: 320, delay: calm ? 0 : 80, easing: "ease-out", fill: "backwards" });
    }
    c.was = to;
  }

  /**
   * Foxhole's word (signinwindow.js, SignIn.kt): its words for the cover, in Settings' language (`words`, `rtl`), and
   * Reduce Motion (`calm`); `state` "done": the session's confirmed, and Foxhole's signing in with it; "none", with the
   * number of the question it answers (`n`): Mozilla says it isn't confirmed, so Mozilla's page is shown again.
   */
  window.foxholeSignInPage = (m) => {
    if (!m || typeof m !== "object") return;
    if (m.words && typeof m.words === "object") for (const k in words) if (typeof m.words[k] === "string" && m.words[k]) words[k] = m.words[k];
    if (typeof m.rtl === "boolean") rtl = m.rtl;
    if (typeof m.calm === "boolean") calm = m.calm;
    if (m.state === "done") {
      clearTimeout(giveUp);
      show("done");
    } else if (m.state === "none") {
      if (state !== "wait" || !(m.n >= asked)) return; // an answer from before the page's latest news, or nothing to take away
      clearTimeout(giveUp);
      show("none");
    } else if (state !== "none") show(state); // its words, again
  };
})();
