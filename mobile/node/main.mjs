// Foxhole's core on Android: the desktop app's Controller (gui/controller.js) in the Node the app starts (Core.kt), its
// screens native (ui/, Compose). One socket to the app carries lines of JSON both ways: the screens' actions and their
// answers, the state and the log out; and what only the phone does (its VPN, clipboard, sign-in page), asked of the app.
import net from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { Controller } from "./controller.js";
import { Updater } from "./updater.js";
import { publicIp } from "./dist/netinfo.js";
import { caPem, loadCa } from "./dist/mitm.js";
import { useFastlyFallback } from "./dist/dns.js";
import { currentSplit, appOf } from "./dist/split.js";
import { PageSignIn } from "./dist/fxalogin.js";
import { log } from "./dist/log.js";
import { leakTest, viaProxy } from "./dist/leaktest.js"; // Raman Fox 2.2.0: Home → Leak test
import { probeDpi } from "./dist/diagnostics.js"; // Raman Fox: live DPI probe alongside leak test
import "./fa.js"; // foxholeCountry, foxholeWords: for Settings → Language (prepare.mjs copies them from gui/renderer)
import "./ru.js";
import "./ckb.js"; // Raman Fox: Kurdish Sorani (falls back to Persian)

/** Raman Fox: a t`…` tag whose words say Raman Fox where Foxhole's say Foxhole (display only; the relay's certificate keeps its name). */
const brandT = (t, lang) => (...a) => t(...a).replace(/Foxhole(?! Relay CA| VPN)/g, lang === "fa" || lang === "ckb" ? "رامان فاکس" : "Raman Fox");

const FASTEST = "FASTEST"; // "Fastest here" (servercheck.ts FASTEST_CODE): whichever answers here quickest, picked as it connects

net.setDefaultAutoSelectFamilyAttemptTimeout(3000); // as cli.ts: far VPN servers take 600-900 ms to answer
useFastlyFallback(); // where the network drops Fastly's addresses Mozilla's hosts get (dns.ts)

// What the screens may ask for: what the desktop window may (gui/main.js), less the desktop's own (relaunch, an update
// to install by hand, the mode: Android has no Proxy only, see whole())
const ACTIONS = new Set([
  "update", "restartToUpdate",
  "state", "power", "connect", "disconnect", "retryOffline", "cancelOffline", "connectAnyway",
  "setShare", "setAppsProxy", "setLang", "setPort", "setLogin", "setRelay", "checkRelay", "closeRelayTest", "relaySetup", "openSettings", "openSplit", "appIcons", "traffic", "hideSite", "setCounting", "motionEnv", "setReduceMotion", "motionNoticeSeen", "setSplitDefault", "setSmart", "setPush", "setVpnDns", "checkSite", "shareOpen", "importCheck", "importSettings", "newsShown", "posts", "postImages", "postSeen", "postQr", "badgesSeen", "badgeClicked", "setNetRule", "addRule", "toggleRule", "removeRule",
  "setBlockList", "addBlockRule", "toggleBlockRule", "removeBlockRule", "setYoutubeAds",
  "logs", "copy", "copyLogs", "reloadList", "checkServers", "setSort",
  "addAccount", "useAccount", "removeAccount", "refreshAccounts", "avatars", "dismissLow", "retrySignIn", "checkEntitled", "tvWait", "tvFind", "tvSend", "showWifiName",
  "trustCa", "untrustCa", "dismissTrust",
  "disguise", // the phone's own: Look like a calculator
  "leakTest", // Raman Fox 2.2.0: the phone's own, Home → Leak test (leakTest() below)
  // Raman Fox Anti-DPI, Operator Profile, Failover, Stability & Diagnostics controls
  "setAntiDpiMode", "setFragmentStrategy", "setOperator", "resetOperatorProfile",
  "setAutoFailover", "setFailoverOrder", "setKillSwitch", "setAutoReconnect",
  "setPostConnectCheck", "runNetworkCheck", "runDpiTest", "copyDiagnostics",
  "setTunnelWatchdog", "setAutoAccountSwitch", "setStartOnBoot",
  "scanCleanIps", "exportOperatorProfiles", "importOperatorProfiles", "copyWorkerScript",
  "setTheme", "setShowSpeedBar", "setAutoCleanIp", "setBrowserTls", "setCustomFragment", "applyRegionPreset", "pingNow", "clearLogs",
  "regenerateProxyLogin", "copyProxyLogin",
  "setOutboundMode", "importShadowsocks", "clearShadowsocks", "testOutbound",
  "runSpeedTest", "cancelSpeedTest", "clearSpeedHistory",
]);

const app = new net.Socket({ fd: Number(process.argv[2]), readable: true, writable: true });
const send = (msg) => app.write(`${JSON.stringify(msg)}\n`);

let seq = 0;
const asked = new Map(); // id → { resolve, reject }
/** Asks the app for what only the phone does; resolves with its answer. `limit`: given up on after that many ms (its answer, if it comes after all, unheeded). */
const ask = (cmd, args = {}, limit = 0) =>
  new Promise((resolve, reject) => {
    const id = ++seq;
    asked.set(id, { resolve, reject });
    send({ t: "ask", id, cmd, args });
    if (limit) setTimeout(() => asked.delete(id) && reject(new Error(`Android didn't answer within ${limit / 1000} s`)), limit);
  });
// Android's VPN up or down: a moment (the tunnel's start, Phone.kt); not answered by then, given up on (and the
// connection with it), or whole-system mode said "Working…" for ever. Its question (vpnAllow) isn't timed: the user's reading it. Tests: less.
const VPN_MS = Number(process.env.FOXHOLE_VPN_MS) || 20_000;

/**
 * Split tunneling's apps, as Android's VPN takes them (its packages): `skip` stay out of it; `only`, when any, are the
 * only ones in it (everything else direct, some apps via VPN). Pure.
 */
function vpnApps(split) {
  const apps = (via) => split.rules.filter((r) => r.via === via && appOf(r.match) !== null).map((r) => appOf(r.match));
  return split.default === "vpn" ? { skip: apps("direct"), only: [] } : { skip: [], only: apps("vpn") };
}

let vpn = null; // whole-system mode's session while Android's VPN is up: told when Android stops it
/** Android's VPN for whole-system mode, as GlobalSession: it sends all apps' connections to the proxy (but this app's own, and split tunneling's direct apps). */
function globalSession({ proxyPort, proxyLogin }) {
  let exited = () => {};
  let apps = "";
  const up = async () => {
    apps = JSON.stringify(vpnApps(currentSplit()));
    await ask("vpnAllow"); // Android's question, the first time: answered however it ends (Phone.kt vpnAllow)
    // given up on, the controller's stop (vpnStop) keeps it from coming up after (FoxholeService tunnelOn)
    // Raman Fox: the tunnel signs in to the proxy with its login (controller.js INTERNAL_LOGIN), which no other app has
    await ask("vpnStart", { port: proxyPort, killSwitch: controller.state().settings.killSwitch !== false, ...(proxyLogin && { user: proxyLogin.username, pass: proxyLogin.password }), ...JSON.parse(apps) }, VPN_MS);
  };
  const session = {
    async start() {
      await up();
      vpn = session;
    },
    async stop() {
      if (vpn === session) vpn = null;
      await ask("vpnStop", {}, VPN_MS);
    },
    onExit: (cb) => (exited = cb),
    onNetworkChange() {}, // Android moves the VPN to the new network itself
    async addServer() {}, // the proxy's own connections are outside the VPN: nothing to pin
    // direct sites go direct from the proxy, outside the VPN; a change of apps needs Android's VPN made again
    splitChanged() {
      if (vpn === session && JSON.stringify(vpnApps(currentSplit())) !== apps) void up().catch((err) => log(`apps: ${err.message}`));
    },
    // through the proxy: this app's own connections don't go through its VPN
    verifyExitIp: (relay) => publicIp({ host: "127.0.0.1", port: proxyPort, ...(proxyLogin && { login: proxyLogin }) }, 3, relay),
    exit(why) {
      vpn = null;
      exited(why);
    },
  };
  return session;
}

// a new version on GitHub: the APK, downloaded here, checked and installed by the app (Phone.kt); not where this runs on
// a computer (main.test.mjs)
const apk = process.platform === "android" && {
  kind: "apk",
  check: (file, version) => ask("apkCheck", { path: file, version }),
  open: (file) => ask("apkInstall", { path: file }),
};
// The app's sign-in page (ui/SignIn.kt): what it hands over, kept till Mozilla has confirmed it (fxalogin.ts PageSignIn),
// then added to the accounts and in use. From then on Foxhole's part in the page (gui/signinpage.js) covers Mozilla's,
// saying the user's part is over ("signInPage"), and once it's signed in with, the page is put away.
let page = null;
let pageUp = false; // the app has its sign-in page up, as far as it's been told or has said
function newPage() {
  const made = new PageSignIn((account) => {
    if (page === made && pageUp) send({ t: "signInPage", state: "done" }); // its own page says so (not one opened since)
    controller.signedIn(account);
  });
  return made;
}
function openSignIn() {
  if (page?.given && pageUp) return; // up, and saying it's signed in: it goes once it is (push)
  void page?.closed(); // one opened before, its page lost unclosed (the app's screen made anew): looked at once more
  page = newPage();
  pageUp = true;
  send({ t: "signIn" });
}
/** Puts the app's sign-in page away, if it's up. */
function closeSignIn() {
  if (!pageUp) return;
  pageUp = false;
  send({ t: "signIn", open: false });
}

// what this device is: a TV (Android TV) signs in from another device (tvpair.ts); its name is shown on both
const device = {};
const deviceKnown = process.platform === "android" ? ask("device").then((d) => (Object.assign(device, d), controller.emit("change")), () => {}) : Promise.resolve();
const updater = new Updater({ dir: join(homedir(), "update"), downloads: join(homedir(), "apk"), target: apk || null, ways: () => controller.updateWays(), changed: () => controller.emit("change") });
const controller = new Controller({
  copy: (text) => void ask("copy", { text }).catch(() => {}),
  paste: () => ask("paste").catch(() => ""),
  updates: updater,
  words: (lang) => brandT(foxholeWords(lang ?? "fa"), lang ?? "fa"), // Share Foxhole's page, in the phone's Settings → Language
  android: { // the phone's part, and a TV's
    get tv() {
      return !!device.tv;
    },
    get name() {
      return typeof device.name === "string" ? device.name : "";
    },
    openSignIn, // its session comes back as "signedIn"
    globalSession,
    apps: () => ask("apps"), // split tunneling's: [{ id: its package, name }] (Phone.kt)
    network: () => ask("network").catch(() => null),
    carrier: () => ask("carrier").catch(() => null),
    setStartOnBoot: (on) => void ask("setStartOnBoot", { on: !!on }).catch(() => {}),
    // Settings → On this network (controller.js #joined): paused there as the notification's Pause does, so Foxhole
    // keeps running to see the phone leave it
    netPaused: () => !!paused?.net,
    pause: (net) => pause(net),
    resume: () => resume(),
    connect: () => connect(),
    wifiAccess: () => ask("wifiAccess"), // Android's question for the Wi-Fi's name (Phone.kt)
    caTrusted: () => (caPem() ? ask("caTrusted", { pem: caPem() }).catch(() => false) : Promise.resolve(false)),
    setCaTrust: (add) => ask(add ? "caInstall" : "caRemove", { pem: add ? loadCa().pem : caPem() }),
  },
});

// The state to the screens at most every 50 ms, and each second while they're on screen (split tunneling's counts climb);
// the notification that keeps Foxhole running while connected (or paused, to resume from it) follows it.
let shown = true; // the app is on screen
let timer = null;
let kept = "";
let told = ""; // the tile's and the widget's status, as last sent (Status.kt)
let paused = null; // paused from the notification: { code, net? }, what its Resume connects to again (net: by that network's rule)

/**
 * Android has no Proxy only, on a phone as on a TV: connected, it goes on to whole-system mode (Android's VPN), and if
 * that doesn't come up (Android's VPN refused), the connection goes too (controller.js #enableGlobal says why). The
 * proxy stays on beside it, for what's set to use it (other devices, with Settings' sharing).
 */
async function whole() {
  if (controller.state().active && !controller.state().globalOn) await controller.toggleGlobal();
  if (controller.state().active && !controller.state().globalOn) await controller.disconnect();
}

/** The power button or a country picked while off: connects, the whole system. With no internet it waits for it, then connects (controller.js #wait). */
async function connect(code) {
  await controller.connect(code, { again: () => connect(code) });
  await whole();
}

/** The state, with the notification's pause in it (the screens say so). */
function view() {
  const s = controller.state();
  if (s.active) paused = null; // connected again: by Resume, or in the app
  return { ...s, paused, disguise: device.disguise ?? null };
}

/** Settings → Look like a calculator (Disguise.kt): disguised, opened with `code`; or null, Foxhole again. */
async function disguise(code) {
  await ask("disguise", { code: code ?? null });
  device.disguise = code ?? null;
  controller.emit("change");
  return true;
}

function push() {
  timer = null;
  const s = view();
  if (shown) send({ t: "state", s });
  if (page?.settled(s.auth?.stage)) {
    page = null; // signed in with what the sign-in page handed over (or it can't be for now, which the screens say): it's done
    closeSignIn();
  }
  const lang = s.settings?.lang ?? "fa"; // Raman Fox: Persian until Settings says otherwise
  const t = brandT(foxholeWords(lang), lang);
  // in the language Settings has (no Intl here for country names: fa.js and ru.js have them); the relay's row is "Relay"
  const place = (code) =>
    code === FASTEST ? t`Fastest here` : foxholeCountry(lang, code) || (s.countries.find((c) => c.code === code)?.name ?? "");
  // the location in use got blocked here (controller.js #serverTrouble): said, and the notification's button switches
  // to the one its message offers
  const a = s.message?.act;
  const moved = s.active && a?.kind === "connect" && a.from === s.active && a.code !== s.active ? a.code : null;
  // with no internet: connected, it carries on by itself once it's back (s.lost); a connect waits for it (s.offline),
  // kept running meanwhile, its Resume a Try again and its Disconnect a Cancel
  const note = s.active
    ? JSON.stringify({
        // what's on: Android's VPN, or on its way (Android's question up, maybe), or, for a moment on the way off, the proxy
        // Raman Fox: "Connected to Firefox's server · United States", the phone's whole traffic: no local proxy address
        // shown (it's whole-system mode's own, controller.js #internal), but the one opened to other apps or devices
        title: `${s.globalOn ? t`Connected to Firefox's server` : s.busy ? t`Connecting…` : t`Proxy`} · ${place(s.global ?? s.active)}`,
        text: s.lost === "cut" ? t`International internet cut off · reconnects by itself once it's back` : s.lost ? t`Offline · reconnects by itself once you're back online`
          : moved ? t`Blocked on this network · ${place(moved)} works here`
          : s.proxy?.addr ? `${t`Whole system`} · ${t`Proxy for other apps`} ${s.proxy.addr}` : s.globalOn ? t`Whole system` : "",
        ...(moved && { switchTo: moved, switchLabel: t`Switch to ${place(moved)}` }),
      })
    : s.offline
      ? JSON.stringify({
          title: s.offline.code ? `${t`Waiting for the internet`} · ${place(s.offline.code)}` : t`Waiting for the internet`,
          text: s.offline.why === "cut" ? t`International internet cut off · connects by itself once it's back` : t`Offline · connects by itself once you're back online`,
          paused: true,
        })
    : paused
      ? JSON.stringify({
          title: `${s.connecting ? t`Connecting…` : t`Paused`} · ${place(paused.code)}`,
          text: s.connecting ? "" : paused.net ? t`On ${paused.net}: back on when you leave it` : t`Apps go direct until you resume`,
          paused: true,
        })
      : "";
  if (process.platform === "android") {
    const u = s.usage;
    const status = JSON.stringify({
      on: !!s.active,
      busy: !!s.connecting || !!s.offline, // waiting for the internet to connect: a tap cancels it
      paused: !!paused,
      where: place(s.active ? (s.global ?? s.active) : (s.connecting ?? s.offline?.code ?? paused?.code)),
      left: !u ? "" : u.unlimited ? t`Unlimited` : t`${u.left} left`,
      fraction: !u ? -1 : u.unlimited ? 1 : u.fraction,
      signedIn: s.auth?.stage === "ready",
      lang, // Raman Fox: Persian by default; the tile's, widget's and notification buttons' own words (Status.kt words)
    });
    if (status !== told) {
      told = status;
      void ask("status", JSON.parse(status)).catch((err) => log(`status: ${err.message}`));
    }
  }
  // after the status: the notification's buttons are in its language
  if (note !== kept) {
    kept = note;
    void ask("keepAlive", note ? JSON.parse(note) : { off: true }).catch((err) => log(`notification: ${err.message}`));
  }
}

/** The notification's Pause (or a network's rule, `net`): disconnects, remembering how for its Resume, the notification (and its icon) kept. */
async function pause(net) {
  const s = controller.state();
  if (!s.active || s.busy) return;
  // through "Fastest here": its Resume picks anew, as the network may block its pick by then
  const was = { code: s.selected === FASTEST ? FASTEST : s.active, ...(net && { net }) };
  await controller.disconnect();
  if (!controller.state().active) paused = was; // before push() runs: it would take the notification away
  controller.emit("change");
}

/** The notification's Resume, and the screens' connect while paused (to `code`): connected as before, the whole system. */
async function resume(code) {
  const was = paused;
  if (!was) return;
  await controller.connect(code ?? was.code, { again: () => resume(code) });
  await whole();
}
/**
 * Raman Fox 2.2.0: Home → Leak test. While connected, what the internet sees (the IP, its country and network, and the
 * DNS resolvers), asked through the VPN's own path: the local proxy the phone's apps go through (controller.via()),
 * judged against the location connected to (src/leaktest.ts). Connections, DNS and the tunnel are left as they are.
 */
async function leak() {
  const s = controller.state();
  const via = controller.via();
  if (!s.active || !via) throw new Error("not connected");
  const code = s.global ?? s.active;
  const expected = typeof code === "string" && /^[A-Z]{2}$/i.test(code) ? code.toUpperCase() : null; // the relay: no country to hold it to
  const srv = controller.activeServer?.();
  if (srv && srv.hostname && srv.hostname !== "127.0.0.1") {
    void probeDpi({ host: srv.hostname, port: srv.port, ip: srv.ip }).catch(() => {});
  }
  return leakTest(viaProxy(via), expected);
}

controller.on("change", () => (timer ??= setTimeout(push, 50)));
setInterval(() => shown && controller.emit("change"), 1000);
let lines = [];
controller.on("log", (line) => {
  if (lines.push(line) > 1) return; // a batch is already on its way
  setTimeout(() => {
    send({ t: "log", lines });
    lines = [];
  }, 150);
});

function handle(msg) {
  switch (msg.t) {
    case "act": // the screens', through the app
      if (!ACTIONS.has(msg.name)) return send({ t: "reply", id: msg.id, error: `no such action: ${msg.name}` });
      return void Promise.resolve()
        .then(() => {
          const args = Array.isArray(msg.args) ? msg.args : [];
          if (msg.name === "state") return view();
          // the orb's Cancel while connecting (a resume's too: it stays paused)
          if (msg.name === "power" && controller.state().connecting) return controller.cancelConnect();
          if (msg.name === "update") return updater.update(); // resolves once it's ready (true) or the try failed
          if (msg.name === "restartToUpdate") return void updater.install();
          // paused from the notification: the power button, or a country picked, resumes as its Resume does
          if (paused && (msg.name === "power" || msg.name === "connect")) return resume(args[0]);
          if (msg.name === "disguise") return disguise(args[0]);
          if (msg.name === "leakTest") return leak();
          if ((msg.name === "power" || msg.name === "connect") && !controller.state().active) return connect(args[0]);
          return controller[msg.name](...args);
        })
        .then((v) => send({ t: "reply", id: msg.id, v: v ?? null }), (err) => send({ t: "reply", id: msg.id, error: err.message }));
    case "answer": {
      const a = asked.get(msg.id);
      asked.delete(msg.id);
      return msg.error ? a?.reject(new Error(msg.error)) : a?.resolve(msg.v);
    }
    case "signedIn": // the app's sign-in page's session (ui/SignIn.kt), confirmed or with a code from the email to type
      pageUp = true;
      return (page ??= newPage()).login(msg.account);
    case "signInDone": // the page's last step: the sign-in's confirmed. Given, the page stays till it's signed in with (push); with no session to give, there's nothing to wait for
      if (!page) return; // put away already: its word came as it went
      page.confirmed();
      return void (page.given || closeSignIn());
    case "signInWait": { // the page has heard from Mozilla that the user's part is over, and covers itself ("One moment…"): Mozilla's asked at once
      const asked = page, n = Number.isSafeInteger(msg.n) ? msg.n : 0;
      const no = () => send({ t: "signInPage", state: "none", n }); // not confirmed: Mozilla's page is shown again
      if (!asked) return no();
      return void asked.look().then((yes) => yes === false && asked === page && no()); // confirmed, it's given, and the page told (newPage)
    }
    case "signInClosed": { // closed first: Mozilla's asked once more
      pageUp = false;
      const closing = page;
      return void closing?.closed().finally(() => page === closing && !closing.given && (page = null));
    }
    case "vpnStopped": // Android took the VPN down: the user, or another VPN app
      return vpn?.exit("another VPN app, or Settings");
    // the notification's buttons (FoxholeService)
    case "pause":
      return void pause();
    case "resume": // waiting for the internet: a look at once
      return void (controller.state().offline ? controller.retryOffline() : resume());
    case "tile": // Quick Settings' tile (FoxholeTile.kt), maybe as it started the core: once it's ready, as the power button
      return void started
        .then(() => (paused ? resume() : connect()))
        .catch((err) => log(`tile: ${err.message}`))
        .finally(() => ((told = ""), push())); // the tile shows "Connecting…" till it hears
    case "boot": // BootReceiver.kt: auto-connect after phone boot when enabled in Settings
      return void started
        .then(() => {
          const st = controller.state();
          if (st.settings?.startOnBoot === true && !st.active && !st.busy) return connect();
        })
        .catch((err) => log(`boot: ${err.message}`))
        .finally(() => push());
    case "switch": // the notification's Switch to…: the location in use got blocked here, and this one works
      return void (typeof msg.code === "string" && connect(msg.code));
    case "disconnect": // paused, the notification just goes
      paused = null;
      controller.emit("change");
      return void controller.disconnect();
    case "ui": // the app came to the screen or left it
      shown = !!msg.on;
      if (shown) controller.openSettings(); // e.g. back from Settings, where the certificate was installed
      if (shown) controller.backInView(); // or from Firefox, where the VPN's turned on for the account
      return;
  }
}

let buf = "";
app.setEncoding("utf8");
app.on("data", (chunk) => {
  buf += chunk;
  for (let i; (i = buf.indexOf("\n")) >= 0; ) {
    const line = buf.slice(0, i);
    buf = buf.slice(i + 1);
    try {
      if (line) handle(JSON.parse(line));
    } catch (err) {
      log(`app: ${err.message}`);
    }
  }
});
app.on("error", (err) => log(`app: ${err.message}`));

// Node's own exit would end the whole app (and its VPN): a stray error is logged instead
process.on("uncaughtException", (err) => log(`error: ${err.stack ?? err.message}`));
process.on("unhandledRejection", (err) => log(`error: ${err?.stack ?? err}`));

const started = deviceKnown.then(() => controller.start()); // signed in, and the locations listed
started.catch((err) => log(`couldn't start: ${err.stack ?? err.message}`));
updater.start();
