// The website's window (docs/app/, made by gui/site-demo.mjs) in use, by itself: a pointer that isn't the visitor's goes
// about it, looks at the Locations, connects in whole-system mode, goes to Proxy only, disconnects, and starts over. The
// window answers as it does, from the stand-in core's states (site-core.js): the fox follows the pointer, and what it's
// over lights up as on a hover. Visitors can't touch it: the page (docs/index.html) makes it inert.
// The page says when it's on screen ("play", "pause"), how small it's drawn ("scale"), and the latest release ("version").
(() => {
  const core = window.siteCore;
  if (!core) return;
  const $ = (s) => document.querySelector(s);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ── Hover and press, for a pointer the browser doesn't know: each :hover and :active rule again, for classes ──
  const css = [];
  const walk = (rules, wrap) => {
    for (const r of rules) {
      if (r instanceof CSSStyleRule && /:(hover|active)\b/.test(r.selectorText))
        css.push(wrap(`${r.selectorText.replace(/:hover\b/g, ".site-hover").replace(/:active\b/g, ".site-active")} { ${r.style.cssText} }`));
      else if (r instanceof CSSMediaRule) walk(r.cssRules, (t) => wrap(`@media ${r.conditionText} { ${t} }`));
    }
  };
  for (const sheet of document.styleSheets) {
    try {
      walk(sheet.cssRules, (t) => t);
    } catch {} // another origin's: none here
  }
  // the pointer: an arrow, a size the same on screen however small the window's drawn (--k); a ring where it clicks
  css.push(`
    .site-cursor { position: fixed; left: 0; top: 0; z-index: 2147483647; width: calc(24px * var(--k, 1)); height: calc(24px * var(--k, 1));
      pointer-events: none; opacity: 0; transition: opacity 0.5s; filter: drop-shadow(0 2px 3px rgba(0, 0, 0, 0.5)); will-change: transform; }
    .site-cursor.on { opacity: 1; }
    .site-cursor svg { display: block; width: 100%; height: 100%; transform-origin: 17% 8%; transition: transform 0.12s; }
    .site-cursor.down svg { transform: scale(0.82); }
    .site-ring { position: fixed; left: 0; top: 0; z-index: 2147483646; width: calc(46px * var(--k, 1)); height: calc(46px * var(--k, 1));
      border-radius: 50%; pointer-events: none; border: calc(2px * var(--k, 1)) solid rgba(255, 255, 255, 0.85); background: rgba(255, 255, 255, 0.16);
      animation: site-ring 0.6s ease-out forwards; }
    @keyframes site-ring { from { transform: translate(-50%, -50%) scale(0.2); opacity: 1; } to { transform: translate(-50%, -50%) scale(1.3); opacity: 0; } }`);
  const style = document.createElement("style");
  style.textContent = css.join("\n");
  document.head.append(style);

  const cursor = document.createElement("div");
  cursor.className = "site-cursor";
  cursor.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 2v17.2l4.6-4.3 3.1 6.9 2.9-1.3-3.1-6.8H18z" fill="#14101c" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>';
  document.body.append(cursor);

  // ── Where it is, and what it's over ──
  let k = 1; // the pointer's size, against how small the window's drawn
  const pos = { x: innerWidth * 0.78, y: innerHeight * 0.82 };
  function place() {
    const size = 24 * k; // its tip at the arrow's point (4, 2 of 24)
    cursor.style.transform = `translate(${(pos.x - (size * 4) / 24).toFixed(1)}px, ${(pos.y - (size * 2) / 24).toFixed(1)}px)`;
    document.dispatchEvent(new PointerEvent("pointermove", { clientX: pos.x, clientY: pos.y, pointerType: "mouse", bubbles: true }));
  }
  let over = null;
  const chain = (el) => {
    const all = [];
    for (let e = el; e && e !== document.body; e = e.parentElement) all.push(e);
    return all;
  };
  function hover(el) {
    if (over === el) return;
    if (over) for (const e of chain(over)) e.classList.remove("site-hover");
    over?.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
    over = el;
    if (el) for (const e of chain(el)) e.classList.add("site-hover");
    el?.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
  }

  // ── Playing only while the page shows it ──
  let playing = false, resume = null;
  const gate = () => (playing ? null : new Promise((r) => (resume = r)));
  const wait = async (ms) => {
    await sleep(ms);
    await gate();
  };
  function play(on) {
    if (on === playing) return;
    playing = on;
    window.dispatchEvent(new Event(on ? "focus" : "blur")); // the window's own: its backdrop and its fox hold still out of focus
    if (on) resume?.();
  }

  /** Glides to the element (to a point `at` of its box), a hand's slight arc, then it's over it. */
  async function to(sel, at = [0.5, 0.5]) {
    const el = typeof sel === "string" ? $(sel) : null;
    const r = el?.getBoundingClientRect();
    if (el && (!r.width || !r.height)) return null; // not on screen at this size
    const goal = el ? { x: r.left + r.width * at[0], y: r.top + r.height * at[1] } : sel;
    hover(null);
    const from = { ...pos };
    const dist = Math.hypot(goal.x - from.x, goal.y - from.y);
    const ms = Math.min(1250, 420 + dist * 0.85);
    const bend = { x: (from.x + goal.x) / 2 + (goal.y - from.y) * 0.14, y: (from.y + goal.y) / 2 - (goal.x - from.x) * 0.14 };
    const start = performance.now();
    await new Promise((done) => {
      // its own clock: a frame's time (rAF's argument) can be from before `start`, in a frame the browser holds back
      const step = () => {
        const t = Math.max(0, Math.min(1, (performance.now() - start) / ms));
        const e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
        pos.x = (1 - e) ** 2 * from.x + 2 * (1 - e) * e * bend.x + e * e * goal.x;
        pos.y = (1 - e) ** 2 * from.y + 2 * (1 - e) * e * bend.y + e * e * goal.y;
        place();
        if (t < 1) requestAnimationFrame(step);
        else done();
      };
      requestAnimationFrame(step);
    });
    hover(el);
    await gate();
    return el;
  }
  async function click() {
    const targets = over ? chain(over) : [];
    cursor.classList.add("down");
    for (const e of targets) e.classList.add("site-active");
    const ring = document.createElement("i");
    ring.className = "site-ring";
    ring.style.left = `${pos.x}px`;
    ring.style.top = `${pos.y}px`;
    document.body.append(ring);
    setTimeout(() => ring.remove(), 700);
    await sleep(150);
    cursor.classList.remove("down");
    for (const e of targets) e.classList.remove("site-active");
  }

  // ── The tour, over and over ──
  const STEPS = [
    async () => wait(900),
    async () => (await to('#list .row[data-code="NL"]', [0.35, 0.5])) && wait(800), // one that works here
    async () => (await to('#list .row[data-code="FASTEST"]', [0.35, 0.5])) && wait(700),
    async () => {
      if (!(await to("#orb", [0.5, 0.62]))) return;
      await wait(450);
      await click();
      core.show("connecting");
      await wait(1700);
      core.show("global");
      await wait(2300);
    },
    async () => (await to("#data-chip")) && wait(1100),
    async () => (await to("#c-split", [0.4, 0.5])) && wait(1000),
    async () => {
      if (!(await to('#mode [data-mode="proxy"]'))) return;
      await wait(350);
      await click();
      core.show("proxy");
      await wait(1900);
    },
    async () => {
      if (!(await to("#orb", [0.5, 0.62]))) return;
      await wait(450);
      await click();
      core.show("disconnecting");
      await wait(500);
      core.show("offProxy");
      await wait(1100);
    },
    async () => {
      if (!(await to('#mode [data-mode="global"]'))) return;
      await wait(350);
      await click();
      core.show("off");
      await wait(700);
    },
    async () => (await to({ x: innerWidth * 0.78, y: innerHeight * 0.82 }), wait(1600)),
  ];

  addEventListener("message", (e) => {
    // the page's only (opened from disk, each file's origin is its own: there, its parent's), and only these words
    if (e.source !== parent || (e.origin !== location.origin && location.protocol !== "file:") || typeof e.data !== "object" || !e.data) return;
    const { foxholeDemo: what } = e.data;
    if (what === "play" || what === "pause") play(what === "play");
    if (what === "scale" && typeof e.data.scale === "number" && e.data.scale > 0) {
      k = 1 / Math.min(1, Math.max(0.45, e.data.scale));
      document.documentElement.style.setProperty("--k", k.toFixed(3));
      place();
    }
    if (what === "version" && /^v?\d+(\.\d+){1,3}$/.test(e.data.tag)) core.setVersion(e.data.tag.replace(/^v/, ""));
  });

  // With less motion asked for, no tour: the window as it is when connected in whole-system mode
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    core.show("global");
    return;
  }
  window.dispatchEvent(new Event("blur")); // held still till the page says it's on screen
  place();
  (async () => {
    await gate();
    cursor.classList.add("on");
    for (;;) {
      window.siteTourLoops = (window.siteTourLoops ?? 0) + 1; // a recorder ends a loop's GIF here (docs/demo.gif)
      for (const step of STEPS) {
        await gate();
        await step();
      }
    }
  })();
})();
