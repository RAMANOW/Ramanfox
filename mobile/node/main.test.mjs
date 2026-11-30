// node mobile/node/main.test.mjs (after `npm run build` at the top): the notification's Pause and Resume in main.mjs, run
// as the app runs it (a socket on fd 3), the app's side played here, the Controller a stand-in (no account needed).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "foxhole-core-"));
copyFileSync(join(here, "main.mjs"), join(dir, "main.mjs")); // a copy: its imports resolve beside it
for (const f of ["fa.js", "ru.js", "ckb.js"]) copyFileSync(join(here, "../../gui/renderer", f), join(dir, f)); // as prepare.mjs has them (Raman Fox: ckb.js too)
symlinkSync(join(here, "../../dist"), join(dir, "dist"));
writeFileSync(join(dir, "package.json"), '{ "type": "module" }');
writeFileSync(join(dir, "updater.js"), "export class Updater { start() {} state() { return null; } }");
// gui/controller.js as main.mjs uses it: each step takes a moment, whole-system mode through main.mjs's globalSession
writeFileSync(join(dir, "controller.js"), `
import { EventEmitter } from "node:events";
import { useDirect } from "./dist/guardian.js";
const moment = () => new Promise((r) => setTimeout(r, 80));
// Mozilla's account server, as the core asks it whether the sign-in page's session is confirmed (fxalogin.ts PageSignIn):
// "yes", "no", or "down" (it doesn't say), as the test says ("mozilla:yes", below)
let mozilla = "no";
useDirect(async (url) => {
  if (!String(url).endsWith("/v1/session/status")) throw new Error("not stood in for: " + url);
  if (mozilla === "down") return new Response("Service Unavailable", { status: 503 });
  const yes = mozilla === "yes";
  return Response.json({ state: yes ? "verified" : "unverified", uid: "u", details: { accountEmailVerified: true, sessionVerified: yes, sessionVerificationMeetsMinimumAAL: true } });
});
export class Controller extends EventEmitter {
  #android; #active = null; #global = null; #busy = false; #connecting = null; #auth = { stage: "choose" }; #signed = []; #signIn = "ready";
  constructor({ android }) { super(); this.#android = android; }
  addAccount(how) { if (how === "mozilla") this.#android.openSignIn(); }
  // the sign-in page's session: in use, and signed in with a moment later; or not, as the test says ("signIn:offline":
  // no token for now; "signIn:twin": an account it has already, not taken up)
  signedIn({ email }) {
    const ends = this.#signIn;
    this.#signIn = "ready";
    if (ends === "twin") return;
    this.#signed.push(email); this.#auth = { stage: "checking" }; this.#changed();
    void moment().then(() => ((this.#auth = { stage: ends }), this.#changed()));
  }
  async start() {}
  updateWays() { return [{ via: "direct" }]; }
  openSettings() {}
  backInView() {}
  #changed() { this.emit("change"); }
  // the stand-in's way into main.mjs's hooks for controller.js (#joined: a network's rule), e.g. "pause:Wi-Fi · Home"
  // "blocked:US": the location in use got blocked here, the US works (controller.js #serverTrouble's message and its button)
  checkSite(what) {
    const [hook, arg] = what.split(":");
    if (hook === "mozilla") return void (mozilla = arg);
    if (hook === "signIn") return void (this.#signIn = arg);
    if (hook !== "blocked") return this.#android[hook](arg);
    this.#message = { id: 1, tone: "warn", text: "Germany got blocked on this network", act: { kind: "connect", code: arg, from: this.#active } };
    this.#changed();
  }
  #message = null;
  #stop = null;
  async connect(code = "DE") { // the location selected; "JP" hangs till it's cancelled
    if (this.#busy) return;
    this.#busy = true; this.#connecting = code; this.#message = null; this.#changed();
    const stopped = await new Promise((r) => ((this.#stop = () => r(true)), code !== "JP" && moment().then(() => r(false))));
    this.#stop = null;
    if (!stopped) this.#active = code;
    this.#busy = false; this.#connecting = null; this.#changed();
  }
  async cancelConnect() { this.#stop?.(); }
  power() { return this.#connecting ? this.cancelConnect() : this.#active ? this.disconnect() : this.connect(); } // as controller.js's (a phone's off one is main.mjs connect())
  async disconnect() {
    if (this.#busy) return;
    if (this.#global) await this.#globalOff();
    if (!this.#active) return;
    await moment(); // the proxy closing
    this.#active = null; this.#changed();
  }
  async toggleGlobal() {
    if (this.#busy) return;
    if (this.#global) return this.#globalOff();
    this.#busy = true; this.#changed();
    const session = this.#android.globalSession({ proxyPort: 1080 });
    // failing, it's undone, as controller.js #enableGlobal does
    try { await session.start(); this.#global = session; this.#globalError = null; }
    catch (err) { this.#globalError = err.message; await session.stop().catch(() => {}); }
    this.#busy = false; this.#changed();
  }
  #globalError = null;
  async #globalOff() {
    this.#busy = true; this.#changed();
    const session = this.#global;
    this.#global = null;
    await session.stop();
    this.#busy = false; this.#changed();
  }
  // Raman Fox 2.2.0: the proxy into the VPN (here the test's stand-in, LEAK_PROXY), for the leak test
  via() { return this.#active ? { host: "127.0.0.1", port: Number(process.env.LEAK_PROXY), login: { username: "u", password: "p" } } : undefined; }
  state() {
    return { globalError: this.#globalError, auth: this.#auth, signed: this.#signed, active: this.#active, global: this.#global ? this.#active : null, globalOn: !!this.#global, busy: this.#busy, connecting: this.#connecting,
      relayOn: false, proxy: this.#active ? { addr: "", shared: false, internal: true } : null, settings: { lang: "en" }, countries: [{ code: "DE", name: "Germany" }, { code: "US", name: "United States" }], message: this.#message };
  }
}`);

// Raman Fox 2.2.0: the leak test's services, as a proxy into "the VPN" answers them (HTTPS refused: plain HTTP after)
const leakAsked = [];
const leakProxy = http.createServer((req, res) => {
  const u = new URL(req.url);
  leakAsked.push(u.host);
  if (req.headers["proxy-authorization"] !== `Basic ${Buffer.from("u:p").toString("base64")}`) return res.writeHead(407).end();
  if (u.host === "ipleak.net") return res.end(JSON.stringify({ ip: "151.101.1.1", country_code: "DE", country_name: "Germany", as_number: 54113, isp_name: "Fastly" }));
  if (u.host === "www.cloudflare.com") return res.end("ip=151.101.1.1\nloc=DE\n");
  if (u.host === "bash.ws" && u.pathname === "/id") return res.end("feedc0de1234");
  if (u.host === "bash.ws") return res.end(JSON.stringify([{ ip: "151.101.1.1", country: "de", type: "ip" }, { ip: "8.8.4.4", country: "de", country_name: "Germany", asn: "AS15169 Google", type: "dns" }]));
  res.end("");
});
leakProxy.on("connect", (_req, socket) => socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"));
await new Promise((r) => leakProxy.listen(0, "127.0.0.1", r));
const core = spawn(process.execPath, ["main.mjs", "3"], { cwd: dir, env: { ...process.env, HOME: dir, FOXHOLE_VPN_MS: "1500", LEAK_PROXY: String(leakProxy.address().port) }, stdio: ["ignore", "inherit", "inherit", "pipe"] });
const app = core.stdio[3];
const out = (m) => app.write(`${JSON.stringify(m)}\n`);
const notes = []; // what the notification said, in order: its title (" [Resume]" when paused), or "off"
const texts = []; // and its text
const switches = []; // and its Switch to…'s location and words, or null for none
const vpn = []; // Android's VPN asked up and down
const allowed = []; // Android's question asked (vpnAllow), each before a start
let vpnHangs = false; // vpnStart unanswered: Android's VPN never coming up (Phone.kt)
const disguises = []; // disguise mode's codes, as the app was told them (Disguise.kt)
const pages = []; // the sign-in page (ui/SignIn.kt), as the app was told to show it (true) or put it away (false)
const covers = []; // and what Foxhole's part in it was told to show over Mozilla's page: "done", or "none <the question it answers>"
const replies = new Map();
let buf = "";
app.setEncoding("utf8");
app.on("data", (chunk) => {
  buf += chunk;
  for (let i; (i = buf.indexOf("\n")) >= 0; ) {
    const m = JSON.parse(buf.slice(0, i));
    buf = buf.slice(i + 1);
    if (m.t === "reply") replies.get(m.id)?.(m.error !== undefined ? { error: m.error } : m.v);
    if (m.t === "signIn") pages.push(m.open !== false);
    if (m.t === "signInPage") covers.push(m.state === "none" ? `none ${m.n}` : m.state);
    if (m.t !== "ask") continue;
    if (m.cmd === "keepAlive") notes.push(m.args.off ? "off" : `${m.args.title}${m.args.paused ? " [Resume]" : ""}`), texts.push(m.args.text ?? ""), switches.push(m.args.switchTo ? `${m.args.switchTo}: ${m.args.switchLabel}` : null);
    if (m.cmd === "vpnStart" || m.cmd === "vpnStop") vpn.push(m.cmd);
    if (m.cmd === "vpnAllow") allowed.push(vpn.length);
    if (m.cmd === "vpnStart" && vpnHangs) continue;
    if (m.cmd === "disguise") disguises.push(m.args.code);
    out({ t: "answer", id: m.id, v: null });
  }
});
let seq = 0;
/** A screen's action, as the app passes it on; resolves with its answer once done (`{ error }` if it's refused). */
const act = (name, ...args) => new Promise((resolve) => (replies.set(++seq, resolve), out({ t: "act", id: seq, name, args })));
const settle = () => new Promise((r) => setTimeout(r, 500)); // the notification follows the state within 50 ms

try {
  // connecting, the power button is its Cancel (controller.js cancelConnect): it stops, and nothing's connected
  const hanging = act("connect", "JP");
  await settle();
  assert.equal((await act("state")).connecting, "JP");
  await act("power");
  await hanging;
  assert.deepEqual(await act("state").then((s) => [s.active, s.connecting, s.busy]), [null, null, false]);

  // Raman Fox 2.2.0: the leak test wants a connection
  assert.deepEqual(await act("leakTest"), { error: "not connected" });

  // a connect goes on to whole-system mode by itself: Android has no Proxy only, on a phone as on a TV (the notification
  // says "Connecting…" while Android's VPN comes up, below)
  await act("connect", "DE");
  await settle();
  assert.deepEqual(vpn, ["vpnStart"]);
  assert.equal((await act("state")).globalOn, true);
  assert.deepEqual(notes, ["Connected to Firefox's server · Germany"]);
  // Raman Fox 2.0.1: the phone's own proxy isn't shown: no local address in the notification
  assert.equal(texts.at(-1), "Whole system", "the notification's line names no local proxy");
  // and there's no mode to pick (the screens have no switch)
  assert.deepEqual(await act("toggleGlobal"), { error: "no such action: toggleGlobal" });
  assert.equal((await act("state")).globalOn, true);
  // Raman Fox 2.2.0: the leak test, through the VPN's proxy (via()), held to the location connected to
  const leak = await act("leakTest");
  assert.equal(leak.status, "ok", JSON.stringify(leak));
  assert.equal(leak.expected, "DE");
  assert.deepEqual(leak.dns.map((d) => d.ip), ["8.8.4.4"]);
  assert.ok(leakAsked.includes("ipleak.net") && leakAsked.filter((h) => h.endsWith(".feedc0de1234.bash.ws")).length === 10, "asked through the proxy");

  // Pause: Android's VPN down, the notification straight to Paused: never gone, or its icon would go with it
  let from = notes.length;
  out({ t: "pause" });
  await settle();
  assert.deepEqual(vpn, ["vpnStart", "vpnStop"]);
  assert.ok(!notes.slice(from).includes("off"), `the notification went away: ${notes.slice(from)}`);
  assert.equal(notes.at(-1), "Paused · Germany [Resume]");

  // Resume: as it was, whole-system mode too
  from = notes.length;
  out({ t: "resume" });
  await settle();
  assert.ok(notes.slice(from).includes("Connecting… · Germany [Resume]"));
  assert.ok(!notes.slice(from).includes("off"));
  assert.deepEqual(vpn, ["vpnStart", "vpnStop", "vpnStart"]);
  assert.equal(notes.at(-1), "Connected to Firefox's server · Germany");

  // Paused, the app's power button resumes as the notification's Resume does, whole-system mode too; meanwhile the
  // state says paused
  out({ t: "pause" });
  await settle();
  assert.deepEqual((await act("state")).paused, { code: "DE" });
  assert.equal(texts.at(-1), "Apps go direct until you resume");
  await act("power");
  await settle();
  assert.equal(notes.at(-1), "Connected to Firefox's server · Germany");
  assert.equal(vpn.at(-1), "vpnStart");
  assert.equal((await act("state")).paused, null);

  // ...and so does a country picked while paused: there
  out({ t: "pause" });
  await settle();
  await act("connect", "US");
  await settle();
  assert.equal(notes.at(-1), "Connected to Firefox's server · United States");

  // Disconnect while paused: the notification goes
  out({ t: "pause" });
  await settle();
  assert.equal(notes.at(-1), "Paused · United States [Resume]");
  out({ t: "disconnect" });
  await settle();
  assert.equal(notes.at(-1), "off");

  // Paused, resumed in the app, then disconnected there: Paused doesn't come back
  await act("connect", "DE");
  out({ t: "pause" });
  await settle();
  assert.equal(notes.at(-1), "Paused · Germany [Resume]");
  await act("power");
  await settle();
  assert.equal(notes.at(-1), "Connected to Firefox's server · Germany");
  await act("disconnect");
  await settle();
  assert.equal(notes.at(-1), "off");

  // Quick Settings' tile (FoxholeTile.kt): connects as the power button does, the whole system
  out({ t: "tile" });
  await settle();
  assert.equal(notes.at(-1), "Connected to Firefox's server · Germany");
  // a network's rule pauses as the notification's Pause does, saying where; leaving it (or the tile) resumes
  await act("checkSite", "pause:Wi-Fi · Home");
  await settle();
  assert.equal(notes.at(-1), "Paused · Germany [Resume]");
  assert.equal(texts.at(-1), "On Wi-Fi · Home: back on when you leave it");
  assert.equal(await act("checkSite", "netPaused"), true);
  out({ t: "tile" });
  await settle();
  assert.equal(notes.at(-1), "Connected to Firefox's server · Germany");
  assert.equal(await act("checkSite", "netPaused"), false);
  out({ t: "disconnect" });
  await settle();
  assert.equal(notes.at(-1), "off");

  // the location in use got blocked here, another works (controller.js #serverTrouble): the notification says so, and
  // its Switch to… connects there
  await act("connect", "DE");
  await act("checkSite", "blocked:US");
  await settle();
  assert.equal(texts.at(-1), "Blocked on this network · United States works here");
  assert.equal(switches.at(-1), "US: Switch to United States");
  out({ t: "switch", code: "US" });
  await settle();
  assert.equal(notes.at(-1), "Connected to Firefox's server · United States");
  assert.equal(switches.at(-1), null, "there: nothing offered");
  out({ t: "disconnect" });
  await settle();
  assert.equal(notes.at(-1), "off");

  // Settings → Look like a calculator: the app is told the code, and the state has it; null, Foxhole again
  assert.equal(await act("disguise", "2580"), true);
  assert.equal((await act("state")).disguise, "2580");
  await act("disguise", null);
  assert.deepEqual(disguises, ["2580", null]);
  assert.equal((await act("state")).disguise, null);

  // The sign-in page (ui/SignIn.kt), opened by Add account: what it hands over confirmed as the password's in
  // is signed in with, and the page put away once it is; its last step after that signs in nothing more
  await act("addAccount", "mozilla");
  await settle();
  assert.deepEqual(pages, [true]);
  out({ t: "signedIn", account: { uid: "u1", email: "me@example.com", sessionToken: "ab".repeat(32), verified: true } });
  await settle();
  assert.deepEqual((await act("state")).signed, ["me@example.com"]);
  assert.deepEqual(covers, ["done"], "meanwhile the page says the user's part is over");
  assert.deepEqual(pages, [true, false], "put away once it's signed in with");
  out({ t: "signInDone" });
  await settle();
  assert.deepEqual((await act("state")).signed, ["me@example.com"], "not twice");
  assert.deepEqual(pages, [true, false], "nor put away twice");
  // another, with a code from the email to type: the page stays though it's signed in already (with the one
  // before), and its last step signs it in
  await act("addAccount", "mozilla");
  out({ t: "signedIn", account: { uid: "u2", email: "two@example.com", sessionToken: "cd".repeat(32), verified: false } });
  await settle();
  assert.deepEqual((await act("state")).signed, ["me@example.com"], "not before its code's in");
  assert.deepEqual(pages, [true, false, true], "the page stays for its code");
  out({ t: "signInDone" });
  await settle();
  assert.deepEqual((await act("state")).signed, ["me@example.com", "two@example.com"]);
  assert.deepEqual(covers, ["done", "done"]);
  assert.deepEqual(pages, [true, false, true, false]);
  // closed before it handed anything over: nothing's signed in
  await act("addAccount", "mozilla");
  out({ t: "signInClosed" });
  await settle();
  assert.deepEqual((await act("state")).signed, ["me@example.com", "two@example.com"]);
  assert.deepEqual(pages, [true, false, true, false, true]);

  // The page has heard from Mozilla that the user's part is over, and covers itself (gui/signinpage.js: "signInWait"):
  // Mozilla's asked at once. Not confirmed (its code isn't in after all): Mozilla's page again, by the question's number
  const signed = async () => (await act("state")).signed.slice(2);
  pages.length = covers.length = 0;
  await act("addAccount", "mozilla");
  out({ t: "signedIn", account: { uid: "u3", email: "three@example.com", sessionToken: "ef".repeat(32), verified: false } });
  out({ t: "signInWait", n: 1 });
  await settle();
  assert.deepEqual(covers, ["none 1"]);
  assert.deepEqual([await signed(), pages], [[], [true]], "nothing signed in, and the page stays");
  // confirmed: the page says so ("done") while it's signed in with, then it's put away; no word of Mozilla's page again
  await act("checkSite", "mozilla:yes");
  out({ t: "signInWait", n: 2 });
  await settle();
  assert.deepEqual(covers, ["none 1", "done"]);
  assert.deepEqual([await signed(), pages], [["three@example.com"], [true, false]], "signed in at once: the next look by itself is seconds away");
  // Mozilla can't be asked now: nothing's said (the page stays covered, and gives up by itself); once it can, as above
  pages.length = covers.length = 0;
  await act("checkSite", "mozilla:down");
  await act("addAccount", "mozilla");
  out({ t: "signedIn", account: { uid: "u4", email: "four@example.com", sessionToken: "12".repeat(32), verified: false } });
  out({ t: "signInWait", n: 1 });
  await settle();
  assert.deepEqual([covers, await signed(), pages], [[], ["three@example.com"], [true]]);
  await act("checkSite", "mozilla:yes");
  out({ t: "signInWait", n: 2 });
  await settle();
  assert.deepEqual([covers, await signed(), pages], [["done"], ["three@example.com", "four@example.com"], [true, false]]);
  // asked with no page of the core's (lost with a restart): there's nothing to confirm
  out({ t: "signInWait", n: 7 });
  await settle();
  assert.deepEqual(covers, ["done", "none 7"]);
  // signed in, but no token for now (no internet): the page goes all the same, and the screens say so
  pages.length = covers.length = 0;
  await act("checkSite", "signIn:offline");
  await act("addAccount", "mozilla");
  out({ t: "signedIn", account: { uid: "u5", email: "five@example.com", sessionToken: "34".repeat(32), verified: true } });
  await settle();
  assert.deepEqual([covers, pages, (await act("state")).auth.stage], [["done"], [true, false], "offline"]);
  // the page's last step with nothing handed over before it: nothing to wait for, the page goes
  pages.length = covers.length = 0;
  await act("addAccount", "mozilla");
  out({ t: "signInDone" });
  await settle();
  assert.deepEqual([covers, pages], [[], [true, false]]);
  // an account the core has already isn't taken up: the page isn't left saying it's finishing up (the 3 s it's given)
  await act("checkSite", "signIn:twin");
  await act("addAccount", "mozilla");
  out({ t: "signedIn", account: { uid: "u5", email: "five@example.com", sessionToken: "56".repeat(32), verified: true } });
  await settle();
  assert.deepEqual([covers, pages], [["done"], [true, false, true]], "not yet");
  await new Promise((r) => setTimeout(r, 3600));
  assert.deepEqual(pages, [true, false, true, false], "put away");

  // Android's question before each start; a start Android never answers is given up on in its time (not "Working…" for
  // ever), and undone: its stop asked, so it can't come up after (FoxholeService tunnelOn). With no Proxy only to stay
  // in, the connection goes too
  assert.ok(allowed.length > 0 && allowed.every((n) => vpn[n] === "vpnStart"), `asked before each start: ${allowed} in ${vpn}`);
  await act("disconnect");
  await settle();
  vpnHangs = true;
  const since = Date.now(), before = vpn.length;
  from = notes.length;
  await act("connect", "DE");
  await settle();
  const s = await act("state");
  assert.deepEqual([s.busy, s.active, s.globalOn, s.globalError], [false, null, false, "Android didn't answer within 1.5 s"]);
  assert.ok(Date.now() - since < 4000, "in its time");
  assert.deepEqual(vpn.slice(before), ["vpnStart", "vpnStop"], "undone");
  assert.equal(notes[from], "Connecting… · Germany");
  assert.ok(!notes.slice(from).some((n) => n.startsWith("Connected to Firefox's server")), `never said on: ${notes.slice(from)}`);
  assert.equal(notes.at(-1), "off", "nor left connected without it");
  vpnHangs = false;
  await act("connect", "DE");
  assert.equal((await act("state")).globalOn, true, "and the next goes on as ever");
  // Raman Fox 2.2.0: the Quick Settings tile's tap with the core running is the big button's own "power" (FoxholeTile.kt),
  // its reply to no one (id -7): off, then on again, whole-system mode too
  out({ t: "act", id: -7, name: "power", args: [] });
  await settle();
  assert.deepEqual(await act("state").then((s) => [s.active, s.globalOn]), [null, false], "the tile's tap: off");
  out({ t: "act", id: -7, name: "power", args: [] });
  await settle();
  assert.deepEqual(await act("state").then((s) => [s.active, s.globalOn]), ["DE", true], "the tile's tap: on, the whole system");
  console.log("main.mjs: a connect's Cancel, whole-system mode always, Pause and Resume, the tile, a network's pause, the location in use blocked and its Switch to…, disguise mode, the sign-in page and what covers it once the user's part is over, Android's VPN not answering, the leak test and the tile's power ok");
} finally {
  core.kill();
  leakProxy.close();
  rmSync(dir, { recursive: true, force: true });
}
