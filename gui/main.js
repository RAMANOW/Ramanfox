// Foxhole's desktop app: one window and a tray icon over the Controller, which runs the VPN in this (main) process.
import { app, BrowserWindow, ipcMain, clipboard, dialog, shell, nativeTheme, nativeImage, Notification, powerMonitor } from "electron";
import { accessSync, constants, existsSync, statSync } from "node:fs";
import net from "node:net";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Controller } from "./controller.js";
import { createTray } from "./tray.js";
import "./renderer/fa.js"; // foxholeWords: for Settings → Language
import "./renderer/ru.js";
import { createBadge } from "./badge.js";
import { Updater, afterExit } from "./updater.js";
import { PhoneApk } from "./phoneapk.js";
import { AUTOSTART_FLAG, loginItem } from "./autostart.js";
import { REPO_URL } from "./dist/ui.js";
import { FULL_DISK_ACCESS } from "./dist/profile.js";
import { useFastlyFallback } from "./dist/dns.js";
import { saveDesktopApp } from "./dist/fxalogin.js";
import { closeSignIn, openSignIn, signInWords } from "./signinwindow.js";
import { frameRouter, guardFrames } from "./videoframes.js";

// Two copies would fight over the proxy's port and the routes: a second one only brings up the first.
if (!app.requestSingleInstanceLock()) process.exit(0);
// where the terminal's foxhole finds this app, to sign in in its window (start.js --sign-in): started as this one was
saveDesktopApp(process.env.APPIMAGE ?? process.execPath, [...(app.isPackaged ? [] : [app.getAppPath()]), ...process.argv.filter((a) => a === "--no-sandbox")]);

// As cli.ts: Node gives each server address only 250 ms; far VPN servers take 600-900 ms to answer.
net.setDefaultAutoSelectFamilyAttemptTimeout(3000);
useFastlyFallback(); // where the network drops Fastly's addresses Mozilla's hosts get (dns.ts)

const TELEGRAM = /^tg:\/\/socks\?server=127\.0\.0\.1&port=\d{1,5}$/;
const LINKS = {
  repo: REPO_URL, releases: `${REPO_URL}/releases`, firefox: "https://www.mozilla.org/firefox/new/",
  telegram: "https://t.me/FoxKnocks", // Foxhole's channel: its news and new versions
  relay: `${REPO_URL}#where-vpnmozillaorg-is-blocked-eg-iran`,
  gas: "https://script.google.com/home", // Google Apps Script, for the relay's setup
  fda: FULL_DISK_ACCESS, // macOS: where the app is allowed to read Firefox's profile
  // Location, which shows apps the Wi-Fi's name (app.js wifi-modal)
  location: "ms-settings:privacy-location",
};
// What the window may ask for: the Controller's actions, nothing else of it
const ACTIONS = new Set([
  "state", "power", "connect", "disconnect", "toggleGlobal", "submitPassword", "cancelPassword", "retryOffline", "cancelOffline", "connectAnyway",
  "setShare", "setLang", "setSmartDns", "allowRouter", "setPort", "setLogin", "setRelay", "checkRelay", "closeRelayTest", "relaySetup", "openSettings", "openSplit", "appIcons", "traffic", "hideSite", "setCounting", "motionEnv", "setReduceMotion", "motionNoticeSeen", "setSplitDefault", "setSmart", "checkSite", "shareOpen", "importCheck", "importSettings", "newsShown", "posts", "postImages", "postSeen", "badgesSeen", "badgeClicked", "setNetRule", "addRule", "toggleRule", "removeRule",
  "setBlockList", "addBlockRule", "toggleBlockRule", "removeBlockRule", "setYoutubeAds",
  "logs", "copy", "copyLogs", "openFirefox", "copySnippet", "reloadList", "checkServers", "setSort",
  "addAccount", "useAccount", "removeAccount", "refreshAccounts", "avatars", "dismissLow", "retrySignIn", "checkEntitled", "tvWait", "tvFind", "tvSend", "showWifiName", "phoneOpen",
  "trustCa", "untrustCa", "dismissTrust", "copyEnv",
  "setBrowserTls",
  "regenerateProxyLogin", "copyProxyLogin",
  "setOutboundMode", "importShadowsocks", "clearShadowsocks", "testOutbound",
  "runSpeedTest", "cancelSpeedTest", "clearSpeedHistory",
]);

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

const writable = (...paths) => {
  try {
    for (const p of paths) accessSync(p, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

/** How this copy updates itself (updater.js), or null where it can't: then the window links to the download. */
function updateTarget() {
  if (!app.isPackaged) return null;
  if (process.platform === "darwin") {
    // a Mac app in a folder it may write (not run from the disk image), on the same disk as the downloads
    const bundle = resolve(process.execPath, "../../..");
    return writable(dirname(bundle), bundle) && statSync(bundle).dev === statSync(homedir()).dev ? { kind: "mac", bundle } : null;
  }
  if (process.platform === "win32") return process.arch === "ia32" ? null : { kind: "win" };
  if (process.platform === "linux" && process.arch === "x64") {
    // an AppImage in a folder it may write; or the .deb, installed with dpkg
    const file = process.env.APPIMAGE;
    if (file) return writable(dirname(file), file) ? { kind: "appimage", file } : null;
    if (existsSync("/var/lib/dpkg/info/foxhole-desktop.list")) return { kind: "deb" };
  }
  return null;
}

/** Starting at login, for a copy that stays where it is: not in development, nor from the Mac's disk image. */
function autostartItem() {
  if (!app.isPackaged || (process.platform === "darwin" && /^\/Volumes\/|\/AppTranslocation\//.test(process.execPath))) return null;
  // an AppImage from its file, the way it was started: Ubuntu 24.04 may only run it with --no-sandbox
  return loginItem(process.env.APPIMAGE ?? process.execPath, { electron: app, args: process.argv.filter((a) => a === "--no-sandbox") });
}
const autostart = autostartItem();
const startHidden = process.argv.includes(AUTOSTART_FLAG);
// a restart (an update, Full Disk Access) is one the user asked for: with the window
const restartArgs = () => process.argv.slice(1).filter((a) => a !== AUTOSTART_FLAG && a !== "--whole-system" && a !== "--reconnect" && a !== "--updated");

const updater = new Updater({ dir: join(app.getPath("userData"), "update"), downloads: app.getPath("downloads"), target: updateTarget(), ways: () => controller.updateWays(), changed: () => controller.emit("change") });
// Foxhole for Android, for a phone on this computer's Wi-Fi ("Foxhole on your phone"): by the same ways as updates
const phoneApk = new PhoneApk({ dir: join(app.getPath("userData"), "phone"), ways: () => controller.updateWays(), changed: () => controller.emit("change") });
const controller = new Controller({
  copy: (text) => clipboard.writeText(text),
  paste: () => clipboard.readText(),
  updates: updater,
  phoneApk,
  words: (lang) => foxholeWords(lang), // the page the phone opens, in Settings → Language
  openSignIn: () => {
    const { settings, motion } = controller.state();
    openSignIn({ words: signInWords(foxholeWords(settings.lang)), rtl: settings.lang === "fa", calm: motion.reduced, parent: win ?? undefined, done: (account) => controller.signedIn(account) });
  },
  // split tunneling's app chips: an .app's or .exe's own icon. macOS's getFileIcon gives a stand-in for apps
  // (a grey square), its Quick Look thumbnail the real one.
  fileIcon: (path) =>
    (process.platform === "darwin" ? nativeImage.createThumbnailFromPath(path, { width: 40, height: 40 }) : app.getFileIcon(path, { size: "normal" })).then(
      (i) => (i.isEmpty() ? null : i.toDataURL()),
    ),
});
let win = null;
let done = false; // global mode's routes are back and the proxy closed: free to quit
let relaunch = false; // the quit is a restart into the downloaded version

/** "Restart to update": the quit swaps the new version in, then it starts. */
function restartToUpdate() {
  relaunch = true;
  app.quit();
}

function show() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/**
 * The notification for a message's button (controller.js #message's act), in Settings' language: what's blocked here,
 * and what a click on it does (as the toast's button).
 */
function offerNote(s, a) {
  const lang = s.settings.lang;
  const t = foxholeWords(lang);
  const name = (code) => foxholeCountry(lang, code) || (s.countries.find((c) => c.code === code)?.name ?? code);
  if (a.kind === "connect") {
    const to = name(a.code);
    if (!a.from) return { title: t`Connect failed`, body: t`Click to connect to ${to}, which works here` };
    return s.active === a.from
      ? { title: t`${name(a.from)} got blocked on this network`, body: t`Click to switch to ${to}, which works here` }
      : { title: t`${name(a.from)} is blocked on this network`, body: t`Click to connect to ${to}, which works here` };
  }
  if (a.kind !== "relay" && a.kind !== "setupRelay") return null;
  return { title: t`Firefox VPN is blocked on this network`, body: a.kind === "relay" ? t`Click to use Relay, which goes through Google` : t`Click to set up Relay, which goes through Google` };
}

app.on("second-instance", (_e, argv) => argv.includes(AUTOSTART_FLAG) || show());
app.on("activate", show); // macOS: a click on the Dock icon

app.whenReady().then(() => {
  nativeTheme.themeSource = "dark"; // the window frame and scrollbars on Windows and Linux
  if (autostart?.on()) autostart.set(true); // a moved AppImage or app: at its new path from now on
  win = new BrowserWindow({
    width: 1120,
    height: 740,
    // small: a tiling window manager (Hyprland, sway, i3) sizes the window regardless of these, and Electron then lays the
    // page out at them and crops it; style.css has a layout for any size down to a phone's
    minWidth: 360,
    minHeight: 480,
    show: false,
    title: "Foxhole",
    backgroundColor: "#07060c",
    autoHideMenuBar: true,
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    trafficLightPosition: { x: 20, y: 20 },
    icon: here("build/icon.png"),
    // started hidden, the window's animations mustn't run: by default a window that hasn't been shown yet counts as visible
    paintWhenInitiallyHidden: !startHidden,
    webPreferences: { preload: here("preload.cjs"), sandbox: true, contextIsolation: true },
  });
  const badge = createBadge(win, here("build/icon.png")); // the app's icon, with a dot while connected
  badge.update(controller.state());
  if (!startHidden) win.once("ready-to-show", () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  // nowhere else, but the page may reload itself: Settings → Language draws it anew (Electron counts a reload as a navigation)
  win.webContents.on("will-navigate", (e, url) => url !== win.webContents.getURL() && e.preventDefault());
  // Closing the window leaves Foxhole running in the tray; it quits from there (or Cmd+Q).
  let told = false; // Windows and Linux hide tray icons easily: say once where it went
  win.on("close", (e) => {
    if (done) return;
    e.preventDefault();
    win.hide();
    // a post's video playing stops with it (app.js stopVideos): closed, the window shouldn't go on sounding from the
    // tray. Minimized or behind another window it plays on, as someone following its steps there has it
    void win.webContents.executeJavaScript('document.dispatchEvent(new Event("foxhole-closed"))').catch(() => {});
    if (told || process.platform === "darwin" || !Notification.isSupported()) return;
    told = true;
    const t = foxholeWords(controller.state().settings.lang);
    new Notification({ title: t`Foxhole is still running`, body: t`It's in the tray: open it or quit it from there.`, icon: here("build/icon.png") }).show();
  });
  // come back to (from Firefox, where the VPN's turned on for the account): whether it has been, looked at now
  for (const back of ["focus", "show"]) win.on(back, () => controller.backInView());
  // a video in one of the news' posts plays in YouTube's or Aparat's player, in a frame (videoframes.js): what it may do
  guardFrames(win.webContents.session, `${REPO_URL}/`);
  // and nothing of it past the proxy: WebRTC's UDP goes by no proxy, and would tell the player this network's address
  win.webContents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  void win.loadFile(here("renderer/index.html"));

  // Firefox VPN blocked here, no relay yet: what Relay is, and its setup (the Locations' "What's Relay?")
  const setupRelay = () => (show(), void win?.webContents.executeJavaScript('document.getElementById("relay-modal").classList.add("on")'));
  const tray = createTray(
    controller,
    {
      connect: (code) => controller.pick(code),
      disconnect: () => controller.disconnect(),
      cancel: () => (controller.cancelOffline(), controller.cancelConnect()), // a connect waiting for the internet, or under way
      retry: () => controller.retryOffline(),
      toggleGlobal: () => controller.setMode(),
      show,
      update: restartToUpdate,
      // the window's Update button: what's new, then its button downloads it
      getUpdate: () => (show(), void win?.webContents.executeJavaScript('document.getElementById("update").click()')),
      // Settings' Foxhole on your phone: its dialog, over the main screen
      phone: () => (show(), void win?.webContents.executeJavaScript('document.getElementById("phone-open").click()')),
      setupRelay,
      releases: () => shell.openExternal(LINKS.releases),
      quit: () => app.quit(),
    },
    // macOS: monochrome "Template" images, drawn in the menu bar's own color
    (name) => here(`build/tray/${name}${process.platform === "darwin" ? "Template" : ""}.png`),
  );

  // State goes to the window and the tray at most every 50 ms, and each second anyway (split tunneling's counts climb as sites load).
  let timer = null;
  let offlineShown = 0; // the connect waiting for the internet the window was brought up for: once, not on each state
  let asked = null; // the sign-in or password popup it was brought up for, the same way
  let offered = 0; // the last message with a button (blocked here) a notification was shown for: once each
  let offeredNote = null; // and that notification, held: one collected as garbage loses its click (Windows)
  // a post's video comes through the VPN while it's on (videoframes.js), at the proxy's port for the window, where
  // YouTube isn't taken over (Shield's YouTube switch). Not through the relay: its proxy opens HTTPS with Foxhole's
  // own certificate, which the window needn't trust, and a video is more than it carries
  const routeFrames = frameRouter(win.webContents.session);
  let sent = ""; // the state the window last heard, and when
  let sentAt = 0;
  controller.on("change", () => {
    timer ??= setTimeout(() => {
      timer = null;
      if (win.isDestroyed()) return;
      const state = controller.state();
      // The window hears a state that's changed, and twice a minute one that hasn't (its "5 min ago" goes by the
      // clock). Each second's look, below, finds most states as they were: sent all the same, each was read through,
      // laid out and drawn again in a window that mostly isn't looked at.
      const now = JSON.stringify(state);
      if (now !== sent || Date.now() - sentAt >= 30_000) {
        sent = now;
        sentAt = Date.now();
        win.webContents.send("state", state);
      }
      tray.update();
      badge.update(state);
      routeFrames(state.relayOn ? null : (controller.frameVia() ?? null));
      // The password popup or a sign-in, asked for from the tray: they're in the window. Once each: brought up on each
      // state, it came back each second that it was hidden or minimized, and the user couldn't get to another window
      // while it couldn't get the VPN's token. Its tries again (checking) aren't a new one; signed in, the next is.
      const ask = state.pw ? `pw ${state.pw.for}` : state.auth.stage === "ready" ? null : state.auth.stage === "checking" ? asked : state.auth.stage;
      if (ask && ask !== asked && !win.isVisible()) show();
      asked = ask;
      // Connect from the tray with no internet: the window says so, once (a start at login waits without it)
      const off = state.offline;
      if (off && !off.quiet && off.id !== offlineShown) {
        offlineShown = off.id;
        if (!win.isVisible()) show();
      }
      // A location blocked here, said while the window isn't in front (a connect from the tray, or the one in use got
      // blocked meanwhile): a notification, whose click does what the toast's button would. Once each.
      const m = state.message;
      if (m?.act && m.id !== offered && !win.isFocused() && Notification.isSupported()) {
        offered = m.id;
        const note = offerNote(state, m.act);
        if (note) {
          const n = (offeredNote = new Notification({ ...note, icon: here("build/icon.png") }));
          n.on("click", () => (m.act.kind === "setupRelay" ? setupRelay() : controller.pick(m.act.kind === "relay" ? "RELAY" : m.act.code)));
          n.show();
        }
      }
      // signed in with the sign-in window's session (or it can't be for now, which this window says): that one's done
      closeSignIn(state.auth.stage);
    }, 50);
  });
  setInterval(() => controller.emit("change"), 1000);
  // Log lines in batches: tun2socks can log many a second
  let lines = [];
  controller.on("log", (line) => {
    if (lines.push(line) > 1) return; // a batch is already on its way
    setTimeout(() => {
      if (!win.isDestroyed()) win.webContents.send("log", lines);
      lines = [];
    }, 150);
  });

  // from the window's own page only: not from a frame in it (a post's video), which has no way to ask anyway (the
  // preload is the page's alone)
  const mine = (e) => e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame;
  ipcMain.handle("act", (e, name, ...args) => {
    if (!mine(e) || !(ACTIONS.has(name) || ["restartToUpdate", "relaunch", "update", "installUpdateFile", "showUpdateFile", "autostart"].includes(name))) throw new Error(`no such action: ${name}`);
    // with no argument, only asks; null: this copy can't
    if (name === "autostart") return autostart && (args.length && autostart.set(args[0] === true), autostart.on());
    if (name === "update") return updater.update(); // resolves once the new version is ready (true) or the try failed
    // the downloaded update, to install by hand
    if (name === "installUpdateFile") return void (updater.installByHand() && app.quit()); // opened once the app has quit
    if (name === "showUpdateFile") return updater.file() && void shell.showItemInFolder(updater.file());
    if (name === "relaunch") return void (app.relaunch({ execPath: process.env.APPIMAGE ?? process.execPath, args: [...restartArgs(), ...(controller.state().active ? ["--reconnect"] : [])] }), app.quit()); // macOS applies Full Disk Access to a new process
    if (name === "connect") return controller.pick(...args);
    if (name === "toggleGlobal") return controller.setMode();
    return name === "restartToUpdate" ? restartToUpdate() : controller[name](...args);
  });
  // a named link, a page of the repo (the update's notes link its pull requests), Telegram's own link to this computer's
  // proxy (the proxy card's button), or an address one of the news' posts links (its signed feed's: its button's, a
  // link in its words, a video's page)
  const link = (which) => LINKS[which] ?? (typeof which === "string" && (which.startsWith(`${REPO_URL}/`) || TELEGRAM.test(which) || controller.newsLink(which)) ? which : null);
  ipcMain.handle("open", (e, which) => mine(e) && link(which) && shell.openExternal(link(which)));

  // Shutting down or restarting with global mode on: hold it until the routes and DNS are back (Linux, macOS)
  powerMonitor.on("shutdown", (e) => {
    e.preventDefault();
    app.quit();
  });

  // opened by hand it waits for the user; at login, or a restart it was connected before, it connects. Windows'
  // installer starts an update with --updated alone: the version before left its arguments (updater.js resumed)
  const argv = process.argv.includes("--updated") ? [...process.argv, ...updater.resumed()] : process.argv;
  const whole = argv.includes("--whole-system");
  const connect = startHidden || whole || argv.includes("--reconnect");
  (startHidden ? controller.wholeWithoutAsking() : Promise.resolve(whole)).then((global) => controller.start({ connect, global })).catch((err) => {
    let lang = "en"; // Settings' language, if the core got as far as its settings
    try {
      lang = controller.state().settings.lang;
    } catch {}
    dialog.showErrorBox(foxholeWords(lang)`Foxhole couldn't start`, err.message);
    app.quit();
  });
  updater.start();
});

// Quit from the tray, Cmd+Q, a signal, shutting down: put global mode's routes and DNS back first.
let quitting = false;
app.on("before-quit", (e) => {
  if (done) return;
  e.preventDefault();
  if (quitting) return;
  quitting = true;
  const whole = controller.state().globalOn, active = controller.state().active;
  if (whole) show(); // the window says what's happening meanwhile
  void controller.shutdown().finally(() => {
    done = true;
    // the restart into it turns whole-system mode back on if it was
    const args = [...restartArgs(), ...(whole ? ["--whole-system"] : active ? ["--reconnect"] : [])];
    // a downloaded version goes in (Windows: only on "Install", its installer then starts it)
    const started = updater.install({ relaunch, args });
    // Linux from a shell of its own (updater.js afterExit), where Electron's relauncher left it closed: an AppImage from
    // its file, as the folder it runs from goes away with it
    if (relaunch && !started) process.platform === "linux" ? afterExit([process.env.APPIMAGE ?? process.execPath, ...args]) : app.relaunch({ execPath: process.execPath, args });
    app.exit(0); // a dial or IP check still in flight mustn't hold the quit
  });
});
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => app.quit());
