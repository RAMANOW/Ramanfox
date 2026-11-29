// The window: draws the state the main process sends (controller.js state()) and asks it for actions.
const fh = window.foxhole;

// ── Its language: English as written here, Persian (fa.js), right to left, Kurdish Sorani (ckb.js, right to left,
// Persian where it has no words of its own), or Russian (ru.js). Raman Fox: Persian until the user picks another ──
// Settings → Language: kept here, to draw in it from the start, and in settings.json (the tray's and notification's)
let langSaved = null;
try {
  langSaved = localStorage.getItem("lang");
} catch {} // no storage
const LANG = langSaved ?? "fa"; // Raman Fox: Persian by default (Foxhole: English)
const RTL = LANG === "fa" || LANG === "ckb";
const WORDS = foxholeTable(LANG); // null in English
const norm = (s) => s.replace(/\s+/g, " ").trim();
/** t`…${x}…`: these words in the window's language (fa.js and ru.js have them by their English, each value a {}). */
const t = foxholeWords(LANG);
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const trDone = new Map();
let trPatterns = null; // the language's plain texts with a {}, the longest first: [regular expression, their English as t's]
const COUNTRIES = new Map(); // the locations' English names, as the core puts them in its texts (localize fills it)
/**
 * The core's words (controller.js, src/: always English) in the window's language: as fa.js or ru.js has them, where a {}
 * matches any text (none too), translated in turn; a location's name; a short date (ui.ts shortDate, "Nov 1"), in
 * Persian by Iran's calendar. Its spaces before and after stay.
 */
function tr(text) {
  if (!WORDS || typeof text !== "string" || !text.trim()) return text;
  if (text.includes("\n")) return text.split("\n").map(tr).join("\n"); // a message a line
  let out = trDone.get(text);
  if (out !== undefined) return out;
  const key = norm(text);
  const said = WORDS[key] ?? COUNTRIES.get(key) ?? localDate(key) ?? trPattern(key);
  out = said == null ? text : text.match(/^\s*/)[0] + said + text.match(/\s*$/)[0];
  if (trDone.size < 3000) trDone.set(text, out);
  return out;
}
function trPattern(key) {
  trPatterns ??= Object.keys(WORDS)
    .filter((k) => k.includes("{}") && !k.includes("<") && /[^{}\s]/.test(k.replace(/\{\}/g, "")))
    .sort((a, b) => b.replace(/\{\}/g, "").length - a.replace(/\{\}/g, "").length)
    .map((k) => [new RegExp(`^${k.split("{}").map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("(.*?)")}$`, "s"), k.split("{}")]);
  for (const [re, parts] of trPatterns) {
    const m = re.exec(key);
    if (m) return t(parts, ...m.slice(1).map(tr));
  }
  return null;
}
function localDate(key) {
  const m = /^([A-Z][a-z]{2}) (\d{1,2})$/.exec(key);
  const month = m ? MONTHS.indexOf(m[1]) : -1;
  if (month < 0) return null;
  const now = new Date();
  const d = new Date(now.getFullYear(), month, +m[2]);
  const half = 182 * 864e5; // the nearest such day: a reset's ahead, the month's count began before
  if (d - now > half) d.setFullYear(d.getFullYear() - 1);
  else if (now - d > half) d.setFullYear(d.getFullYear() + 1);
  try {
    return new Intl.DateTimeFormat(RTL ? "fa-IR-u-nu-latn" : LANG, { day: "numeric", month: "long" }).format(d);
  } catch {
    return null;
  }
}
let regions = null;
/** A country's name in the window's language (Mozilla's are English): as the tray and notification have it, else the system's. */
function countryName(c) {
  const known = foxholeCountry(LANG, c.code);
  if (known) return known;
  try {
    regions ??= new Intl.DisplayNames([LANG], { type: "region" });
    const name = regions.of(c.code);
    if (name !== c.code) return name;
  } catch {} // not a country code
  return tr(c.name);
}
/** The state's words from the core in the window's language, as it comes; what's matched or sent back (S.net, a rule) stays. */
function localize(s) {
  if (!WORDS || !s) return s;
  for (const c of s.countries ?? []) {
    c.en ??= c.name;
    c.name = countryName(c);
    if (COUNTRIES.get(c.en) !== c.name) COUNTRIES.set(c.en, c.name), trDone.clear(); // the texts with it, anew
  }
  for (const k of ["message", "splitNote", "shieldNote", "settingsNote", "notice", "pw", "auth", "tvWait", "share", "update", "smartDns", "smartRouter"])
    if (s[k]) for (const f of ["text", "title", "error"]) if (typeof s[k][f] === "string") s[k][f] = tr(s[k][f]);
  for (const k of ["listError", "splitSummary"]) s[k] = tr(s[k]);
  if (s.share?.what) s.share.what = s.share.what.map(tr);
  for (const u of [s.usage, ...(s.accounts ?? []).map((a) => a.usage)]) if (u) (u.reset = tr(u.reset)), (u.runsOut = tr(u.runsOut));
  for (const a of s.accounts ?? []) a.error = tr(a.error);
  return s;
}
// ── Raman Fox's name where the words say Foxhole ──────────────────────────────────────────────────────────
// Display only: the words (index.html, app.js, fa.js's keys, the core's texts) stay Foxhole's, so every translation still
// matches; what's drawn says Raman Fox. foxhole:// links, ids and the code are left alone (a capital F only), and so
// is anything inside [data-brand-keep]: the credit to Foxhole VPN that its MIT license asks for.
const BRAND = RTL ? "رامان فاکس" : "Raman Fox";
// "Foxhole Relay CA" stays: it is the relay certificate's real name (src/mitm.ts CA_NAME), as Android's settings list it
const brand = (s) => (typeof s === "string" && s.includes("Foxhole") ? s.replace(/Foxhole(?! Relay CA)/g, BRAND) : s);
const BRAND_ATTRS = ["title", "placeholder", "aria-label", "alt"];
function brandNode(root) {
  if (root.nodeType === Node.TEXT_NODE) {
    if (/Foxhole(?! Relay CA)/.test(root.nodeValue) && !root.parentElement?.closest("[data-brand-keep]")) root.nodeValue = brand(root.nodeValue);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE || root.closest("[data-brand-keep]")) return;
  const words = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (words.nextNode()) {
    const n = words.currentNode;
    if (/Foxhole(?! Relay CA)/.test(n.nodeValue) && !n.parentElement?.closest("[data-brand-keep]")) n.nodeValue = brand(n.nodeValue);
  }
  for (const el of [root, ...root.querySelectorAll("*")])
    for (const a of BRAND_ATTRS) {
      const v = el.getAttribute?.(a);
      if (v && /Foxhole(?! Relay CA)/.test(v)) el.setAttribute(a, brand(v));
    }
}
/** Once, then on every change the window draws. */
function brandPage() {
  document.title = brand(document.title);
  brandNode(document.body);
  new MutationObserver((changes) => {
    for (const c of changes) {
      if (c.type === "childList") c.addedNodes.forEach(brandNode);
      else if (c.type === "characterData") brandNode(c.target);
      else if (c.type === "attributes") brandNode(c.target);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: BRAND_ATTRS });
}
/** index.html's own words: elements marked data-t whole (words with markup in them), then each text, and the attributes read out. */
function translatePage() {
  document.documentElement.lang = LANG;
  if (!WORDS) return;
  if (RTL) document.documentElement.dir = "rtl";
  for (const el of document.querySelectorAll("[data-t]")) el.innerHTML = t([el.innerHTML]);
  const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (words.nextNode()) {
    const n = words.currentNode;
    const said = WORDS[norm(n.nodeValue)];
    if (said !== undefined) n.nodeValue = n.nodeValue.replace(n.nodeValue.trim(), said);
  }
  for (const a of ["title", "placeholder", "aria-label", "alt"])
    for (const el of document.querySelectorAll(`[${a}]`)) {
      const said = WORDS[norm(el.getAttribute(a))];
      if (said !== undefined) el.setAttribute(a, said);
    }
}
translatePage();
brandPage();
const LANG_NAMES = { fa: "فارسی", ckb: "کوردی", en: "English", ru: "Русский" };
document.getElementById("lang").dataset.v = Object.keys(LANG_NAMES).indexOf(LANG);

/** Settings → Language: kept here and in settings.json, then the window's drawn anew in it. */
async function setLang(lang) {
  if (lang === LANG) return;
  try {
    localStorage.setItem("lang", lang);
  } catch {}
  await act("setLang", lang).catch(() => {});
  location.reload();
}

/** The sign-in screens' way to the other languages, before Settings can be reached. */
const langLink = () => `<p class="fine lang-link">${Object.keys(LANG_NAMES).filter((l) => l !== LANG).map((l) => `<span class="link" data-lang="${l}" lang="${l}">${LANG_NAMES[l]}</span>`).join(" · ")}</p>`;

let langSynced = false;
/** Once: the language Settings set where this window's storage kept none (cleared), drawn anew in it; else the core follows the window. */
function syncLang() {
  if (langSynced || S.settings.lang === LANG) return;
  langSynced = true;
  const kept = S.settings.lang;
  if (kept && !langSaved) {
    try {
      localStorage.setItem("lang", kept);
      if (localStorage.getItem("lang") === kept) return location.reload();
    } catch {}
  }
  void act("setLang", LANG);
}
const WIN = fh.platform === "win32"; // an update goes in by its installer, in its window, once Foxhole has closed (updater.js)
const DEVICE = t`computer`; // this device, in the words that name it ("this {}")

// ── Reduce Motion (Settings; the core's motion.ts): no 3D fox, blur or particles; quick fades, spinners ───────────
// <html data-motion="still"> or "full" (style.css, fox3d.js), kept here to draw so from the start. None on the very
// first start, till the core says: the system's prefers-reduced-motion meanwhile, and the fox waits.
const SYSTEM_STILL = matchMedia("(prefers-reduced-motion: reduce)");
try {
  const was = localStorage.getItem("motion");
  if (was === "still" || was === "full") document.documentElement.dataset.motion = was;
} catch {} // no storage
/** Whether to draw without motion now. */
const still = () => (document.documentElement.dataset.motion ?? (SYSTEM_STILL.matches ? "still" : "full")) === "still";

/**
 * What the window can tell of this computer (motion.ts DeviceFacts), for the core to keep: the GPU by WebGL's name for
 * it, whether WebGL draws without one (or so slowly it's refused), the memory and the cores. Never throws.
 */
function deviceFacts() {
  const facts = { type: "desktop", gpu: null, software: false, memGb: navigator.deviceMemory ?? null, cores: navigator.hardwareConcurrency ?? null };
  try {
    const probe = (opts) => Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("webgl", opts);
    const fast = probe({ failIfMajorPerformanceCaveat: true });
    const gl = fast ?? probe({});
    facts.software = !fast; // no WebGL at all, or only without a GPU
    if (gl) {
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      facts.gpu = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? "") || null;
      gl.getExtension("WEBGL_lose_context")?.loseContext(); // its GPU memory back at once
    }
  } catch (err) {
    console.error("looking at the GPU:", err);
  }
  return facts;
}

let motionTold = false; // this start's look told to the core (motionEnv)
/** Once a start: the device, if the core hasn't kept one (looked at once the window's idle, not holding up its start), and the system's ask. */
function tellMotion() {
  if (motionTold || !S?.motion) return; // a core without Reduce Motion (the website's) is told nothing
  motionTold = true;
  const send = () => act("motionEnv", { facts: S.motion.device ? null : deviceFacts(), system: SYSTEM_STILL.matches });
  if (typeof requestIdleCallback === "function") requestIdleCallback(send, { timeout: 1500 });
  else setTimeout(send, 300);
}
// the system's ask, as it changes: the core decides (the user's own choice wins)
SYSTEM_STILL.addEventListener("change", () => (S?.motion ? act("motionEnv", { system: SYSTEM_STILL.matches }) : renderMotion()));
/** What brings this computer online: the offline dialog's words, and the sign-in screen's. */
const ONLINE_HOW = t`Turn on Wi-Fi, or plug in a cable.`;
/**
 * Share Foxhole (Settings' Share and Import settings, the sign-in screens' "Import them", a shared link opening the
 * app): hidden for now, on every platform. true shows it all again (the terminal UI's: tui.ts SHARE_FOXHOLE).
 */
const SHARE_FOXHOLE = false;
const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// The countries with a picture in flags/ (<code>.svg; pictures, as Windows draws no flag emoji); the rest show their code.
// Russia's is Split tunneling's (its sites direct), not a location's.
const FLAGS = new Set("AR AT AU BE BG BR CA CL CO DE DK ES FI FR GB GH IE IR IT JP KR MX MY NL NO NZ PE PH PT RU SE SG TH US ZA".split(" "));
const flagSrc = (code) => `flags/${code.toLowerCase()}.svg`;
const RELAY = "RELAY"; // the Relay "location" (controller.js): the web through the user's own Apps Script
const FASTEST = "FASTEST"; // "Fastest here" (servercheck.ts FASTEST_CODE): whichever answers here quickest, picked as it connects
const flag = (code) =>
  code === RELAY ? `<span class="flag relay">${icon("relay")}</span>`
  : code === FASTEST ? `<span class="flag fastest">${icon("bolt")}</span>`
  : FLAGS.has(code) ? `<span class="flag"><img src="${flagSrc(code)}" alt=""></span>` : `<span class="flag code">${esc(code)}</span>`;
/** A small flag inside a line of text, or nothing. */
const flagInline = (code) => (FLAGS.has(code) ? `<img class="flag-i" src="${flagSrc(code)}" alt="">` : "");
const icon = (name) => `<svg class="i"><use href="#i-${name}"/></svg>`;
const act = (name, ...args) => fh.act(name, ...args);
const CIRCUMFERENCE = 94.25; // the data ring's: 2π × 15

let S = null; // the state as last sent
const drawn = new Map(); // section → what it was last drawn from
let again = 0; // a draw that failed, waiting to be tried again
/**
 * Runs draw() when `data` changed since this section was last drawn: the state comes with each change, of anything in
 * it. A draw that fails is tried again in a second (the next state may be a while), and the sections after it are
 * still drawn.
 */
function section(key, data, draw) {
  const sig = JSON.stringify(data);
  if (drawn.get(key) === sig) return;
  drawn.set(key, sig);
  try {
    draw();
  } catch (err) {
    drawn.delete(key);
    console.error(`drawing ${key}:`, err);
    again ||= setTimeout(() => ((again = 0), render()), 1000);
  }
}

/**
 * Sets a property (a text, hidden, a data- value) or an attribute only where it differs: one set to what it has
 * already still counts as a change to the page, which lays it out and draws it again, and whatever watches it is told
 * (fox3d.js wakes the fox). What's outside a section is set this way, as each state passes through it.
 */
const put = (on, key, value) => on[key] !== value && (on[key] = value);
const attr = (el, name, value) => el.getAttribute(name) !== value && el.setAttribute(name, value);

// what's shown once per event, not again on a redraw: an alert, the news, the toast, Settings closing on a switch
const ONCE = new Set(["notice", "news", "toast", "switched"]);
/** Everything drawn anew from the state as it is now, whatever was drawn before: after a sign-in, nothing of the account before stays. */
function redraw() {
  for (const key of [...drawn.keys()]) if (!ONCE.has(key)) drawn.delete(key);
  if (S) render();
}

/** Plays a CSS animation again, e.g. on a title that just changed. */
function replay(el, cls) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

/** A button's "done" look for a moment, e.g. after a copy. */
function flash(btn, html) {
  const was = btn.innerHTML;
  btn.classList.add("done");
  if (html) btn.innerHTML = html;
  setTimeout(() => {
    btn.classList.remove("done");
    if (html) btn.innerHTML = was;
  }, 1400);
}

const country = (code) => S.countries.find((c) => c.code === code);

function phase() {
  if (S.restoring || S.busy) return "busy";
  return S.globalOn ? "global" : S.active ? "on" : "off";
}

function render() {
  const ph = phase();
  put(document.body.dataset, "phase", ph);
  document.body.toggleAttribute("data-relay", S.relayOn); // purple, where Firefox VPN is mint and pink
  document.body.toggleAttribute("data-lost", !!S.lost && ph !== "busy"); // amber, the fox searching: connected, with no internet
  renderHeader();
  renderUpdateTip();
  renderVerTip();
  renderHero(ph);
  renderCards();
  renderBadges();
  renderList();
  renderToast(ph);
  renderOffline();
  renderNotice();
  renderRelayTest();
  renderNews();
  renderMotion();
  renderEntitled();
  renderSplit();
  renderShield();
  renderSettings();
  renderNet();
  renderPassword();
  renderTrust();
  renderAccounts();
  renderSwitched();
  renderOnboard();
  renderTv();
  renderGive();
  renderPhone();
  $("#restoring").classList.toggle("on", S.restoring);
  renderPosts(); // last: whatever else this state brings up comes first
}

// ── Header ─────────────────────────────────────────────────────────────────────────────────

let avatars = {}; // the accounts' pictures by email (lowercase), data: URLs, asked for apart from the state (controller.js avatars)
let avatarsAsked = -1; // how many the controller had when last asked

/** An account's avatar: its own picture (Mozilla's profile), else its email's first letter. */
const avatar = (email) => {
  const url = avatars[email?.toLowerCase()];
  return typeof url === "string" && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(url) ? `<img src="${url}" alt="">` : esc((email || "?")[0].toUpperCase());
};

function renderHeader() {
  if (S.avatars !== avatarsAsked) {
    avatarsAsked = S.avatars;
    void act("avatars").then((m) => ((avatars = m ?? {}), renderHeader(), renderAccounts()));
  }
  section("head", [S.email, S.usage, S.update, S.version, S.relayStats, Object.keys(avatars).length], () => {
    const u = S.usage;
    const r = S.relayStats; // relay mode: its requests instead of Firefox VPN's data
    $("#ver").textContent = `v${S.version}`;
    $("#about-ver").textContent = S.version;
    $("#acct-avatar").innerHTML = avatar(S.email);
    $("#acct-name").textContent = S.email || t`Mozilla account`;
    $("#data-k").textContent = r ? t`Relay` : t`Data`;
    $("#data-v").textContent = r ? t`${r.relayed.toLocaleString()} sent` : !u ? "—" : u.unlimited ? t`Unlimited` : t`${u.left} left`;
    $("#data-chip").title = r
      ? t`${r.relayed.toLocaleString()} requests through your relay and ${r.fronted.toLocaleString()} straight to Google since Foxhole started. Google allows about 20,000 relayed a day.`
      : dataLeft(u) + (u?.runsOut ? t` At this rate it runs out around ${u.runsOut}.` : "");
    $("#data-ring").style.strokeDashoffset = String(CIRCUMFERENCE * (1 - (r ? Math.max(0, 1 - r.relayed / 20000) : !u ? 0 : u.unlimited ? 1 : u.fraction)));
    // The titlebar's Update button: a click downloads the new version (the button fills as it goes), installs it, and
    // asks to restart. Where Foxhole can't update itself (updater.js) it opens the download page instead.
    const up = S.update;
    const pill = $("#update");
    pill.hidden = !up;
    pill.classList.toggle("busy", !!up?.phase);
    pill.style.setProperty("--p", `${up?.progress ?? 0}%`);
    // the way the download goes (updater.js): directly, else through Firefox VPN, else the relay
    const via = up?.via === "vpn" ? t`through Firefox VPN` : up?.via === "relay" ? t`through your relay` : up?.via === "direct" ? t`directly` : "";
    pill.title = !up ? "" : up.error ? t`Couldn't update: ${up.error}`
      : up.ready ? (WIN ? t`Foxhole ${up.version} is downloaded: install it to switch to it` : t`Foxhole ${up.version} is ready: restart to switch to it`)
      : up.phase === "downloading" && via ? t`Downloading Foxhole ${up.version} ${via}` : t`Foxhole ${up.version} is out`;
    $("#update span").textContent = !up ? "" : updateWords(up, t`Update to ${up.version}`);
    const page = t`<span class="link" data-open="releases">download page</span>`;
    $("#about-update").innerHTML = !up
      ? t`Firefox's free VPN for your whole system. Unofficial, not affiliated with Mozilla.`
      : !up.auto ? t`Version ${esc(up.version)} is out. <span class="link" id="get-update">Download it</span>`
      : up.ready && WIN ? t`Version ${esc(up.version)} is downloaded${up.error ? t`, but couldn't be installed: ${esc(up.error)}` : ""}. <span class="link" id="get-update">${up.error ? t`Try again` : t`Install it`}</span>`
      : up.ready ? t`Version ${esc(up.version)} is ready: restart Foxhole to switch to it. <span class="link" id="get-update">Restart now</span>`
      : up.phase === "downloading" && via ? t`Downloading version ${esc(up.version)} ${via} · ${up.progress ?? 0}%…`
      : up.phase === "downloading" ? t`Downloading version ${esc(up.version)} · ${up.progress ?? 0}%…`
      : up.phase === "installing" ? t`Installing version ${esc(up.version)}…`
      : up.error && up.file ? t`Couldn't update to ${esc(up.version)} by itself: ${esc(up.error)}. <span class="link" id="get-update">Install it yourself</span>`
      : up.error ? t`Couldn't update to ${esc(up.version)}: ${esc(up.error)}. <span class="link" id="get-update">Try again</span> or get it from the ${page}.`
      : t`Version ${esc(up.version)} is out. <span class="link" id="get-update">Update now</span>`;
    fitBar();
  });
}

// The title bar's items keep their size (style.css). Where they don't all fit (a narrow window, longer words),
// the least needed give way whole, in turn: the wordmark and version, the data's words (the ring stays; its title and
// the Data sheet have them), the logo (a Mac's narrowest window, its buttons beside it, with an update to get).
const FIT = ["tight", "tighter", "tightest"];
function fitBar() {
  const bar = $(".titlebar");
  bar.classList.remove(...FIT);
  for (const step of FIT) {
    const s = getComputedStyle(bar);
    const items = [...bar.children].filter((e) => e.getClientRects().length); // not the hidden ones
    const need = items.reduce((w, e) => w + e.getBoundingClientRect().width, parseFloat(s.paddingLeft) + parseFloat(s.paddingRight) + (items.length - 1) * parseFloat(s.columnGap));
    if (need > bar.getBoundingClientRect().width + 0.5) bar.classList.add(step);
  }
  renderUpdateTip(); // the button moved with the rest, or lost or found its words
  renderVerTip(); // the version hidden or shown, the brand moved
}
const barWatch = new ResizeObserver(fitBar);
barWatch.observe($(".titlebar")); // the window's width
barWatch.observe($("#update")); // its words hidden or shown (style.css's narrow window), or changed
document.fonts.addEventListener("loadingdone", fitBar); // the words' widths

/** What the Update button does now: downloading, installing, failed, ready to go in; else `get`. */
const updateWords = (up, get) => up.phase === "downloading" ? t`Downloading ${up.progress ?? 0}%`
  : up.phase === "installing" ? t`Installing…`
  : up.error && up.file ? t`Install update`
  : up.error ? t`Update failed · retry`
  : up.ready ? (WIN ? t`Install update` : t`Restart to update`)
  : get;

// ── The Update button's popover ─────────────────────────────────────────────────────────────

// While there's an update and the Update button is only an arrow (its words hidden: style.css's narrow window), a popover
// under it says so, as Radix's Popover lays one out (style.css .popover). A click on it does what the button does; its × or
// Escape hides it till a newer version. It comes a moment after the window, and steps aside while something's over it or
// a toast is up, or the brand's popover is open.
const TIP_CLOSED = "updateTipClosed"; // the version whose popover was closed (localStorage): a newer one's shows again
let tipSettled = false;
setTimeout(() => ((tipSettled = true), renderUpdateTip()), 1200); // the page has risen in

function renderUpdateTip() {
  if (!S) return;
  const tip = $("#update-tip");
  const up = S.update;
  const covered = $("#scrim").classList.contains("on") || $("#toast").classList.contains("on") || !!document.querySelector(".modal.on, .overlay.on")
    || $("#ver-tip").classList.contains("on"); // the two would meet in a narrow window
  const bare = getComputedStyle($("#update span")).display === "none"; // the button without its words
  const on = tipSettled && !!up && bare && S.auth.stage === "ready" && localStorage.getItem(TIP_CLOSED) !== up.version && !covered;
  if (up) {
    put($("#update-tip-title"), "textContent", t`Foxhole ${up.version} is out`);
    put($("#update-tip-action"), "textContent", updateWords(up, t`Update now`));
  }
  if (on) placeTip(tip, $("#update"));
  if (tip.classList.contains("on") === on) return;
  tip.classList.toggle("on", on);
  tip.inert = !on;
}

/**
 * Radix's placement of popover `tip`: under `anchor` by 6 px (sideOffset) and the arrow's 9, centered on it, 12 px
 * inside the window (collisionPadding); the arrow on its middle, the arrow's 10 px half clear of the 16 px corners
 * (arrowPadding).
 */
function placeTip(tip, anchor) {
  const b = anchor.getBoundingClientRect();
  if (!b.width) return;
  const mid = b.left + b.width / 2;
  const w = tip.offsetWidth;
  const x = Math.max(12, Math.min(mid - w / 2, innerWidth - 12 - w));
  tip.style.left = `${x}px`;
  tip.style.top = `${b.bottom + 6 + 9}px`;
  tip.style.setProperty("--ax", `${Math.max(26, Math.min(mid - x, w - 26))}px`);
}

function closeTip() {
  localStorage.setItem(TIP_CLOSED, S.update?.version ?? "");
  renderUpdateTip();
}

// ── The brand's popover ────────────────────────────────────────────────────────────────────

// Where the bar hides the version (style.css's narrow window, or fitBar's tight bar), a click on the brand (the logo
// or the wordmark: one button) opens a popover under it that says it, laid out as the Update button's (placeTip). A
// click on it again, or anywhere but the popover, or Escape closes it, as Radix's Popover; so does a sheet, a dialog or
// the sign-in screen coming up, or the version showing again. Where the version shows, the brand is the bar's, to drag
// the window by.
let verOpen = false;

function renderVerTip() {
  if (!S) return;
  const tip = $("#ver-tip");
  const brand = $("#brand-btn");
  const bare = getComputedStyle($("#ver")).display === "none" && brand.getClientRects().length > 0; // the brand without it
  const covered = $("#scrim").classList.contains("on") || !!document.querySelector(".modal.on, .overlay.on");
  if (!bare || covered) verOpen = false;
  put(brand, "disabled", !bare);
  attr(brand, "aria-expanded", String(verOpen));
  put($("#ver-tip-ver"), "textContent", t`Version ${S.version}`);
  if (verOpen) placeTip(tip, brand);
  if (tip.classList.contains("on") === verOpen) return;
  tip.classList.toggle("on", verOpen);
  tip.inert = !verOpen;
  renderUpdateTip(); // it steps aside while this is open, and comes back
}

function toggleVer(open) {
  verOpen = open;
  renderVerTip();
}

// a press anywhere but the popover and the brand closes it (before the click, which still goes where it was)
document.addEventListener("pointerdown", (e) => verOpen && !e.target.closest("#ver-tip, #brand-btn") && toggleVer(false), true);

// a sheet, a dialog, the sign-in screen or a toast coming or going: the popovers step aside, or come back
const tipWatch = new MutationObserver(() => (renderVerTip(), renderUpdateTip()));
for (const el of [$("#scrim"), $("#toast"), ...document.querySelectorAll(".modal, .overlay")]) tipWatch.observe(el, { attributes: true, attributeFilter: ["class"] });

// ── The orb and what's under it ────────────────────────────────────────────────────────────

function renderHero(ph) {
  const c = country(S.connecting ?? S.global ?? S.active ?? S.selected);
  const where = c ? `${flagInline(c.code)}${esc(c.name)}` : ""; // HTML: the subtitle shows the flag
  // a narrow window's Location card (style.css): its flag drawn again only when it changes. Connected or connecting
  // through "Fastest here" (its pick is the one shown), it says so, as the Locations do
  const quick = country(FASTEST);
  const l = S.selected === FASTEST && quick && c && c.code === quick.to ? quick : c;
  section("loc", [l?.code, l?.name], () => {
    $("#loc-flag").innerHTML = l ? flag(l.code) : `<span class="ico">${icon("globe")}</span>`;
    $("#c-loc .v").textContent = l?.name ?? t`Pick a location`;
  });
  // the one picked is blocked here (controller.js ServerCheck), said before it's tried: not once it's connected.
  // "Fastest here": where it goes now, or that it's looking, or that none answers
  const fast = l?.code === FASTEST;
  const blocked = l?.here?.s === "blocked" && l.code !== S.active;
  const line = fast ? fastestLine(l) : blocked ? t`Blocked on this network` : t`Click to change`;
  section("loc-here", [line, blocked], () => {
    $("#c-loc .s").innerHTML = fast ? line : esc(line);
    $("#c-loc .s").classList.toggle("no", blocked);
  });
  let title, sub, label;
  if (S.restoring) [title, sub, label] = [t`Restoring…`, t`Putting your routes and DNS back`, t`Wait`];
  // a connect can be cancelled (controller.js cancelConnect): the orb's Cancel; the rest is waited for
  else if (ph === "busy") [title, sub, label] = [S.connecting ? t`Connecting…` : t`Working…`, esc(S.message?.text ?? ""), S.connecting ? t`Cancel` : t`Wait`];
  // connected, but the internet's gone (controller.js #lose): it carries on by itself once it's back
  else if (S.lost) {
    const cut = S.lost === "cut";
    title = cut ? t`International internet looks cut off` : t`You're offline`;
    sub = S.relayOn
      ? cut ? t`Foxhole reconnects through your relay by itself once it's back` : t`Foxhole reconnects through your relay by itself once you're back online`
      : cut ? t`Foxhole reconnects to ${where} by itself once it's back` : t`Foxhole reconnects to ${where} by itself once you're back online`;
    label = t`Disconnect`;
  }
  // relay mode carries the web only: the rest goes direct, so it isn't "fully protected"
  else if (ph === "global" && S.relayOn) [title, sub, label] = [t`Relay, system-wide`, t`The web through your relay · the rest direct`, t`Disconnect`];
  else if (ph === "on" && S.relayOn) [title, sub, label] = [t`Relay on`, t`Through your Google script · apps set to use the proxy`, t`Disconnect`];
  else if (ph === "global") [title, sub, label] = [t`Fully protected`, t`${where} · all of this ${DEVICE}'s traffic`, t`Disconnect`];
  else if (ph === "on") [title, sub, label] = [t`Connected`, t`${where} · apps set to use the proxy`, t`Disconnect`];
  else if (S.entitled === false) [title, sub, label] = [t`VPN not turned on`, t`Turn it on in Firefox, for this account`, t`Connect`];
  // the one picked is blocked here: said before it's tried (the list says so too), "Fastest here" never is
  else if (blocked && !fast) [title, sub, label] = [t`Not connected`, t`${where} is blocked on this network`, t`Connect`];
  else [title, sub, label] = [t`Not connected`, c ? t`${t`Tap`} to connect · ${where}` : t`Pick a location to connect`, t`Connect`];
  const st = $("#status-title");
  if (st.textContent !== title) {
    st.textContent = title;
    replay(st, "swap");
  }
  if ($("#status-sub").dataset.html !== sub) $("#status-sub").innerHTML = $("#status-sub").dataset.html = sub; // each state, not each second: the flag stays put
  put($("#orb-label"), "textContent", label);
  attr($("#orb"), "aria-label", label);
  put($("#orb"), "disabled", (ph === "busy" && !(S.connecting && !S.restoring)) || S.auth.stage !== "ready"); // power() cancels a connect
  const mode = $("#mode");
  put(mode.dataset, "v", globalMode() ? "1" : "0");
  for (const b of mode.querySelectorAll("button")) attr(b, "aria-pressed", String((b.dataset.mode === "global") === globalMode()));
  mode.classList.toggle("disabled", ph === "busy" || S.auth.stage !== "ready");
}

/** The mode switch's side: while off, the mode it connects in. */
const globalMode = () => (S.active ? S.globalOn : !!S.wantGlobal);

function renderCards() {
  section("cards", [S.net, S.netChecking, S.ip, S.ipChecking, S.proxy, S.splitSummary, S.globalOn, S.lanIp, S.relayOn, S.shield.lists], () => {
    const fill = (id, v, s, cls = "") => {
      $(`${id} .v`).className = `v ${cls}`;
      $(`${id} .v`).innerHTML = v;
      $(`${id} .s`).innerHTML = s;
    };
    const skel = '<span class="skel"></span>';
    if (S.netChecking) fill("#c-net", skel, '<span class="skel short"></span>');
    else {
      // the public IP (the VPN's when connected; not the relay's, Google's, which passes the real one on to sites), then the
      // LAN's; the whole line on hover, where it's cut
      const ip = S.relayOn && S.ip ? t`Sites still see your real IP` : S.ip ? `IP ${esc(S.ip)}` : S.ipChecking ? t`checking the IP…` : t`IP unreachable`;
      const name = showName().replace(/^\s*·\s*/, ""); // first, as the rest of the line may be cut
      fill("#c-net", esc(tr(S.net) ?? t`offline`), `${name && `${name} · `}${ip} · ${S.lanIp ? `LAN ${esc(S.lanIp)}` : t`no local address`}`, S.net ? "" : "warn");
      $("#c-net .s").title = $("#c-net .s").textContent;
    }
    $("#c-net use").setAttribute("href", S.net?.startsWith("Mobile") ? "#i-phone" : S.net && !S.net.startsWith("Wi-Fi") ? "#i-plug" : "#i-wifi");
    const p = S.proxy;
    fill("#c-proxy", p ? esc(p.addr) : "—", p ? t`SOCKS5 + HTTP${p.shared ? t` · shared` : ""}` : t`SOCKS5 + HTTP, once connected`, p ? "" : "dim");
    $("#copy-proxy").hidden = !p;
    // Telegram through the proxy, the rest of this device not: Proxy only mode's (whole-system mode takes it anyway)
    $("#tg-proxy").hidden = !p || S.globalOn;
    const split = S.splitSummary;
    fill("#c-split", esc(split ?? t`Off`), split ? (S.globalOn ? t`for the whole system` : t`for the proxy`) : t`everything through the ${S.relayOn ? t`relay` : "VPN"}`, split ? "" : "dim");
    const lists = S.shield.lists.filter((l) => l.on);
    const named = lists.length <= 2 ? lists.map((l) => LISTS_SHOWN[l.id][1]).join(LANG === "fa" ? "، " : ", ") : t`${lists.length} lists`;
    fill("#c-shield", lists.length ? esc(named) : t`Off`, lists.length ? (S.globalOn ? t`for the whole system` : t`for the proxy`) : t`Block ads, trackers and malware`, lists.length ? "" : "dim");
  });
}

// ── The cards' badges (badges.ts): New, Updated, till clicked 5 times or 2 weeks have gone by ──────────────────────

const BADGE_WORDS = { new: () => t`New`, updated: () => t`Updated` };
const badgesSent = new Set(); // the cards whose badge the core's been told is on screen

function renderBadges() {
  const b = S.badges ?? {};
  section("badges", [b], () => {
    for (const el of document.querySelectorAll("[data-badge]")) {
      const word = BADGE_WORDS[b[el.dataset.badge]];
      el.hidden = !word;
      if (word) el.textContent = word();
    }
  });
  badgesOnScreen();
}

/** The badges on screen (the window shown, signed in, the cards laid out): the core starts their two weeks. */
function badgesOnScreen() {
  if (!S || document.visibilityState !== "visible" || S.auth.stage !== "ready") return;
  // the Locations' is on their card in a narrow window, beside their title in a wide one
  const shown = (c) => [...document.querySelectorAll(`[data-badge="${c}"]`)].some((el) => el.checkVisibility());
  const cards = Object.keys(S.badges ?? {}).filter((c) => !badgesSent.has(c) && shown(c));
  if (!cards.length) return;
  for (const c of cards) badgesSent.add(c);
  void act("badgesSeen", cards);
}
document.addEventListener("visibilitychange", badgesOnScreen);

/** A click in a wide window's Locations (a row, the sort): one on their card, which a narrow window has, for its badge. */
function locationsClicked() {
  if (S.badges?.locations && !$("#c-loc").checkVisibility()) void act("badgeClicked", "locations");
}
// the list in view again (a wide window's is always beside the orb): which of its servers answer here, if not looked at lately
const serversOnScreen = () => S && document.visibilityState === "visible" && !locationsSheet() && act("checkServers");
document.addEventListener("visibilitychange", serversOnScreen);
addEventListener("focus", serversOnScreen);

// ── Locations ──────────────────────────────────────────────────────────────────────────────

let listShown = false; // the rows rise in once, on the first fill

const SORTS = ["free", "name", "speed"]; // index.html #loc-sort's, in its order (controller.js setSort)

function renderList() {
  const q = $("#search").value.trim().toLowerCase();
  // how they're listed: the core sends them in that order (controller.js #shownRows), the relay first
  const by = S.settings?.sort ?? "speed"; // the quickest here first, unless another's picked
  section("loc-sort", [by], () => {
    $("#loc-sort").dataset.v = String(SORTS.indexOf(by));
    for (const b of $("#loc-sort").querySelectorAll("button")) b.setAttribute("aria-checked", String(b.dataset.sort === by));
  });
  const age = ago(S.servers?.at); // "Fastest here"'s line says it: drawn again as the minutes go by
  section("list", [S.countries, S.active, S.connecting, S.selected, S.listError, q, S.auth.stage === "ready", S.servers, age, !!S.settings?.relay], () => {
    const list = $("#list");
    // Relay first, set up or not (then dimmed: a click says what it is), then "Fastest here", a line between them and the countries
    const relay = S.countries.find((c) => c.code === RELAY) ?? { code: RELAY, name: t`Relay`, locked: false, available: false, intro: true };
    const heads = [relay, ...S.countries.filter((c) => c.code === FASTEST)];
    const count = S.countries.filter((c) => c.code !== RELAY && c.code !== FASTEST).length;
    const shown = [...heads, ...S.countries.filter((c) => !heads.includes(c))].filter((c) => c && (!q || c.name.toLowerCase().includes(q) || c.en?.toLowerCase().includes(q) || c.code.toLowerCase() === q));
    locCount(count);
    if (S.listError) {
      // the relay still goes: it's for when Mozilla can't be reached
      list.innerHTML = t`${relay ? rowHtml(relay, 0, false) : ""}<div class="empty"><b>Couldn't load the locations</b>${esc(S.listError)}<br><button class="btn" data-act="reloadList">${icon("refresh")}Try again</button></div>`;
      return;
    }
    if (!S.countries.length) {
      list.innerHTML = Array.from({ length: 7 }, () => `<div class="row skeleton"><span class="flag"></span><span><span class="skel"></span></span><span></span><span></span></div>`).join("");
      return;
    }
    if (!shown.length) {
      list.innerHTML = t`<div class="empty"><b>No country matches “${esc(q)}”</b>Try a name like Germany, or a code like DE.</div>`;
      return;
    }
    const rise = !listShown;
    listShown = true;
    // under the last of the relay and "Fastest here" shown, when countries follow
    const last = shown.findLastIndex((c) => heads.includes(c));
    const sep = last >= 0 && last < shown.length - 1 ? `<div class="sep${rise ? " rise" : ""}" style="--d:2"></div>` : "";
    list.innerHTML = noneNote() + shown.map((c, i) => rowHtml(c, i, rise) + (i === last ? sep : "")).join("");
  });
  reveal();
}

/**
 * None of Firefox VPN's locations answers here, as the last look heard (servercheck.ts): a note over the list, its
 * button to the relay, or to its setup.
 */
function noneNote() {
  const sv = S.servers;
  if (!sv?.looked || sv.checking || sv.ok || !sv.of || S.tv) return "";
  const set = !!S.settings?.relay;
  return t`<div class="loc-note"><div><b>Firefox VPN is blocked on this network</b>None of its locations answer here. Relay goes through Google instead.</div><button class="btn" data-go="${set ? "relay" : "setupRelay"}">${set ? t`Use Relay` : t`Set up Relay`}</button></div>`;
}

/** How long ago a look ended (`at`, ms since 1970), in words: nothing under a minute. */
function ago(at) {
  const min = at ? Math.floor((Date.now() - at) / 60_000) : 0;
  return min < 1 ? "" : min < 60 ? t`${min} min ago` : t`${Math.floor(min / 60)} h ago`;
}

/**
 * "Fastest here"'s line (HTML; the Locations' row and the Location card): where it goes now, how quickly that answers
 * and when that was heard; or that it's looking, or that none answers.
 */
function fastestLine(c) {
  const to = c.to && country(c.to);
  if (!to) return esc(c.here?.s === "checking" ? t`checking…` : c.here?.s === "blocked" ? t`None work here` : t`The quickest location here`);
  const ms = c.here?.s === "ok" && c.here.ms ? ` · ${t`${c.here.ms} ms`}` : "";
  const age = ago(S.servers?.at);
  return `<span class="to">${flagInline(to.code)}${esc(to.name)}${ms}${age ? ` · ${esc(age)}` : ""}</span>`;
}

/**
 * The Locations' count, and once their servers are looked at (servercheck.ts), how many answer here; the look's button
 * beside it turns while it runs.
 */
function locCount(count) {
  const sv = S.servers;
  const el = $("#loc-count");
  el.textContent = !count ? ""
    : sv?.checking ? t`Checking ${sv.done}/${sv.total}…`
    : sv?.looked ? (sv.ok === sv.of ? t`All ${sv.of} work here` : !sv.ok ? t`None work here` : t`${sv.ok} of ${sv.of} work here`)
    : t`${count} countries`;
  el.classList.toggle("none", !!sv?.looked && !sv.checking && !sv.ok && !!count);
  const age = sv?.looked && !sv.checking ? ago(sv.at) : "";
  el.title = age ? t`Checked ${age}` : "";
  const btn = $("#loc-check");
  btn.hidden = !count;
  btn.classList.toggle("checking", !!sv?.checking);
  btn.disabled = !!sv?.checking;
}

/** A location's row: a country, or the relay (`intro`: not set up, dimmed, and a click says what it is). */
function rowHtml(c, i, rise) {
  if (c.code === FASTEST) return fastestRow(c, i, rise);
  const relay = c.code === RELAY;
  const h = relay ? null : c.here; // whether its servers answer on this network (servercheck.ts), once looked at
  const blocked = h?.s === "blocked" && c.code !== S.active;
  const cls = [c.code === S.active && "active", c.code === S.connecting && "connecting", !c.available && !c.locked && "off", blocked && "blocked", rise && "rise"].filter(Boolean).join(" ");
  const tiers = relay ? t`<span class="tier relay">relay</span>`
    : !c.available && !c.locked ? t`<span class="tier none">no servers</span>`
    : c.locked ? t`<span class="tier paid">paid</span><span class="tier free">free</span>` : t`<span class="tier free">free</span>`;
  const title = c.code === S.active ? t`Connected` : c.intro ? t`What's Relay? Set it up` : relay ? t`Browse through your own relay`
    : blocked ? t`${esc(c.name)} is blocked on this network · try it anyway`
    : h?.s === "ok" && h.ms ? t`Connect to ${esc(c.name)} · it answers here in ${h.ms} ms`
    : t`Connect to ${esc(c.name)}`;
  const here = h?.s === "ok" ? (h.ms ? `<span class="here ok">${t`${h.ms} ms`}</span>` : "")
    : blocked ? `<span class="here no">${t`blocked here`}</span>`
    : h?.s === "checking" ? `<span class="here wait">${t`checking…`}</span>` : "";
  return `<button class="row ${cls}" ${c.intro ? 'id="relay-intro"' : `data-code="${esc(c.code)}"`} style="--i:${i}" title="${title}">
    ${flag(c.code)}<span><div class="nm">${esc(c.name)}</div><div class="cd">${c.intro ? t`Not set up yet` : relay ? t`via Google · your Apps Script` : esc(c.code) + here}</div></span>
    <span class="tiers">${tiers}</span><span class="state-dot"><i></i></span></button>`;
}

/** "Fastest here"'s row: lit while it's what's connected, its line where it goes (fastestLine). */
function fastestRow(c, i, rise) {
  const picked = S.selected === FASTEST;
  const cls = ["fastest", picked && S.active && "active", picked && S.busy && S.connecting && "connecting", rise && "rise"].filter(Boolean).join(" ");
  const to = c.to && country(c.to);
  const title = picked && S.active ? t`Connected` : to ? t`Connect to the quickest location here, now ${esc(to.name)}` : t`Connect to the quickest location here`;
  return `<button class="row ${cls}" data-code="${FASTEST}" style="--i:${i}" title="${title}">
    ${flag(FASTEST)}<span><div class="nm">${esc(c.name)}</div><div class="cd">${fastestLine(c)}</div></span>
    <span class="tiers"></span><span class="state-dot"><i></i></span></button>`;
}

let revealed = null; // the country last brought into view

/** Brings the country being connected to (then the one connected) into view once, e.g. on the connect at launch. */
function reveal() {
  const code = S.connecting ?? S.active;
  if (code === revealed) return;
  const row = code && $(`#list .row[data-code="${CSS.escape(code)}"]`);
  if (code && !row) return; // the list is still loading, or the search hides it: the next state tries again
  revealed = code;
  if (!row) return;
  const box = $("#list").getBoundingClientRect();
  const r = row.getBoundingClientRect();
  // the list fades out over its top 10 and bottom 18 px (style.css)
  if (r.top < box.top + 10 || r.bottom > box.bottom - 18) {
    row.scrollIntoView({ block: "center", behavior: still() ? "auto" : "smooth" });
  }
}

// ── Toast: the last message, once nothing is in progress (the orb's subtitle shows progress) ─

let toastTimer = 0;
let accountNotice = false; // the alert on screen is an account's (signed in, or already on the list): its OK draws the window anew

function renderNotice() {
  section("notice", [S.notice?.id], () => {
    if (!S.notice) return;
    accountNotice = S.notice.kind !== "relay";
    const relay = S.notice.kind === "relay"; // a relay that came from another device (controller.js tvAccept)
    $("#notice-modal").classList.toggle("relay", relay);
    $("#notice-modal use").setAttribute("href", relay ? "#i-relay" : S.notice.kind === "signedOut" ? "#i-logout" : "#i-user");
    $("#notice-title").textContent = S.notice.title;
    $("#notice-text").textContent = S.notice.text;
    $("#notice-modal").classList.add("on");
    newsOpen = null; // an alert in its place: the news comes again on the next start
    if (motionOpen) motionSaid = motionOpen = false; // and the motion's notice after it
    tvModal(false); // signed in from another device (controller.js tvAccept)
  });
}

// The hot config's notice (hot.ts), from Foxhole's developer: in the same dialog, till its OK (newsShown)
let newsOpen = null;
function renderNews() {
  section("news", [S.news], () => {
    if (!S.news || S.news === newsOpen) return;
    $("#notice-modal").classList.remove("relay");
    $("#notice-modal use").setAttribute("href", "#i-spark");
    $("#notice-title").textContent = t`News from Foxhole`;
    $("#notice-text").textContent = newsOpen = S.news;
    accountNotice = false;
    if (motionOpen) motionSaid = motionOpen = false;
    $("#notice-settings").hidden = true;
    $("#notice-modal").classList.add("on");
  });
}

/** The window drawn with or without motion, as the state's motion says, and Settings' switch; once, the notice that it was reduced by itself. */
let motionOpen = false; // the dialog is the motion's notice now
let motionSaid = false; // shown, till the core's notice is gone: not again for a state from before its OK reached the core
function renderMotion() {
  const m = S?.motion;
  const known = !!m && (!!m.device || m.chosen !== null); // the device looked at (tellMotion), or the user's choice
  section("motion", [m?.reduced, m?.chosen, m?.why, known, SYSTEM_STILL.matches], () => {
    const root = document.documentElement;
    if (!m) root.dataset.motion = SYSTEM_STILL.matches ? "still" : "full"; // a core without it (the website's): as the system asks
    else if (known) {
      root.dataset.motion = m.reduced ? "still" : "full";
      try {
        localStorage.setItem("motion", root.dataset.motion);
      } catch {}
    } // else: as kept from the last start, or none yet (the very first: as the system asks, and the fox waits)
    const on = still();
    $("#motion-group").hidden = !m;
    $("#reduce-motion").classList.toggle("on", on);
    $("#reduce-motion").setAttribute("aria-checked", String(on));
    const none = t`no 3D fox, blur or particles; only quick fades, and a spinner while you wait.`;
    $("#reduce-motion-hint").textContent = !on
      ? t`Turn on for less motion: ${none}`
      : m?.chosen === null && m.why === "device"
        ? t`On for this ${DEVICE}'s graphics: ${none}`
        : m?.chosen === null && m.why === "system"
          ? t`On as your system asks for less motion: ${none}`
          : t`Less motion: ${none}`;
  });
  tellMotion();
  // the notice: once nothing else is in the dialog (an account's, the news); its OK or Settings, and it's seen
  if (!m?.notice) motionSaid = false;
  if (!m?.notice || motionSaid || $("#notice-modal").classList.contains("on")) return;
  motionSaid = motionOpen = true;
  accountNotice = false;
  $("#notice-modal").classList.remove("relay");
  $("#notice-modal use").setAttribute("href", "#i-spark");
  $("#notice-title").textContent = t`Motion reduced`;
  $("#notice-text").textContent = t`Motion and animations have been reduced for your device. You can turn them back on in Settings > Reduce Motion.`;
  $("#notice-settings").hidden = false;
  $("#notice-modal").classList.add("on");
}

function noticeClose() {
  $("#notice-modal").classList.remove("on");
  $("#notice-settings").hidden = true;
  if (motionOpen) void act("motionNoticeSeen");
  motionOpen = false;
  if (S) renderRelayTest(); // a relay's test waited behind the alert
  if (newsOpen) void act("newsShown", newsOpen);
  newsOpen = null;
  if (!accountNotice) return;
  // an account signed in to: the newest state asked for, and all of the window drawn from it
  accountNotice = false;
  void act("state").then((state) => ((S = localize(state)), redraw()), redraw);
}

// ── A relay's test (controller.js #testRelay): as it's turned on, a dialog; in Settings, under Check ─────────────────

let relayHidden = 0; // the test whose answer the relay's fields were typed over since (Settings shows it no more)
let relayInline = null; // Settings' Check's own answer, where there was nothing to test: {tone, text}
const STEP_TONE = { ok: "ok", warn: "warn", error: "error" };

/** A test's steps as a list: done (✓, ! or ✕), the one under way (a spinner), and those still to come. */
function relaySteps(r) {
  const now = r.tone ? -1 : r.steps.findIndex((x) => !x.tone);
  return r.steps.map((x, i) => `<li data-tone="${STEP_TONE[x.tone] ?? (i === now ? "busy" : "wait")}"><span class="mark"></span><span>${esc(tr(x.text))}</span></li>`).join("");
}

function renderRelayTest() {
  const r = S.relayTest;
  const open = !!r && !r.closed && ["wizard", "device", "import"].includes(r.via) && !$("#notice-modal").classList.contains("on");
  section("relaytest", [r, open, relayHidden, relayInline], () => {
    // Settings: the latest answer under Check, till the fields are typed over
    const out = $("#relay-check-state");
    if (relayInline) (out.dataset.tone = relayInline.tone), (out.textContent = tr(relayInline.text));
    else if (r && r.id !== relayHidden) {
      out.dataset.tone = r.tone ?? "";
      const head = r.tone ? `<b>${esc(tr(r.title))}</b>${r.unsaved && r.tone !== "error" ? " " + t`Not saved yet.` : ""}` : esc(t`Checking your relay…`);
      out.innerHTML = `${head}<ul class="relay-steps">${relaySteps(r)}</ul>${r.tone ? `<div>${esc(tr(r.text))}</div>` : ""}`;
    } else (out.dataset.tone = ""), (out.textContent = "");
    const modal = $("#relaytest-modal");
    const was = modal.classList.contains("on");
    modal.classList.toggle("on", open);
    if (!open) return;
    modal.dataset.tone = r.tone ?? "busy";
    $("#relaytest-title").textContent = r.tone ? tr(r.title) : t`Checking your relay…`;
    $("#relaytest-from").textContent =
      r.via === "device" ? (r.from ? t`Your VPN relay came from ${r.from}. First, Foxhole checks that it works, and how steadily.` : t`Your VPN relay came from another device. First, Foxhole checks that it works, and how steadily.`)
      : r.via === "import" ? t`Your VPN relay came with the settings you imported. First, Foxhole checks that it works, and how steadily.`
      : t`Your VPN relay is set up. First, Foxhole checks that it works, and how steadily.`;
    $("#relaytest-steps").innerHTML = relaySteps(r);
    $("#relaytest-text").textContent = !r.tone ? "" : tr(r.text);
    // an old script: its update's the way on (a check again would find it as old)
    $("#relaytest-again").hidden = !r.tone || r.tone === "ok" || r.old;
    $("#relaytest-update").hidden = !r.old;
    const update = r.old;
    $("#relaytest-update").classList.toggle("primary", update);
    $("#relaytest-ok").classList.toggle("primary", !update);
    $("#relaytest-ok").textContent = r.tone ? t`Done` : t`Close`;
    if (!was || update) (update ? $("#relaytest-update") : $("#relaytest-ok")).focus(); // the keyboard: on its button
  });
}

/** The account in use hasn't turned on Firefox's VPN: everything in dark red, the fox sad (fox3d.js), and how to turn it on. */
function renderEntitled() {
  const off = S.entitled === false;
  document.body.toggleAttribute("data-unentitled", off);
  section("unentitled", [off, S.unentitledAsk], () => {
    $("#unentitled-email").textContent = S.email || t`This account`;
    $("#unentitled-modal").classList.toggle("on", off);
  });
}

function renderToast(ph) {
  section("toast", [S.message?.id, ph === "busy"], () => {
    const el = $("#toast");
    const m = S.message;
    clearTimeout(toastTimer);
    if (!m || ph === "busy") return void el.classList.remove("on");
    el.dataset.tone = m.tone;
    el.title = m.text;
    $("#toast-text").textContent = m.text;
    // what it offers (controller.js #message's act): where it works, or the relay
    const go = $("#toast-go");
    const said = actLabel(m.act);
    go.hidden = !said;
    go.textContent = said ?? "";
    go.classList.toggle("relay", m.act?.kind === "relay" || m.act?.kind === "setupRelay");
    replay(el, "on");
    if (m.tone === "ok" || m.tone === "info") toastTimer = setTimeout(() => el.classList.remove("on"), 6000);
  });
}

/** A message's button (controller.js #message's act), in words; null for none. */
function actLabel(a) {
  if (a?.kind === "relay") return t`Use Relay`;
  if (a?.kind === "setupRelay") return t`Set up Relay`;
  const to = a?.kind === "connect" && country(a.code);
  if (!to) return null;
  return S.active ? t`Switch to ${to.name}` : t`Connect to ${to.name}`;
}

/** Does what a message's button (or the none-answer note's) offers: connects there, or to the relay, or opens the relay's setup. */
function doAct(a) {
  if (a?.kind === "setupRelay") return $("#relay-modal").classList.add("on");
  const code = a?.kind === "relay" ? RELAY : a?.kind === "connect" ? a.code : null;
  if (!code) return;
  closeSheet(); // a narrow window's Locations sheet: the orb behind it shows the connecting
  return act("connect", code);
}

// ── No internet: a connect waits for it (controller.js #wait), and connects by itself once it's back ───────────────

let offlineTries = 0; // the Try again's that found it still offline, as last drawn: one more shakes the dialog
function renderOffline() {
  const o = S.offline;
  section("offline", [o, S.countries.length], () => {
    const modal = $("#offline-modal");
    const wasOpen = modal.classList.contains("on");
    modal.classList.toggle("on", !!o);
    if (!o) return void (offlineTries = 0);
    const c = o.code ? country(o.code) : null;
    const where = !c ? "" : c.code === RELAY ? t`your relay` : `${flagInline(c.code)}${esc(c.name)}`; // HTML: with its flag
    const cut = o.why === "cut";
    $("#offline-title").textContent = cut ? t`International internet looks cut off` : t`You're offline`;
    $("#offline-why").textContent = cut
      ? t`Your country's own sites open, but nothing abroad does, so the VPN can't connect. It isn't your Wi-Fi, nor Foxhole.`
      : t`Foxhole can't reach the internet. ${ONLINE_HOW}`;
    const still = cut ? (o.tries ? t`Still cut off.` : t`Waiting for it to come back…`) : o.tries ? t`Still offline.` : t`Waiting for the internet…`;
    const then = cut
      ? where ? t`Foxhole connects to ${where} as soon as it's back.` : t`Foxhole connects as soon as it's back.`
      : where ? t`Foxhole connects to ${where} as soon as you're back online.` : t`Foxhole connects as soon as you're back online.`;
    $("#offline-note").innerHTML = o.checking ? t`Checking…` : `${still} ${then}`;
    $("#offline-retry").disabled = !!o.checking;
    if (wasOpen && o.tries > offlineTries) replay($("#offline-modal .box"), "shake");
    offlineTries = o.tries;
    if (!wasOpen) setTimeout(() => S.offline && $("#offline-retry").focus({ preventScroll: true }), 250); // Enter tries again
  });
}

// ── Blocked or sanctioned? The typed site tried directly and through the VPN (controller.js checkSite) ─────────────

let checked = null; // the check shown
let checking = 0; // only the latest check's answer is shown
const VERDICT_ICON = { blocked: "shield", sanctioned: "lock", partly: "lock", open: "check", down: "close", unknown: "search" };

async function checkTyped() {
  const text = $("#split-input").value.trim();
  const box = $("#split-check");
  const n = ++checking;
  box.hidden = false;
  box.dataset.v = "";
  box.innerHTML = t`<span class="spin"></span><div><b>Checking ${esc(text || "…")}</b><span>${S.active ? t`Directly and through the VPN` : t`Directly`}: a few seconds.</span></div>`;
  const c = await act("checkSite", text);
  if (n !== checking) return;
  if (!c) return void (box.hidden = true); // not a site: the note says so
  drawCheck(c);
}

function drawCheck(c) {
  checked = c;
  const box = $("#split-check");
  box.dataset.v = c.verdict;
  const now = c.now === "probe" ? t`Save data sends it the way it opens.` : t`It ${c.now === "vpn" ? t`uses the VPN` : t`goes direct`} now.`;
  box.innerHTML = t`<span class="dot">${icon(VERDICT_ICON[c.verdict])}</span>
    <div><b>${esc(tr(c.title))}<span class="site">${esc(c.site)}</span></b>${c.more ? `<span>${esc(tr(c.more))}</span>` : ""}
    <span class="ways">Directly: ${esc(tr(c.direct))} · VPN: ${esc(tr(c.vpn))}</span><span>${now}</span></div>
    ${c.offer ? `<button class="btn" type="button" data-check-via="${c.offer}">${c.offer === "vpn" ? t`Use the VPN` : t`Send direct`}</button>` : ""}`;
}

// ── Data: the month's data left, and the sites that spent the VPN's (controller.js traffic) ───────────

let dataTimer = null;
let showHidden = false; // the Data sheet's "show hidden sites" switch: off each time it opens

/** Draws the Data sheet, and again every 2 s while it's open: the counts climb as sites load. */
async function drawData() {
  clearTimeout(dataTimer);
  if (openSheet !== "data") return;
  const tf = await act("traffic", showHidden);
  const u = S.usage;
  const on = tf.counting === "on"; // Usage monitor: not on, no list (controller.js traffic)
  $("#data-left").innerHTML = !u ? t`Not known yet <small>till connected</small>` : u.unlimited ? t`Unlimited` : t`${esc(u.left)} left <small>of ${esc(u.max)}${u.reset ? t` · resets ${esc(u.reset)}` : ""}</small>`;
  $("#data-pace").dataset.tone = u?.runsOut ? "warn" : "";
  $("#data-pace").textContent = u?.runsOut ? (on ? t`At this rate it runs out around ${u.runsOut}: send big sites direct below.` : t`At this rate it runs out around ${u.runsOut}.`) : u?.reset ? t`At this rate it lasts till it resets.` : "";
  $("#data-count").classList.toggle("on", on);
  $("#data-count").setAttribute("aria-checked", String(on));
  $("#data-count-hint").textContent = on ? t`Which sites spend the VPN's data, kept on this computer for the month.` : tf.counting === "paused" ? t`Paused till Foxhole restarts.` : t`Off: Foxhole keeps no list of the sites.`;
  $("#data-sites-group").hidden = $("#data-fine").hidden = !on; // the fine print's of the list
  $("#data-since").textContent = t`since ${tr(tf.since)}`;
  const top = tf.sites[0]?.vpn || 1;
  $("#data-sites").innerHTML = tf.sites.length
    ? tf.sites.map((x) => `<div class="site-row${x.hidden ? " is-hidden" : ""}"><span class="m" title="${esc(x.site)}">${esc(x.site)}</span>
        <span class="bar"><i style="width:${Math.max(3, Math.round((x.vpn / top) * 100))}%"></i></span><span class="n">${esc(x.size)}</span>
        ${x.rule === "direct" ? t`<span class="tag-direct">Direct now</span>`
          : tf.canSend && !x.rule && !x.stuck ? t`<button class="btn" data-direct="${esc(x.site)}" title="New connections to it skip the VPN">Send direct</button>`
          : `<span class="tag-direct" title="${x.stuck ? t`It doesn't open direct here` : t`It has a rule in Split tunneling`}">${x.stuck ? t`Blocked here` : ""}</span>`}
        <button class="icon-btn" type="button" data-hide="${esc(x.site)}" data-on="${x.hidden ? 1 : 0}" title="${x.hidden ? t`Show it in this list again` : t`Hide it from this list`}"><svg class="i"><use href="#i-${x.hidden ? "eye" : "eye-off"}"/></svg></button></div>`).join("")
    : t`<div class="empty"><b>Nothing through the VPN yet</b>Sites show here as they load.</div>`;
  $("#data-direct").textContent = tf.direct ? t`Direct this month: ${tf.direct}, none of it the VPN's data.` : "";
  $("#data-hidden-group").hidden = !on || (!tf.hidden && !showHidden);
  $("#data-hidden-hint").textContent = t`Hidden: ${tf.hidden}`;
  $("#data-show-hidden").classList.toggle("on", showHidden);
  $("#data-show-hidden").setAttribute("aria-checked", String(showHidden));
  dataTimer = setTimeout(drawData, 2000);
}

// ── Split tunneling ────────────────────────────────────────────────────────────────────────

let knownRules = null; // the rules last drawn: a new one pops in
let appIcons = {}; // apps' icons by id, data: URLs, asked for apart from the state (controller.js appIcons)
let iconsAsked = -1; // how many the controller knew when last asked

/** An app's icon, or "" (none, or not an image). */
const appIcon = (id) => {
  const url = appIcons[id];
  return typeof url === "string" && /^data:image\/(png|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(url) ? `<img class="app-ico" src="${url}" alt="">` : "";
};

function renderSplit() {
  if (S.split.icons !== iconsAsked) {
    iconsAsked = S.split.icons;
    void act("appIcons").then((m) => ((appIcons = m ?? {}), renderSplit())); // the icons' count redraws the rows and chips
  }
  section("split", [S.split.default, S.split.rules, S.split.smart, S.split.probe, S.splitNote, S.split.apps === null, S.globalOn, Object.keys(appIcons).length], () => {
    const sp = S.split;
    const apps = sp.apps !== null; // null: no apps here, only sites (controller.js APPS)
    const what = apps ? t`sites and apps` : t`sites`;
    $("#split-what").textContent = t`Choose which ${what} use the VPN and which go direct.`;
    $("#split-add-label").textContent = apps ? t`Add a site or app` : t`Add a site`;
    $("#split-list-label").textContent = apps ? t`Sites and apps` : t`Sites`;
    $("#split-input").placeholder = apps ? t`bbc.co.uk, *.ir, 1.2.3.4 or an app: Telegram` : t`bbc.co.uk, *.ir, 1.2.3.4 or 10.0.0.0/8`;
    $("#split-fine").textContent = t`${apps ? t`An app's rule covers all its connections; a site` : t`A site`} covers its subdomains, and the most specific rule wins. Direct ${what} see your real IP. Changes apply to new connections.`;
    $("#split-default").dataset.v = sp.default === "vpn" ? "0" : "1";
    $("#split-default-hint").innerHTML =
      (sp.default === "vpn" ? t`${apps ? t`Sites and apps` : t`Sites`} not listed use the <b>VPN</b>: list the ones to bypass it.` : t`${apps ? t`Sites and apps` : t`Sites`} not listed go <b>direct</b>: list the ones that need the VPN.`) +
      (sp.defaultHits ? t` · ${sp.defaultHits} matched` : "");
    $("#split-new-hint").innerHTML = t`A new ${apps ? t`site or app` : t`site`} goes <b>${sp.default === "vpn" ? t`direct` : t`through the VPN`}</b>: the other way from the rest.`;
    const note = $("#split-note");
    note.dataset.tone = S.splitNote?.tone ?? "";
    note.textContent = S.splitNote?.text ?? "";
    // smart (smart.ts) only decides with everything else through the VPN: a country's sites direct (sp.smart: "ir",
    // "ru" or null), its flag leading; save data is Iran's
    $("#split-smart").hidden = sp.default !== "vpn";
    const country = sp.smart ?? "";
    $("#smart").dataset.v = String(["", "ir", "ru"].indexOf(country));
    for (const b of $("#smart").querySelectorAll("button")) b.setAttribute("aria-checked", String(b.dataset.smart === country));
    const lead = $("#smart-lead");
    if (lead.dataset.c !== country) {
      lead.dataset.c = country;
      lead.innerHTML = country ? flag(country.toUpperCase()) : `<span class="dot">${icon("globe")}</span>`;
    }
    $("#probe").classList.toggle("on", sp.probe);
    $("#probe").setAttribute("aria-checked", String(sp.probe));
    // with Russia's, greyed and without its switch, saying why: Russia slows sites down, which a try can't see (smart.ts)
    const ru = country === "ru";
    $("#probe-row").hidden = !country;
    $("#probe-row").classList.toggle("off", ru);
    $("#probe").hidden = ru;
    // macOS's whole-system mode routes a direct address around the tun for every app: nothing's tried there (proxy.ts)
    const macGlobal = fh.platform === "darwin" && S.globalOn;
    $("#probe-hint").dataset.tone = !ru && sp.probe && macGlobal ? "warn" : "";
    $("#probe-hint").textContent = ru
      ? t`Iran only: Russia slows sites down more than it blocks them, and a direct try can't catch that.`
      : sp.probe && macGlobal
      ? t`On a Mac, other sites are tried directly in Proxy only mode. In Whole system mode they use the VPN.`
      : t`Other sites go direct too where they open; blocked ones use the VPN. Your internet provider sees which sites you visit.`;
    $("#split-count").textContent = sp.rules.length ? `(${sp.rules.length})` : "";
    const before = knownRules;
    knownRules = new Set(sp.rules.map((r) => r.match));
    $("#split-rules").innerHTML = sp.rules.length
      ? sp.rules
          .map((r) => `<div class="rule${before && !before.has(r.match) ? " fresh" : ""}" data-match="${esc(r.match)}">
            ${r.app !== null ? `<span class="m app" title="${esc(r.match.slice(4))}">${appIcon(r.match.slice(4)) || `<span class="tag">${t`App`}</span>`}${esc(r.app)}</span>` : `<span class="m" title="${esc(r.match)}">${esc(r.match)}</span>`}
            <span class="hits">${r.hits ? t`${r.hits} matched` : ""}</span>
            <button class="via ${r.via}" data-toggle title="${t`Switch between VPN and direct`}">${r.via === "vpn" ? "VPN" : t`Direct`}</button>
            <button class="mini" data-remove title="${t`Remove`}">${icon("trash")}</button></div>`)
          .join("")
      : t`<div class="empty"><b>No ${what} yet</b>Everything goes ${sp.default === "vpn" ? t`through the VPN` : t`direct`}.</div>`;
  });
  // the counts climb as sites load: just the numbers, the rows stay put
  const matched = S.split.smart && S.split.smartHits ? t` · ${S.split.smartHits} matched` : "";
  put($("#smart-hint"), "textContent",
    S.split.smart === "ir" ? t`Iran's banks, shops and other sites skip the VPN, on Iran's cheaper data.${matched}`
    : S.split.smart === "ru" ? t`Russia's banks, Gosuslugi and other sites skip the VPN: many turn foreign IPs away.${matched}`
    : t`Pick your country: its banks, shops and other sites skip the VPN.`);
  for (const r of S.split.rules) {
    const el = document.querySelector(`.rule[data-match="${CSS.escape(r.match)}"] .hits`);
    if (el) put(el, "textContent", r.hits ? t`${r.hits} matched` : "");
  }
  section("recent", [S.split.recent, S.split.apps, $("#split-input").value, Object.keys(appIcons).length], drawRecent);
  drawPicker();
}

// ── Shield (blocker.ts): block lists, laid out as Windscribe's R.O.B.E.R.T., and the user's own rules ────────────

/** Each list's icon and name, in the core's order (blocker.ts LIST_IDS). */
const LISTS_SHOWN = {
  malware: ["bug", t`Malware`],
  ads: ["eye", t`Ads and trackers`],
  social: ["share", t`Social networks`],
  porn: ["eggplant", t`Porn`],
  gambling: ["dice", t`Gambling`],
  clickbait: ["hook", t`Clickbait and fake news`],
  vpns: ["lock", t`Other VPNs and proxies`],
  crypto: ["coin", t`Crypto miners`],
};

let knownBlockRules = null; // the rules last drawn: a new one pops in

function renderShield() {
  section("shield", [S.shield, S.shieldNote, S.smartDns === null, S.caOk], () => {
    const sh = S.shield;
    $("#shield-info").textContent =
      t`Shield blocks the sites on the lists you turn on: in every app in Whole system mode, in apps using the proxy in Proxy only mode.` +
      (S.smartDns ? ` ${t`TVs and consoles using Smart DNS get it too.`}` : "");
    $("#shield-lists").innerHTML = sh.lists
      .map((l) => {
        const [ico, name] = LISTS_SHOWN[l.id];
        const [status, tone] = !l.on ? [t`Allowing`, ""] : l.state === "ready" ? [t`Blocking`, "on"] : l.state === "failed" ? [t`Couldn't get the list: trying again`, "warn"] : [t`Getting the list…`, ""];
        return `<div class="row-line shield-row${l.on ? " on" : ""}">
          <span class="dot">${icon(ico)}</span>
          <div><b>${name}</b><span data-tone="${tone}">${status}</span></div>
          <button class="switch${l.on ? " on" : ""}" data-list="${l.id}" role="switch" aria-checked="${l.on}" aria-label="${esc(name)}"></button></div>`;
      })
      .join("");
    // YouTube's ads (youtube.ts): in browsers trusting Foxhole's certificate
    const yt = sh.youtube;
    const [ytStatus, ytTone] = !yt ? [t`Allowing`, ""]
      : !S.caOk ? [t`Needs Foxhole's certificate`, "warn"]
      : [t`Blocking in your browsers`, "on"];
    $("#shield-youtube").innerHTML = `<div class="row-line shield-row${yt ? " on" : ""}">
      <span class="dot">${icon("play")}</span>
      <div><b>${t`YouTube ads`}</b><span data-tone="${ytTone}">${ytStatus}</span>${yt && !S.caOk ? `<button class="link" data-yt-trust>${t`Trust it`}</button>` : ""}</div>
      <button class="switch${yt ? " on" : ""}" data-youtube role="switch" aria-checked="${yt}" aria-label="${esc(t`YouTube ads`)}"></button></div>`;
    const note = $("#shield-note");
    note.dataset.tone = S.shieldNote?.tone ?? "";
    note.textContent = S.shieldNote?.text ?? "";
    $("#shield-count").textContent = sh.rules.length ? `(${sh.rules.length})` : "";
    const before = knownBlockRules;
    knownBlockRules = new Set(sh.rules.map((r) => r.match));
    $("#shield-rules").innerHTML = sh.rules.length
      ? sh.rules
          .map((r) => `<div class="rule${before && !before.has(r.match) ? " fresh" : ""}" data-match="${esc(r.match)}">
            <span class="m" title="${esc(r.match)}">${esc(r.match)}</span><span class="hits"></span>
            <button class="via ${r.via}" data-toggle title="${t`Switch between blocking and allowing`}">${r.via === "block" ? t`Block` : t`Allow`}</button>
            <button class="mini" data-remove title="${t`Remove`}">${icon("trash")}</button></div>`)
          .join("")
      : t`<div class="empty"><b>No rules yet</b>Block a site no list has, or allow one a list blocks.</div>`;
  });
}

function drawRecent() {
  const typed = $("#split-input").value.trim().toLowerCase();
  const found = S.split.recent.filter((s) => s.includes(typed)).slice(0, 10);
  $("#split-recent").innerHTML = found.length
    ? t`<span class="k">Seen lately</span>${found.map((s) => `<button type="button" class="chip-btn" data-site="${esc(s)}">${esc(s)}</button>`).join("")}`
    : "";
  const all = S.split.apps;
  const apps = (all ?? []).filter((a) => a.name.toLowerCase().includes(typed)).slice(0, typed ? 11 : 8);
  // last, every app: the picker, searching for what's typed
  const more = `<button type="button" class="chip-btn more" data-pick-open title="${t`Search every app`}"><svg class="i"><use href="#i-apps"/></svg>${all?.length ? t`All ${all.length} apps` : t`All apps`}</button>`;
  $("#split-apps").innerHTML = all
    ? t`<span class="k">Apps</span>${apps.map((a) => `<button type="button" class="chip-btn" data-site="app:${esc(a.id)}" title="${esc(a.id)}">${appIcon(a.id)}${esc(a.name)}</button>`).join("")}${more}`
    : "";
}

// ── Split tunneling's app picker: every app, found by name ─────────────────────────────────

const pickerOn = () => $("#apps-modal").classList.contains("on");

/** Opens the picker, searching for `query` (what was typed in the sheet), its field ready to type in. */
function openPicker(query = "") {
  $("#apps-search").value = query;
  drawn.delete("picker");
  $("#apps-modal").classList.add("on");
  drawPicker();
  $("#apps-list").scrollTop = 0;
  setTimeout(() => $("#apps-search").focus(), 60);
}

function closePicker() {
  $("#apps-modal").classList.remove("on");
  if (document.activeElement === document.body) $("#split-apps .more")?.focus(); // the keyboard carries on from where it was
}

/** `name` with where `q` is in it marked. */
function marked(name, q) {
  const i = q ? name.toLowerCase().indexOf(q) : -1;
  return i < 0 ? esc(name) : `${esc(name.slice(0, i))}<mark>${esc(name.slice(i, i + q.length))}</mark>${esc(name.slice(i + q.length))}`;
}

/** The apps that have what's searched for, those starting with it first; by their id too. */
function pickerApps() {
  const q = $("#apps-search").value.trim().toLowerCase();
  const all = S.split.apps ?? [];
  if (!q) return all;
  const has = all.filter((a) => a.name.toLowerCase().includes(q) || (a.id !== a.name && a.id.toLowerCase().includes(q)));
  return [...has.filter((a) => a.name.toLowerCase().startsWith(q)), ...has.filter((a) => !a.name.toLowerCase().startsWith(q))];
}

function drawPicker() {
  if (!pickerOn()) return;
  const sp = S.split;
  const typed = $("#apps-search").value.trim();
  const q = typed.toLowerCase();
  section("picker", [sp.apps, sp.appsLoading, sp.default, q, Object.keys(appIcons).length, S.splitNote], () => {
    const found = pickerApps();
    const way = sp.default === "vpn" ? t`Direct` : "VPN";
    const n = (sp.apps ?? []).length;
    $("#apps-count").textContent = sp.appsLoading && !n ? t`Looking for apps…` : t`${n} app${n === 1 ? "" : "s"}${q ? t` · ${found.length} found` : ""}`;
    const focused = document.activeElement?.closest?.(".app-row")?.dataset.pick; // kept through a redraw (icons coming in)
    $("#apps-list").innerHTML = found.length
      ? found
          .map((a) => `<button type="button" class="app-row" role="option" data-pick="${esc(a.id)}">
            ${appIcon(a.id) || `<span class="app-ico none">${esc(a.name.slice(0, 1).toUpperCase())}</span>`}
            <span class="nm"><span>${marked(a.name, q)}</span>${a.id !== a.name ? `<small>${marked(a.id, q)}</small>` : ""}</span>
            <span class="go">${way}</span></button>`)
          .join("")
      : sp.appsLoading
        ? t`<div class="empty"><b>Looking for apps…</b></div>`
        : q
          ? t`<div class="empty"><b>No app has “${esc(typed)}”</b>${
              sp.canTypeApp
                ? t`Not running now? Add it by its name.<br><button type="button" class="btn" data-pick-typed>${icon("plus")}Add “${esc(typed.slice(0, 40))}”</button>`
                : t`Only apps with an icon in the launcher are here.`
            }</div>`
          : t`<div class="empty"><b>No apps found</b>${sp.canTypeApp ? t`Type an app's name to add it.` : ""}</div>`;
    if (focused) $(`#apps-list [data-pick="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
    const hint = $("#apps-hint");
    hint.innerHTML = S.splitNote ? esc(S.splitNote.text) : t`The app you pick goes <b>${sp.default === "vpn" ? t`direct` : t`through the VPN`}</b>: the other way from the rest.`;
    hint.dataset.tone = S.splitNote?.tone ?? "";
  });
}

/** Adds the app (its id), closing the picker once it's in the list. */
async function pick(id) {
  if (await act("addRule", `app:${id}`)) closePicker();
}

$("#apps-search").addEventListener("input", () => S && drawPicker());
$("#apps-modal").addEventListener("click", (e) => {
  if (e.target === e.currentTarget) return closePicker(); // the backdrop
  const btn = e.target.closest("button");
  if (!btn || !S) return;
  e.stopPropagation(); // not the window's own handler
  if (btn.id === "apps-close") return closePicker();
  if (btn.dataset.pick) return pick(btn.dataset.pick);
  if (btn.hasAttribute("data-pick-typed")) return pick($("#apps-search").value.trim());
});
// The keyboard: Enter in the field picks the first one found,
// ↓/↑ go through the list and back up to the field
$("#apps-modal").addEventListener("keydown", (e) => {
  if (!S) return;
  const rows = [...$("#apps-list").querySelectorAll(".app-row")];
  const at = rows.indexOf(document.activeElement);
  const inField = document.activeElement === $("#apps-search");
  if (e.key === "Enter" && inField) {
    e.preventDefault();
    if (rows[0]) return void pick(rows[0].dataset.pick);
    if ($("[data-pick-typed]")) return void pick($("#apps-search").value.trim());
  }
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step || (!inField && at < 0)) return;
  e.preventDefault();
  const next = inField ? (step > 0 ? 0 : -1) : at + step;
  if (next < 0) return $("#apps-search").focus();
  rows[Math.min(next, rows.length - 1)]?.focus();
  rows[Math.min(next, rows.length - 1)]?.scrollIntoView({ block: "nearest" });
});

// ── Settings ───────────────────────────────────────────────────────────────────────────────

/** On this network: what joining the network does (controller.js #joined), and the other networks' rules. */
function renderNet() {
  section("net", [S.net, S.netRules], () => {
    const net = S.net, rule = S.netRules[net] ?? "";
    const known = !!net && !/^(Wi-Fi|Wi-Fi · name hidden|Online)$/.test(net); // settings.ts ruleable
    $("#net-rule").dataset.v = String(["", "connect", "pause"].indexOf(rule));
    $("#net-rule").classList.toggle("disabled", !known);
    $("#net-hint").innerHTML = !net ? t`Not on a network.`
      : !known ? t`Foxhole can't see this Wi-Fi's name, so it can't tell it from another.${showName()}`
      : `<b>${esc(tr(net))}</b>: ` + {
        "": t`Foxhole can connect by itself when this ${DEVICE} joins it, or pause here (say, at home, where the router has a VPN) and connect again when it leaves.`,
        connect: t`Foxhole connects when this ${DEVICE} joins it, in the mode last picked.`,
        pause: t`Foxhole disconnects when this ${DEVICE} joins it, and connects again as before when it leaves.`,
      }[rule];
    const others = Object.entries(S.netRules).filter(([n]) => n !== net);
    $("#net-rules").innerHTML = others.length
      ? t`<span class="k">Other networks</span>${others.map(([n, r]) => `<button type="button" class="chip-btn" data-net-forget="${esc(n)}" title="${t`Forget this rule`}">${esc(n)} · ${r === "connect" ? t`Connect` : t`Pause`} ✕</button>`).join("")}`
      : "";
  });
}

/** Telegram's QR code for this proxy, for another device; nothing unless sharing is on. */
const tgShare = () => S.shareTg ? t`<div class="tg-share"><svg class="tg-qr" viewBox="0 0 ${S.shareTg.qr.size} ${S.shareTg.qr.size}" role="img" aria-label="Telegram's QR code for this proxy"><rect width="100%" height="100%" fill="#fff"/><path d="${S.shareTg.qr.path}"/></svg>
           <div><b>${icon("telegram")}Telegram on ${t`your phone`}</b><span>Scan this with its camera: Telegram asks to use this proxy, with its sign-in.</span><button class="mini" data-copy="${esc(S.shareTg.link)}" title="Copy the link">${icon("copy")}</button></div></div>` : "";

/** The way to Foxhole on your phone from a section for another device (sharing, Smart DNS); none where there isn't one. */
const phoneHint = (text) => (S.phoneApp ? `<div class="hint phone-hint">${icon("phone")}<span>${text}</span></div>` : "");

function renderSettings() {
  section("settings", [S.settings.share, S.settings.port, S.settings.username, S.settings.password, S.settings.relay, S.relayOld, S.lanIp, S.fwHint, S.caOk, S.shareTg?.link, S.settings.smartDns, S.smartDns, S.smartRouter, !!S.active, S.phoneApp], () => {
    const s = S.settings;
    const share = $("#share");
    share.classList.toggle("on", s.share);
    share.setAttribute("aria-checked", String(s.share));
    $("#share-hint").textContent = s.share ? t`Other devices on this Wi-Fi can use the VPN through this ${DEVICE}.` : t`Only this ${DEVICE} can use the proxy.`;
    const addr = `${S.lanIp ?? t`this ${DEVICE}'s IP`}:${s.port}`;
    $("#share-box").innerHTML = s.share
      ? t`<div class="hint">Set ${t`your phone's`} Wi-Fi proxy to</div>
         <div class="addr"><span class="mono">${esc(addr)}</span><button class="mini" data-copy="${esc(addr)}" title="Copy">${icon("copy")}</button></div>
         ${tgShare()}
         ${S.fwHint ? t`<div class="hint">If they can't connect, open the port in the firewall:</div>${S.fwHint.map((c) => `<div class="cmd"><span class="mono">${esc(c)}</span><button class="mini" data-copy="${esc(c)}" title="${t`Copy`}">${icon("copy")}</button></div>`).join("")}` : ""}
         ${s.username || s.password ? t`<div class="hint">Devices sign in with the username and password below.</div>` : t`<div class="warn-line">No password: anyone on this network can use it. Set one below.</div>`}`
      : t`<div class="hint">Turn on to use the VPN from ${t`your phone`}, on the same Wi-Fi.</div>`;
    // the phone app does what sharing can't: away from this Wi-Fi, with this computer off
    $("#share-box").innerHTML += phoneHint(t`On an Android phone, Foxhole itself works away from this Wi-Fi too: <span class="link" data-phone>get it on your phone</span>.`);
    $("#login-form").hidden = !s.share; // the login is asked of other devices only: shown with sharing on
    drawSmartDns();
    $("#give-group").hidden = !SHARE_FOXHOLE;
    $("#give-hint").textContent = t`Your relay and split tunneling, for the family's other devices: a QR code for a phone to scan, or a link to send.`;
    // typed values stay until saved; a change from elsewhere (a save) shows here
    if (document.activeElement !== $("#port")) $("#port").value = String(s.port);
    if (document.activeElement !== $("#username")) $("#username").value = s.username;
    if (document.activeElement !== $("#password")) $("#password").value = s.password;
    // The relay: the auth key never reaches the window, so its field stays empty (placeholder says if one is set).
    const r = s.relay; // { deploymentId, set } or null
    if (document.activeElement !== $("#relay-id")) $("#relay-id").value = r?.deploymentId ?? "";
    $("#relay-key").placeholder = r?.set ? t`•••••••• — type to replace` : t`Auth key`;
    $("#relay-badge").className = r ? "tier on" : "tier off";
    $("#relay-badge").textContent = r ? t`enabled` : t`disabled`;
    $("#relay-about").innerHTML = t`Where Mozilla is blocked or refuses your country (e.g. Iran), your own free Google Apps Script reaches it for Foxhole. Once it's set up, <b>Relay</b>, first in Locations, can also carry your browsing when nothing else gets through.`;
    $("#relay-state").innerHTML = !r
      ? t`<strong>Off:</strong> Foxhole talks to Mozilla directly.`
      : t`<strong>On:</strong> Firefox VPN goes through it when Mozilla can't be reached or refuses your country, and <b>Relay</b> is first in Locations.`;
    // with a relay on, its setup isn't needed: offered again only to update a script found old (controller.js relayOld)
    $("#relay-wizard").hidden = !!r && !S.relayOld;
    $("#relay-wizard").innerHTML = icon("spark") + (r ? t`Update the script step by step` : t`Set up step by step`);
    $("#relay-more").hidden = !r; // Send to a TV or phone
    $("#cert-group").hidden = !r && !S.caOk;
    $("#cert-state").className = S.caOk ? "ok" : "warn";
    $("#cert-state").textContent = S.caOk ? t`Trusted on this ${DEVICE}` : t`Not trusted yet: sites won't open through the relay`;
    $("#cert-btn").textContent = S.caOk ? t`Remove` : t`Trust it`;
    $("#cert-btn").classList.toggle("primary", !S.caOk);
  });
  const note = $("#settings-note");
  put(note.dataset, "tone", S.settingsNote?.tone ?? "");
  put(note, "textContent", S.settingsNote?.text ?? "");
}

/** The Telegram step, on a Mac: its app has no proxy set in it, as the device has this computer as its router (gateway.ts). */
function routerStep(box) {
  const r = S.smartRouter;
  if (!r) return "";
  if (r.needsHelper) return t`<li><div><b>For Telegram, which doesn't use DNS:</b> this computer has to be the device's router, and that needs your permission once. <button class="btn" type="button" data-act="allowRouter">Allow</button></div></li>`;
  if (r.error) return t`<li><div><b>For Telegram, which doesn't use DNS:</b> this computer couldn't become the device's router. <div class="warn-line">${esc(r.error)}</div></div></li>`;
  return t`<li><div><b>For Telegram, which doesn't use DNS:</b> in the same Wi-Fi network's details, set <b>Configure IP</b> to Manual, keep the address and subnet mask it shows, and set <b>Router</b> to ${box} <div class="warn-line">All its Internet then goes through this computer. While this computer is off or asleep it has none: set Configure IP back to Automatic.</div></div></li>`;
}

/** What to do for a device on Smart DNS, step by step. */
function dnsSteps(ip) {
  const box = t`<div class="addr"><span class="mono">${esc(ip)}</span><button class="mini" data-copy="${esc(ip)}" title="Copy">${icon("copy")}</button></div>`;
  return `<ol class="steps">${S.active ? "" : t`<li><div><b>Connect Foxhole</b> here. Until you do, blocked sites and Telegram won't open on the device.</div></li>`}`
    + t`<li><div><b>Set the device's DNS.</b> In its network settings, set DNS by hand to ${box}</div></li>`
    + t`<li><div><b>iPhone only: let its apps through.</b> Turn them on in <b>Settings → Privacy & Security → Local Network</b>. Only Safari works without this.</div></li>`
    + routerStep(box) + "</ol>";
}

/** Smart DNS (controller.js, smartdns.ts): what to set on the TV, or why it couldn't start. */
function drawSmartDns() {
  $("#dns-group").hidden = !S.smartDns;
  if (!S.smartDns) return;
  const on = !!S.settings.smartDns;
  $("#smart-dns").classList.toggle("on", on);
  $("#smart-dns").setAttribute("aria-checked", String(on));
  $("#dns-hint").textContent = on
    ? t`The sites Iran blocks, and those that refuse Iran, go through the VPN for the devices that use it. The rest go direct.`
    : t`YouTube and blocked or sanctioned sites on a TV, game console or iPhone, with no app: only its DNS is set to this ${DEVICE}.`;
  const err = S.smartDns.error;
  const cmd = err?.match(/sudo .+$/)?.[0];
  const ip = S.lanIp ?? t`this ${DEVICE}'s IP`;
  $("#dns-box").innerHTML = !on ? ""
    : S.smartDns.yields ? t`<div class="warn-line">On a Mac it works in Proxy only mode: Whole system mode needs port 53 for its own DNS.</div>`
    : err ? `<div class="warn-line">${esc(cmd ? err.slice(0, err.indexOf(cmd)) : err)}</div>${cmd ? t`<div class="cmd"><span class="mono">${esc(cmd)}</span><button class="mini" data-copy="${esc(cmd)}" title="Copy">${icon("copy")}</button></div><div class="hint">Then turn this off and on again.</div>` : ""}`
    : dnsSteps(ip)
      + t`<div class="hint">Only the web and WhatsApp's messages go through, not games or calls. An iPhone's Private Relay, and a browser's secure DNS, skip it. When this ${DEVICE} is off, set the device's DNS back to automatic.</div>`
      + (S.smartRouter || S.shareTg ? "" : t`<div class="hint">Telegram doesn't use DNS: turn on Share with devices on this network for its QR code.</div>`)
      + phoneHint(t`An Android TV can run Foxhole itself, for all its apps: <span class="link" data-phone>get it from here</span>.`);
}

// ── The administrator password ─────────────────────────────────────────────────────────────

function renderPassword() {
  section("pw", [S.pw], () => {
    const modal = $("#pw-modal");
    const open = !!S.pw;
    const wasOpen = modal.classList.contains("on");
    modal.classList.toggle("on", open);
    $("#scrim").classList.toggle("on", open || !!openSheet);
    if (!open) return;
    const input = $("#pw-input");
    input.disabled = S.pw.checking;
    const f = S.pw.for ?? "global"; // what it's for: whole-system mode, or relay mode's certificate
    $("#pw-why").innerHTML = t`${f === "global" ? t`Whole-system mode routes all of this computer's traffic through the VPN, which needs` : f === "router" ? t`Making this computer a device's router needs` : t`${f === "trust" ? t`Trusting` : t`Removing`} Foxhole's certificate for the system and its browsers needs`} administrator rights. Enter your <b>login password</b> (used by sudo)${(f === "global" || f === "router") && S.helper === false ? t`, once: Foxhole sets up a small network helper with it, so it won't ask again` : ""}:`;
    $("#pw-ok").innerHTML = S.pw.checking ? t`<span class="spin"></span><span>Checking…</span>` : `<span>${{ global: t`Go whole system`, router: t`Allow`, trust: t`Trust it`, untrust: t`Remove it` }[f]}</span>`;
    $("#pw-ok").disabled = S.pw.checking;
    const note = $("#pw-note");
    note.dataset.tone = "error";
    note.textContent = S.pw.error ?? "";
    if (S.pw.error && wasOpen) replay($("#pw-form"), "shake");
    if (!S.pw.checking) setTimeout(() => input.focus(), wasOpen ? 0 : 250);
  });
}

// ── Relay mode's certificate ───────────────────────────────────────────────────────────────

function renderTrust() {
  section("trust", [S.trustAsk], () => {
    $("#trust-modal").classList.toggle("on", !!S.trustAsk);
    // relay mode's, or Shield's YouTube switch's
    const yt = S.trustAsk === "youtube";
    $("#trust-modal").classList.toggle("relay", !yt);
    $("#trust-modal .lock-orb").classList.toggle("relay", !yt);
    $("#trust-why").textContent = yt
      ? t`To take out YouTube's ads, Foxhole opens YouTube's encryption here, with certificates from its own authority: made here, and never sent anywhere.`
      : t`The relay can only fetch web pages, so Foxhole opens each site's encryption on this computer to carry it, with certificates from its own authority: made on this computer, and never sent anywhere.`;
    const how = { darwin: t`macOS asks for your password once`, win32: t`Windows asks you to confirm once: choose Yes` }[fh.platform] ?? t`It takes your login password once`;
    $("#trust-how").textContent = t`${how}, then restart your browser.`;
  });
}

// ── Accounts ───────────────────────────────────────────────────────────────────────────────

/** Data left, short: "12.3 GB left", "Unlimited". */
const left = (u) => (!u ? "" : u.unlimited ? t`Unlimited` : t`${u.left} left`);

/** Data left, in full: the data chip's and the accounts' rings' tooltip. */
const dataLeft = (u) => (!u ? t`Data left this month: not known yet` : u.unlimited ? t`Unlimited data` : t`${u.left} of ${u.max} left this month${u.reset ? t` · resets ${u.reset}` : ""}`);

/** An account's data left as a ring, as the top bar's (#data-ring): where it's known. */
const gauge = (u) => !u ? "" : `<svg class="gauge" viewBox="0 0 36 36" role="img" aria-label="${esc(dataLeft(u))}"><title>${esc(dataLeft(u))}</title><circle class="track" cx="18" cy="18" r="15"/>
  <circle class="bar" cx="18" cy="18" r="15" transform="rotate(-90 18 18)" style="stroke-dashoffset:${CIRCUMFERENCE * (1 - (u.unlimited ? 1 : u.fraction))}"/></svg>`;

/** An account's row: tapped, it's the one in use (data-use); its button signs it out of Foxhole. */
function accountRow(a, { remove = true } = {}) {
  const what = [a.current ? t`In use` : "", a.error ?? left(a.usage), a.firefox ? t`Firefox's sign-in` : ""].filter(Boolean).join(" · ");
  const title = a.firefox ? t`Stop using Firefox's sign-in (Firefox stays signed in)` : t`Sign out of this account`;
  return `<div class="account-line acct-row${a.current ? " current" : ""}" data-use="${esc(a.id)}">
    <span class="avatar big">${avatar(a.email)}</span>
    <div class="grow"><b>${esc(a.email || (a.firefox ? t`Firefox's account` : t`Mozilla account`))}</b><span>${esc(what)}</span></div>
    ${gauge(a.usage)}
    ${remove ? `<button class="icon-btn" type="button" data-logout="${esc(a.id)}" title="${title}" aria-label="${title}">${icon("logout")}</button>` : ""}
  </div>`;
}

/**
 * The ways to sign in: Foxhole's own (Mozilla's page in a window of Foxhole's: nothing to allow), or Firefox's sign-in
 * (macOS asks to let Foxhole read Firefox's data). `email`: Firefox's account, where it could be read without asking.
 */
function choices(email, { firefox = true } = {}) {
  const mac = fh.platform === "darwin";
  const ff = !firefox ? ""
    : `<button class="choice" type="button" data-act="addAccount" data-arg="firefox">${icon("external")}<span><b>${email ? t`Use Firefox's account, ${esc(email)}` : t`Use Firefox's sign-in`}</b>
        <span>${email ? t`Firefox is signed in to it on this computer.` : mac ? t`macOS asks you to let Foxhole read Firefox's data (Full Disk Access).` : t`Firefox signed in to your Mozilla account, on this computer.`}</span></span></button>`;
  // the sign-in of a device that's signed in already, sent here (tvModal)
  const from = `<button class="choice" type="button" data-from>${icon("phone")}<span><b>${t`Sign in from another device`}</b>
      <span>${t`Foxhole on your computer, phone or TV, signed in, sends its sign-in here: with a QR code, or a 6-character code.`}</span></span></button>`;
  return t`<button class="choice primary" type="button" data-act="addAccount" data-arg="mozilla">${icon("user")}<span><b>Sign in to a Mozilla account</b>
      <span>Mozilla's own page opens in Foxhole. Nothing to allow, and no Firefox needed.</span></span></button>${ff}` + from;
}

/** Asks before an account's signed out of Foxhole (logout-ok then does it). */
function askLogout(id) {
  const a = S.accounts.find((x) => x.id === id);
  if (!a) return;
  const name = a.email || (a.firefox ? t`Firefox's account` : t`this account`);
  $("#logout-title").textContent = a.firefox ? t`Stop using Firefox's sign-in?` : t`Sign out of ${name}?`;
  $("#logout-why").textContent = a.firefox
    ? t`Foxhole stops using ${name}. Firefox itself stays signed in, and you can add it again any time.`
    : t`Foxhole signs out of it and forgets it. You can sign in again any time.`;
  $("#logout-label").textContent = a.firefox ? t`Stop using it` : t`Sign out`;
  $("#logout-ok").dataset.arg = id;
  $("#logout-modal").classList.add("on");
}

/** Switched to another account (controller.js useAccount, signed in with it): Settings closes, the toast says so. */
function renderSwitched() {
  section("switched", [S.switched], () => S.switched && openSheet === "settings" && closeSheet());
}

let lowShown = ""; // the low-data warning shown for this account and amount: once, until it changes

function renderAccounts() {
  section("accounts", [S.accounts, S.firefoxEmail, Object.keys(avatars).length], () => {
    $("#accounts").innerHTML = S.accounts.map((a) => accountRow(a)).join("") || t`<div class="hint">None yet.</div>`;
    $("#add-choices").innerHTML = choices(S.firefoxEmail, { firefox: !S.accounts.some((a) => a.firefox) });
  });
  section("low", [S.low, S.accounts, Object.keys(avatars).length], () => {
    const low = S.low;
    if (!low) return $("#low-modal").classList.remove("on");
    $("#low-why").textContent = t`${low.email || t`This account`} has ${low.left} left this month. Switch to another account, or add one, to carry on without a break.`;
    $("#low-accounts").innerHTML = S.accounts.filter((a) => !a.current).map((a) => accountRow(a, { remove: false })).join("");
    const key = `${low.email} ${low.left}`;
    if (lowShown !== key) $("#low-modal").classList.add("on");
    lowShown = key;
  });
}

/** Adds an account: the ways to sign in. */
function addAccount() {
  act("refreshAccounts"); // Firefox's account, freshly read where that asks nothing
  $("#add-modal").classList.add("on");
}

// ── Signing in ─────────────────────────────────────────────────────────────────────────────

/** The Browser Console snippet with a few colors (strings first, so words inside them aren't colored). */
function highlight(code) {
  return esc(code).replace(
    /(&#34;(?:(?!&#34;).)*&#34;)|\b(async|await|const)\b|\b(ChromeUtils|console|fetch|JSON)\b|(=&#62;|\?\?|\?\.)/g,
    (_, str, kw, fn, op) => (str ? `<span class="s">${str}</span>` : kw ? `<span class="kw">${kw}</span>` : fn ? `<span class="fn">${fn}</span>` : `<span class="op">${op}</span>`),
  );
}

function renderOnboard() {
  const a = S.auth;
  section("onboard", [a, S.accounts.map((x) => [x.id, x.email, x.current])], () => {
    $("#onboard").classList.toggle("on", a.stage !== "ready");
    $("#onboard").classList.toggle("wait", a.stage === "checking"); // shown only if the check takes a while
    $("#onboard-box").classList.toggle("wide", a.stage === "console");
    if (a.stage === "ready") return;
    const fox = '<svg class="fox-hero"><use href="#fox"/></svg>';
    const err = a.error ? `<div class="err-box">${esc(a.error)}</div>` : "";
    const wait = (text) => `<div class="waiting"><span class="spin"></span>${text}</div>`;
    const mac = fh.platform === "darwin";
    // the other accounts on the list, to use one of them instead
    const others = S.accounts.filter((x) => !x.current);
    const rest = others.length ? t`<p class="fine">Or use another account:</p><div class="accounts">${others.map((x) => accountRow(x, { remove: false })).join("")}</div>` : "";
    // settings from the family (share.ts): their relay gets the sign-in through where Mozilla is blocked
    const take = !SHARE_FOXHOLE ? "" : t`<p class="fine">Got Foxhole settings from your family? <span class="link" id="onboard-take">Import them</span>: a relay in them gets through where Mozilla is blocked.</p>`;
    // instead of Firefox's sign-in: Foxhole's own
    const own = t`<p class="fine">Or <span class="link" data-act="addAccount" data-arg="mozilla">sign in to a Mozilla account here</span>, without Firefox.</p>`;
    // or a sign-in sent from a device that's signed in (tvModal)
    const fromToo = t`<p class="fine">Or <span class="link" data-from>get the sign-in from another device</span> with Foxhole, signed in to it.</p>`;
    $("#onboard-box").innerHTML = ({
      checking: () => t`${fox}<h2>Waking up the fox…</h2><p>Getting the VPN token from your Mozilla account.</p>${wait(t`One moment`)}`,
      // none yet: how to sign in (Firefox's account named where reading it asks nothing)
      choose: () => t`${fox}<h2>Sign in to your Mozilla account</h2>
        <p>Foxhole uses Firefox's free VPN, which comes with a <b>Mozilla account</b>. Sign in with yours (or make one: it's free), or use the one Firefox is signed in to.</p>
        ${err}<div class="choices">${choices(a.firefox?.email)}</div>${take}`,
      expired: () => t`${fox}<h2>Sign in again</h2>
        <p>The sign-in to <b>${esc(a.email || t`your account`)}</b> has ended: signed out elsewhere, or expired.</p>
        <div class="buttons"><button class="btn primary" data-act="addAccount" data-arg="mozilla">${icon("user")}Sign in again</button>
        <button class="btn" data-act="removeAccount" data-arg="${esc(a.id)}">${icon("logout")}Remove it</button></div>${fromToo + rest}`,
      // blocked here with no relay set (guardian.ts mozillaFetch): a relay gets the token through, and set, it's tried at once
      offline: () => a.blocked
        ? t`${fox}<h2>Mozilla's VPN service is blocked here</h2>
          <p>It seems your government or internet provider blocks Mozilla's server for the VPN (<b>${esc(a.blocked)}</b>), so Foxhole can't get the VPN's token for <b>${esc(a.email || t`your account`)}</b>.</p>` +
          `<p>${t`A relay gets around it: a free script on your own Google account that asks Mozilla for Foxhole, from Google. Setting it up takes a few minutes, and Foxhole shows you each click.`}</p>` +
          `<div class="buttons"><button class="btn primary" id="onboard-relay">${icon("spark") + t`Set up a relay`}</button>
          <button class="btn" data-act="retrySignIn">${icon("refresh")}${t`Try again`}</button></div>
          ${wait(t`Trying again in a moment…`)}${take}${rest}`
        // no internet (controller.js #netOff): it signs in by itself once it's back
        : a.net ? `${fox}<h2>${a.net === "cut" ? t`International internet looks cut off` : t`You're offline`}</h2>
          <p>${a.net === "cut" ? t`Your country's own sites open, but nothing abroad does, so Foxhole can't reach Mozilla for the VPN's token. It isn't your Wi-Fi, nor Foxhole.` : t`Foxhole can't reach the internet, so it can't get the VPN's token for <b>${esc(a.email || t`your account`)}</b> yet. ${ONLINE_HOW}`}</p>
          <div class="buttons"><button class="btn primary" data-act="retrySignIn">${icon("refresh")}${t`Try again`}</button></div>
          ${wait(a.net === "cut" ? t`Waiting for it to come back… Foxhole signs in by itself as soon as it does.` : t`Waiting for the internet… Foxhole signs in by itself as soon as you're back online.`)}${take}${rest}`
        : t`${fox}<h2>Can't reach Mozilla</h2>
        <p>Foxhole couldn't get the VPN's token for <b>${esc(a.email || t`your account`)}</b>.</p>${err}
        <div class="buttons"><button class="btn primary" data-act="retrySignIn">${icon("refresh")}Try again</button></div>
        ${wait(t`Trying again in a moment…`)}${take}${rest}`,
      signin: () => t`${fox}<h2>Sign in to Firefox</h2>
        <p>Foxhole uses Firefox's built-in VPN, so the <b>Firefox browser</b> must be signed in to your Mozilla account: inside the browser, not on a website.</p>
        ${err}
        <ol class="steps">
          <li><span>Firefox is opening its <b>Sync</b> settings: click <b>Sign in</b> there. Didn't open? In Firefox: menu <b>☰</b> → <b>Sign in</b>.</span></li>
          <li><span><b>Sync is optional</b>: Foxhole only needs the sign-in, so you can turn off everything on the <b>Choose what to sync</b> screen.</span></li>
        </ol>
        <div class="buttons"><button class="btn primary" data-act="openFirefox">${icon("external")}Open Firefox sign-in</button><button class="btn" data-open="firefox">Get Firefox</button></div>
        ${wait(t`Waiting for Firefox to sign in…`)}${own}${rest}`,
      console: () => t`<div class="ok-line">${icon("check")}You are signed in to Firefox${a.email ? ` (${esc(a.email)})` : ""}</div>
        ${err}<h2>Let's grab a token from Firefox</h2>
        <div class="cols">
          <ol class="steps">
            <li><span>In Firefox open <kbd>about:config</kbd> and set <kbd>devtools.chrome.enabled</kbd> to <b>true</b> (first time only).</span></li>
            <li><span>Open the <b>Browser Console</b>: <kbd>${mac ? "⌘ ⇧ J" : t`Ctrl+Shift+J`}</kbd> (the Browser Console, not the page's web console).</span></li>
            <li><span>Paste the snippet (<b>it's already in your clipboard</b>) and press <b>Enter</b>.</span></li>
          </ol>
          <div class="snippet"><pre>${highlight(a.snippet)}</pre><button class="btn" data-act="copySnippet" data-copied>${icon("copy")}Copy</button></div>
        </div>
        ${wait(t`Waiting for the token from Firefox…`)}
        <p class="fine">The token comes back over localhost only and is saved, readable only by you, for next time.</p>${own}${rest}`,
      blocked: () => fh.platform === "darwin"
        ? t`${fox}<h2>Let Foxhole read your Firefox sign-in</h2>
          <p>macOS keeps other apps out of Firefox's data until you allow it. Foxhole only reads the sign-in, to get your VPN token.</p>
          <ol class="steps">
            <li><span>Open <b>System Settings → Privacy & Security → Full Disk Access</b> (the button below goes there).</span></li>
            <li><span>Turn on <b>${esc(a.app)}</b>. Not in the list? Click <b>+</b> and pick ${esc(a.app)} in Applications.</span></li>
            ${a.app === "Foxhole"
              ? t`<li><span>Click <b>Quit & reopen</b> (here or in System Settings).</span></li>`
              // started from a terminal (or a development copy): macOS asks about that app, so it's the one to restart
              : t`<li><span>Quit <b>${esc(a.app)}</b> completely (<kbd>⌘Q</kbd>), open it again, and start Foxhole from it.</span></li>`}
          </ol>
          <p class="fine">If macOS asks whether ${esc(a.app)} may access data from other apps, click <b>Allow</b>.</p>
          <div class="buttons"><button class="btn primary" data-open="fda">${icon("lock")}Open Full Disk Access</button>${a.app === "Foxhole" ? t`<button class="btn" data-act="relaunch">${icon("refresh")}Quit & reopen</button>` : ""}</div>
          ${wait(t`Waiting for access…`)}${own}${rest}`
        : t`${fox}<h2>Can't read your Firefox sign-in</h2>${err}${wait(t`Trying again…`)}${own}${rest}`,
    }[a.stage])() + langLink();
  });
}

// ── A sign-in from another device (controller.js tvWait): a computer's other way in ──────────────────────────────

/** This device's QR code and code, for one on its network that's signed in to sign it in with, and that network. */
function tvPanel() {
  const w = S.tvWait;
  if (w?.error) return `<div class="err-box">${esc(w.error)}</div>`;
  if (!w) return t`<div class="waiting"><span class="spin"></span>Getting a code…</div>`;
  const on = [icon("wifi"), esc(tr(S.net) ?? t`a network`), esc(w.host), showName()];
  const net = !w.host
    ? t`<div class="tv-net warn">${icon("wifi")}<span>This ${DEVICE} isn't on a network: connect it to the Wi-Fi first.</span></div>`
    : t`<div class="tv-net">${on[0]}<span>This ${DEVICE} is on <b>${on[1]}</b> · ${on[2]}${on[3]}. The other device must be on it too.</span></div>`;
  const qr = w.qr
    ? `<svg class="tv-qr" viewBox="0 0 ${w.qr.size} ${w.qr.size}" role="img" aria-label="${esc(t`The QR code to sign in with`)}"><rect width="100%" height="100%" fill="#fff"/><path d="${w.qr.path}"/></svg>`
    : "";
  const where = t`<li><span>On your phone or TV, signed in, open <b>Foxhole</b>, then <b>Settings</b> → <b>Sign in a TV or phone</b>.</span></li>`;
  // a computer's firewall (Linux): the other device finds it once the port's open
  const fw = w.fw?.length
    ? t`<div class="hint">If the other device can't find this computer, open the port in its firewall:</div>` +
      w.fw.map((c) => `<div class="cmd"><span class="mono">${esc(c)}</span><button class="mini" data-copy="${esc(c)}" title="${t`Copy`}">${icon("copy")}</button></div>`).join("")
    : "";
  const relayToo = t`<p class="fine relay-note">Where Mozilla is blocked or refuses your country, the other device's VPN relay comes along with the sign-in.</p>`;
  return `<div class="tvpair">${qr}<div class="tv-how">
    <ol class="steps">${where}${t`<li><span>Scan this QR code, or type this code:</span></li>`}</ol>
    <div class="tv-code">${esc(w.code.slice(0, 3))} ${esc(w.code.slice(3))}</div>
    ${net}${fw}
  </div></div>${relayToo}`;
}

let tvWanted = false; // whether this computer waits for a sign-in, as last asked
/** It waits for a sign-in from another device while tvPanel's on screen (its dialog). */
function syncTv() {
  const want = !!S && $("#tvwait-modal").classList.contains("on");
  if (want !== tvWanted) void act("tvWait", (tvWanted = want), "signin");
}

/** The dialog with tvPanel: "Sign in from another device". */
function tvModal(on) {
  $("#tvwait-modal").classList.toggle("on", on);
  if (on) {
    $("#tvwait-title").textContent = t`Sign in from another device`;
    $("#tvwait-body").innerHTML = tvPanel();
  }
  syncTv();
}

function renderTv() {
  section("tvsendnet", [S.net, S.lanIp], () => $("#tvsend-modal").classList.contains("on") && drawSendNet());
  section("tvwait", [S.tvWait, S.net], () => $("#tvwait-modal").classList.contains("on") && ($("#tvwait-body").innerHTML = tvPanel()));
  syncTv();
}

// ── Sharing Foxhole (controller.js shareOpen, share.ts) ────────────────────────────────────

let giveRelay = false; // the Share dialog's "my relay too", as last ticked: off each time it opens

function giveOpen() {
  if (!SHARE_FOXHOLE) return;
  giveRelay = false;
  $("#give-modal").classList.add("on");
  drawGive();
  void act("shareOpen", true, giveRelay);
}

function giveClose() {
  $("#give-modal").classList.remove("on");
  void act("shareOpen", false);
}

function renderGive() {
  section("give", [S.share, S.net], () => $("#give-modal").classList.contains("on") && drawGive());
}

/** The Share dialog: the page's QR code (the app, the settings in it), what it shares, the relay's switch, the link. */
function drawGive() {
  const g = S.share;
  if (!g) return void ($("#give-body").innerHTML = t`<div class="waiting"><span class="spin"></span>Getting ready…</div>`);
  if (g.error) return void ($("#give-body").innerHTML = `<div class="err-box">${esc(g.error)}</div>`);
  const what = g.what.map((w) => `<li>${icon("check")}<span>${esc(w)}</span></li>`);
  if (g.relay) what.push(t`<li class="warn">${icon("shield")}<span>Anyone with this code or link can use your relay, on your Google account.</span></li>`);
  const qr = g.host && g.qr && (g.link || g.apk)
    ? t`<svg class="give-qr" viewBox="0 0 ${g.qr.size} ${g.qr.size}" role="img" aria-label="The QR code to scan"><rect width="100%" height="100%" fill="#fff"/><path d="${g.qr.path}"/></svg>
       <p>Scan it with the other phone's camera, on this ${DEVICE}'s Wi-Fi${g.apk ? t` or its hotspot` : ""}: ${g.apk ? (g.link ? t`it gets Foxhole from this phone, and these settings in it.` : t`it gets Foxhole from this phone, with no internet.`) : t`these settings open in its Foxhole.`}</p>`
    : !g.host && (g.link || g.apk)
      ? t`<div class="tv-net warn">${icon("wifi")}<span>This ${DEVICE} isn't on a network: connect it to the Wi-Fi${g.apk ? t`, or turn its hotspot on,` : ""} for the QR code.</span></div>`
      : g.link && !g.qr
        ? '<div class="tv-net warn">' + icon("split") + t`<span>Too many sites for a QR code: send the link instead.</span></div>`
        : "";
  $("#give-body").innerHTML = `${qr}
    ${g.link || g.relay ? `<ul class="give-what">${what.join("")}</ul>` : t`<p>Nothing to share yet: no relay, and split tunneling as it comes.${g.apk ? "" : t` Set them up first.`}</p>`}
    ${g.hasRelay ? t`<div class="row-line"><div><div class="label">${icon("shield")}My VPN relay too</div><div class="hint">So the other device needs no relay of its own.</div></div>
      <button class="switch${giveRelay ? " on" : ""}" id="give-relay" role="switch" aria-checked="${giveRelay}" aria-label="My VPN relay too"></button></div>` : ""}
    ${g.link ? t`<div class="hint">Elsewhere? Send this link, to paste in Foxhole's <b>Settings → Import settings</b>:</div>
      <div class="addr"><span class="mono">${esc(g.link)}</span><button class="mini" data-copy="${esc(g.link)}" title="Copy the link">${icon("copy")}</button></div>` : ""}`;
}

// ── Importing shared settings (controller.js importCheck, importSettings) ─────────────────

let takeAsk = 0; // the newest check of the link typed: an older one's answer is dropped

function takeOpen() {
  if (!SHARE_FOXHOLE) return;
  $("#take-link").value = "";
  $("#take-modal").classList.add("on");
  void takeCheck();
  $("#take-link").focus();
}

const takeClose = () => $("#take-modal").classList.remove("on");

function takeNote(tone, text) {
  $("#take-note").dataset.tone = tone;
  $("#take-note").textContent = text;
}

/** What the link typed would change here, before Import. */
async function takeCheck() {
  const text = $("#take-link").value.trim();
  const ask = ++takeAsk;
  $("#take-go").disabled = true;
  $("#take-what").innerHTML = "";
  takeNote("", "");
  if (!text) return;
  try {
    const what = await act("importCheck", text);
    if (ask !== takeAsk) return;
    $("#take-what").innerHTML = what.map((w) => `<li>${icon("check")}<span>${esc(tr(w))}</span></li>`).join("") +
      (what.some((w) => w.startsWith("VPN relay")) ? t`<li class="warn">${icon("shield")}<span>A relay sees what goes through it: take one only from someone you trust.</span></li>` : "");
    $("#take-go").disabled = false;
  } catch (err) {
    if (ask === takeAsk) takeNote("error", why(err));
  }
}

$("#take-link").addEventListener("input", () => void takeCheck());
$("#take-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("#take-go");
  btn.disabled = true;
  try {
    await act("importSettings", $("#take-link").value.trim());
    takeNote("ok", t`Imported: Foxhole uses them from now on.`);
    setTimeout(takeClose, 1800);
  } catch (err) {
    takeNote("error", why(err));
    btn.disabled = false;
  }
});

// ── Signing in a TV, phone or computer from here (controller.js tvSend) ───────────────────────────────────────

/** An action's error, without Electron's wrapping. */
const why = (err) => tr(String(err?.message ?? err).replace(/^Error invoking remote method '\w+': (\w*Error: )?/, ""));

// "foxhole" as a QR code (21 rows of 21 modules, base 36), to see whether this device's QR reader reads at all
const TEST_QR = ["18ltr", "mv5t", "wspp", "ws4d", "wr4t", "mywx", "18prz", "5j4", "xe9o", "mprd", "6xyi", "17mq5", "2qyy", "3e9", "18mti", "myi7", "wrde", "wt80", "wthg", "mva4", "18owi"];
let canScan = null; // a promise: there's a camera API and a QR reader that works (not on Windows and Linux, nor phones without Google Play)
let camera = null; // the camera's stream, while scanning
let tvLooking = 0; // the search for TVs waiting, again while none is found
let tvEmpty = 0; // the searches in a row that found nothing: from the third, a network that keeps devices apart is said

async function scanWorks() {
  if (!("BarcodeDetector" in window) || !navigator.mediaDevices?.getUserMedia) return false;
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 29 * 6;
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = "#000";
    TEST_QR.forEach((row, y) => [...parseInt(row, 36).toString(2).padStart(21, "0")].forEach((b, x) => b === "1" && g.fillRect((x + 4) * 6, (y + 4) * 6, 6, 6)));
    return (await new BarcodeDetector({ formats: ["qr_code"] }).detect(c))[0]?.rawValue === "foxhole";
  } catch {
    return false;
  }
}

function tvNote(tone, text) {
  $("#tvsend-note").dataset.tone = tone;
  $("#tvsend-note").textContent = text;
}

function drawFound(tvs) {
  const relay = sendMode === "relay";
  tvEmpty = tvs.length ? 0 : tvEmpty + 1;
  // a TV or phone waiting for a relay alone gets just that, from "Sign in a TV or phone" too (controller.js tvSend)
  const names = tvs.map((tv) => (tv.want === "relay" && !relay ? t`<b>${esc(tv.name)}</b>, for a VPN relay` : `<b>${esc(tv.name)}</b>`)).join(", ");
  $("#tvsend-found").innerHTML = tvs.length
    ? relay ? t`${icon("relay")}<span>Waiting for your VPN relay: ${names}</span>` : t`${icon("tv")}<span>Waiting to sign in: ${names}</span>`
    : tvEmpty < 3
      ? t`${icon(relay ? "relay" : "tv")}<span>Nothing's waiting here yet. Is the TV or phone showing its code, on the same network as this ${DEVICE}?</span>`
      // ~20 s of nothing: an office's, café's or hotel's Wi-Fi often keeps its devices from reaching each other
      : relay
        ? t`${icon("relay")}<span>Still nothing. Some Wi-Fi networks (offices, cafés, hotels) keep devices from reaching each other: put both on another network for a minute, such as a phone's hotspot. Or type the relay in by hand: its Deployment ID and Auth key, from Settings → VPN relay here, go in the same place there.</span>`
        : t`${icon("tv")}<span>Still nothing. Some Wi-Fi networks (offices, cafés, hotels) keep devices from reaching each other: put both on another network for a minute, such as a phone's hotspot.</span>`;
  $("#tvsend-found").classList.toggle("warn", !tvs.length);
  clearTimeout(tvLooking);
  if (!tvs.length && $("#tvsend-modal").classList.contains("on")) tvLooking = setTimeout(findTvs, 4000);
}
const findTvs = () => act("tvFind").then(drawFound, () => drawFound([]));

let sendMode = "signin"; // the dialog's: "signin" (Sign in a TV or phone), or "relay" (Settings → VPN relay → Send to a TV or phone)
let sendRelay = true; // Sign in a TV or phone's "My VPN relay too", as last switched: on each time it opens

/** Sign in a TV or phone's "My VPN relay too": shown when there's one here to send. */
function drawRelayToo() {
  $("#tvsend-relay-wrap").hidden = sendMode === "relay" || !S.settings.relay;
  $("#tvsend-relay").classList.toggle("on", sendRelay);
  $("#tvsend-relay").setAttribute("aria-checked", String(sendRelay));
}

/**
 * The "Sign in a TV or phone" dialog, for a computer waiting too (`mode` "relay": sends this device's relay to a TV
 * or phone instead).
 */
function tvSendOpen(mode = "signin") {
  sendMode = mode;
  sendRelay = true;
  const relay = mode === "relay";
  $("#tvsend-modal .box").classList.toggle("relay-send", relay);
  $("#tvsend-orb").innerHTML = icon(relay ? "relay" : "tv");
  $("#tvsend-title").textContent = relay ? t`Send your VPN relay` : t`Sign in a TV or phone`;
  $("#tvsend-intro").textContent = relay
    ? t`On the TV or phone, open Foxhole, then Settings → VPN relay → Get it: it shows a QR code and a 6-character code. Scan the QR code, or type the code.`
    : t`Open Foxhole on the TV: it shows a QR code and a 6-character code. On a phone or computer, pick Sign in from another device, where it asks to sign in. Scan the QR code, or type the code.`;
  $("#tvsend-go").textContent = relay ? t`Send` : t`Sign in`;
  const accts = S.accounts.filter((a) => a.send);
  $("#tvsend-acct").innerHTML = accts.map((a) => `<option value="${esc(a.id)}"${a.current ? " selected" : ""}>${esc(a.email || t`Firefox's account`)}</option>`).join("");
  $("#tvsend-acct-wrap").hidden = relay || accts.length < 2;
  drawRelayToo();
  drawSendNet();
  $("#tvsend-found").innerHTML = t`${icon(relay ? "relay" : "tv")}<span>Looking for TVs and phones on this network…</span>`;
  $("#tvsend-found").classList.remove("warn");
  tvEmpty = 0;
  $("#tvsend-code").value = "";
  tvNote("", relay || accts.length ? "" : t`Sign in to a Mozilla account on this device first: Foxhole sends the other one a sign-in of it.`);
  $("#tvsend-modal").classList.add("on");
  void findTvs();
  void (canScan ??= scanWorks()).then((ok) => ($("#tvsend-scan").hidden = !ok || !!camera));
  $("#tvsend-code").focus();
}

const drawSendNet = () => ($("#tvsend-net").innerHTML = t`This ${DEVICE} is on <b>${esc(tr(S.net) ?? t`no network`)}</b>${S.lanIp ? ` · ${esc(S.lanIp)}` : ""}${showName()}`);

function tvSendClose() {
  stopScan();
  clearTimeout(tvLooking);
  $("#tvsend-modal").classList.remove("on");
}

async function tvSend(to) {
  const id = $("#tvsend-acct").value; // none (no account here that can sign in another device): a TV waiting for a relay alone still gets it
  const relay = sendMode === "relay";
  const btn = $("#tvsend-form button");
  btn.disabled = true;
  tvNote("", relay ? t`Sending your VPN relay…` : t`Signing it in…`);
  try {
    const got = await act("tvSend", to, id || null, { relayOnly: relay, withRelay: sendRelay });
    if (!got.account) {
      // what a TV waiting for one alone got: the relay's dialog, in its purple
      $("#tvsend-title").textContent = t`Send your VPN relay`;
      $("#tvsend-modal .box").classList.add("relay-send");
      $("#tvsend-orb").innerHTML = icon("relay");
    }
    tvNote("ok", !got.account ? t`${got.name} has your VPN relay now.` : got.relay ? t`${got.name} is signed in, with your VPN relay.` : t`${got.name} is signed in.`);
    // Foxhole on your phone, under it: done with too, once the phone's signed in
    setTimeout(() => (tvSendClose(), got.account && $("#phone-modal").classList.contains("on") && phoneClose()), 2500);
  } catch (err) {
    tvNote("error", why(err));
  }
  btn.disabled = false;
}

async function startScan() {
  try {
    camera = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
  } catch (err) {
    return tvNote("error", err.name === "NotAllowedError" ? t`Foxhole isn't allowed to use the camera. Type the code instead.` : t`No camera to scan with. Type the code instead.`);
  }
  const video = $("#tvsend-video");
  video.srcObject = camera;
  $("#tvsend-cam").hidden = false;
  $("#tvsend-scan").hidden = true;
  tvNote("", t`Point the camera at the QR code on the other screen.`);
  await video.play().catch(() => {});
  const reader = new BarcodeDetector({ formats: ["qr_code"] });
  for (let warned = false; camera; await new Promise((r) => setTimeout(r, 200))) {
    const read = (await reader.detect(video).catch(() => [])).map((c) => c.rawValue);
    const link = read.find((r) => /^http:\/\/[^/]+\/#[\w-]+\.[\w-]+$/.test(r));
    if (link) {
      stopScan();
      return tvSend({ link });
    }
    if (read.length && !warned) (warned = true), tvNote("warn", t`That isn't one of Foxhole's QR codes.`);
  }
}

function stopScan() {
  for (const track of camera?.getTracks() ?? []) track.stop();
  camera = null;
  $("#tvsend-video").srcObject = null;
  $("#tvsend-cam").hidden = true;
  void canScan?.then((ok) => ($("#tvsend-scan").hidden = !ok || !!camera));
}

$("#tvsend-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const code = $("#tvsend-code").value.replace(/\s/g, "");
  if (code.length < 6) return tvNote("error", t`The code has 6 letters and digits.`);
  void tvSend({ code });
});
// typed as on the other screen: capitals, in two threes; sent once it's all there
$("#tvsend-code").addEventListener("input", (e) => {
  const v = e.target.value.toUpperCase().replace(/[^0-9A-Z]/g, "").slice(0, 6);
  e.target.value = v.length > 3 ? `${v.slice(0, 3)} ${v.slice(3)}` : v;
  if (v.length === 6) $("#tvsend-form").requestSubmit();
});

// ── Foxhole on your phone (controller.js phoneOpen): the Android app from here, over the Wi-Fi ─────────────────────

/** What this window keeps of it (localStorage): the days Foxhole was connected, and that it was opened or its card closed. */
const kept = (key) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // no storage
  }
};
const keep = (key, value) => {
  try {
    localStorage.setItem(key, value);
  } catch {}
};
// The main screen offers it from the second day Foxhole's connected here: the first asks enough (a sign-in, a relay, its certificate)
const PHONE_DAYS = 2;
const connectedDays = () => (kept("connectedDays") ?? "").split(" ").filter(Boolean);

/** Today among the days Foxhole was connected here, while it is (up to PHONE_DAYS of them: all the card needs). */
function countDay() {
  if (!S.active || !S.phoneApp) return;
  const d = new Date();
  const today = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  const days = connectedDays();
  if (days.length < PHONE_DAYS && !days.includes(today)) keep("connectedDays", [...days, today].join(" "));
}

/** Settings' entry (New till it's opened), the main screen's card (once), and the dialog as the state changes. */
function renderPhone() {
  countDay();
  const seen = kept("phoneSeen") === "1";
  put($("#phone-group"), "hidden", !S.phoneApp);
  put($("#phone-new"), "hidden", seen);
  const card = S.phoneApp && !seen && kept("phoneCard") !== "closed" && S.auth.stage === "ready" && connectedDays().length >= PHONE_DAYS;
  for (const c of ["#c-phone", "#l-phone"]) put($(c), "hidden", !card); // the cards' or the Locations', by the window's width (style.css)
  section("phonehint", [!!S.settings.relay], () => {
    $("#phone-hint").textContent = t`The Android app, over the Wi-Fi from here: the phone needs no VPN to get it, and Foxhole here signs it in${S.settings.relay ? t`, with your VPN relay` : ""}.`;
  });
  section("phone", [S.phone, S.net, S.accounts.map((a) => a.send), !!S.settings.relay], () => $("#phone-modal").classList.contains("on") && drawPhone());
}

/** The dialog: the page's QR code for the phone's camera, the Android app's download here, then the phone signed in from here. */
function phoneOpen() {
  if (!S.phoneApp) return;
  if ($("#give-modal").classList.contains("on")) giveClose(); // its page has the same port (from the tray, over it)
  keep("phoneSeen", "1"); // Settings' New and the main screen's card are done with
  $("#phone-modal").classList.add("on");
  drawPhone();
  renderPhone();
  void act("phoneOpen", true);
}

function phoneClose() {
  $("#phone-modal").classList.remove("on");
  void act("phoneOpen", false);
}

/** The main screen's card, closed: not offered there again (Settings and the tray still have it). */
function phoneCardClose() {
  keep("phoneCard", "closed");
  for (const c of ["#c-phone", "#l-phone"]) $(c).hidden = true;
}

function drawPhone() {
  const p = S.phone;
  if (!p) return void ($("#phone-body").innerHTML = t`<div class="waiting"><span class="spin"></span>Getting ready…</div>`);
  if (p.error) return void ($("#phone-body").innerHTML = `<div class="err-box">${esc(tr(p.error))}</div>`);
  const a = p.apk;
  const qr = p.qr
    ? `<svg class="tv-qr" viewBox="0 0 ${p.qr.size} ${p.qr.size}" role="img" aria-label="${esc(t`The QR code for your phone's camera`)}"><rect width="100%" height="100%" fill="#fff"/><path d="${p.qr.path}"/></svg>`
    : "";
  const send = S.accounts.some((x) => x.send); // an account here that can sign the phone in (controller.js tvSend)
  const relay = S.settings.relay ? t`, with your VPN relay` : "";
  const steps = `<ol class="steps">${t`<li><span>Scan this QR code with your Android phone's camera, on the same Wi-Fi as this ${DEVICE}.</span></li>`}${t`<li><span>Download Foxhole on the phone and install it. It comes from this ${DEVICE}, so the phone needs no VPN to get it.</span></li>`}${send
    ? t`<li><span>Open Foxhole on the phone and tap <b>Sign in from another device</b>. Then sign it in from here${relay}.</span></li>`
    : t`<li><span>Open Foxhole on the phone and sign in to your Mozilla account there.</span></li>`}</ol>`;
  const on = [icon("wifi"), esc(tr(S.net) ?? t`a network`), esc(p.host), showName()];
  const net = !p.host
    ? t`<div class="tv-net warn">${icon("wifi")}<span>This ${DEVICE} isn't on a network: connect it to the Wi-Fi first.</span></div>`
    : t`<div class="tv-net">${on[0]}<span>This ${DEVICE} is on <b>${on[1]}</b> · ${on[2]}${on[3]}. The other device must be on it too.</span></div>`;
  // the app here: the newest, coming (by which way, how far), or why not; the page on the phone waits for it
  const via = a.via === "vpn" ? t`through Firefox VPN` : a.via === "relay" ? t`through your relay` : a.via === "direct" ? t`directly` : "";
  const coming = a.version == null ? t`Looking for the newest Foxhole for Android…`
    : a.progress == null ? t`Getting Foxhole ${esc(a.version)} for Android here…`
    : via ? t`Getting Foxhole ${esc(a.version)} for Android here ${via} · ${a.progress}%`
    : t`Getting Foxhole ${esc(a.version)} for Android here · ${a.progress}%`;
  const status = a.ready
    ? t`<div class="tv-net ok">${icon("check")}<span>Foxhole ${esc(a.version)} for Android is ready here · ${Math.round(a.size / 1e6)} MB</span></div>`
    : a.getting ? `<div class="tv-net"><span class="spin"></span><span>${coming}</span></div>` : "";
  const failed = a.error && !a.getting
    ? t`<div class="tv-net warn">${icon("wifi-off")}<span>Foxhole for Android: ${esc(tr(a.error))}. <span class="link" id="phone-retry">Try again</span></span></div>`
    : "";
  // a computer's firewall (Linux), or Windows' question: the phone opens the page once the port's open
  const fw = p.fw?.length
    ? t`<div class="hint">If the phone can't open the page, open the port in the firewall:</div>` +
      p.fw.map((c) => `<div class="cmd"><span class="mono">${esc(c)}</span><button class="mini" data-copy="${esc(c)}" title="${t`Copy`}">${icon("copy")}</button></div>`).join("")
    : WIN ? t`<div class="hint">If Windows asks whether Foxhole may use your networks, allow it: the phone gets the app from here.</div>` : "";
  const signIn = send ? t`<button class="btn primary" type="button" id="phone-signin">${icon("user")}Sign the phone in</button>` : "";
  // an Android TV has no camera: its Downloader app opens the page by its address
  const tv = p.url ? t`<p class="fine">On an Android TV, type <span class="mono">${esc(p.url)}</span> into its <b>Downloader</b> app.</p>` : "";
  $("#phone-body").innerHTML = `<div class="tvpair">${qr}<div class="tv-how">${steps}${net}${status}${failed}${fw}</div></div>${signIn}${tv}`;
}

// ── The Wi-Fi's name, which macOS and Windows show only to apps allowed Location ─────────────────────────────

const OS = { darwin: "macOS", win32: "Windows" }[fh.platform] ?? t`The system`;
/** " · Show the name", where the system hides it (netinfo.ts WIFI_HIDDEN): what it takes is told first (askWifi). */
const showName = () => (S.net?.endsWith("name hidden") && OS !== "macOS" ? t` · <span class="link" data-wifi>Show the name</span>` : "");

/** Why Foxhole would want Location, and what the system then asks: before it asks (the user may say not now). */
function askWifi() {
  $("#wifi-why").textContent = t`${OS} shows apps the Wi-Fi's name only if they're allowed Location, as a Wi-Fi's name can tell where you are.`;
  $("#wifi-how").textContent = OS === "Windows"
    ? t`Windows' Location settings open: turn on Location services and Let desktop apps access your location. You can turn them off there any time.`
    : "";
  $("#wifi-note").textContent = "";
  $("#wifi-ok").textContent = t`Continue`;
  $("#wifi-modal").classList.add("on");
}

async function wifiAsk(btn) {
  btn.disabled = true;
  btn.textContent = t`One moment…`;
  const how = await act("showWifiName").catch((err) => ({ error: why(err) }));
  btn.disabled = false;
  btn.textContent = t`Continue`;
  const note = (tone, text) => (($("#wifi-note").dataset.tone = tone), ($("#wifi-note").textContent = text));
  if (how?.error) return note("error", tr(how.error));
  if (how === "denied") return note("warn", t`Not allowed, so the name stays hidden. You can allow it here any time.`);
  if (how === "settings") fh.open("location");
  $("#wifi-modal").classList.remove("on"); // allowed (the name shows within seconds), or it's turned on in Settings
}

// ── Sheets ─────────────────────────────────────────────────────────────────────────────────

let openSheet = null;

/** Settings' switch, as the system has it: read each time the sheet opens, as it can be changed there too. Null: this copy can't (main.js). */
function drawAutostart(on) {
  $("#autostart-group").hidden = on === null;
  $("#autostart").classList.toggle("on", !!on);
  $("#autostart").setAttribute("aria-checked", String(!!on));
  $("#autostart-hint").textContent = t`Foxhole opens in the ${fh.platform === "darwin" ? t`menu bar` : t`tray`} and connects to your last location.`;
}

// .locations: a sheet in a narrow window (style.css), the side panel elsewhere
function showSheet(name, line) {
  for (const el of document.querySelectorAll(".sheet, .locations")) el.classList.toggle("on", el.id === `sheet-${name}`);
  openSheet = name;
  $("#scrim").classList.add("on");
  if (name === "settings") act("openSettings");
  if (name === "settings") void act("autostart").then(drawAutostart);
  if (name === "split") act("openSplit");
  if (name === "locations") act("checkServers"); // which of them answer here, if not looked at lately
  if (name === "logs") void act("logs").then((lines) => ((logBuf = lines.slice(-1000)), drawLogs(true, [], line)));
  if (name === "data") void ((showHidden = false), drawData());
  if (name === "news") void loadPosts();
}

function closeSheet() {
  for (const el of document.querySelectorAll(".sheet, .locations")) el.classList.remove("on");
  openSheet = null;
  if (!S?.pw) $("#scrim").classList.remove("on");
}

// ── An update to install by hand ───────────────────────────────────────────────────────────

/** The downloaded file and how to install it, when it didn't go in by itself (updater.js keeps it in Downloads). */
function showManual(up) {
  const name = esc(up.file.split(/[\\/]/).pop());
  $("#manual-why").innerHTML = t`Foxhole ${esc(up.version)} couldn't be installed automatically (${esc(up.error ?? "")}). It's saved in your Downloads folder as <b>${name}</b>.`;
  const then = {
    mac: [t`Foxhole quits and opens it.`, t`Drag <b>Foxhole</b> onto <b>Applications</b> and click <b>Replace</b>.`, t`Open Foxhole again.`],
    win: [t`Foxhole quits, puts your network back, and opens the installer.`, t`Follow it: Foxhole starts again when it's done.`],
    appimage: [t`Foxhole quits and starts the new version from your Downloads folder.`, t`Keep that file, or move it where the old one was and delete the old one.`],
    deb: [t`Foxhole quits and opens it in your software center: click <b>Install</b>.`,
      t`Or in a terminal: <code>sudo apt install "${esc(up.file)}"</code>`, t`Open Foxhole again.`],
  }[up.kind] ?? [];
  $("#manual-steps").innerHTML = then.map((l) => `<li><span>${l}</span></li>`).join("");
  $("#manual-install").disabled = false;
  $("#manual-install").textContent = t`Quit & install`;
  $("#manual-modal").classList.add("on");
}
$("#manual-later").addEventListener("click", () => $("#manual-modal").classList.remove("on"));

/** A run of the notes' text, set as GitHub set it (update.ts Span); a link into the repo opens it. */
const noteSpan = (s) => {
  let h = esc(s.text);
  for (const [k, tag] of [["code", "code"], ["b", "b"], ["i", "i"], ["s", "s"]]) if (s[k]) h = `<${tag}>${h}</${tag}>`;
  return s.href ? `<span class="link" data-open="${esc(s.href)}">${h}</span>` : h;
};
/** A heading, paragraph, list item or code block of the notes (update.ts Block). */
const noteBlock = (b) => {
  const body = b.spans.map(noteSpan).join("");
  return b.kind === "h" ? `<h4>${body}</h4>`
    : b.kind === "pre" ? `<pre>${body}</pre>`
    : b.kind === "li" ? `<div class="li" style="--d:${b.depth}"><span class="m">${esc(b.mark)}</span><span>${body}</span></div>`
    : `<p style="--d:${b.depth}">${body}</p>`;
};

/** A new version's changelog (updater.js notes: each version's, newest first), with the button that gets it. */
function showNotes(up) {
  const many = up.notes?.length > 1;
  $("#notes-title").textContent = t`Foxhole ${up.version} is out`;
  $("#notes-body").innerHTML = up.notes?.some((n) => n.blocks.length)
    ? up.notes.map((n) => (many ? `<h3>${esc(n.version)}</h3>` : "") + n.blocks.map(noteBlock).join("")).join("")
    : t`<p>See what's new on the <span class="link" data-open="releases">download page</span>.</p>`;
  $("#notes-body").scrollTop = 0;
  $("#notes-update").textContent = up.auto ? t`Update now` : t`Download`;
  $("#notes-modal").classList.add("on");
  setTimeout(() => $("#notes-update").focus({ preventScroll: true }), 60); // the keyboard starts on it
}

/** Downloads and installs the new version; once it's ready, asks to restart; failed with the file there, offers it by hand. */
async function startUpdate() {
  if (await act("update")) return $("#update-modal").classList.add("on");
  const now = localize(await act("state")).update;
  if (now?.file) showManual(now);
}

// ── Foxhole's news (news.ts): a post comes up once, in a dialog with its own buttons; all of them in Settings → News ──

let posts = []; // every post for this device, the newest first (news.ts PostView): asked for apart from the state, as the sheet opens
let postOpen = null; // the post in the dialog now
const postsClosed = new Set(); // the ones closed here: a state from before the core knew doesn't bring one up again
const postPics = new Map(); // the open post's pictures by their SHA-256 (a block's src), as data: URLs; null: it didn't come
const PICTURE = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/;
/** A video's site: its name, what its ids look like, and its own player's page for a frame (index.html's frame-src, videoframes.js). */
const PLAYERS = {
  youtube: { name: "YouTube", id: /^[\w-]{11}$/, src: (id) => `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1` },
  aparat: { name: "Aparat", id: /^[A-Za-z0-9]{3,20}$/, src: (id) => `https://www.aparat.com/video/video/embed/videohash/${id}/vt/frame` }, // it starts on its own play button, whatever it's asked
};

/** The way a post's words run: by the language they're in (news.ts PostView's lang), not by how they begin (a name in Latin letters). */
const dirOf = (lang) => (lang === "fa" ? "rtl" : "ltr");
/** A post's day ("2026-11-28") as the window's language writes it. */
function postDay(day) {
  try {
    return new Intl.DateTimeFormat(LANG === "fa" ? "fa-IR-u-nu-latn" : LANG, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
  } catch {
    return day;
  }
}

/**
 * A block of a post's words (update.ts Block): the notes' kinds, a picture, a video. A picture has its place from the
 * start, in its own shape (data-pic: fillPics puts it there once it's here); a video is its poster and a play button,
 * with the way to its own page under it.
 */
function postBlock(b) {
  const pic = b.src ? ` data-pic="${esc(b.src)}"` : "";
  if (b.kind === "img") {
    const all = `class="pic wait"${pic} data-alt="${esc(b.alt ?? "")}" style="--w:${+b.w || 16};--h:${+b.h || 9}"`;
    return b.href ? `<button type="button" ${all} data-open="${esc(b.href)}" title="${esc(b.alt ?? "")}"></button>` : `<div ${all}></div>`;
  }
  if (b.kind !== "video") return noteBlock(b);
  const player = PLAYERS[b.site];
  if (!player?.id.test(b.id ?? "")) return ""; // a site this version doesn't know
  // its frame goes through the VPN while that's on (main.js routeFrames): without it, YouTube may not be reachable here
  const direct = b.site === "youtube" && (!S.active || S.relayOn);
  return `<div class="video" data-site="${b.site}" data-id="${b.id}"><button class="play${pic ? " wait" : ""}" type="button" data-play${pic} aria-label="${esc(t`Play the video`)}"><span class="site">${player.name}</span><span class="knob">${icon("watch")}</span></button></div>`
    + `<p class="video-cap">${b.alt ? `<span>${esc(b.alt)}</span>` : ""}<span class="link" dir="${dirOf(LANG)}" data-open="${esc(b.href)}">${icon("external")}${t`Watch on ${player.name}`}</span></p>` // the window's own words, its way
    + (direct ? `<p class="video-note" dir="${dirOf(LANG)}">${t`If YouTube is blocked on your network, connect to a location first: the video plays through the VPN.`}</p>` : "");
}

/** The open post's pictures that have come, each put in its place; one that didn't: what it shows in words, or nothing. */
function fillPics() {
  for (const el of $("#post-body").querySelectorAll("[data-pic]")) {
    const url = postPics.get(el.dataset.pic);
    if (url === undefined) continue; // on its way
    el.removeAttribute("data-pic");
    el.classList.remove("wait");
    if (url) {
      const img = document.createElement("img");
      img.src = url;
      img.alt = el.dataset.alt ?? "";
      el.prepend(img);
    } else if (el.classList.contains("pic")) {
      if (!el.dataset.alt) el.remove();
      else (el.textContent = el.dataset.alt), el.classList.add("none");
    }
  }
}

/** A post in its dialog: its day, title and words, in its own language's direction; its buttons, a Close alone where it has none. */
function showPost(p) {
  postOpen = p;
  postPics.clear();
  $("#post-date").textContent = postDay(p.date);
  for (const el of [$("#post-title"), $("#post-body"), $("#post-go"), $("#post-close")]) (el.dir = dirOf(p.lang)), (el.lang = p.lang);
  $("#post-title").textContent = p.title;
  $("#post-body").innerHTML = p.blocks.map(postBlock).join("");
  $("#post-body").scrollTop = 0;
  $("#post-go").hidden = !p.submit;
  $("#post-go").textContent = p.submit ?? "";
  $("#post-close").textContent = p.close ?? t`Close`;
  if (!p.close) $("#post-close").removeAttribute("lang"), ($("#post-close").dir = document.documentElement.dir || "ltr"); // the window's own word
  $("#post-close").classList.toggle("primary", !p.submit);
  $("#post-modal").classList.add("on");
  // the keyboard starts on its words (the arrows scroll them), not on a button: Enter mustn't open a site unasked
  setTimeout(() => postOpen === p && $("#post-body").focus({ preventScroll: true }), 60);
  if (!p.blocks.some((b) => b.src)) return;
  const here = (got) => {
    if (postOpen !== p) return;
    for (const b of p.blocks) if (b.src) postPics.set(b.src, PICTURE.test(got?.[b.src] ?? "") ? got[b.src] : null);
    fillPics();
  };
  void act("postImages", p.id).then(here, () => here(null));
}

/** The post's dialog closed (its Close, Escape, or its button pressed): it's been shown, and doesn't come up again. */
function closePost() {
  const p = postOpen;
  if (!p) return;
  postOpen = null;
  postsClosed.add(p.id);
  $("#post-modal").classList.remove("on");
  stopVideos();
  if (!p.fresh) return;
  for (const x of posts) if (x.id === p.id) x.fresh = false;
  drawPosts();
  void act("postSeen", p.id);
}

/** A video's play pressed: its site's own player in the poster's place, playing. It may run its scripts and go full screen, nothing else. */
function playVideo(btn) {
  const box = btn.closest(".video");
  const player = PLAYERS[box?.dataset.site];
  if (!player?.id.test(box.dataset.id ?? "")) return;
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation");
  frame.allow = "autoplay; fullscreen; encrypted-media; picture-in-picture";
  frame.allowFullscreen = true;
  frame.title = player.name;
  frame.src = player.src(box.dataset.id);
  playing.set(frame, [...box.childNodes]);
  box.replaceChildren(frame);
}

const playing = new Map(); // a video's frame → what it's in the place of: its poster and play button

/** Every video playing stops, its poster back in its place: its post closed, or the window (main.js says so: to the tray). */
function stopVideos() {
  for (const [frame, was] of playing) frame.parentNode?.replaceChildren(...was);
  playing.clear();
  if (postOpen) fillPics(); // a poster that came while its video played
}
document.addEventListener("foxhole-closed", stopVideos);

/** Settings → News: every post, each with its day, its title and how it begins; one not shown here yet marked New. */
function drawPosts() {
  $("#posts").innerHTML = posts.map((p) => {
    const begins = p.blocks.find((b) => b.kind === "p")?.spans.map((x) => x.text).join("") ?? "";
    return `<button class="post-row${p.fresh ? " fresh" : ""}" type="button" data-post="${esc(p.id)}"><span class="grow"><span class="when">${esc(postDay(p.date))}${p.fresh ? `<span class="tier new">${t`New`}</span>` : ""}</span>`
      + `<b dir="${dirOf(p.lang)}">${esc(p.title)}</b>${begins ? `<span class="ex" dir="${dirOf(p.lang)}">${esc(begins)}</span>` : ""}</span><svg class="i chev"><use href="#i-chevron"/></svg></button>`;
  }).join("");
}
async function loadPosts() {
  posts = (await act("posts").catch(() => null)) ?? [];
  drawPosts();
}

/** Settings' News card (the newest post's title, a New while one hasn't been shown), and the post to bring up now. */
function renderPosts() {
  const n = S.posts ?? null; // null: none for this device, or a core without them
  section("posts", [n?.at, n?.count, n?.fresh, n?.latest], () => {
    $("#news-group").hidden = !n;
    if (!n) return;
    $("#news-latest").textContent = n.latest.title;
    $("#news-latest").dir = dirOf(n.latest.lang);
    $("#news-meta").textContent = `${postDay(n.latest.date)} · ${n.count === 1 ? t`${n.count} post` : t`${n.count} posts`}`;
    $("#news-new").hidden = !n.fresh;
    if (openSheet === "news") void loadPosts(); // a newer feed, with the list open
  });
  // by itself: signed in, nothing else on screen, under way or about to be said (the device not looked at yet: Reduce
  // Motion's notice may follow), and not as the window's only just opened
  const up = n?.popup;
  if (!up || postOpen || postsClosed.has(up.id) || S.auth?.stage !== "ready" || S.busy || S.restoring || openSheet || verOpen || performance.now() < 1500) return;
  if (S.motion && (S.motion.notice || (!S.motion.device && S.motion.chosen === null))) return;
  if (document.querySelector(".modal.on, .overlay.on")) return;
  showPost(up);
}

// ── The relay's setup, step by step ────────────────────────────────────────────────────────

const wz = { step: 0, shot: 0, key: "", id: "", setup: null }; // setup: the steps and the script's tokens (controller.relaySetup); shot: a step of several clicks' line shown

/** A strong random key: 32 URL-safe characters, as relaysetup.ts newAuthKey(). */
const newKey = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\+/g, "-").replace(/\//g, "_");

async function openWizard() {
  wz.setup ??= await act("relaySetup");
  Object.assign(wz, { step: 0, shot: 0, key: newKey(), id: "" });
  drawWizard();
  $("#wizard").classList.add("on");
}
const closeWizard = () => $("#wizard").classList.remove("on");

/** The script, highlighted, a line to a row (numbered by CSS), the key marked where it goes. */
function codeHtml() {
  let html = "";
  for (const [kind, text] of wz.setup.tokens) {
    const keyed = text.includes(wz.setup.placeholder);
    html += text.split("\n").map((part) => {
      if (!part) return "";
      const h = keyed ? esc(part).replace(wz.setup.placeholder, `<mark>${esc(wz.key)}</mark>`) : esc(part);
      return kind ? `<span class="${kind}">${h}</span>` : h;
    }).join("\n");
  }
  return html.split("\n").map((l) => `<span class="ln">${l}</span>`).join("");
}
const showKey = () => document.querySelectorAll("#wz-code mark").forEach((m) => (m.textContent = wz.key));

function drawWizard() {
  const { steps } = wz.setup;
  const st = steps[wz.step];
  const last = wz.step === steps.length - 1;
  const many = st.shots.length > 1; // a screenshot a line: Next goes through them
  $("#wz-stepper").innerHTML = steps.map((s, i) =>
    `<li class="${i < wz.step ? "done" : i === wz.step ? "on" : ""}"><span>${i < wz.step ? icon("check") : i + 1}</span>${esc(tr(s.short))}</li>`).join("");
  const widget = [
    t`<div class="buttons"><button class="btn primary" data-open="gas">${icon("external")}Open script.google.com</button></div>`,
    t`<div class="label">Your secret key</div>
     <div class="input-row"><input id="wz-key" class="mono" value="${esc(wz.key)}" spellcheck="false" autocomplete="off" aria-label="Your secret key"><button class="mini big" type="button" id="wz-newkey" title="Make a new key">${icon("refresh")}</button></div>
     <div class="code"><pre id="wz-code">${codeHtml()}</pre><button class="btn" type="button" id="wz-copy">${icon("copy")}Copy code</button></div>`,
    "",
    "",
    `<input id="wz-id" class="mono" placeholder="${t`Paste the Deployment ID or web app URL`}" value="${esc(wz.id)}" spellcheck="false" autocomplete="off" aria-label="Deployment ID">`,
  ][wz.step];
  $("#wz-body").innerHTML = `<div class="wz-top">
      <div><h3>${wz.step + 1}. ${esc(tr(st.title))}</h3><ol class="steps${many ? " clicks" : ""}">${st.lines.map((l, i) =>
        `<li${many ? ` data-shot="${i}" class="${i === wz.shot ? "on" : i < wz.shot ? "done" : ""}"` : ""}><span>${esc(tr(l)).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")}</span></li>`).join("")}</ol></div>
      <figure class="wz-shot" title="${t`Click to enlarge`}"><img src="../dist/assets/relay/${st.shots[wz.shot]}" alt="${t`Step ${wz.step + 1}`}">${many ? t`<figcaption>${wz.shot + 1} of ${st.shots.length}</figcaption>` : ""}</figure>
    </div>${widget}`;
  $("#wz-body img").addEventListener("error", (e) => e.target.parentElement.remove()); // no screenshot for this step
  $("#wz-prev").disabled = wz.step === 0 && wz.shot === 0;
  $("#wz-next").innerHTML = last ? t`${icon("check")}Finish` : t`Next${icon("chevron")}`;
  $("#wz-note").textContent = "";
  $("#wz-key")?.addEventListener("input", (e) => {
    e.target.value = e.target.value.replace(/[^\w-]/g, ""); // a plain JS string in the script: nothing to escape
    wz.key = e.target.value;
    showKey();
  });
  $("#wz-id")?.addEventListener("input", (e) => (wz.id = e.target.value));
  $("#wz-id")?.focus();
}

/** As relaysetup.ts: a Deployment ID (alone, or in the web app's URL), or null; and a key the setup would make. */
const deploymentId = (text) => {
  const id = (text.match(/\/macros\/s\/([\w-]+)/)?.[1] ?? text).trim();
  return /^[\w-]{20,}$/.test(id) ? id : null;
};
const keyOk = (key) => /^[\w-]{16,}$/.test(key.trim());

async function wizardNext() {
  const note = (text) => (($("#wz-note").textContent = text), replay($("#wz-note"), "shake"));
  if (wz.step === 1 && !keyOk(wz.key)) return note(t`The key needs at least 16 letters, digits, - or _. Press ↻ for a new one.`);
  if (wz.shot < wz.setup.steps[wz.step].shots.length - 1) return void (wz.shot++, drawWizard());
  if (wz.step < wz.setup.steps.length - 1) return void (wz.step++, (wz.shot = 0), drawWizard());
  const id = deploymentId(wz.id);
  if (!id) return note(wz.id.trim() ? t`That isn't a Deployment ID or web app URL: copy it again from Google.` : t`Paste the Deployment ID first.`);
  if (await act("setRelay", id, wz.key, "wizard")) closeWizard(); // the controller tests it at once: its dialog says how it went
  else note(t`Couldn't save it: see the note in Settings.`);
}

/** Previous: the line before in a step of several clicks, else the step before (on its last line). */
function wizardPrev() {
  if (wz.shot > 0) wz.shot--;
  else if (wz.step > 0) wz.shot = wz.setup.steps[--wz.step].shots.length - 1;
  drawWizard();
}

$("#wz-body").addEventListener("click", (e) => {
  const line = e.target.closest("[data-shot]");
  if (line) return void ((wz.shot = +line.dataset.shot), drawWizard());
  e.target.closest(".wz-shot")?.classList.toggle("zoom");
});
$("#wz-body").addEventListener("keydown", (e) => e.key === "Enter" && e.target.id === "wz-id" && wizardNext());

// ── Logs ───────────────────────────────────────────────────────────────────────────────────

let logBuf = [];
let logHeld = false; // opened at a toast's line: new lines don't scroll the Logs away from it
const logLine = (l) => `<div class="ln"><time>${esc(l.slice(0, 8))}</time>${esc(l.slice(10))}</div>`;

function drawLogs(all, added = [], line) {
  const box = $("#logs");
  if (all) logHeld = false;
  const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  if (all) box.innerHTML = logBuf.length ? logBuf.map(logLine).join("") : t`<div class="empty"><b>Nothing logged yet</b>Proxy failures (e.g. ports the VPN refuses) and tun2socks output in whole-system mode appear here.</div>`;
  else {
    box.querySelector(".empty")?.remove();
    box.insertAdjacentHTML("beforeend", added.map(logLine).join(""));
    while (box.childElementCount > 1000) box.firstElementChild.remove();
  }
  $("#logs-count").textContent = t`${logBuf.length} line${logBuf.length === 1 ? "" : "s"} · proxy failures and tun2socks output, live`;
  const hit = line && box.children[logBuf.lastIndexOf(line)];
  if (hit) {
    logHeld = true;
    hit.classList.add("hit");
    hit.tabIndex = -1;
    hit.focus({ preventScroll: true });
    hit.scrollIntoView({ block: "center" });
  } else if (all || (atEnd && !logHeld)) box.scrollTop = box.scrollHeight;
}

fh.onLog((lines) => {
  logBuf.push(...lines);
  if (logBuf.length > 1000) logBuf.splice(0, logBuf.length - 1000);
  if (openSheet === "logs") drawLogs(false, lines);
});

// ── Events ─────────────────────────────────────────────────────────────────────────────────

document.addEventListener("click", async (e) => {
  const btn = e.target.closest("button, .link, #toast");
  // an account's row (not its button): use it
  const row = !btn && e.target.closest("[data-use]");
  if (row && S) {
    for (const m of ["#low-modal", "#add-modal"]) $(m).classList.remove("on");
    return act("useAccount", row.dataset.use);
  }
  if (!btn || !S) return;
  if (btn.dataset.lang) return setLang(btn.dataset.lang);
  if (btn.dataset.act === "addAccount") $("#add-modal").classList.remove("on");
  if (btn.hasAttribute("data-from")) return $("#add-modal").classList.remove("on"), tvModal(true); // Sign in from another device
  if (btn.hasAttribute("data-phone")) return phoneOpen(); // Foxhole on your phone, from a hint (sharing, Smart DNS)
  if (btn.dataset.logout !== undefined) return askLogout(btn.dataset.logout);
  if (btn.hasAttribute("data-wifi")) return askWifi();
  if (btn.dataset.netRule !== undefined) return act("setNetRule", S.net, btn.dataset.netRule || null);
  if (btn.dataset.netForget !== undefined) return act("setNetRule", btn.dataset.netForget, null);
  if (btn.id === "logout-ok") $("#logout-modal").classList.remove("on");
  if (btn.id === "toast-go") {
    $("#toast").classList.remove("on");
    return doAct(S.message?.act);
  }
  if (btn.dataset.go) return doAct({ kind: btn.dataset.go }); // the note over the Locations: none answers here
  if (btn.id === "toast") {
    btn.classList.remove("on");
    // cut short (two lines at most, style.css): all of it, in the Logs
    const span = $("#toast-text");
    if (S.message?.line && span.scrollHeight > span.clientHeight + 1) showSheet("logs", S.message.line);
    return;
  }
  if (btn.dataset.act) {
    if (btn.hasAttribute("data-copied")) flash(btn, t`${icon("check")}Copied`);
    return btn.dataset.arg === undefined ? act(btn.dataset.act) : act(btn.dataset.act, btn.dataset.arg);
  }
  if (btn.dataset.open) return fh.open(btn.dataset.open);
  if (btn.hasAttribute("data-play")) return playVideo(btn); // a post's video
  if (btn.dataset.post) {
    const p = posts.find((x) => x.id === btn.dataset.post); // Settings → News: one of its posts
    return p && showPost(p);
  }
  if (btn.dataset.copy) {
    act("copy", btn.dataset.copy);
    return flash(btn, icon("check"));
  }
  if (btn.dataset.code) {
    locationsClicked();
    closeSheet(); // a narrow window's Locations sheet: the orb behind it shows the connecting
    return act("connect", btn.dataset.code);
  }
  if (btn.dataset.mode) return (btn.dataset.mode === "global") !== globalMode() && act("toggleGlobal");
  if (btn.dataset.via) return act("setSplitDefault", btn.dataset.via);
  if (btn.dataset.smart !== undefined) return act("setSmart", btn.dataset.smart || null); // Split tunneling's country
  if (btn.dataset.sort) {
    locationsClicked();
    // the list from its top, where the sort puts what's asked for first
    if (btn.getAttribute("aria-checked") !== "true") $("#list").scrollTo({ top: 0, behavior: still() ? "auto" : "smooth" });
    return act("setSort", btn.dataset.sort);
  }
  if (btn.dataset.list) return act("setBlockList", btn.dataset.list, btn.getAttribute("aria-checked") !== "true");
  if (btn.hasAttribute("data-youtube")) return act("setYoutubeAds", !S.shield.youtube);
  if (btn.hasAttribute("data-yt-trust")) return act("setYoutubeAds", true); // asks for the certificate again
  if (btn.dataset.site) return act("addRule", btn.dataset.site);
  if (btn.dataset.direct) return act("addRule", btn.dataset.direct).then(drawData); // the Data sheet's "Send direct"
  if (btn.dataset.hide) return act("hideSite", btn.dataset.hide, btn.dataset.on !== "1").then(drawData);
  if (btn.dataset.checkVia && checked) return act("addRule", checked.site, btn.dataset.checkVia).then((ok) => ok && drawCheck({ ...checked, now: btn.dataset.checkVia, offer: null }));
  if (btn.hasAttribute("data-pick-open")) return openPicker($("#split-input").value.trim());
  if (btn.hasAttribute("data-close")) return closeSheet();
  const rule = btn.closest(".rule")?.dataset.match;
  const shield = !!btn.closest("#shield-rules"); // Shield's own rules, else split tunneling's
  if (rule && btn.hasAttribute("data-toggle")) return act(shield ? "toggleBlockRule" : "toggleRule", rule);
  if (rule && btn.hasAttribute("data-remove")) {
    btn.closest(".rule").classList.add("leaving");
    return setTimeout(() => act(shield ? "removeBlockRule" : "removeRule", rule), 260);
  }
  switch (btn.id) {
    case "orb": {
      if (still()) return act("power");
      // its ripple
      const shock = document.createElement("i");
      shock.className = "shock";
      $("#orb-wrap").append(shock);
      shock.addEventListener("animationend", () => shock.remove());
      return act("power");
    }
    // Telegram's own link: it asks to use the proxy (this device's, so no sign-in)
    case "tg-proxy": return fh.open(`tg://socks?server=127.0.0.1&port=${S.settings.port}`);
    case "copy-proxy":
      act("copy", S.proxy?.addr ?? "");
      return flash(btn, icon("check"));
    case "c-split": case "c-shield": {
      const card = btn.id.slice(2);
      if (S.badges?.[card]) void act("badgeClicked", card); // its fifth click, and the badge is gone
      return showSheet(card);
    }
    case "split-check-btn": return checkTyped();
    case "data-chip": return showSheet("data");
    case "data-show-hidden": return void ((showHidden = !showHidden), drawData());
    // Usage monitor: off asks till when (count-modal), on is at once
    case "data-count": return btn.classList.contains("on") ? $("#count-modal").classList.add("on") : act("setCounting", "on").then(drawData);
    case "count-pause": case "count-off":
      $("#count-modal").classList.remove("on");
      return act("setCounting", btn.id === "count-off" ? "off" : "paused").then(drawData);
    case "count-cancel": return $("#count-modal").classList.remove("on");
    case "c-loc":
      if (S.badges?.locations) void act("badgeClicked", "locations"); // its fifth click, and the badge is gone
      return showSheet("locations");
    case "loc-check": return locationsClicked(), act("checkServers", true); // the Locations' head: which answer here, looked at again now
    case "open-settings": case "account": return showSheet("settings");
    case "open-logs": return showSheet("logs");
    case "open-news": return showSheet("news");
    case "post-close": return closePost();
    case "post-go": // its button: the site it's for, and the post's been shown
      if (postOpen?.url) void fh.open(postOpen.url);
      return closePost();
    case "copy-logs": return (await act("copyLogs")) && flash(btn, t`${icon("check")}Copied`);
    case "share": return act("setShare", !S.settings.share);
    case "smart-dns": return act("setSmartDns", !S.settings.smartDns);
    case "autostart": return drawAutostart(await act("autostart", !btn.classList.contains("on")));
    case "probe": return act("setSmart", "ir", !S.split.probe); // save data: Iran's
    case "reveal": {
      const pw = $("#password");
      pw.type = pw.type === "password" ? "text" : "password";
      return;
    }
    case "relay-reveal": {
      const k = $("#relay-key");
      k.type = k.type === "password" ? "text" : "password";
      return;
    }
    case "relay-wizard": return openWizard();
    case "relay-send": return tvSendOpen("relay");
    case "tvsend-relay":
      sendRelay = !sendRelay;
      return drawRelayToo();
    case "relay-check": return checkRelay();
    case "relaytest-ok": return act("closeRelayTest");
    case "relaytest-again": return checkRelay(S.settings.relay?.deploymentId ?? "", "", S.relayTest?.via);
    case "relaytest-update":
      void act("closeRelayTest");
      return openWizard();
    case "wz-close": return closeWizard();
    case "wz-prev": return wizardPrev();
    case "wz-next": return wizardNext();
    case "wz-newkey":
      $("#wz-key").value = wz.key = newKey();
      return showKey();
    case "wz-copy":
      act("copy", wz.setup.tokens.map((tk) => tk[1]).join("").replace(wz.setup.placeholder, wz.key));
      return flash(btn, t`${icon("check")}Copied`);
    case "add-account": return addAccount();
    case "wifi-later": return $("#wifi-modal").classList.remove("on");
    case "wifi-ok": return wifiAsk(btn);
    case "tvwait-close": return tvModal(false);
    case "tvsend-open": return tvSendOpen();
    case "phone-open": case "c-phone-get": case "l-phone-get": return phoneOpen();
    case "c-phone-close": case "l-phone-close": return phoneCardClose();
    case "phone-close": return phoneClose();
    case "phone-retry": return act("phoneOpen", true);
    case "phone-signin": return tvSendOpen(); // over this dialog: the phone, waiting with its code, signed in from here
    case "give-open": return giveOpen();
    case "give-close": return giveClose();
    case "give-relay":
      giveRelay = !giveRelay;
      return act("shareOpen", true, giveRelay);
    case "take-open": case "onboard-take": return takeOpen();
    case "onboard-relay": return openWizard(); // the sign-in screen's, as Mozilla's blocked
    case "take-close": return takeClose();
    case "tvsend-close": return tvSendClose();
    case "tvsend-scan": return startScan();
    case "add-later": return $("#add-modal").classList.remove("on");
    case "logout-cancel": return $("#logout-modal").classList.remove("on");
    case "offline-cancel": return act("cancelOffline");
    case "offline-retry": return act("retryOffline");
    case "offline-anyway": return act("connectAnyway");
    case "notice-ok": return noticeClose();
    case "notice-settings": return noticeClose(), showSheet("settings");
    case "reduce-motion": return act("setReduceMotion", !still());
    case "unentitled-close": return $("#unentitled-modal").classList.remove("on");
    case "unentitled-check":
      btn.disabled = true;
      await act("checkEntitled");
      btn.disabled = false;
      return;
    case "low-later":
      $("#low-modal").classList.remove("on");
      return act("dismissLow");
    case "low-add":
      $("#low-modal").classList.remove("on");
      return addAccount();
    case "open-repo": return fh.open("repo");
    case "update-tip-close": return closeTip();
    case "brand-btn": return toggleVer(!verOpen);
    case "update": case "get-update": case "update-tip-go": {
      const up = S.update;
      if (!up) return fh.open("releases");
      if (up.phase) return;
      if (!up.auto || (!up.ready && !up.error)) return showNotes(up); // what's new first; its button gets it
      if (up.error && up.file) return showManual(up); // it didn't go in by itself: install it by hand
      if (up.ready) return $("#update-modal").classList.add("on");
      return startUpdate(); // failed before: tries again
    }
    case "notes-later": return $("#notes-modal").classList.remove("on");
    case "notes-update":
      $("#notes-modal").classList.remove("on");
      return S.update?.auto ? startUpdate() : fh.open("releases");
    case "manual-show": return act("showUpdateFile");
    case "manual-install":
      btn.disabled = true;
      btn.textContent = t`Quitting…`;
      return act("installUpdateFile");
    case "up-later": return $("#update-modal").classList.remove("on");
    case "blocked-later": return $("#blocked-modal").classList.remove("on");
    case "trust-later": return act("dismissTrust");
    case "trust-ok": return act("trustCa");
    case "cert-btn": return act(S.caOk ? "untrustCa" : "trustCa");
    // the relay's setup, step by step
    case "blocked-setup":
      $("#blocked-modal").classList.remove("on");
      return openWizard();
    case "relay-intro": return $("#relay-modal").classList.add("on");
    case "relay-later": return $("#relay-modal").classList.remove("on");
    case "relay-setup":
      $("#relay-modal").classList.remove("on");
      return openWizard();
    case "up-restart":
      btn.disabled = true;
      btn.textContent = WIN ? t`Closing…` : t`Restarting…`;
      return act("restartToUpdate");
    case "pw-cancel": return act("cancelPassword");
  }
});

$("#scrim").addEventListener("click", () => (S?.pw ? act("cancelPassword") : closeSheet()));

$("#split-add").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("#split-input");
  if (await act("addRule", input.value)) (input.value = ""), ($("#split-check").hidden = true);
  drawRecent();
});
$("#shield-add").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("#shield-input");
  if (await act("addBlockRule", input.value, e.submitter?.hasAttribute("data-allow") ? "allow" : "block")) input.value = "";
});
$("#split-input").addEventListener("input", () => S && (drawRecent(), ($("#split-check").hidden = true))); // its check was of what was typed before

$("#port-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector("button");
  if (await act("setPort", Number($("#port").value))) flash(btn, t`${icon("check")}Saved`);
});
$("#port").addEventListener("input", (e) => (e.target.value = e.target.value.replace(/\D/g, "")));

$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector("button[type=submit]");
  if (await act("setLogin", $("#username").value, $("#password").value)) flash(btn, t`${icon("check")}Saved`);
});

// The relay's fields save themselves when typing stops, once there's a Deployment ID and a key (typed, or else the saved
// one: the window never gets that); the ID field left empty turns the relay off.
let relayTimer = null;
let keySaved = false; // the key field still shows the key it saved, having had focus: emptied once it's left

/** Saves the relay's fields, then checks them. */
async function saveRelay() {
  clearTimeout(relayTimer);
  relayTimer = null;
  const id = $("#relay-id").value;
  const field = $("#relay-key");
  const key = field.value;
  if (!(await act("setRelay", id, key))) return;
  if (document.activeElement === field) keySaved = field.value === key;
  else if (field.value === key) field.value = ""; // the key isn't kept in the window
  // a new relay's tested by the controller as it's saved (controller.js setRelay): its answer comes under Check
  relayInline = null;
}

for (const f of ["#relay-id", "#relay-key"])
  $(f).addEventListener("input", () => {
    relayHidden = S.relayTest?.id ?? 0;
    relayInline = null;
    renderRelayTest();
    keySaved = false;
    clearTimeout(relayTimer);
    const ready = deploymentId($("#relay-id").value) && ($("#relay-key").value.trim() || S.settings.relay?.set);
    relayTimer = ready ? setTimeout(saveRelay, 800) : null;
  });
$("#relay-id").addEventListener("blur", (e) => {
  if (relayTimer) return void saveRelay(); // left before it saved: now
  // left empty: the relay off (not when it's the window that's left, as to copy another ID)
  if (!e.target.value.trim() && S.settings.relay && document.hasFocus()) void saveRelay();
});
$("#relay-key").addEventListener("blur", (e) => {
  if (relayTimer) return void saveRelay(); // left before it saved: now
  if (keySaved) e.target.value = "";
  keySaved = false;
});

/** The relay's Check (relaymode.ts relayVerdict) of the ID and key in its fields, the answer beside the button. */
async function checkRelay(id = $("#relay-id").value, key = $("#relay-key").value, via) {
  relayInline = null;
  relayHidden = 0;
  const v = await act("checkRelay", id, key, via).catch((err) => ({ tone: "error", text: why(err) }));
  if (!v?.steps) relayInline = v; // nothing to test: the ID or key missing
  renderRelayTest();
}

$("#pw-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $("#pw-input");
  void act("submitPassword", input.value);
  input.value = "";
});

$("#search").addEventListener("input", () => S && renderList());

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (S?.pw) return void act("cancelPassword");
    if (S?.trustAsk) return void act("dismissTrust");
    if (S?.offline) return void act("cancelOffline");
    if ($("#wizard").classList.contains("on")) return closeWizard();
    if ($("#update-modal").classList.contains("on")) return $("#update-modal").classList.remove("on");
    if ($("#notes-modal").classList.contains("on")) return $("#notes-modal").classList.remove("on");
    if ($("#blocked-modal").classList.contains("on")) return $("#blocked-modal").classList.remove("on");
    if ($("#relay-modal").classList.contains("on")) return $("#relay-modal").classList.remove("on");
    if ($("#manual-modal").classList.contains("on")) return $("#manual-modal").classList.remove("on");
    if ($("#notice-modal").classList.contains("on")) return noticeClose();
    if ($("#relaytest-modal").classList.contains("on")) return void act("closeRelayTest");
    if ($("#wifi-modal").classList.contains("on")) return $("#wifi-modal").classList.remove("on");
    if ($("#tvsend-modal").classList.contains("on")) return tvSendClose();
    if ($("#phone-modal").classList.contains("on")) return phoneClose(); // under tvsend-modal, as it's opened from it
    if ($("#take-modal").classList.contains("on")) return takeClose();
    if ($("#give-modal").classList.contains("on")) return giveClose();
    if ($("#tvwait-modal").classList.contains("on")) return tvModal(false);
    if ($("#unentitled-modal").classList.contains("on")) return $("#unentitled-modal").classList.remove("on");
    if ($("#logout-modal").classList.contains("on")) return $("#logout-modal").classList.remove("on");
    if ($("#count-modal").classList.contains("on")) return $("#count-modal").classList.remove("on");
    if ($("#add-modal").classList.contains("on")) return $("#add-modal").classList.remove("on");
    if ($("#low-modal").classList.contains("on")) return $("#low-modal").classList.remove("on");
    if (pickerOn()) return closePicker();
    if (postOpen) return closePost(); // one of the news: under any other dialog, over its list
    if (openSheet) return closeSheet();
    if (verOpen) return toggleVer(false);
    if ($("#update-tip").classList.contains("on") && document.activeElement !== $("#search")) return closeTip();
    if (document.activeElement === $("#search")) {
      $("#search").value = "";
      renderList();
    }
  }
  if (e.key === "/" && !/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName ?? "")) {
    e.preventDefault();
    if (locationsSheet() && openSheet !== "locations") showSheet("locations"); // a narrow window's: the search is in the sheet
    $("#search").focus();
  }
});
/** The Locations are a sheet the Location card opens (a narrow and short window: style.css), not a panel always shown. */
const locationsSheet = () => getComputedStyle($("#sheet-locations")).position === "fixed";
// a window widened while they're open as a sheet: they're a panel again, so the scrim over the rest goes
addEventListener("resize", () => openSheet === "locations" && !locationsSheet() && closeSheet());

// The soft light on the panels, and the orb tilting toward the pointer
document.addEventListener("pointermove", (e) => {
  if (e.pointerType === "touch" || still()) return; // a finger scrolling isn't a pointer to follow; nothing moves with less motion
  for (const el of document.querySelectorAll(".spot")) {
    const r = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${e.clientX - r.left}px`);
    el.style.setProperty("--my", `${e.clientY - r.top}px`);
  }
  const o = $("#orb-wrap").getBoundingClientRect();
  const dx = (e.clientX - (o.left + o.width / 2)) / window.innerWidth;
  const dy = (e.clientY - (o.top + o.height / 2)) / window.innerHeight;
  $("#orb-wrap").style.setProperty("--tx", `${(dx * 14).toFixed(2)}deg`);
  $("#orb-wrap").style.setProperty("--ty", `${(-dy * 14).toFixed(2)}deg`);
});

// Out of focus, the window holds still (style.css body.idle): from the start, where it opens behind another
document.body.classList.toggle("idle", !document.hasFocus());
window.addEventListener("blur", () => document.body.classList.add("idle"));
window.addEventListener("focus", () => document.body.classList.remove("idle"));

// ── Built once: the dial's ticks and the embers ────────────────────────────────────────────

{
  const ns = "http://www.w3.org/2000/svg";
  const ticks = $("#ticks");
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * 2 * Math.PI;
    const major = i % 6 === 0;
    const [r1, r2] = [major ? 128 : 132, 140];
    const line = document.createElementNS(ns, "line");
    line.setAttribute("x1", String(150 + r1 * Math.sin(a)));
    line.setAttribute("y1", String(150 - r1 * Math.cos(a)));
    line.setAttribute("x2", String(150 + r2 * Math.sin(a)));
    line.setAttribute("y2", String(150 - r2 * Math.cos(a)));
    if (major) line.classList.add("major");
    line.style.setProperty("--i", String(i));
    ticks.append(line);
  }
  const embers = $("#embers");
  for (let i = 0; i < 26; i++) {
    const e = document.createElement("i");
    const rnd = (a, b) => a + Math.random() * (b - a);
    e.style.setProperty("--x", `${rnd(0, 100)}%`);
    e.style.setProperty("--s", `${rnd(1.5, 4).toFixed(1)}px`);
    e.style.setProperty("--t", `${rnd(14, 30).toFixed(1)}s`);
    e.style.setProperty("--d", `${-rnd(0, 30).toFixed(1)}s`);
    e.style.setProperty("--dx", `${rnd(-80, 80).toFixed(0)}px`);
    e.style.setProperty("--o", rnd(0.25, 0.8).toFixed(2));
    embers.append(e);
  }
  if (fh.platform === "darwin") document.body.classList.add("mac");
  if (WIN) {
    $("#update-modal h2").textContent = t`The update is downloaded`;
    $("#update-modal p").textContent = t`Foxhole closes and its installer opens. Once it's in, Foxhole starts again, connected if it was.`;
    $("#up-restart").textContent = t`Install`;
  }
}

let blockedSeen = 0; // the controller's count of times vpn.mozilla.org was found blocked, as far as the window said so
/** Says vpn.mozilla.org is blocked here, offering the relay's setup, each time the controller finds it anew. */
function sayBlocked() {
  if (S.blocked > blockedSeen && !S.settings.relay) {
    const region = S.blockedRegion; // it answered 451 (guardian.ts GuardianBlocked)
    $("#blocked-title").textContent = region ? t`Firefox VPN isn't offered in your country` : t`Mozilla's VPN service is blocked here`;
    $("#blocked-why").textContent = region
      ? t`Mozilla turns away the VPN's sign-ins from your country's addresses.`
      : S.blockedHost === "vpn.mozilla.org"
        ? t`It seems your government or internet provider blocks Firefox's VPN service (vpn.mozilla.org) in your country.`
        : t`It seems your government or internet provider blocks Mozilla's server for the VPN (${S.blockedHost}) in your country.`;
    $("#blocked-modal").classList.add("on");
  }
  if (S.settings.relay) $("#blocked-modal").classList.toggle("on", false); // set up meanwhile (from the sign-in screen, behind it)
  blockedSeen = S.blocked;
}
fh.onState((state) => {
  S = localize(state);
  syncLang();
  render();
  sayBlocked();
});
void act("state").then((state) => {
  S ??= localize(state);
  syncLang();
  render();
  sayBlocked();
});
