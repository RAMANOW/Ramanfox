// The desktop app's state and actions, on the same modules as the TUI (src/tui.ts, which this
// follows step by step): the main process owns them, the window shows state() and asks for actions.
import { EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { readFile } from "node:fs/promises";
import { findAccount, openBrowser, macApp } from "./dist/profile.js";
import { fetchServerList } from "./dist/serverlist.js";
import { Connection, RELAY_CODE, CONNECT_LIMIT_MS, timeUp, unlessStopped } from "./dist/connection.js";
import { FirefoxAuth, FxaError, StaticAuth, destroyToken, fetchAvatar } from "./dist/auth.js";
import { askAgain, askTv, findTvs, parseTvLink, sendToTv, waitForSignIn, TV_PORT } from "./dist/tvpair.js";
import { qrSvgPath } from "./dist/qr.js";
import { SHARE_PORT, serveShare, shareData, shareLink, exportProfilesLink, parseShared, sharedWhat, importPlan } from "./dist/share.js";
import { newNotice, noticeShown, onHot, refreshHot } from "./dist/hot.js";
import { newsLink, newsState, onNews, postImages, postList, postSeen, refreshNews } from "./dist/news.js";
import { badgeClicked, badges, badgesSeen } from "./dist/badges.js";
import { AlreadySignedIn, FIREFOX, LOW_DATA, authFor, loadAccounts, peekFirefox, saveAccounts, signOut, takeSent, withFirefox, withOwn, withSent, without } from "./dist/accounts.js";
import { fetchEntitlement, fetchUsage } from "./dist/guardian.js";
import { GuardianError, GuardianBlocked, GUARDIAN_HOST, useRelay } from "./dist/guardian.js";
import { loadRelay, relayUrl } from "./dist/httprelay.js";
import { STEPS, KEY_PLACEHOLDER, relayTemplate, workerScript, newAuthKey, highlightJs, deploymentId } from "./dist/relaysetup.js";
import { network, publicIp, lanIp, firewallHint } from "./dist/netinfo.js";
import { helperFor, helperInstalled, helperReady } from "./dist/helper.js";
import { loadSettings, saveSettings, proxyHost, validPort, loginFor, telegramLink, onJoin, ruleable, withNetRule, withHidden, normalizeRange, generateProxyCredentials, ensureShareCredentials } from "./dist/settings.js";
import { startTokenReceiver, loadSavedToken, saveToken, forgetToken, tokenProblem } from "./dist/tokenserver.js";
import { startProxy, onProxyWarning, onServerTrouble, checkSite, checkVpn, VpnCheckError, netState, onNetState, reach, watchReach, NET_CUT, warmUp, closeWarm, lastTunnelActivityAt, refreshWarmPool, sessionBytes, resetSessionBytes, measureTunnelPing, dialOutboundHop } from "./dist/proxy.js";
import { parseSsUri } from "./dist/shadowsocks.js";
import { useOutbound, testOutboundMode } from "./dist/outbound.js";
import { runSpeedTest, loadSpeedHistory, clearSpeedHistory } from "./dist/speedtest.js";
import { ensureFragmentBridge, useFragment, useBrowserTls, resolveFragmentConfig, resetFragmentMemory, beginSmartConnect, currentSmartDecision, clearSmartDecision } from "./dist/fragment.js";
import { clearBootstrapCache } from "./dist/dns.js";
import { setActiveNetwork, setManualOperator, resetOperatorProfile, operatorSummary, flushNetProfiles, recordDirectBlocked, recordSmartArmOutcome, exportNetProfiles, importNetProfiles } from "./dist/netprofile.js";
import { scanCleanIps } from "./dist/cleanip.js";
import { postConnectCheck, probeDpi, formatDiagnosticReport } from "./dist/diagnostics.js";
import { ServerCheck, sortLocations, FASTEST_CODE } from "./dist/servercheck.js";
import { startSmartDns, smartDnsHost, smartDnsProblem } from "./dist/smartdns.js";
import { startGateway } from "./dist/gateway.js";
import { log, logLines, onLog, clearLog } from "./dist/log.js";
import { useSplit, splitSummary, parseRule, parseSite, appOf, wayOf, hits, recentSites, countryOf, withCountry, smartHits } from "./dist/split.js";
import { useBlocker, blockerOf, refreshBlocker, onBlockerChange, listState, LIST_IDS } from "./dist/blocker.js";
import { useYoutube, onYoutubeNotice, forgetRefusers } from "./dist/youtube.js";
import { traffic, runsOut, sizeOf, setCounting, forget as forgetTraffic } from "./dist/traffic.js";
import { knownBlocked, sanctioned, verdictOf, verdictText, tryText, wantOf } from "./dist/smart.js";
import { listApps } from "./dist/apps.js";
import { GlobalSession, sudoPriv, adminPriv, isPrivileged, validateSudo, sudoUsesTouchId, touchIdSudo, ensureTun2socks, dialHost, otherVpn } from "./dist/global.js";
import { VERSION } from "./dist/update.js";
import { countryName, gb, shortDate } from "./dist/ui.js";
import { order, loadLastCountry, saveLastCountry } from "./dist/tui.js";
import { relayCheck, relayTest, relayStats, onRelayNotice, onRelaySplit, rotateFront, setPreferredFront } from "./dist/relaymode.js";
import { updateWays } from "./dist/ways.js";
import { caTrusted, setCaTrust, envLines } from "./dist/catrust.js";
import { loadCa } from "./dist/mitm.js";
import { motionView, withEnv, withChoice, withNoticeSeen, systemWas } from "./dist/motion.js";

const SYNC = "about:preferences#sync"; // Firefox's own sign-in: the VPN needs the browser signed in, not a website
const flip = (v) => (v === "vpn" ? "direct" : "vpn");
const label = (c) => countryName(c.code, c.name);
/** The Relay "location", first in the list once a relay is set up: the web through the user's own Apps Script (relaymode.ts). */
const RELAY_ROW = { code: RELAY_CODE, name: "Relay", locked: false, available: true, servers: [] };
/**
 * "Fastest here", under the relay: whichever location answers here quickest, picked as it connects (servercheck.ts
 * quickest), and again by itself if that one's blocked here later (#serverTrouble).
 */
const FASTEST_ROW = { code: FASTEST_CODE, name: "Fastest here", locked: false, available: true, servers: [] };
/** A connect to "Fastest here" whose pick is blocked here tries the next quickest, this many in all. */
const FASTEST_TRIES = 3;
/** Whether the account's turned on Firefox's VPN since, asked as the window's come back to (backInView): this far apart at least. */
const ENTITLED_GAP_MS = 15_000;
// Smart DNS (smartdns.ts) needs ports 53, 443 and 80, which a phone's apps can't have
const SMART_DNS = ["darwin", "win32", "linux"].includes(process.platform);
// ponytail: a Mac's until it's proven on a phone. Linux needs net.ipv4.ip_forward and FORWARD rules (ufw, Docker), Windows netsh forwarding and WIN_ALLOWED.
const GATEWAY = process.platform === "darwin";

/** Data left, as the window shows it. */
const usageView = (u) =>
  !u ? null
    : u.unlimited ? { unlimited: true }
    : { left: gb(u.remaining), max: gb(u.max), reset: u.reset ? shortDate(u.reset) : null, fraction: u.max ? Number((u.remaining * 1000n) / u.max) / 1000 : 0, runsOut: runsOutView(u) };

/** When the data left runs out at this month's rate, if before it resets (traffic.ts runsOut); else null. */
const runsOutView = (u) => {
  const d = runsOut(u.max, u.remaining, u.reset);
  return d ? shortDate(d) : null;
};

/** Two accounts' emails are the same one (Mozilla's are case-insensitive); an unknown one matches none. */
const sameEmail = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/**
 * Raman Fox: on a phone the proxy whole-system mode's tunnel hands every app's connections to is its own: unless
 * Settings opens it to other apps on the phone (appsProxy) or to other devices (share), it listens at a port of its
 * own choosing, asks this login (made anew each run, known only here and to the tunnel) of every client, and isn't
 * shown anywhere. The connections still go from the phone straight to Firefox's (Mozilla's) servers.
 */
const INTERNAL_LOGIN = { username: `rf${randomBytes(6).toString("hex")}`, password: randomBytes(18).toString("base64url") };

export class Controller extends EventEmitter {
  #copy; // puts text on the clipboard
  #settings = loadSettings();
  #host = proxyHost(this.#settings);
  #port = this.#settings.port;
  #conn = null;
  #countries = [];
  #servers = new ServerCheck(() => this.#changed()); // which of the countries' servers answer on this network (servercheck.ts)
  #newsFailed = false; // the news couldn't be told (#news): said once in the log
  #serversWhere; // the network they were looked at on: its name and this device's address on it
  #blocked = 0; // times vpn.mozilla.org was found blocked here: the window says so (with the relay's setup) as it goes up
  #blockedRegion = false; // the last time, it answered 451: Mozilla refuses this country
  #blockedHost = GUARDIAN_HOST; // the last time's: vpn.mozilla.org, or another of Mozilla's (its account server, the server list)
  #blockedTold = false; // said once already: a background check doesn't say it again, a connect does
  #listError = null;
  #listing = null; // the locations being loaded: one load at a time
  #selected = loadLastCountry(); // where the power button connects
  #proxy = null;
  #proxyAt = ""; // the address the running proxy was started on
  #proxyStale = false; // the running proxy still has the old address (changed during global mode)
  #active = null;
  #global = null;
  #leavingGlobal = false; // whole-system mode is being taken down
  #globalCountry = null;
  #tun2socksPath = null;
  #busy = false;
  #connecting = null; // the country being connected to
  #connectStop = null; // a connect under way: its AbortController (cancelConnect, its time up)
  #connectRun = null; // and its promise, settled once it's over
  #connectLimit = CONNECT_LIMIT_MS;
  // Connect pressed with no internet: { code, why: "offline" | "cut" (only the country's own sites open), tries: Try again's
  // that found it still so, quiet: not to bring the window up (a start at login), id }. It connects by itself once the
  // internet's back, as it was asked (#again), till it's cancelled.
  #offline = null;
  #again = null;
  #offlineSeq = 0;
  #offlineLook = false; // a Try again's look under way
  #skipLook = false; // Connect anyway: the next connect doesn't look at the network first
  #lost = null; // connected, but the internet's gone ("offline") or abroad's cut off ("cut"): it carries on by itself once it's back
  #globalDown = false; // whole-system mode's session says the network's down
  #netWatch = null; // the looks at the network (proxy.ts watchReach) while something waits for it
  // { tone: info | ok | warn | error, text, line, id, act }; act, what its button does: { kind: "connect", code, from }
  // (a location that works here, `from` the one blocked), { kind: "relay" } or { kind: "setupRelay" } (none works here)
  #message = null;
  #viaFastest = false; // connected through "Fastest here": blocked here later, it moves on by itself
  #troubleRun = null; // a look at the server in use, its connections failing (#serverTrouble)
  #postCheckTimer = null; // automatic post-connect network check timer (#schedulePostConnectCheck)
  #postCheckGen = 0; // incremented on disconnect/switch so stale post-connect results are ignored
  #netCheckRunning = false;
  #netCheckReport = null;
  #dpiTestRunning = false;
  #dpiTestReport = null;
  #notice = null; // { text, id }: the window shows it as an alert (an account already on the list)
  #auth = { stage: "checking" };
  #email = null;
  #net; // undefined: not read yet
  #netPaused = null; // the location a network's rule paused (Settings → On this network), connected again on leaving it
  #ip; // undefined: checking
  #netSeq = 0; // drops answers from an older check
  #pw = null; // the administrator password popup: { error, checking, for: global | trust | untrust }
  #trustAsk = false; // the window asks to trust foxhole's certificate: "relay" (relay mode) or "youtube" (Shield's YouTube switch)
  #trustFor = "relay"; // what the last ask was for: what trusting it does, said once it's done
  #caOk; // whether this computer trusts it; undefined: not checked yet
  #fwHint = null;
  #smartDns = null; // the home's DNS server, while Settings has it on and the account's signed in (smartdns.ts)
  #smartDnsAt = null; // the address it listens on
  #smartDnsError = null;
  #smartDnsYields = false; // a Mac's whole-system mode has port 53 for its own DNS relay
  #smartDnsTurn = Promise.resolve(); // one start or stop at a time
  #gateway = null; // what stops the router for a Smart DNS device's Telegram (gateway.ts), while it runs
  #gatewayPort = null; // the proxy port it was started with
  #gatewayError = null;
  #routerNeedsHelper = false; // Smart DNS is on, but the network helper it needs for the router isn't set up yet
  #settingsNote = null;
  #splitNote = null;
  #shieldNote = null;
  #countPaused = false; // the Data sheet's Usage monitor, off till Foxhole restarts (its settings' countSites: for good)
  #motionSystem = null; // whether the system asks for less motion, as the screens last said (motionEnv); null: not yet this run
  #apps = []; // split tunneling's apps to pick from: [{ id, name }] (on Android the id is its package)
  #appsLoading = false; // being looked up: the picker says so, not "no apps"
  #icons = new Map(); // their icons, by id: data: URLs (null: none), asked for by the window apart from the state (appIcons)
  #fileIcon; // the desktop app's: an .app's or .exe's icon as a data: URL (Electron draws it)
  #restoring = false;
  #receiver = null;
  #accounts = loadAccounts(); // accounts.js: the list, and the one in use
  #gen = 0; // the account choice's: a change ends the sign-in's wait, which starts over with the new one
  #waits = new Set(); // those waits' looks (#until), each taken at once as the choice changes
  #signing = null; // the sign-in under way
  #tokenSource = null; // the account in use's token source
  #afterToken = null; // a connect Mozilla's refusal of the VPN's token stopped: asked for again once a new one's in (#signIn)
  #tokenRetry = false; // that connect, under way: refused again, it's said rather than tried again
  #entitled = null; // whether the account in use may use the VPN (null: not known yet)
  #entitledAt = 0; // when Mozilla was last asked (backInView: not again so soon)
  #switchTo = null; // an account picked (useAccount), until it's signed in with
  #switched = 0; // counts the switches done: the window closes Settings on each
  #unentitledAsk = 0; // counts the times it's found not to: each shows the window's how-to again
  #tvIn = null; // this device's wait for a sign-in from another one (tvpair.ts: a TV's sign-in screen; a phone's or computer's, where picked), or a TV's or phone's for a relay: a promise of it
  #tvWant = "signin"; // what it waits for: "signin", or "relay" alone
  #relayTest = null; // the test of the relay just turned on, or Checked (relaymode.ts relayTest): {id, via, from, unsaved, ...its report}
  #relayTests = 0;
  #relayOld = false; // its script's code is older (the test, or a site through it, found it): its setup's offered again, to update it
  #relayGot = 0; // counts the relays that came from another device: the window closes its dialog on each
  #tvHandle = null; // ...and the wait itself, once it's started
  #tvError = null; // why it couldn't wait
  #tvFw = null; // a computer's firewall is on (Linux): the commands that let the other device in (netinfo.ts firewallHint)
  #tvQr = null; // { link, qr }: its QR code, drawn once per link
  #tgQr = null; // { link, qr }: Telegram's link to this proxy for other devices (sharing on), drawn once per link
  #share = null; // the Share dialog's page on the local network, while it's open (share.ts): a promise of its server
  #shareRelay = false; // its link carries the relay too
  #shareError = null; // why the page couldn't be served
  #shareQr = null; // { url, qr }: its QR code, drawn once per link
  #phoneApk; // phoneapk.js: Foxhole for Android, got for a phone (a computer's; null on a phone)
  #phone = null; // "Foxhole on your phone" (phoneOpen): its page on the local network, while it's open: a promise of its server
  #phoneError = null; // why the page couldn't be served
  #phoneQr = null; // { url, qr }: its QR code, drawn once per address
  #phoneFw = null; // a computer's firewall is on (Linux): the commands that let the phone in (netinfo.ts firewallHint)
  #wordsFor; // (lang) => a t`…` tag in that language (fa.js foxholeWords, from main.js): a page's words
  #tvsFound = []; // the TVs found waiting on this device's network (tvFind), for a code typed
  #firefoxEmail = null; // Firefox's sign-in's, once read (peekFirefox: where reading it asks nothing)
  #others = new Map(); // an account's id → { usage, error }: the data left of those not in use (refreshAccounts)
  // the accounts' pictures (Mozilla's profile) by email, lowercase: data: URLs (null: none, or being looked up), asked
  // for by the window apart from the state (avatars). By email, not id: Firefox's sign-in can change to another account
  #avatars = new Map();
  #openSignIn; // opens Foxhole's own Mozilla sign-in: the desktop's window (gui/signinwindow.js), the phone's page
  #updates; // updater.js: a new version of the app
  /**
   * On a phone (mobile/node/main.mjs), what it does in place of the desktop's ways; null elsewhere: openSignIn() its
   * own Mozilla sign-in, whose session comes back by signedIn(); globalSession() Android's VPN, with GlobalSession's methods; network();
   * caTrusted() and setCaTrust(add), relay mode's certificate in Android's store (setCaTrust says what's left to do);
   * tv: it's a TV (Android TV), which signs in from another device (tvWait); name: the device's.
   */
  #android;
  #paste;
  #cleanIpRunning = false;
  #cleanIpReport = null;
  #watchdogTimer = null;
  #watchdogChecking = false;
  #quotaTried = new Set();
  #quotaSwitching = false;
  #liveStats = null;
  #statsTimer = null;
  #lastSample = { rx: 0, tx: 0, at: 0 };
  #ping = { running: false, ms: null, ok: null, at: 0 };
  #slowPings = 0;
  #outboundTestRunning = false;
  #outboundTestResult = null;
  #speedTestRunning = false;
  #speedTestStop = null;
  #speedTestProgress = null;
  #speedTestError = null;
  #speedHistory = loadSpeedHistory();

  /** `connectLimit`: the longest a connect goes on, in ms (CONNECT_LIMIT_MS; tests: less). */
  constructor({ copy, paste = null, updates, android = null, openSignIn = null, fileIcon = null, phoneApk = null, words = null, connectLimit = CONNECT_LIMIT_MS }) {
    super();
    this.#connectLimit = connectLimit;
    this.#fileIcon = fileIcon;
    this.#copy = copy;
    this.#paste = paste;
    this.#updates = updates;
    this.#phoneApk = android ? null : phoneApk; // a phone gives its own APK (Share Foxhole)
    this.#wordsFor = words;
    this.#android = android;
    this.#openSignIn = openSignIn ?? android?.openSignIn ?? null;
    this.#firefoxEmail = peekFirefox();
    // the internet's there, but nothing gets through the server in use: here, not in start(), as it's only for a
    // connection, and a connect needs no start
    onServerTrouble(() => void this.#serverTrouble());
  }

  #network = () => (this.#android?.network ?? network)();
  #caTrusted = () => (this.#android?.caTrusted ?? caTrusted)();

  /** connect: to the last location, on a start at login or a restart (opened by hand, it waits for the user); global: going on to whole-system mode. */
  async start({ connect = false, global = false } = {}) {
    // Task 1 security migration: if LAN/app sharing was already on with empty credentials, auto-generate strong ones
    const migrated = ensureShareCredentials(this.#settings);
    if (migrated.generated) {
      this.#settings = migrated.settings;
      try { saveSettings(this.#settings); } catch { /* non-fatal; enforced in memory */ }
      log("security: auto-generated proxy authentication credentials for shared proxy");
    }
    useOutbound({ mode: this.#settings.outboundMode ?? "mozilla", shadowsocks: this.#settings.shadowsocks ?? null });
    useRelay(this.#relay()); // where vpn.mozilla.org is blocked, relay Guardian's control calls (httprelay.ts)
    useFragment(() => resolveFragmentConfig(this.#settings.antiDpiMode, this.#settings.fragmentStrategy, { length: this.#settings.customFragLength, interval: this.#settings.customFragInterval }));
    useBrowserTls(() => this.#settings.browserTls !== false);
    setManualOperator(this.#settings.operatorOverride ?? null);
    this.#android?.setStartOnBoot?.(this.#settings.startOnBoot === true);
    this.#syncWatchdog();
    void ensureFragmentBridge().catch(() => {}); // Raman Fox: pre-start Anti-DPI loopback bridge for zero cold-start delay
    useSplit(() => this.#settings.split); // live: a change applies to the next connection
    setCounting(this.#settings.countSites !== false); // the Data sheet's Usage monitor, unless it's off for good
    useBlocker(() => blockerOf(this.#settings.blocker)); // Shield's, live too
    onBlockerChange((written) => (written && this.#global?.blockerChanged?.(), this.#changed())); // macOS's DNS relay reads a new list
    void refreshBlocker(); // lists missing or old: directly till connected, then through the VPN
    setInterval(() => void refreshBlocker(), 6 * 3600_000).unref();
    // YouTube's ads (youtube.ts): never a TV's, and only once this device trusts Foxhole's certificate
    useYoutube(() => !this.#android?.tv && !!blockerOf(this.#settings.blocker).youtube, () => this.#caOk === true);
    onYoutubeNotice((msg) => this.#say("warn", msg));
    onLog(() => this.emit("log", logLines[logLines.length - 1]));
    onProxyWarning((msg) => this.#say("error", `proxy: ${msg}`));
    // the VPN's connections fail for the network (cut off, offline): connected, the orb says so till it's back (#lose)
    onNetState((said) => {
      if (said && this.#active) return this.#lose(said === NET_CUT ? "cut" : "offline");
      if (!said && this.#lost) return this.#back();
      if (said || !this.#active) this.#say(said ? "error" : "ok", said ?? "the internet is back");
    });
    onRelayNotice((msg) => (/older code/.test(msg) && (this.#relayOld = true), this.#say("warn", msg)));
    onRelaySplit((split) => this.#saveSplit(split)); // a bot-check page's "Open it directly"
    onHot(() => this.#changed()); // its notice, for the window to show
    void refreshHot(); // the network's newest fixes (hot.ts), before Mozilla's hosts are needed
    onNews(() => this.#changed()); // a post to bring up, and Settings → News
    void refreshNews(); // Foxhole's news (news.ts), as hot.json comes
    void this.#caTrusted().then((ok) => ((this.#caOk = ok), this.#changed()));
    const list = this.reloadList(); // needs no login: ready once the sign-in is
    this.#refreshNet();
    // A network switch changes the public IP too; the LAN address catches switches the name can't show.
    let lan = lanIp();
    let had = true; // a network, at the last look
    const updateOperator = (n) => {
      if (!n) return;
      if (this.#android?.carrier) {
        void this.#android.carrier().then((c) => (setActiveNetwork(n, c), this.#changed()), () => setActiveNetwork(n));
      } else {
        setActiveNetwork(n);
      }
    };
    void this.#network().then(updateOperator, () => {});
    setInterval(() => {
      void this.#network().then((n) => {
        const was = lan;
        lan = lanIp();
        updateOperator(n);
        if (this.#net !== undefined && (n !== this.#net || lan !== was)) this.#refreshNet();
        // another network blocks other servers, or none: what was heard of them was the last one's
        const where = `${n} ${lan}`;
        if (this.#serversWhere !== undefined && where !== this.#serversWhere) {
          closeWarm(); // drop stale upstream connections from the previous operator/network
          this.#servers.forget();
          void this.#servers.look(this.#countries);
          if (this.#settings.autoReconnect !== false && this.#active && !this.#busy && !this.#lost) void this.#verifyAfterNetworkSwitch();
          if (this.#settings.autoCleanIp === true && !this.#cleanIpRunning) void this.scanCleanIps();
        }
        this.#serversWhere = where;
        const has = n !== null || lan !== null;
        if (has !== had) this.#netMoved(has);
        had = has;
      });
    }, 5000).unref();
    await this.#resignIn();
    await list;
    if (connect) {
      // at login the network may not be up yet: then it waits for it, without bringing the window up, and connects
      const code = loadLastCountry();
      const go = () => this.connect(code, { again: go, quiet: true }).then(() => global && this.#active && !this.#global && this.toggleGlobal());
      if (this.#listError || this.#rows().some((c) => c.code === code)) void go();
    }
    setInterval(() => (this.#refreshUsage(), this.#avatarInUse(), this.#entitled === false && this.#checkEntitled(false)), 3 * 60_000).unref();
  }

  // ── No internet: a connect waits for it, a connection that lost it carries on once it's back ─────────────────────

  /** The device's network went away (`has` false) or came (true): connected, a look says whether it's offline; waiting, whether it's back. */
  #netMoved(has) {
    if (has) return void this.#netWatch?.now();
    if (this.#active && !this.#lost) void reach().then((r) => (r === "offline" || r === "cut") && this.#lose(r));
  }

  /** Looks at the network every few seconds while something waits for it: a connect, a connection that lost it, the sign-in. */
  #followNet() {
    const want = !!this.#offline || !!this.#lost || (this.#auth.stage === "offline" && !!this.#auth.net);
    if (want && !this.#netWatch) this.#netWatch = watchReach((r) => this.#seen(r));
    else if (!want && this.#netWatch) {
      this.#netWatch.stop();
      this.#netWatch = null;
    }
  }

  /** What a look at the network found (proxy.ts reach; null: it can't be told, in global mode): what waited for the internet goes on once it's back. */
  #seen(r) {
    const back = r === "online" || (r === null && !this.#globalDown);
    if (back && this.#listError) void this.reloadList(); // the locations, as the start found no internet
    const a = this.#auth;
    if (a.stage === "offline" && a.net) {
      if (back) (a.net = null), this.retrySignIn();
      else if (r && r !== a.net) (a.net = r), this.#changed();
    }
    if (this.#lost) {
      if (!this.#active) this.#lost = null;
      else if (back) this.#back();
      else if (r && r !== this.#lost) this.#lose(r);
    }
    if (this.#offline) {
      if (back) this.#goOnline();
      else if (r && r !== this.#offline.why) (this.#offline = { ...this.#offline, why: r }), this.#changed();
    }
    this.#followNet();
  }

  /** Before a connect while off (part of it: busy, and stopped as it is): whether the internet's there (or can't be told). If not, the connect waits for it (#wait). */
  async #online(code, again, quiet, signal) {
    const country = this.#rows().find((c) => c.code === (code ?? this.#selected));
    this.#say("info", country === RELAY_ROW ? "connecting through your relay…" : country ? `connecting to ${label(country)}…` : "connecting…");
    const r = await unlessStopped(signal, reach());
    if (r !== "offline" && r !== "cut") return true;
    this.#wait(code, r, again, quiet);
    return false;
  }

  /** No internet (`why`): the window says so, and the connect to `code` is made by `again` once it's back (#goOnline). */
  #wait(code, why, again, quiet) {
    const was = this.#offline;
    // asked again meanwhile (the tray's locations): the same wait, to the new choice
    this.#offline = { code: code ?? null, why, tries: was?.tries ?? 0, quiet: quiet && (was?.quiet ?? true), id: was?.id ?? ++this.#offlineSeq };
    this.#again = again;
    this.#message = null; // the dialog says it
    if (!was) log(`connect: ${why === "cut" ? "international internet cut off" : "no internet"} — waiting for it, then connecting`);
    this.#followNet();
    this.#changed();
  }

  /** The internet's back: the connect that waited for it goes on, as it was asked. */
  #goOnline() {
    if (this.#busy) return; // something's under way: at the next look
    const again = this.#again;
    this.#offline = this.#again = null;
    this.#followNet();
    log("connect: the internet's back — connecting");
    void again?.();
  }

  /** The offline dialog's Try again: a look at once. Still offline, it's said (the dialog shakes), and it goes on waiting. */
  async retryOffline() {
    if (!this.#offline || this.#offlineLook) return;
    this.#offlineLook = true;
    this.#changed();
    const r = await reach();
    this.#offlineLook = false;
    if (this.#offline && (r === "online" || r === null)) this.#goOnline();
    else if (this.#offline) this.#offline = { ...this.#offline, why: r, tries: this.#offline.tries + 1 };
    this.#changed();
  }

  /** The offline dialog's Connect anyway, for a network the look gets wrong: the connect goes on now, without one. */
  connectAnyway() {
    if (!this.#offline || this.#busy) return;
    const again = this.#again;
    this.#offline = this.#again = null;
    this.#skipLook = true;
    this.#followNet();
    log("connect: anyway, without the internet found");
    void again?.();
  }

  /** The offline dialog's Cancel, and the tray's: it stops waiting, and doesn't connect. */
  cancelOffline() {
    if (!this.#offline) return;
    this.#offline = this.#again = null;
    this.#followNet();
    log("connect: cancelled while waiting for the internet");
    this.#changed();
  }

  /** Connected, but the internet's gone (`why`: "offline", or "cut": abroad's cut off): the orb says so, and it's back by itself (#back) once it is. */
  #lose(why) {
    if (!this.#active || this.#lost === why) return;
    if (!this.#lost) log(`network: ${why === "cut" ? "international internet cut off" : "offline"} — the VPN carries on by itself once it's back`);
    this.#lost = why;
    this.#message = null; // the orb says it
    this.#followNet();
    this.#changed();
  }

  /** The internet's back while connected: a new pass if one's due, the IP and data left looked at again, and it's said. */
  #back() {
    if (!this.#lost) return;
    this.#lost = null;
    this.#followNet();
    if (!this.#active) return this.#changed();
    log("network: back online");
    if (!this.#relayOn()) void this.#conn?.currentPass().catch(() => {}); // before the first page needs it
    this.#say("ok", this.#relayOn() ? "back online · connected through your relay again" : `back online · connected to ${label(this.#active)} again`);
    this.#refreshNet();
    this.#refreshUsage();
  }

  /**
   * The account's sign-in has ended (Connection onSignInEnded: signed out elsewhere, or expired), connecting or while
   * connected: nothing gets through it, so it disconnects rather than say it's on (once a connect or a switch under way
   * is over: a switch's failure leaves the connection there was), and the window asks to sign in again (#ensureAuth's "expired").
   */
  async #signInEnded() {
    log("sign-in: it has ended (signed out elsewhere, or expired) — nothing gets through it till it's signed in to again");
    for (let i = 0; this.#busy && i < 600; i++) await new Promise((r) => setTimeout(r, 100));
    if (this.#active) await this.disconnect();
    void this.#resignIn();
  }

  /** Signs in (again) with the account in use, ending a sign-in still waiting for the one before. */
  #resignIn() {
    this.#gen++;
    // its wait ends now, not at its next look a second on: the session the sign-in page hands over is signed in with
    // at once (its window says "Signed in" meanwhile: signinpage.js)
    for (const look of [...this.#waits]) look();
    return (this.#signing ??= this.#signIn().finally(() => (this.#signing = null)));
  }

  /** The VPN token from the account in use, then the Connection on it (the proxy carries on through it); the window shows what's needed meanwhile. */
  async #signIn() {
    for (;;) {
      const gen = this.#gen;
      this.#auth = { stage: "checking" };
      this.#entitled = null;
      this.#changed();
      const auth = await this.#ensureAuth(gen);
      if (gen !== this.#gen) continue; // another account picked meanwhile
      if (this.#conn) this.#conn.setAuth(auth);
      else {
        this.#conn = new Connection(auth);
        this.#conn.onSignInEnded(() => void this.#signInEnded());
      }
      this.#email = this.#currentEmail();
      this.#auth = { stage: "ready" };
      this.#followSmartDns();
      this.#tokenSource = auth;
      this.#avatarInUse();
      if (this.#switchTo === this.#accounts.current) {
        this.#switchTo = null;
        this.#switched++;
        this.#say("ok", `switched to ${this.#email ?? "Firefox's account"}`);
      }
      this.#refreshUsage();
      void this.#checkEntitled();
      this.#changed();
      const after = this.#afterToken;
      this.#afterToken = null;
      // once the connect that asked for the token is over (its proxy closed)
      if (after) void this.#until(() => !this.#busy).then(() => ((this.#tokenRetry = true), after())).finally(() => (this.#tokenRetry = false));
      return;
    }
  }

  #currentEmail() {
    const a = this.#accounts;
    return a.current === FIREFOX ? this.#firefoxEmail : (a.own.find((x) => x.uid === a.current)?.email ?? null);
  }

  /** A token source for the account in use, once there's one that works; null if the choice changed meanwhile. */
  async #ensureAuth(gen) {
    for (let error = ""; gen === this.#gen; ) {
      const a = this.#accounts;
      if (!a.current) {
        // none yet (a first start, or all removed): how to sign in. Firefox's account named where reading it asks nothing
        this.#auth = { stage: "choose", firefox: this.#android ? null : { email: peekFirefox() }, error };
        this.#changed();
        await this.#until(() => false, gen);
        continue;
      }
      if (a.current === FIREFOX) return this.#firefoxAuth(gen);
      const auth = authFor(a, a.current);
      try {
        await auth.getAccessToken(AbortSignal.timeout(15_000));
        return auth;
      } catch (err) {
        const email = this.#currentEmail();
        // signed out elsewhere, or expired: signing in again brings it back (or another account)
        this.#switchTo = null; // it didn't take: no "switched" when it's signed in to again
        const net = err.errno === 110 || err instanceof GuardianBlocked ? null : await this.#netOff();
        if (gen !== this.#gen) continue;
        if (err.errno === 110) this.#auth = { stage: "expired", email, id: a.current };
        else if (err instanceof GuardianBlocked) this.#auth = { stage: "offline", email, blocked: err.host }; // the window offers a relay
        else this.#auth = { stage: "offline", email, error: `Couldn't get the VPN's token: ${err.message}`, net }; // tried again in a while, or once the internet's back
        this.#changed();
        this.#followNet();
        const since = Date.now();
        await this.#until(() => this.#auth.stage === "offline" && !this.#auth.net && Date.now() - since > 20_000, gen);
      }
    }
    return null;
  }

  /** As cli.ts's ensureAuth: Firefox's session, else a saved token, else waits for a sign-in or the Browser Console. */
  async #firefoxAuth(gen) {
    while (gen === this.#gen) {
      const errors = [];
      const account = findAccount();
      if (account?.signedIn) {
        this.#firefoxEmail = account.email;
        const auth = new FirefoxAuth(account);
        try {
          await auth.getAccessToken(AbortSignal.timeout(15_000));
          return auth;
        } catch (err) {
          // no answer (offline, a timeout, or blocked here with no relay set: the window offers one): the login is
          // fine, so try again in a while rather than the Browser Console (Firefox couldn't reach Mozilla either)
          if (err instanceof GuardianBlocked || ["TypeError", "TimeoutError", "AbortError"].includes(err.name)) {
            const cause = err.cause?.code ?? err.cause?.message;
            const net = err instanceof GuardianBlocked ? null : await this.#netOff();
            if (gen !== this.#gen) continue;
            this.#auth = err instanceof GuardianBlocked
              ? { stage: "offline", email: account.email, blocked: err.host }
              : { stage: "offline", email: account.email, error: `Couldn't get the VPN's token: ${err.message}${cause ? ` (${cause})` : ""}`, net };
            this.#changed();
            this.#followNet();
            const since = Date.now();
            await this.#until(() => !this.#auth.net && Date.now() - since > 20_000, gen);
            continue;
          }
          errors.push(`Couldn't get a token from your Firefox login: ${err.message}`);
        }
      }
      const saved = loadSavedToken();
      if (saved) {
        const problem = await tokenProblem(saved);
        if (!problem) return new StaticAuth(saved);
        forgetToken();
        errors.push(`Your saved token ${problem}.`);
      }
      if (account?.blocked) {
        // macOS won't let the app read Firefox's profile: the window says how to allow it (Full Disk Access)
        this.#auth = { stage: "blocked", error: account.blocked.message, app: macApp() }; // app: the one macOS asks about
        this.#changed();
        await this.#until(() => !findAccount()?.blocked, gen); // allowed without a restart: carry on
        continue;
      }
      if (account?.signedIn) return this.#captureToken(errors.join("\n"), gen);
      // Signed out: the sign-in is all it takes, as the token then comes from that login.
      openBrowser(SYNC);
      this.#auth = { stage: "signin", error: errors.join("\n") };
      this.#changed();
      await this.#until(() => findAccount()?.signedIn, gen);
    }
    return null;
  }

  /** Signed in, but the login gave no token: the Browser Console snippet posts one to a loopback receiver. */
  async #captureToken(error, gen) {
    const rec = (this.#receiver = await startTokenReceiver(2 ** 31 - 1)); // no timeout: the window waits
    this.#copy(rec.snippet);
    this.#auth = { stage: "console", error, email: this.#firefoxEmail, snippet: rec.snippet };
    this.#changed();
    const token = await Promise.race([rec.token, this.#until(() => false, gen)]);
    this.#receiver = null;
    if (!token) {
      rec.close(); // another account picked
      return null;
    }
    saveToken(token);
    return new StaticAuth(token);
  }

  /** Why Mozilla couldn't be reached, when it's the internet: "offline", "cut" (only the country's own sites open), else null. */
  async #netOff() {
    const r = await reach();
    return r === "offline" || r === "cut" ? r : null;
  }

  /** Resolves once `ok()` holds (checked every second), or the account choice changes (`gen` given): then at once (#resignIn). */
  #until(ok, gen) {
    return new Promise((resolve) => {
      const look = () => {
        if ((gen === undefined || gen === this.#gen) && !ok()) return;
        clearInterval(timer);
        this.#waits.delete(look);
        resolve();
      };
      const timer = setInterval(look, 1000);
      if (gen !== undefined) this.#waits.add(look);
    });
  }

  /** Opens Firefox's sign-in again. */
  openFirefox() {
    openBrowser(SYNC);
  }

  /** Copies the Browser Console snippet again. */
  copySnippet() {
    if (this.#auth.snippet) this.#copy(this.#auth.snippet);
  }

  // ── Accounts (accounts.js) ─────────────────────────────────────────────────────────────────

  #saveAccounts(next) {
    this.#accounts = next;
    try {
      saveAccounts(next);
    } catch (err) {
      this.#say("error", `couldn't save the accounts: ${err.message}`);
    }
  }

  /**
   * Whether the account in use may use the VPN: Mozilla answers 403 until it's turned on once, in Firefox signed in to
   * it (the VPN button in the toolbar, then Get started). Not: the window shows how (`tell`: again, if it's put away).
   * Turned on since, it's found out by the how-to's Check again, a look every 3 minutes, one as the window's come back
   * to (backInView), and a connect (#connect: Mozilla's pass says so).
   */
  async #checkEntitled(tell = true) {
    const auth = this.#tokenSource, gen = this.#gen;
    this.#entitledAt = Date.now();
    let ok;
    try {
      ok = !!(await fetchEntitlement(await auth.getAccessToken(AbortSignal.timeout(15_000)), AbortSignal.timeout(15_000)));
    } catch (err) {
      if (!(err instanceof GuardianError && err.status === 403)) return; // offline, blocked: not known
      ok = false;
    }
    if (gen === this.#gen) this.#setEntitled(ok, tell);
  }

  #setEntitled(ok, tell) {
    if (!ok && tell) this.#unentitledAsk++;
    this.#entitled = ok;
    this.#changed();
  }

  /** The how-to's Check again: once it's turned on in Firefox, the window goes back to its colors. */
  async checkEntitled() {
    await this.#checkEntitled(false);
    this.#say(this.#entitled === false ? "error" : "ok", this.#entitled === false ? "the VPN isn't turned on for this account yet" : this.#entitled ? "the VPN is turned on for this account" : "couldn't check: try again in a moment");
  }

  /**
   * The window's come back to (focused, shown; the phone's app on screen again): an account that hadn't turned the VPN
   * on is looked at now, as that's done in Firefox, away from here: the window's back to its colors by itself, not at
   * the next look 3 minutes on. Not within ENTITLED_GAP_MS of the last one (a window manager that focuses what the
   * pointer's over).
   */
  backInView() {
    if (this.#entitled === false && Date.now() - this.#entitledAt >= ENTITLED_GAP_MS) void this.#checkEntitled(false);
  }

  // ── A sign-in from another device (tvpair.ts): a TV's way in, and a phone's or computer's other one ──────────

  /**
   * The TV's sign-in screen (a phone's or computer's "Sign in from another device") shown (on) or put away: meanwhile
   * it waits for a sign-in from a computer, phone or TV that's signed in. With `want` "relay", a TV or phone waits for
   * a relay alone (made on a computer: one can't be made here).
   */
  async tvWait(on, want = "signin") {
    if (on && this.#tvIn && want !== this.#tvWant) await this.tvWait(false); // the other wait goes first
    if (!on) {
      const h = await this.#tvIn;
      this.#tvIn = this.#tvHandle = null;
      h?.stop();
      return this.#changed();
    }
    this.#tvError = null;
    this.#tvWant = want === "relay" ? "relay" : "signin";
    if (!this.#android) void firewallHint(TV_PORT).then((hint) => ((this.#tvFw = hint), this.#changed()), () => {});
    this.#tvIn ??= waitForSignIn({
      name: this.#android ? this.#android.name || (this.#android.tv ? "TV" : "Phone") : this.#deviceName(),
      want: this.#tvWant,
      host: () => lanIp(),
      accept: (got, from) => this.#tvAccept(got, from),
      changed: () => this.#changed(),
    }).then(
      (h) => ((this.#tvHandle = h), this.#changed(), h),
      (err) => {
        this.#tvIn = null;
        this.#tvError = err.code === "EADDRINUSE" ? `Another app on this ${this.#deviceKind()} is using Foxhole's sign-in port (47533).` : err.message;
        this.#changed();
        return null;
      },
    );
  }

  /**
   * What another device sent: its relay, saved (in place of one here), and in use at once; a sign-in, checked with
   * Mozilla (through that relay where Mozilla's blocked; the sender's told if it doesn't work), then added and in use.
   * An account that's on the list already, its sign-in still good, stays as it is (accounts.ts takeSent): a full
   * sign-in isn't given up for a VPN-only one, which couldn't sign in a TV in turn (tvSend). An alert says so, and its
   * sender's told (it ends the sign-in it made).
   */
  async #tvAccept({ account, relay }, from) {
    if (relay && (await this.#changeSetting({ relay })) !== true) throw new Error(this.#settingsNote?.text ?? "couldn't save the relay");
    const came = relay ? `Your VPN relay came from ${from || "another device"}: where Mozilla is blocked or refuses your country, Foxhole reaches it through the relay.` : "";
    let took = null;
    try {
      if (account) took = await takeSent(this.#accounts, account);
    } catch (err) {
      if (!(err instanceof AlreadySignedIn)) throw err;
      if (relay) this.#relayGot++;
      setTimeout(() => void this.tvWait(false)); // once the sender has its answer
      this.#alert([came, `You're already signed in with ${err.email}${err.id === FIREFOX ? " (Firefox's sign-in)" : ""}, so it isn't added again.`].filter(Boolean).join("\n"));
      throw err;
    }
    if (relay) this.#relayGot++;
    if (relay) void this.#testRelay(relay, "device", { from: from || null }); // first, whether it works: the window shows it
    if (!account) {
      // a TV's sign-in screen goes on waiting, for the sign-in
      if (this.#tvWant === "relay") setTimeout(() => void this.tvWait(false)); // once the sender has its answer
      log(`relay: from ${from || "another device"}`);
      return; // the test's dialog says it came
    }
    const { uid, email } = account;
    await this.disconnect(); // as a switch of accounts does
    this.#saveAccounts(withSent(this.#accounts, took));
    if (took.replaced) void signOut(took.replaced); // the sign-in it replaces
    this.#others.delete(uid);
    setTimeout(() => void this.tvWait(false)); // once the sender has its answer
    this.#alert(`You're signed in with ${email}${from ? `, sent from ${from}` : ""}${relay ? ", with its VPN relay" : ""}, and it's the account in use now.`, "Signed in");
    void this.#resignIn();
  }

  /** Telegram's link that sets this proxy on another device, with its sign-in, and its QR code; null unless shared. */
  #telegram() {
    const s = this.#settings, lan = lanIp();
    if (!s.share || !lan) return null;
    const link = telegramLink(lan, s.port, loginFor(s, lan));
    if (this.#tgQr?.link !== link) this.#tgQr = { link, qr: qrSvgPath(link) };
    return this.#tgQr;
  }

  /**
   * The Share dialog opened (`relay`: its link carries the relay too, as ticked) or closed. While it's open, its page
   * is on the local network, for a phone's camera to open from its QR code: the app to download, the settings to take.
   */
  async shareOpen(on, relay) {
    if (on !== true) {
      const server = await this.#share;
      this.#share = null;
      this.#shareError = null;
      server?.close();
      return void this.#changed();
    }
    this.#shareRelay = relay === true;
    this.#shareError = null;
    // on Android its own APK (Core.kt), for a phone without Foxhole
    this.#share ??= serveShare({ name: this.#deviceName(), version: VERSION, apk: process.env.FOXHOLE_APK || null, t: this.#words(), lang: this.#settings.lang }).catch((err) => {
      this.#share = null;
      this.#shareError = err.code === "EADDRINUSE" ? `Another app here is using Foxhole's sharing port (${SHARE_PORT}).` : err.message;
      this.#changed();
      return null;
    });
    this.#changed();
  }

  /** The Share dialog's: its QR code (of the page, with the settings in it), the link to send elsewhere, what it shares. */
  #shareView() {
    if (!this.#share && !this.#shareError) return null;
    const s = this.#settings, lan = lanIp();
    const data = shareData(s, this.#shareRelay);
    const url = lan ? `http://${lan}:${SHARE_PORT}/${data ? `#${data}` : ""}` : null;
    if (this.#shareQr?.url !== url) {
      let qr = null;
      try {
        qr = url && qrSvgPath(url);
      } catch {
        /* too much for a QR code: the link is sent instead */
      }
      this.#shareQr = { url, qr };
    }
    return {
      error: this.#shareError,
      host: lan,
      qr: this.#shareQr.qr,
      link: data && shareLink(data),
      what: data ? sharedWhat(parseShared(data)) : [],
      apk: !!process.env.FOXHOLE_APK,
      relay: this.#shareRelay && !!s.relay,
      hasRelay: !!s.relay,
    };
  }

  /**
   * "Foxhole on your phone" opened (again: a try that failed, tried again) or closed. While it's open, the page a phone's
   * camera opens from its QR code is on the local network (share.ts), with the Android app: the latest release's, got
   * here by the update's ways (phoneapk.js), so the phone needs no way to GitHub of its own. The page waits while it
   * comes; then the phone, Foxhole on it, signs in from here (tvSend), with the relay. Closed, a download under way
   * stops, and carries on from there the next time.
   */
  async phoneOpen(on) {
    if (!this.#phoneApk) return;
    if (on !== true) {
      const server = this.#phone; // let go of first: opened again meanwhile, it's a new one
      [this.#phone, this.#phoneError] = [null, null];
      this.#phoneApk.stop();
      this.#changed();
      return void (await server)?.close();
    }
    this.#phoneError = null;
    void firewallHint(SHARE_PORT).then((hint) => ((this.#phoneFw = hint), this.#changed()), () => {});
    this.#phone ??= serveShare({ name: this.#deviceName(), apk: () => this.#phoneApk.now(), computer: true, t: this.#words(), lang: this.#settings.lang }).catch((err) => {
      this.#phone = null;
      this.#phoneError = err.code === "EADDRINUSE" ? `Another app here is using Foxhole's sharing port (${SHARE_PORT}).` : err.message;
      this.#changed();
      return null;
    });
    void this.#phoneApk.get();
    this.#changed();
  }

  /** The phone dialog's: its QR code (of the page), the Android app's download here, a firewall's commands. */
  #phoneView() {
    if (!this.#phone && !this.#phoneError) return null;
    const lan = lanIp();
    const url = lan ? `http://${lan}:${SHARE_PORT}/` : null;
    if (this.#phoneQr?.url !== url) this.#phoneQr = { url, qr: url && qrSvgPath(url) };
    const { file, ...apk } = this.#phoneApk.now();
    return { error: this.#phoneError, host: lan, url, qr: this.#phoneQr.qr, apk: { ...apk, ready: !!file }, fw: this.#phoneFw };
  }

  /** The words of a page this app serves (share.ts), in Settings → Language; English where main.js gave none (a phone's). */
  #words() {
    return this.#wordsFor?.(this.#settings.lang ?? "en");
  }

  /** What importing a shared settings link would change here (share.ts), a line each, to show first; throws if it isn't one. */
  importCheck(text) {
    return importPlan(this.#settings, this.#shared(text)).what;
  }

  /** Imports a shared settings link: its relay in place of this one, its sites with these rules (its own win), its switches on. */
  async importSettings(text) {
    const plan = importPlan(this.#settings, this.#shared(text));
    if (plan.split && !this.#saveSplit(plan.split)) throw new Error(this.#splitNote?.text ?? "Couldn't save.");
    if (plan.relay && (await this.#changeSetting({ relay: plan.relay })) !== true) throw new Error(this.#settingsNote?.text ?? "Couldn't save.");
    if (plan.relay) void this.#testRelay(plan.relay, "import");
    if (plan.profiles?.length) importNetProfiles(plan.profiles);
    log(`settings imported: ${plan.what.join("; ")}`);
    return plan.what;
  }

  #shared(text) {
    const shared = parseShared(String(text ?? ""));
    if (!shared) throw new Error("That isn't a Foxhole settings link: copy all of it again.");
    return shared;
  }

  /** What this device is, in the core's words. */
  #deviceKind() {
    return this.#android?.tv ? "TV" : this.#android ? "phone" : "computer";
  }

  /** This device's name, as other devices are shown it (a TV signed in from here, the Share page). */
  #deviceName() {
    return this.#android?.name || hostname().replace(/\.local$/, "");
  }

  /** The TV's screen (or a phone's, waiting for a relay): its code and QR code (drawn once each), or why it can't wait. */
  #tvView() {
    if (!this.#tvHandle) return this.#tvError ? { error: this.#tvError, want: this.#tvWant } : null;
    const w = this.#tvHandle.waiting();
    if (w.link && this.#tvQr?.link !== w.link) this.#tvQr = { link: w.link, qr: qrSvgPath(w.link) };
    return { code: w.code, host: w.host, qr: w.link ? this.#tvQr.qr : null, want: this.#tvWant, fw: this.#tvFw };
  }

  /**
   * The window's "Show the name" (the user was told why first): the system asked to show Foxhole the Wi-Fi's name
   * (Android's own question; Windows' Settings page). "allowed", "denied", "settings" (for the window to open), or on
   * Android "opened" (Settings is on screen) and "approximate" (the name needs Precise location).
   */
  async showWifiName() {
    const how = this.#android ? await this.#android.wifiAccess() : "settings"; // Windows has no question per desktop app
    this.#refreshNet();
    return how;
  }

  /** "Sign in a TV or phone": the devices waiting on this one's network (TVs, phones, computers), and what each waits for. */
  async tvFind() {
    this.#tvsFound = await findTvs();
    return this.#tvsFound.map(({ host, name, want }) => ({ host, name, want }));
  }

  /**
   * Sends a TV (or a phone or computer waiting as one) a sign-in of the account `id` (a VPN-only one of its own: auth.ts refreshToken), with this device's
   * relay unless `withRelay` is false, to the TV in its QR code's `link`, or to the one found waiting with the `code`
   * typed. A TV or phone waiting for a relay alone (or `relayOnly`: Settings → VPN relay's) gets just the relay.
   * Resolves with the TV's name and what it got.
   */
  async tvSend({ code, link } = {}, id = this.#accounts.current, { relayOnly = false, withRelay = true } = {}) {
    let tvs;
    if (link) {
      const tv = parseTvLink(link);
      if (!tv) throw new Error("That QR code isn't one of Foxhole's.");
      const there = await askTv(tv);
      if (!there) throw new Error(`Can't reach the other device at ${tv.host}: is this ${this.#deviceKind()} on its Wi-Fi?`);
      if (there.pub !== tv.pub) throw new Error("That QR code is an old one: the other device shows a new one now.");
      tvs = [{ ...tv, name: there.name, want: there.want }];
    } else {
      // those found asked again, for their keys as they are now: the code typed is the one the other screen shows now,
      // and the key from before it (a new code after 5 wrong ones, or that screen opened again since the dialog found
      // it) would turn it away as a wrong one; none still waiting, they're looked for again
      tvs = this.#tvsFound = await askAgain(this.#tvsFound);
      if (!tvs.length) {
        await this.tvFind();
        tvs = this.#tvsFound;
      }
      if (!tvs.length) throw new Error("Nothing is waiting on this network. Is the other device on the same Wi-Fi, showing its code?");
    }
    // the settings' own relay
    const relay = this.#settings.relay ?? null;
    // the sign-in, made only when a TV takes one: a VPN-only refresh token of its own, and its first token (auth.ts)
    let account = null;
    const signIn = async () => {
      if (account) return account;
      if (!id) throw new Error("Sign in to a Mozilla account on this device first: Foxhole sends the other one a sign-in of it.");
      const auth = authFor(this.#accounts, id);
      if (typeof auth?.deviceSignIn !== "function") throw new Error("This account's sign-in came from another device: sign in to it here first, or send another account.");
      const a = this.#accounts;
      const email = id === FIREFOX ? (findAccount()?.email ?? this.#firefoxEmail) : a.own.find((x) => x.uid === id)?.email;
      const uid = id === FIREFOX ? findAccount()?.uid : id;
      if (!uid || !email) throw new Error("Couldn't read this account's details: try another one.");
      const { refreshToken, access } = await auth.deviceSignIn(AbortSignal.timeout(15_000));
      return (account = { uid, email, refreshToken, ...(access && { access }) });
    };
    const from = this.#deviceName();
    let lastErr;
    for (const tv of tvs)
      try {
        const alone = relayOnly || tv.want === "relay";
        if (alone && !relay)
          throw new Error(this.#android
            ? this.#android.tv
              ? "This TV has no VPN relay to send. Make one on a computer (Foxhole there: Settings → VPN relay → Set up step by step), and send it from there."
              : "This phone has no VPN relay to send. Make one on a computer (Foxhole there: Settings → VPN relay → Set up step by step), and send it from there."
            : "This computer has no VPN relay to send: set one up first (Settings → VPN relay → Set up step by step).");
        const what = alone ? { relay } : { account: await signIn(), ...(withRelay && relay && { relay }) };
        const took = await sendToTv(tv, { code }, what, from);
        if (what.account && !took.account) void destroyToken(what.account.refreshToken); // it came to wait for a relay alone meanwhile
        this.#say("ok", took.account ? `${tv.name} is signed in with ${what.account.email}${took.relay ? ", with your VPN relay" : ""}` : `${tv.name} has your VPN relay now`);
        return { name: tv.name, ...took };
      } catch (err) {
        lastErr = err;
      }
    if (account) void destroyToken(account.refreshToken); // no TV took it
    throw lastErr;
  }

  /** Another account: "mozilla", Foxhole's own sign-in (it comes back by signedIn()); "firefox", Firefox's sign-in. */
  addAccount(how) {
    if (how === "mozilla") return void this.#openSignIn?.();
    if (how !== "firefox" || this.#android) return;
    const twin = this.#accounts.own.find((x) => sameEmail(x.email, findAccount()?.email));
    if (twin) return this.#alert(`You're already signed in with ${twin.email}, so it isn't added again.`);
    this.#saveAccounts(withFirefox(this.#accounts));
    void this.#resignIn();
  }

  /** Foxhole's own sign-in's session (the desktop's window, the phone's page): added, and in use. */
  signedIn({ email, sessionToken, uid } = {}) {
    if (typeof uid !== "string" || !uid || typeof sessionToken !== "string" || !/^[0-9a-f]{64}$/.test(sessionToken)) return log("sign-in: no session in the answer");
    email = typeof email === "string" ? email : "";
    // already on the list (and its sign-in hasn't ended: then this one renews it): said so, not added twice
    const twin = this.#accounts.own.find((x) => x.uid === uid || sameEmail(x.email, email));
    if (twin?.sessionToken === sessionToken) return; // the same sign-in handed over again (a phone's page keeps its last one, to continue with)
    const ended = (id) => (this.#auth.stage === "expired" && this.#auth.id === id) || this.#others.get(id)?.error === "signed out";
    if ((twin && !ended(twin.uid)) || (!twin && this.#accounts.firefox && sameEmail(email, findAccount()?.email))) {
      void signOut({ sessionToken }); // the new session isn't kept
      return this.#alert(`You're already signed in with ${email || twin?.email}${twin ? "" : " (Firefox's sign-in)"}, so it isn't added again.`);
    }
    this.#saveAccounts(withOwn(this.#accounts, { uid, email, sessionToken }));
    this.#others.delete(uid);
    this.#alert(`You're signed in with ${email || "your account"}, and it's the account in use now.`, "Signed in");
    void this.#resignIn();
  }

  /** Uses another account on the list, from now on (the next start too); connected, it disconnects first. */
  async useAccount(id) {
    if (id === this.#accounts.current || !this.#ids().includes(id)) return;
    if (this.#busy) return this.#say("warn", "wait for it to connect (or disconnect), then switch");
    await this.disconnect();
    this.#saveAccounts({ ...this.#accounts, current: id });
    this.#quotaTried.clear();
    this.#switchTo = id;
    void this.#resignIn();
  }

  /**
   * Signs an account out of Foxhole (Firefox's: Foxhole stops reading it; Firefox stays signed in), and says so. The one
   * in use is disconnected first, as a switch of accounts is (the terminal's too), so nothing goes on through it: the
   * last one gone, the sign-in screen covers the power button, and the tray's Disconnect waits for a sign-in.
   */
  async removeAccount(id) {
    if (!this.#ids().includes(id)) return;
    if (id === this.#accounts.current) {
      if (this.#busy) return this.#say("warn", "wait for it to connect (or disconnect), then sign out");
      await this.disconnect();
      if (!this.#ids().includes(id)) return; // signed out of meanwhile
    }
    const own = this.#accounts.own.find((x) => x.uid === id);
    if (own) void signOut(own);
    const was = this.#accounts.current;
    this.#saveAccounts(without(this.#accounts, id));
    this.#others.delete(id);
    if (id === FIREFOX) forgetToken(); // the token got from it
    this.#alert(
      own
        ? `You're signed out of ${own.email || "your account"}, and Foxhole has forgotten it. You can sign in again any time.`
        : "Foxhole doesn't use Firefox's sign-in anymore. Firefox itself stays signed in, and you can add it again any time.",
      "Signed out",
      "signedOut",
    );
    if (id === was) void this.#resignIn();
  }

  /** The data left of the accounts not in use (the one in use's comes with its passes), and their pictures: when Settings opens. */
  refreshAccounts() {
    this.#avatarInUse();
    for (const id of this.#ids()) {
      if (id === this.#accounts.current) continue;
      if (id === FIREFOX) this.#firefoxEmail = findAccount()?.email ?? this.#firefoxEmail; // on the list: reading it was allowed
      const auth = authFor(this.#accounts, id);
      if (!auth) {
        this.#others.set(id, { usage: null, error: "signed out" });
        continue;
      }
      const email = id === FIREFOX ? this.#firefoxEmail : this.#accounts.own.find((x) => x.uid === id)?.email;
      void auth
        .getAccessToken(AbortSignal.timeout(15_000))
        .then((token) => (this.#loadAvatar(email, async () => token), fetchUsage(token, AbortSignal.timeout(15_000))))
        .then(
          (usage) => this.#others.set(id, { usage, error: null }),
          (err) => this.#others.set(id, { usage: this.#others.get(id)?.usage ?? null, error: err.errno === 110 ? "signed out" : "couldn't check" }),
        )
        .then(() => this.#changed());
    }
    if (process.platform !== "darwin" && !this.#android) this.#firefoxEmail = peekFirefox() ?? this.#firefoxEmail; // asks nothing there
    this.#changed();
  }

  /** "Try again" after Mozilla couldn't be reached. */
  retrySignIn() {
    void this.#resignIn();
  }

  /** Puts the low-data warning away for this account until its data renews. */
  dismissLow() {
    const id = this.#accounts.current;
    const u = this.#conn?.usage;
    if (!id || !u) return;
    this.#saveAccounts({ ...this.#accounts, lowSeen: { ...this.#accounts.lowSeen, [id]: u.reset?.toISOString() ?? "" } });
    this.#changed();
  }

  #ids() {
    const a = this.#accounts;
    return [...(a.firefox ? [FIREFOX] : []), ...a.own.map((x) => x.uid)];
  }

  /** The list, as the window shows it: each one's email and data left. */
  #accountList() {
    const a = this.#accounts;
    return this.#ids().map((id) => {
      const current = id === a.current;
      const usage = current ? this.#conn?.usage : this.#others.get(id)?.usage;
      return {
        id, current, firefox: id === FIREFOX,
        send: id === FIREFOX || !!a.own.find((x) => x.uid === id)?.sessionToken, // can sign in a TV (tvSend)
        email: id === FIREFOX ? this.#firefoxEmail : a.own.find((x) => x.uid === id).email,
        usage: usageView(usage),
        error: current ? null : (this.#others.get(id)?.error ?? null),
      };
    });
  }

  /**
   * The account in use's picture, till Mozilla's answered: once it's signed in with, and every 3 minutes (where Mozilla's
   * blocked, the first look often goes before Firefox VPN is connected, which is the way through).
   */
  #avatarInUse() {
    const auth = this.#tokenSource;
    if (this.#auth.stage === "ready" && auth) this.#loadAvatar(this.#email, () => auth.getAccessToken(AbortSignal.timeout(15_000)));
  }

  /** An account's picture, looked up once with a token from `token()`: again only where Mozilla didn't answer. */
  #loadAvatar(email, token) {
    const key = email?.toLowerCase();
    if (!key || this.#avatars.has(key)) return;
    this.#avatars.set(key, null); // one look at a time
    token()
      .then((t) => fetchAvatar(t, AbortSignal.timeout(30_000)))
      .then((url) => url && (this.#avatars.set(key, url), this.#changed()), () => this.#avatars.delete(key));
  }

  /** The accounts' pictures known so far: { email: data: URL }. Apart from the state, which goes to the window every second. */
  avatars() {
    return Object.fromEntries([...this.#avatars].filter(([, url]) => url));
  }

  /** The account in use has less than LOW_DATA left (and the warning wasn't put away this month): offer another. */
  #low() {
    const u = this.#conn?.usage;
    const id = this.#accounts.current;
    if (this.#auth.stage !== "ready" || !u || u.unlimited || u.remaining >= LOW_DATA) return null;
    if (this.#accounts.lowSeen[id] === (u.reset?.toISOString() ?? "")) return null;
    return { email: this.#email, left: gb(u.remaining) };
  }

  /**
   * The Locations are on screen (the window shown, their sheet opened): which of their servers answer here, looked at
   * again if the last look is older than 10 minutes (servercheck.ts STALE_MS); `force` (their head's button): at once.
   */
  checkServers(force) {
    void this.#servers.look(this.#countries, force === true);
  }

  /**
   * How the Locations are listed (servercheck.ts LocSort): "speed", the default, the quickest here first (their servers
   * looked at now, unless that's been done in the last 10 minutes); "free" (Firefox's way, free ones first); or "name".
   */
  async setSort(by) {
    if (by !== "free" && by !== "name" && by !== "speed") return;
    await this.#changeSetting({ sort: by === "speed" ? undefined : by }); // the default: no key
    if (by === "speed") this.checkServers();
  }

  /** The locations, loaded again (one load at a time: the window's Try again, the internet back, a connect that needs them). */
  reloadList() {
    return (this.#listing ??= this.#loadList().finally(() => (this.#listing = null)));
  }

  async #loadList() {
    this.#listError = null;
    this.#changed();
    try {
      this.#countries = order(await fetchServerList());
      // none picked yet (or one that's gone from the list): "Fastest here", which goes where it works
      if (!this.#rows().some((c) => c.code === this.#selected)) this.#selected = this.#countries.length ? FASTEST_CODE : null;
      void this.#servers.look(this.#countries); // which answer here, for the Locations to say
    } catch (err) {
      this.#saysBlocked(err); // with no relay set: the window offers one
      this.#listError = `server list failed: ${err.message}`;
    }
    this.#changed();
  }

  /** Re-reads the network and the public IP: the VPN exit's when connected, else the real one. */
  #refreshNet() {
    const seq = ++this.#netSeq;
    if (this.#settings.smartDns) void this.#followSmartDns(); // to the network's new address
    const country = this.#global ? this.#globalCountry : this.#active;
    // Proxy mode: ask through the proxy. Global mode tunnels the direct check already (not on Android: the app's own
    // connections stay out of its VPN, or the proxy's would loop through it)
    const proxy = this.#global && !this.#android ? undefined : this.via();
    this.#ip = undefined;
    this.#changed();
    void this.#network().then((n) => {
      if (seq !== this.#netSeq) return;
      const joined = this.#net !== undefined && n !== this.#net; // not the first look, at the start
      this.#net = n;
      this.#changed();
      if (joined) this.#joined(n);
    });
    // relay mode: HTTP, as HTTPS in global mode would meet foxhole's own certificate, which Node doesn't trust
    void publicIp(proxy, 3, country === RELAY_ROW).then((ip) => {
      if (seq !== this.#netSeq) return;
      this.#ip = ip;
      this.#changed();
    });
  }

  /** The proxy into the VPN, once connected: for downloads (GitHub can be slow or blocked where the user is). */
  via() {
    return this.#proxy && this.#active ? { host: dialHost(this.#host), port: this.#proxy.port, ...(this.#internal() && { login: INTERNAL_LOGIN }) } : undefined;
  }

  /** Raman Fox: the phone's proxy is whole-system mode's alone (INTERNAL_LOGIN): not shared with other devices, nor opened to other apps. */
  #internal() {
    return !!this.#android && !this.#settings.share && !this.#settings.appsProxy;
  }

  /**
   * The same for the window's own frames (a post's video: videoframes.js), at the proxy's port for them, where YouTube
   * comes as it is though Shield's YouTube switch is on (proxy.ts startProxy's `own`). None while the VPN's off, or
   * where the proxy has no such port.
   */
  frameVia() {
    return this.#proxy?.own && this.#active ? { host: "127.0.0.1", port: this.#proxy.own } : undefined;
  }

  /**
   * The ways an update comes (updater.js, ways.ts updateWays): through Firefox VPN while it's on; else directly, then
   * Firefox VPN opened for it (signed in), then the relay. Relay mode isn't Firefox VPN: its proxy opens HTTPS with
   * foxhole's own certificate, which Node doesn't trust, so there the relay is called itself, last.
   */
  updateWays() {
    const relay = this.#relay();
    return updateWays({
      vpn: this.#active && this.#active !== RELAY_ROW ? this.via() : null,
      conn: this.#auth.stage === "ready" ? this.#conn : null,
      relay: this.#relayOn() ? this.#conn : relay && { relay, server: null },
    });
  }

  /** Re-reads the data used, quietly: a failed check keeps what's shown. */
  #refreshUsage() {
    this.#conn?.refreshUsage().then(
      () => {
        const u = this.#conn?.usage;
        if (u && (u.unlimited || u.remaining > 0)) this.#quotaTried.clear();
        if (this.#active && !this.#relayOn() && u && !u.unlimited && u.remaining <= 0) {
          void this.#switchAccountForQuota(this.#viaFastest ? FASTEST_CODE : this.#active.code);
        }
        this.#changed();
      },
      (err) => !this.#blockedTold && this.#saysBlocked(err) && this.#changed(),
    );
  }

  /**
   * Connects to `code`. `how.again`: how this connect is asked for once more (pick(), the phone's): with it, a connect
   * while off looks at the network first, and with no internet waits for it (the window says so), then connects by
   * `again`; `how.quiet`: the window isn't brought up meanwhile (a start at login). Busy all along, but stopped by
   * cancelConnect (the orb's Cancel, Disconnect), and by itself after connectLimit, whatever it's waiting for.
   */
  async connect(code = this.#selected, how = null) {
    if (this.#busy || this.#connectRun || !this.#conn) return;
    const stop = new AbortController();
    const limit = setTimeout(() => stop.abort(timeUp()), this.#connectLimit);
    let over = () => {};
    this.#connectRun = new Promise((r) => (over = r));
    this.#connectStop = stop;
    this.#busy = true;
    this.#connecting = code ?? this.#selected ?? null;
    let relay = null;
    try {
      relay = await this.#connect(code, how, stop.signal);
    } finally {
      clearTimeout(limit);
      this.#busy = false;
      this.#connecting = null;
      this.#connectStop = this.#connectRun = null;
      this.#refreshNet();
      this.#changed();
      over();
    }
    // Settings saved another relay while this ran (its fields save as they're typed): relay mode follows it now
    if (relay && JSON.stringify(this.#relay()) !== JSON.stringify(relay)) this.#followRelay();
  }

  /** connect()'s steps, till `signal` stops them: the relay connected through, if it was one, else null. */
  async #connect(code, how, signal) {
    const again = typeof how?.again === "function" ? how.again : null;
    const quiet = how?.quiet === true;
    const looked = !!again && !this.#skipLook && !this.#active;
    this.#skipLook = false;
    const since = Date.now();
    const took = () => `${((Date.now() - since) / 1000).toFixed(1)} s`;
    const stopped = () => {
      if (signal.aborted) throw signal.reason;
    };
    let step = "looking at the internet"; // what it's waiting for: the log says, should it be stopped or fail there
    let country = null;
    let relay = null;
    let fastest = false; // "Fastest here": `country` is its pick
    let smart = null;
    try {
      if (looked && !(await this.#online(code, again, quiet, signal))) return null;
      step = "getting the locations";
      if (this.#listError && !this.#rows().some((c) => c.code === code)) await unlessStopped(signal, this.reloadList()); // the start found no internet: the locations come now
      country = this.#rows().find((c) => c.code === (code ?? this.#selected));
      if (!country || !this.#conn) return null;
      relay = country === RELAY_ROW ? this.#relay() : null;
      fastest = country === FASTEST_ROW;
      this.#connecting = this.#selected = country.code;
      if (this.#settings.antiDpiMode === "smart") {
        // Explore at most once on a fresh connection; mid-session switches exploit the best known arm
        smart = beginSmartConnect({ fresh: !this.#active });
        setPreferredFront(smart.arm.frontHost);
        log(`smart-ai: picked ${smart.arm.id}${smart.explored ? ` (exploring; fallback ${smart.bestArm.id})` : " (best known)"}`);
      } else {
        clearSmartDecision();
        setPreferredFront(null);
      }
      const effectiveOrder = this.#settings.failoverOrder ?? smart?.arm.routeOrder ?? "direct-relay-fronting";
      if (fastest && effectiveOrder === "relay-fronting-direct" && this.#relay() && !this.#android?.tv) {
        const candidate = this.#relay();
        step = "checking your relay";
        this.#say("info", "connecting through your relay…");
        const relayOk = await unlessStopped(signal, relayCheck({ relay: candidate, server: null }).then(() => true, () => false));
        if (relayOk) {
          country = RELAY_ROW;
          relay = candidate;
          fastest = false;
          this.#connecting = RELAY_CODE;
        } else if (this.#settings.autoFailover === false) {
          throw new Error("relay didn't answer");
        } else {
          log("failover: relay didn't answer; falling back to direct Firefox VPN");
        }
      }
      if (fastest) {
        // the quickest that answers here, as last heard; none heard yet, the first a look hears
        step = "finding the quickest location here";
        this.#say("info", "finding the quickest location here…");
        country = await unlessStopped(signal, this.#servers.quickest(this.#countries, [], signal));
        if (!country) throw new VpnCheckError("none of Firefox VPN's locations answer on this network", false);
        this.#connecting = country.code;
      }
      this.#say("info", relay ? "connecting through your relay…" : `connecting to ${label(country)}…`);
      log(`connect: ${relay ? "through your relay" : `to ${country.code}${fastest ? ", the quickest here" : ""}`}${this.#active ? ` (from ${this.#active.code})` : ""}…`);
      // between Firefox VPN and the relay: connections open now would go on the old way, so the proxy drops them
      const switching = !!this.#active && !!relay !== !!this.#conn.relay;
      // Global on: the new server's IP is pinned first, or the proxy's dial to it would loop through the tunnel. Once
      // it's looked at, a stop meanwhile leaves the one in use as it was.
      const session = this.#global;
      if (relay) {
        step = "checking your relay";
        await unlessStopped(signal, relayCheck({ relay, server: null })); // it answers, before anything moves to it
        await unlessStopped(signal, this.#conn.selectRelay(relay, async (s) => (await session?.addServer(s), stopped())));
      } else {
        step = "getting a VPN pass from Mozilla";
        const gen = this.#gen;
        await unlessStopped(signal, this.#conn.currentPass()); // warm the pass; surfaces auth/quota errors now, while the relay (if on) still works
        // Mozilla gave one: the VPN's turned on for this account, whatever the last look said (turned on in Firefox
        // since). The window's back to its colors as it connects, where it stayed red, connected too, till the next look
        if (this.#entitled !== true && gen === this.#gen) this.#setEntitled(true, false);
        // the internet through the server picked, before anything moves to it: a pass is no proof (a network that blocks
        // the VPN's servers), and the window would say connected with nothing getting through. Failing, the one in use stays.
        const conn = this.#conn;
        for (const tried = []; ; ) {
          try {
            await unlessStopped(
              signal,
              conn.selectServer(
                country.locked ? country : country.available ? country : null,
                async (s) => {
                  if (!signal.aborted) step = `checking the internet through ${s.hostname}`;
                  await session?.addServer(s);
                  // what it found, the Locations say too: blocked here, or not
                  await checkVpn(conn, s).then(
                    () => this.#servers.heard(s, true),
                    (err) => {
                      if (err instanceof VpnCheckError) this.#servers.heard(s, err.answered);
                      throw err;
                    },
                  );
                  stopped();
                },
                (s) => this.#servers.answers(s), // of its servers, one that answers here
              ),
            );
            break;
          } catch (err) {
            // "Fastest here"'s pick blocked here after all (the network changed its mind since the look): the next quickest
            if (!fastest || !(err instanceof VpnCheckError) || err.answered || tried.push(country) >= FASTEST_TRIES) throw err;
            const next = await unlessStopped(signal, this.#servers.quickest(this.#countries, tried, signal));
            if (!next) throw err;
            log(`connect: ${country.code} is blocked here; to ${next.code}, the next quickest…`);
            country = next;
            this.#connecting = country.code;
            this.#say("info", `connecting to ${label(country)}…`);
          }
        }
      }
      step = "starting the proxy";
      if (!this.#proxy) this.#proxy = await this.#startProxy();
      else if (switching) this.#proxy.reset();
      stopped();
      this.#active = country;
      this.#viaFastest = fastest;
      if (this.#global) this.#globalCountry = country;
      saveLastCountry(fastest ? FASTEST_CODE : country.code);
      this.#offline = this.#again = null; // a wait for the internet, made by another way meanwhile (the tray's)
      this.#followNet();
      log(`connect: connected in ${took()}`);
      this.#say("ok", relay ? "connected through your relay" : "connected");
      if (smart && relay) {
        recordSmartArmOutcome(smart.arm.id, { ok: true, handshakeMs: Math.max(1, Date.now() - since) });
      }
      if (!relay && this.#conn?.server) {
        recordDirectBlocked(false);
        warmUp(this.#conn.server); // pre-warm fragmented TLS tunnels for instant first requests
      }
      this.#startLiveStats();
      this.#schedulePostConnectCheck();
      setTimeout(() => { if (this.#active && !this.#busy) void this.pingNow(); }, 2200).unref?.();
      void refreshBlocker(); // a list that didn't come directly comes through the VPN now
      if (relay) void this.#askTrust();
      else this.#refreshUsage();
    } catch (thrown) {
      if (signal.aborted && !signal.reason?.limit) {
        // the orb's Cancel, or Disconnect: a connection there was before (a switch's) carries on
        log(`connect: cancelled after ${took()}, while ${step}`);
        this.#say("info", "cancelled");
      } else {
        if (smart) {
          const msg = thrown instanceof Error ? thrown.message : String(thrown ?? "");
          recordSmartArmOutcome(smart.arm.id, {
            ok: false,
            handshakeMs: Math.max(1, Date.now() - since),
            rstDetected: /ECONNRESET|ERR_SSL|reset|hang up/i.test(msg),
          });
        }
        log(`connect: failed after ${took()}, while ${step}`);
        const err = signal.aborted ? new Error(`no answer within ${this.#connectLimit / 1000} s, while ${step}`) : thrown;
        const target = fastest ? FASTEST_CODE : (country?.code ?? code ?? this.#selected);
        if (err.code === "EADDRINUSE") this.#say("error", `port ${this.#port} is in use by another app (a VPN or proxy?) — quit it, or pick another port in Settings`);
        else if (relay) this.#say("error", err.message);
        else if ((err instanceof GuardianError && err.status === 401) || (err instanceof FxaError && err.errno !== 110)) {
          // Mozilla refused the VPN's token (a new one too: Connection asks again), or wouldn't give one. What a restart
          // did, which this said to do: a new one, the window showing it being got (and trying again while Mozilla won't
          // give one), then this connect again by itself. Once: refused again, it's said.
          if (this.#tokenRetry) this.#say("error", `Mozilla refused the VPN's token: ${err.message} — try again in a few minutes`);
          else {
            this.#tokenSource?.forget?.();
            forgetToken(); // a saved one (Firefox's Browser Console)
            this.#afterToken = again ?? (() => this.connect(target));
            this.#say("info", "getting a new token from Mozilla…");
            void this.#resignIn();
          }
        } else if (err instanceof GuardianError && err.status === 403) {
          this.#setEntitled(false, true);
          this.#say("error", "this account hasn't turned on Firefox's VPN yet");
        } else if (this.#quotaExceeded(err) && this.#canSwitchAccountForQuota()) {
          void this.#switchAccountForQuota(target);
        } else {
          const blocked = this.#saysBlocked(err);
          // fetch's own message is just "fetch failed"; the network reason is in its cause
          const cause = err.cause;
          // its server blocked here: the toast's button goes to the quickest location that answers, else to the relay
          const here = err instanceof VpnCheckError && !err.answered;
          const on = this.#active && this.#active !== RELAY_ROW ? this.#active : null; // a server that answers here, in use
          const works = here ? this.#servers.best(this.#countries, country, on) : null; // not the one it's on already
          const hint = !works && this.#rows()[0] === RELAY_ROW ? " · or pick Relay, first in Locations" : "";
          // short, so it's not cut off (the toast's two lines): why, in the log (checkVpn). Said blocked once another
          // location's known to answer here (it isn't the network), the one in use too
          const named = here && (works || on) && country && country !== RELAY_ROW && country !== FASTEST_ROW && (country.locked || country.available);
          const go = works && { kind: "connect", code: works.code, ...(named && { from: country.code }) };
          if (here && !works && this.#noneAnswer()) {
            recordDirectBlocked(true);
            // Automatic transparent failover to Relay + Domain Fronting when enabled and a relay is already configured
            if (this.#settings.autoFailover !== false && (this.#settings.outboundMode ?? "mozilla") === "mozilla" && this.#relay() && !this.#android?.tv) {
              if (this.#settings.failoverOrder === "direct-fronting-relay") rotateFront();
              log("failover: all Firefox VPN locations blocked here; automatically switching to Relay + Fronting");
              this.#say("warn", "Firefox VPN is blocked on this network · switching to Relay + Fronting…");
              setTimeout(() => void this.connect(RELAY_CODE), 0);
            } else {
              this.#say("error", "connect failed: Firefox VPN is blocked on this network", this.#relayAct());
            }
          } else if (named) this.#say("error", `connect failed: ${label(country)} is blocked on this network`, go || null);
          else this.#say("error", `connect failed: ${err.message}${cause ? ` (${cause.code ?? cause.message})` : ""}${hint}`, go || null);
          const id = this.#message.id;
          // why, when it's the network (nothing said since): a connect that looked first waits for it, as one found offline does
          if (!blocked)
            void netState().then((said) => {
              if (!said || this.#message?.id !== id) return;
              if (looked && !this.#active && !this.#busy && !this.#offline) return this.#wait(target, said === NET_CUT ? "cut" : "offline", again, quiet);
              this.#say("error", said);
            });
        }
      }
      if (this.#proxy && !this.#active) {
        await this.#proxy.close();
        this.#proxy = null;
      }
    }
    return relay;
  }

  /**
   * The orb's Cancel while connecting, and Disconnect's first step: the connect under way stops at once (connect), a
   * connection there was before (a switch's) carrying on. Resolves once it has stopped.
   */
  async cancelConnect() {
    const run = this.#connectRun;
    if (!run) return;
    this.#connectStop?.abort(new Error("cancelled"));
    await run;
  }

  /** Counts err when it says vpn.mozilla.org is blocked here, or refuses the country (with no relay set), for the window to say so; whether it did. */
  #saysBlocked(err) {
    if (!(err instanceof GuardianBlocked)) return false;
    this.#blockedRegion = err.region;
    this.#blockedHost = err.host;
    this.#blocked++;
    this.#blockedTold = true;
    return true;
  }

  async disconnect() {
    this.#cancelPostConnectCheck();
    await this.cancelConnect(); // a connect under way stops first, then off from what was there before
    if (this.#busy) return;
    this.#netPaused = null;
    this.cancelOffline(); // a connect waiting for the internet doesn't
    if (this.#global) await this.#disableGlobal();
    if (!this.#proxy) return;
    await this.#proxy.close();
    this.#proxy = null;
    this.#proxyStale = false;
    this.#active = null;
    this.#lost = null;
    this.#followNet();
    this.#say("info", "disconnected");
    this.#refreshUsage();
    this.#refreshNet();
  }

  /** The power button: on to the selected country, or off; while connecting, its Cancel. */
  power() {
    if (this.#connectRun) return this.cancelConnect();
    return this.#active ? this.disconnect() : this.pick();
  }

  /** A location picked or the power button (the desktop's: a phone has its own, mobile/node/main.mjs): while off, connects in the mode last picked. */
  async pick(code) {
    this.#netPaused = null; // the user's choice from now on
    const off = !this.#active;
    await this.connect(code, { again: () => this.pick(code) }); // with no internet, once it's back
    if (!off || !this.#active || this.#settings.proxyOnly || this.#global) return;
    // relay mode's certificate first: its question and the password's would come up together
    if (this.#conn?.relay && !(await this.#caTrusted())) return;
    await this.toggleGlobal();
  }

  /** The desktop's Proxy only / Whole system: while off, only remembered for the next connect; while on, switches too. */
  async setMode() {
    if (this.#busy) return;
    const whole = !(this.#active ? this.#global : !this.#settings.proxyOnly);
    const { proxyOnly: _, ...rest } = this.#settings;
    this.#settings = whole ? rest : { ...rest, proxyOnly: true };
    saveSettings(this.#settings);
    this.#changed();
    if (this.#active && whole !== !!this.#global) await this.toggleGlobal();
  }

  /** At a start at login: whether whole-system mode can come on with nothing to ask. */
  async wholeWithoutAsking() {
    if (this.#settings.proxyOnly) return false;
    return (process.platform === "win32" && helperInstalled()) || (await helperReady()) || (await isPrivileged());
  }

  /** Whole-system routing on or off (asks for the administrator password). */
  async toggleGlobal() {
    if (this.#busy) return;
    if (this.#global) return this.#disableGlobal();
    // another VPN taking all the traffic (Windscribe's routes, say): said now, not after a password (start() refuses it)
    const other = this.#android ? null : await otherVpn();
    if (other) return this.#say("error", `global failed: ${other.message}`);
    // Global needs a live proxy + chosen server; connect first if needed.
    if (!this.#proxy || !this.#active) {
      await this.connect();
      if (!this.#active) return; // connect failed; message already set
    }
    // Already root: nothing to ask. Windows has no sudo either: its own admin prompt (UAC) comes up
    // as whole-system mode starts, unless Foxhole runs as Administrator.
    if (this.#android || process.platform === "win32" || (await isPrivileged())) return this.#enableGlobal(null);
    if (await helperReady()) return this.#enableGlobal(""); // the network helper needs no password (helper.ts)
    return this.#sudoFor("global", "confirm with Touch ID to go global…", (password) => this.#enableGlobal(password));
  }

  /** The administrator's say-so: Touch ID where sudo takes it, then `go`; otherwise the password popup (submitPassword). */
  async #sudoFor(what, touchText, go) {
    let note = null;
    if (sudoUsesTouchId()) {
      // sudo takes the fingerprint here, so a typed password would go unused
      this.#busy = true;
      this.#say("warn", touchText);
      const ok = await touchIdSudo();
      this.#busy = false;
      if (ok) return go("");
      this.#message = null;
      note = "No Touch ID: type your password instead."; // cancelled, or no sensor (lid closed)
    }
    this.#pw = { error: note, checking: false, for: what };
    this.#changed();
  }

  /** tun2socks's path: a download goes through the VPN, its progress in the status line. */
  async #tun2socks() {
    return (this.#tun2socksPath ??= await ensureTun2socks({ proxy: this.via(), say: (msg) => this.#say("info", msg) }));
  }

  cancelPassword() {
    if (this.#pw?.checking) return;
    this.#pw = null;
    this.#say("info", "cancelled");
  }

  /** Checks the password with the popup still open: a wrong one shows an error there and can be retyped. */
  async submitPassword(password) {
    if (!this.#pw || this.#pw.checking || typeof password !== "string") return;
    const what = this.#pw.for;
    this.#pw = { error: null, checking: true, for: what };
    this.#changed();
    if (!(await validateSudo(password))) {
      this.#pw = { error: "Incorrect password, try again.", checking: false, for: what };
      return this.#changed();
    }
    this.#pw = null;
    if (what === "global") void this.#enableGlobal(password);
    else if (what === "router") void this.#allowRouter(password);
    else void this.#trust(what === "trust", sudoPriv(password));
  }

  /** password: for sudo; null when none is asked for here (root, or Windows). */
  async #enableGlobal(password) {
    const server = this.#conn.server;
    if (!server || !this.#proxy) return;
    this.#busy = true;
    let session = null;
    // why the connection goes too: nothing gets through the VPN (or the relay) either, or on Android, which has no Proxy
    // only (mobile/node/main.mjs), whole-system mode didn't come up
    let drop = null;
    try {
      if (this.#android) {
        this.#say("info", "going global… if Android asks, allow Foxhole's VPN");
        session = this.#android.globalSession({ server, proxyHost: this.#host, proxyPort: this.#proxy.port, proxyLogin: INTERNAL_LOGIN });
      } else {
        this.#say("info", "preparing tun2socks…");
        const tun2socks = () => this.#tun2socks();
        if (process.platform === "win32") this.#say("info", "going global… if Windows asks, allow PowerShell (Foxhole's network helper)");
        const helper = await helperFor(password, tun2socks);
        if (!helper) await tun2socks();
        this.#say("info", process.platform === "win32" ? "going global… if Windows asks, allow PowerShell (Foxhole's network helper)" : "going global…");
        session = new GlobalSession({
          priv: helper?.priv ?? (password === null ? await adminPriv(true) : sudoPriv(password)),
          server,
          proxyHost: this.#host,
          proxyPort: this.#proxy.port,
          tun2socksPath: helper?.tun2socksPath ?? this.#tun2socksPath,
          force: false,
        });
      }
      session.onExit((code) => {
        // tun2socks died: tear down the routes so the system keeps working.
        this.#global = null;
        this.#globalCountry = null;
        this.#globalDown = false;
        const stopped = `${this.#android ? "Android's VPN" : "tun2socks"} stopped (${code})`;
        this.#say("error", `${stopped} — restoring networking…`);
        void session?.stop().finally(async () => {
          this.#smartDnsBack();
          this.#refreshNet();
          if (!this.#android) return this.#say("error", `${stopped} — global off`);
          // Android has no Proxy only (mobile/node/main.mjs): with its VPN gone, the connection goes too
          await this.disconnect();
          this.#say("error", `${stopped} — disconnected`);
        });
      });
      session.onNetworkChange((event, detail) => {
        // no network at all: the orb says so till it's back (#lose); the internet too, once the network is (a look)
        if (event === "lost" && detail.startsWith("network down")) return void ((this.#globalDown = true), this.#lose("offline"));
        if (event === "lost") return this.#say("warn", `global: ${detail}`);
        this.#globalDown = false;
        if (this.#lost) return void this.#netWatch?.now();
        this.#say("ok", `global ON · rerouted ${detail}`);
        this.#refreshNet();
      });
      if (process.platform === "darwin") {
        this.#smartDnsYields = true; // its DNS relay is about to have port 53
        await this.#followSmartDns();
      }
      await session.start();
      this.#global = session;
      this.#globalCountry = this.#active;
      this.#say("info", "verifying…");
      const relay = this.#relayOn();
      const ip = await session.verifyExitIp(relay);
      if (ip) this.#say("ok", `global ON · exit IP ${ip}`);
      else drop = await this.#globalNoInternet(session, relay);
    } catch (err) {
      this.#say("error", `global failed: ${err.message}`);
      await session?.stop().catch(() => {});
      this.#global = null;
      this.#smartDnsBack();
      if (this.#android) drop = err; // Android's VPN refused, or not answering
    } finally {
      this.#busy = false;
      this.#refreshNet();
    }
    if (!drop) return;
    await this.disconnect(); // rather than say connected with nothing getting through
    this.#say("error", `global failed: ${drop.message} — disconnected`);
  }

  /**
   * Whole-system mode came up, but the internet didn't open through it: it doesn't stay on, or the window would say Whole
   * system with nothing getting through. Then why: the VPN (or the relay) carrying nothing either is returned, for the
   * connection to go too; carrying, it's DNS or the tun, and the proxy stays on, as it was before whole-system mode (on
   * a computer: Android has no Proxy only, so there it's returned too).
   */
  async #globalNoInternet(session, relay) {
    this.#say("info", "restoring networking…");
    this.#global = null;
    this.#globalCountry = null;
    this.#globalDown = false;
    await session.stop().catch(() => {});
    this.#smartDnsBack();
    const conn = this.#conn;
    const why = await (relay ? relayCheck({ relay: conn.relay, server: null }) : checkVpn(conn, conn.server)).then(() => null, (err) => err);
    if (!why && this.#android) return new Error(`no internet through it, though the ${relay ? "relay" : "VPN"} works (a DNS problem?)`);
    if (!why) this.#say("error", `global failed: no internet through it, though the ${relay ? "relay" : "VPN"} works (a DNS problem?) — global off, SOCKS proxy still on`);
    return why;
  }

  async #disableGlobal() {
    if (!this.#global) return;
    this.#busy = true;
    this.#leavingGlobal = true; // the switch stays on Whole system until the routes are really back
    this.#say("info", "restoring networking…");
    this.#changed();
    const session = this.#global;
    this.#global = null;
    this.#globalDown = false;
    try {
      await session.stop();
      this.#say("info", "global off (SOCKS proxy still on)");
    } finally {
      this.#smartDnsBack();
      this.#globalCountry = null;
      this.#leavingGlobal = false;
      this.#busy = false;
      this.#refreshNet();
    }
    if (this.#proxyStale) await this.#restartProxy();
  }

  /** The proxy address; one port serves both SOCKS5 and HTTP. Shared: the one other devices use. */
  #proxyAddr() {
    const host = this.#host === "0.0.0.0" ? (lanIp() ?? this.#host) : this.#host;
    return `${host}:${this.#proxy?.port ?? this.#port}`;
  }

  setShare(on) {
    const enable = on === true;
    const patch = { share: enable };
    if (enable && (!this.#settings.username || !this.#settings.password)) {
      const gen = generateProxyCredentials();
      patch.username = this.#settings.username || gen.username;
      patch.password = this.#settings.password || gen.password;
    }
    return this.#changeSetting(patch);
  }

  /** Raman Fox (phone): the proxy open to other apps on this phone, at its port (Settings); off, the default: whole-system mode's alone. */
  setAppsProxy(on) {
    const enable = on === true;
    const patch = { appsProxy: enable };
    if (enable && (!this.#settings.username || !this.#settings.password)) {
      const gen = generateProxyCredentials();
      patch.username = this.#settings.username || gen.username;
      patch.password = this.#settings.password || gen.password;
    }
    return this.#changeSetting(patch);
  }

  /** Regenerates strong random proxy credentials (never logged). */
  async regenerateProxyLogin() {
    const gen = generateProxyCredentials();
    const ok = await this.#changeSetting({ username: gen.username, password: gen.password });
    if (ok) this.#say("ok", "New proxy credentials generated");
    return ok;
  }

  /** Copies proxy username:password to clipboard (never logged). */
  copyProxyLogin() {
    const u = this.#settings.username, p = this.#settings.password;
    if (!u && !p) return false;
    this.#copy?.(`${u}:${p}`);
    this.#say("ok", "Proxy credentials copied");
    return true;
  }

  /** Settings → Anti-DPI mode: "smart" | "auto" | "standard" | "strong" | "off". */
  async setAntiDpiMode(mode) {
    if (!["smart", "auto", "standard", "strong", "off"].includes(mode)) return false;
    const ok = await this.#changeSetting({ antiDpiMode: mode === "auto" ? undefined : mode });
    if (ok) {
      if (mode !== "smart") {
        clearSmartDecision();
        setPreferredFront(null);
      }
      closeWarm();
      log(`anti-dpi: mode set to ${mode}`);
    }
    return ok;
  }

  /** Settings → Fragmentation strategy: "auto" | "tlshello" | "tlshello-sni-split" | "tlshello-ch-split" | "tlshello-stealth" | "tlshello-padded" | "tlshello-stealth-padded" | "tlshello-iran2026" | "tcp". */
  async setFragmentStrategy(strategy) {
    if (!["auto", "tlshello", "tlshello-sni-split", "tlshello-ch-split", "tlshello-stealth", "tlshello-padded", "tlshello-stealth-padded", "tlshello-iran2026", "tcp"].includes(strategy)) return false;
    const ok = await this.#changeSetting({ fragmentStrategy: strategy === "auto" ? undefined : strategy });
    if (ok) {
      closeWarm();
      log(`anti-dpi: strategy set to ${strategy}`);
    }
    return ok;
  }

  /** Settings → Anti-DPI: mimic modern browser TLS ciphers & curves against JA3/JA4 DPI fingerprinting. */
  async setBrowserTls(on) {
    const enable = on !== false;
    const ok = await this.#changeSetting({ browserTls: enable ? undefined : false });
    if (ok) {
      useBrowserTls(() => this.#settings.browserTls !== false);
      closeWarm();
      log(`anti-dpi: browser TLS fingerprint ${enable ? "on" : "off"}`);
    }
    return ok;
  }

  /** Settings → Operator profile: "auto" (null) or a known operator id (e.g. "irancell", "mci"). */
  async setOperator(opId) {
    const clean = !opId || opId === "auto" ? null : String(opId);
    const valid = new Set(["irancell", "mci", "rightel", "shatel", "tci", "mobinnet", "asiatech", "parsonline", "hiweb", "zitel", "respina", "afranet"]);
    if (clean !== null && !valid.has(clean)) return false;
    const ok = await this.#changeSetting({ operatorOverride: clean ?? undefined });
    if (ok) {
      setManualOperator(clean);
      clearSmartDecision();
      clearBootstrapCache();
      setPreferredFront(null);
      closeWarm();
      this.#servers.forget();
      void this.#servers.look(this.#countries);
      this.#changed();
      log(`operator: switched to ${clean ?? "auto"}`);
    }
    return ok;
  }

  /** Settings → Operator profile: clears learned strategy, fronting host, bandit stats, and server metrics for the active operator. */
  resetOperatorProfile() {
    resetOperatorProfile();
    resetFragmentMemory();
    clearSmartDecision();
    clearBootstrapCache();
    setPreferredFront(null);
    closeWarm();
    this.#servers.forget();
    void this.#servers.look(this.#countries);
    this.#say("ok", "Operator profile reset");
    this.#changed();
    return true;
  }

  /** Settings → Auto-failover on/off. */
  setAutoFailover(on) {
    return this.#changeSetting({ autoFailover: on === false ? false : undefined });
  }

  /** Settings → Failover route order. */
  setFailoverOrder(order) {
    if (!["direct-relay-fronting", "direct-fronting-relay", "relay-fronting-direct"].includes(order)) return false;
    return this.#changeSetting({ failoverOrder: order === "direct-relay-fronting" ? undefined : order });
  }

  /** Settings → Kill Switch on/off. */
  setKillSwitch(on) {
    return this.#changeSetting({ killSwitch: on === false ? false : undefined });
  }

  /** Settings → Auto-Reconnect on/off. */
  setAutoReconnect(on) {
    return this.#changeSetting({ autoReconnect: on === false ? false : undefined });
  }

  /** Settings → Automatic post-connect network check on/off. */
  setPostConnectCheck(on) {
    return this.#changeSetting({ postConnectCheck: on === false ? false : undefined });
  }

  /** Settings → Silent dead-tunnel watchdog on/off. */
  async setTunnelWatchdog(on) {
    const ok = await this.#changeSetting({ tunnelWatchdog: on === false ? false : undefined });
    if (ok) this.#syncWatchdog();
    return ok;
  }

  /** Settings → Automatic account switch when VPN data quota runs out. */
  setAutoAccountSwitch(on) {
    return this.#changeSetting({ autoAccountSwitch: on === false ? false : undefined });
  }

  /** Settings → Connect automatically after phone boot (Android). */
  async setStartOnBoot(on) {
    const ok = await this.#changeSetting({ startOnBoot: on === true ? true : undefined });
    if (ok) this.#android?.setStartOnBoot?.(on === true);
    return ok;
  }

  /** Settings → Operator profile: scans Fastly, Google, and Cloudflare edge IPs on this operator and saves the fastest clean IPs. */
  async scanCleanIps() {
    if (this.#cleanIpRunning) return this.#cleanIpReport;
    this.#cleanIpRunning = true;
    this.#changed();
    try {
      const r = await scanCleanIps();
      this.#cleanIpReport = r;
      if (r.succeeded > 0) {
        closeWarm();
        this.#servers.forget();
        void this.#servers.look(this.#countries);
        const parts = [
          r.fastly && `Fastly ${r.fastly.ip} (${r.fastly.ms}ms)`,
          r.google && `Google ${r.google.ip} (${r.google.ms}ms)`,
          r.cloudflare && `Cloudflare ${r.cloudflare.ip} (${r.cloudflare.ms}ms)`,
        ].filter(Boolean);
        log(`clean-ip: found ${parts.join(", ")}`);
        this.#say("ok", `Clean IPs updated (${parts.length})`);
      } else {
        log("clean-ip: no reachable edge IPs found on this network");
        this.#say("warn", "No clean edge IPs answered on this network");
      }
      return r;
    } catch (err) {
      log(`clean-ip: failed: ${err.message}`);
      this.#say("error", `Clean IP scan failed: ${err.message}`);
      return null;
    } finally {
      this.#cleanIpRunning = false;
      this.#changed();
    }
  }

  /** Settings → Operator profile: copies a foxhole://settings?d=… link carrying learned Smart AI profiles & clean IPs. */
  exportOperatorProfiles() {
    const link = exportProfilesLink(exportNetProfiles());
    if (!link) {
      this.#say("warn", "No learned operator profiles to export yet");
      return null;
    }
    this.#copy?.(link);
    log("profiles: exported Smart AI operator profiles to clipboard");
    this.#say("ok", "Smart profiles link copied");
    return link;
  }

  /** Settings → Operator profile: imports Smart AI profiles & clean IPs from `text` (or clipboard when omitted). */
  async importOperatorProfiles(text) {
    const raw = typeof text === "string" && text.trim() ? text : (await this.#paste?.()) ?? "";
    const shared = parseShared(String(raw));
    if (!shared?.profiles?.length) {
      this.#say("error", "No Smart profiles found in clipboard");
      return 0;
    }
    const count = importNetProfiles(shared.profiles);
    closeWarm();
    this.#changed();
    log(`profiles: imported ${shared.profiles.length} operator profile(s), updated ${count}`);
    this.#say("ok", count > 0 ? `Imported ${count} operator profile(s)` : "Profiles already up to date");
    return count;
  }

  /** Settings → VPN relay: copies a ready-to-deploy Cloudflare Worker relay script (with the auth key already filled in). */
  copyWorkerScript(authKey) {
    const key = String(authKey ?? "").trim() || this.#settings.relay?.authKey || newAuthKey();
    const code = workerScript(key);
    this.#copy?.(code);
    log("relay: copied Cloudflare Worker script to clipboard");
    this.#say("ok", "Cloudflare Worker code copied");
    return { key, copied: true };
  }

  /** Settings → Theme: "classic" | "amoled" | "ocean" | "purple". */
  setTheme(theme) {
    if (!["classic", "amoled", "ocean", "purple"].includes(theme)) return false;
    return this.#changeSetting({ theme: theme === "classic" ? undefined : theme });
  }

  /** Settings → Show live speed & traffic bar on Home screen. */
  setShowSpeedBar(on) {
    return this.#changeSetting({ showSpeedBar: on === false ? false : undefined });
  }

  /** Settings → Auto-scan Clean IPs when switching operator/network. */
  setAutoCleanIp(on) {
    return this.#changeSetting({ autoCleanIp: on === true ? true : undefined });
  }

  /** Settings → Custom TLS fragment length ("min-max" bytes) & interval ("min-max" ms). Empty clears. */
  async setCustomFragment(length, interval) {
    const cleanLen = String(length ?? "").trim() ? normalizeRange(String(length), 1, 1024) : undefined;
    const cleanIv = String(interval ?? "").trim() ? normalizeRange(String(interval), 0, 500) : undefined;
    if (String(length ?? "").trim() && !cleanLen) {
      this.#note("settings", "error", "Fragment length must be min-max between 1 and 1024 (e.g. 10-40).");
      return false;
    }
    if (String(interval ?? "").trim() && !cleanIv) {
      this.#note("settings", "error", "Fragment interval must be min-max between 0 and 500 ms (e.g. 5-15).");
      return false;
    }
    const ok = await this.#changeSetting({ customFragLength: cleanLen, customFragInterval: cleanIv });
    if (ok) {
      closeWarm();
      log(`anti-dpi: custom fragment length=${cleanLen ?? "auto"} interval=${cleanIv ?? "auto"}`);
    }
    return ok;
  }

  /** Hiddify-style one-tap Region Presets: "ir" | "ir-strict" | "ru" | "cn" | "free". */
  async applyRegionPreset(preset) {
    if (!["ir", "ir-strict", "ru", "cn", "free"].includes(preset)) return false;
    const patch =
      preset === "ir-strict"
        ? { regionPreset: "ir-strict", antiDpiMode: "strong", fragmentStrategy: "tlshello-iran2026", browserTls: undefined, autoCleanIp: true, autoFailover: undefined, failoverOrder: "direct-fronting-relay", killSwitch: undefined, autoReconnect: undefined, tunnelWatchdog: undefined }
        : preset === "ir"
          ? { regionPreset: "ir", antiDpiMode: "smart", fragmentStrategy: undefined, browserTls: undefined, autoFailover: undefined, killSwitch: undefined, autoReconnect: undefined, tunnelWatchdog: undefined }
          : preset === "ru"
            ? { regionPreset: "ru", antiDpiMode: "smart", fragmentStrategy: undefined, browserTls: undefined, autoFailover: undefined, killSwitch: undefined, autoReconnect: undefined }
            : preset === "cn"
              ? { regionPreset: "cn", antiDpiMode: "strong", fragmentStrategy: "tlshello-stealth-padded", browserTls: undefined, autoFailover: undefined, killSwitch: undefined, autoReconnect: undefined }
              : { regionPreset: "free", antiDpiMode: "standard", fragmentStrategy: undefined };
    const ok = await this.#changeSetting(patch);
    if (!ok) return false;
    // Also align Smart Split Tunneling with the chosen region
    const curSplit = this.#settings.split;
    const wantSmart = preset === "ir" || preset === "ir-strict" ? true : preset === "ru" ? "ru" : undefined;
    if (curSplit.smart !== wantSmart) {
      const nextSplit = { ...curSplit };
      if (wantSmart === undefined) delete nextSplit.smart;
      else nextSplit.smart = wantSmart;
      this.#saveSplit(nextSplit);
    }
    closeWarm();
    log(`preset: applied region preset "${preset}"`);
    this.#say("ok", `Region preset applied (${preset.toUpperCase()})`);
    return true;
  }

  /** Real HTTP 204 URL-test ping through the active VPN tunnel (Hiddify-style). */
  async pingNow() {
    if (!this.#active || !this.#proxy) return null;
    if (this.#ping.running) return this.#ping;
    this.#ping = { ...this.#ping, running: true };
    this.#changed();
    try {
      const r = await measureTunnelPing("127.0.0.1", this.#port, 4500);
      this.#ping = { running: false, ms: r.ok ? r.ms : null, ok: r.ok, at: Date.now() };
      if (r.ok) {
        log(`ping: ${r.ms} ms (${this.#active.code})`);
        if (r.ms > 1800) {
          this.#slowPings++;
          if (this.#slowPings >= 2 && this.#viaFastest && this.#settings.autoReconnect !== false && !this.#busy) {
            this.#slowPings = 0;
            const alt = this.#servers.best(this.#countries, this.#active, this.#active);
            if (alt && alt.code !== this.#active.code) {
              log(`auto-switch: ${this.#active.code} is slow (${r.ms} ms); switching to ${alt.code}`);
              this.#say("warn", `Slow server (${r.ms} ms) · switching to ${label(alt)}…`);
              void this.connect(alt.code);
            }
          }
        } else {
          this.#slowPings = 0;
        }
      } else {
        log(`ping: failed (${r.error ?? "no answer"})`);
      }
      this.#changed();
      return this.#ping;
    } catch {
      this.#ping = { running: false, ms: null, ok: false, at: Date.now() };
      this.#changed();
      return this.#ping;
    }
  }

  /** Clears the in-memory log buffer (Settings → Live Log Viewer). */
  clearLogs() {
    clearLog();
    this.#changed();
    return true;
  }

  // ── Task 2: Outbound Mode & Shadowsocks (Mozilla / Shadowsocks / Chain) ─────────────────────────────────────

  /** Settings → Outbound mode: "mozilla" | "shadowsocks" | "chain". */
  async setOutboundMode(mode) {
    if (!["mozilla", "shadowsocks", "chain"].includes(mode)) return false;
    if ((mode === "shadowsocks" || mode === "chain") && !this.#settings.shadowsocks) {
      this.#note("settings", "error", "Import a Shadowsocks (ss://) server first.");
      return false;
    }
    const ok = await this.#changeSetting({ outboundMode: mode === "mozilla" ? undefined : mode });
    if (ok) {
      useOutbound({ mode, shadowsocks: this.#settings.shadowsocks ?? null });
      closeWarm();
      this.#proxy?.reset();
      log(`outbound: mode set to ${mode}`);
    }
    return ok;
  }

  /** Imports a Shadowsocks server from an ss:// URI (paste or QR). Credentials stay on-device and are never logged. */
  async importShadowsocks(uri) {
    const raw = typeof uri === "string" && uri.trim() ? uri.trim() : ((await this.#paste?.()) ?? "").trim();
    const parsed = parseSsUri(raw);
    if (!parsed) {
      this.#note("settings", "error", "Invalid ss:// link or unsupported Shadowsocks cipher.");
      return false;
    }
    const ok = await this.#changeSetting({ shadowsocks: parsed });
    if (ok) {
      useOutbound({ mode: this.#settings.outboundMode ?? "mozilla", shadowsocks: parsed });
      closeWarm();
      this.#proxy?.reset();
      log(`outbound: Shadowsocks server configured (${parsed.host}:${parsed.port}, ${parsed.method})`);
      this.#say("ok", "Shadowsocks server saved");
    }
    return ok;
  }

  /** Removes the configured Shadowsocks server and resets outbound mode to Mozilla if needed. */
  async clearShadowsocks() {
    const ok = await this.#changeSetting({ shadowsocks: undefined, outboundMode: undefined });
    if (ok) {
      useOutbound({ mode: "mozilla", shadowsocks: null });
      this.#outboundTestResult = null;
      closeWarm();
      this.#proxy?.reset();
      log("outbound: Shadowsocks server removed; switched to Mozilla only");
    }
    return ok;
  }

  /** Tests the selected outbound mode and measures exit IP & country for each hop. */
  async testOutbound(mode) {
    if (this.#outboundTestRunning) return this.#outboundTestResult;
    const targetMode = ["mozilla", "shadowsocks", "chain"].includes(mode) ? mode : (this.#settings.outboundMode ?? "mozilla");
    this.#outboundTestRunning = true;
    this.#changed();
    try {
      const canMozilla = !!this.#conn?.server && !this.#relayOn();
      const res = await testOutboundMode({
        mode: targetMode,
        shadowsocks: this.#settings.shadowsocks ?? null,
        ...(canMozilla
          ? {
              dialMozilla: (t) => dialOutboundHop(this.#conn, "mozilla", t),
              dialChain: (t) => dialOutboundHop(this.#conn, "chain", t),
            }
          : {}),
      });
      this.#outboundTestResult = res;
      log(`outbound test (${targetMode}): ${res.hops.map((h) => `${h.hop}=${h.ok ? `${h.ip}(${h.country}) ${h.ms}ms` : h.error}`).join(" -> ")}`);
      return res;
    } finally {
      this.#outboundTestRunning = false;
      this.#changed();
    }
  }

  // ── Task 3: Dedicated In-Tunnel Speed Test (Ping, Jitter, Download, Upload, Capped Data, Local History) ────

  /** Runs a capped speed test strictly through the active tunnel (never outside the tunnel when VPN is on). */
  async runSpeedTest() {
    if (!this.#active || !this.#proxy) {
      this.#say("warn", "Connect to VPN before running the speed test");
      return null;
    }
    if (this.#speedTestRunning) return null;
    const ctrl = new AbortController();
    this.#speedTestStop = ctrl;
    this.#speedTestRunning = true;
    this.#speedTestError = null;
    this.#speedTestProgress = { phase: "ping", progress: 0, bytesUsed: 0 };
    this.#changed();
    try {
      const res = await runSpeedTest({
        socksHost: "127.0.0.1",
        socksPort: this.#proxy.port ?? this.#port,
        location: this.#active.code,
        outboundMode: this.#settings.outboundMode ?? "mozilla",
        signal: ctrl.signal,
        onProgress: (p) => {
          this.#speedTestProgress = p;
          this.#changed();
        },
      });
      this.#speedHistory = loadSpeedHistory();
      log(`speedtest: ping ${res.pingMs}ms jitter ${res.jitterMs}ms down ${res.downMbps}Mbps up ${res.upMbps}Mbps (${(res.bytesUsed / 1e6).toFixed(2)} MB)`);
      return res;
    } catch (err) {
      if (!ctrl.signal.aborted) {
        this.#speedTestError = err.message;
        log(`speedtest: failed: ${err.message}`);
      }
      return null;
    } finally {
      this.#speedTestRunning = false;
      this.#speedTestStop = null;
      this.#changed();
    }
  }

  /** Cancels an in-progress speed test immediately. */
  cancelSpeedTest() {
    this.#speedTestStop?.abort();
    return true;
  }

  /** Clears local speed test history. */
  clearSpeedHistory() {
    clearSpeedHistory();
    this.#speedHistory = [];
    this.#changed();
    return true;
  }

  #startLiveStats() {
    this.#stopLiveStats();
    resetSessionBytes();
    const now = Date.now();
    this.#lastSample = { rx: 0, tx: 0, at: now };
    this.#liveStats = { rxBps: 0, txBps: 0, rxTotal: 0, txTotal: 0, connectedAt: now, history: [0] };
    this.#statsTimer = setInterval(() => {
      if (!this.#active || !this.#liveStats) return;
      const cur = sessionBytes();
      const t = Date.now();
      const dt = Math.max(0.2, (t - this.#lastSample.at) / 1000);
      const rxBps = Math.max(0, Math.round((cur.rx - this.#lastSample.rx) / dt));
      const txBps = Math.max(0, Math.round((cur.tx - this.#lastSample.tx) / dt));
      this.#lastSample = { rx: cur.rx, tx: cur.tx, at: t };
      const hist = [...this.#liveStats.history, rxBps + txBps].slice(-20);
      this.#liveStats = {
        rxBps,
        txBps,
        rxTotal: cur.rx,
        txTotal: cur.tx,
        connectedAt: this.#liveStats.connectedAt,
        history: hist,
      };
      this.#changed();
    }, 1000);
    this.#statsTimer.unref?.();
  }

  #stopLiveStats() {
    if (this.#statsTimer) {
      clearInterval(this.#statsTimer);
      this.#statsTimer = null;
    }
    this.#liveStats = null;
    this.#ping = { running: false, ms: null, ok: null, at: 0 };
    this.#slowPings = 0;
  }

  /** Settings → On this network: what joining `net` does from now on ("connect", "pause", or null for nothing). */
  setNetRule(net, rule) {
    if (ruleable(net)) return this.#changeSetting({ networks: withNetRule(this.#settings.networks, net, rule) });
  }

  /** The device joined network `n`: its rule pauses or connects, or leaving the one that paused connects again (onJoin). */
  #joined(n) {
    const a = this.#android;
    const what = onJoin(this.#settings.networks, n, { active: !!this.#active, paused: a ? a.netPaused() : !!this.#netPaused });
    if (!what || this.#busy) return;
    log(`${n}: ${what} (Settings → On this network)`);
    if (a) return void a[what](n); // the phone's own, which its notification shows (mobile/node/main.mjs)
    if (what === "pause") {
      const code = this.#viaFastest ? FASTEST_CODE : this.#active?.code; // its code, for pick(): "Fastest here" picks anew
      return void this.disconnect().then(() => (this.#netPaused = code));
    }
    const code = this.#netPaused;
    void this.pick(code ?? undefined);
  }

  /** Settings → Language: the window's (it draws itself anew), the tray's and the notification's. */
  setLang(lang) {
    if (lang === "en" || lang === "fa" || lang === "ckb" || lang === "ru") return this.#changeSetting({ lang });
  }

  /** Smart DNS for the home's TV, console or iPhone: blocked and sanctioned sites through the VPN, set as their DNS server. */
  async setSmartDns(on) {
    if (!SMART_DNS) return;
    await this.#changeSetting({ smartDns: on === true || undefined });
    await this.#smartDnsTurn;
    if (on === true && this.#routerNeedsHelper) return this.allowRouter();
  }

  /** A Smart DNS device's Telegram, with this computer as its router (gateway.ts): the network helper does it, set up once with this. */
  allowRouter() {
    if (!GATEWAY || this.#busy) return;
    return this.#sudoFor("router", "confirm with Touch ID to let devices use this computer as a router…", (password) => this.#allowRouter(password));
  }

  async #allowRouter(password) {
    this.#busy = true;
    this.#say("info", "setting up the network helper…");
    const helper = await helperFor(password, () => this.#tun2socks());
    this.#busy = false;
    if (!helper) return this.#say("error", "Couldn't set up the network helper: connect first, then try again.");
    this.#message = null;
    await this.#followSmartDns();
  }

  /** Whole-system mode is over: Smart DNS has port 53 again, if it stepped aside. */
  #smartDnsBack() {
    if (!this.#smartDnsYields) return;
    this.#smartDnsYields = false;
    void this.#followSmartDns();
  }

  /**
   * Starts or stops Smart DNS as Settings has it, out of a Mac's whole-system mode's way, and moves it to the network's
   * new address, and the device's router with it. Resolves once done. A port it can't have is said in Settings.
   */
  #followSmartDns() {
    return (this.#smartDnsTurn = this.#smartDnsTurn.then(async () => {
      const want = SMART_DNS && !!this.#settings.smartDns && !!this.#conn && !this.#smartDnsYields;
      const host = smartDnsHost(lanIp());
      if (this.#smartDns && (!want || this.#smartDnsAt !== host)) {
        this.#smartDns.close();
        this.#smartDns = null;
      }
      if (!want) this.#smartDnsError = null;
      if (want && !this.#smartDns) {
        try {
          if (!host) throw new Error("This computer isn't on a local network.");
          this.#smartDns = await startSmartDns(this.#conn, { host, self: () => lanIp(), vpn: () => !!this.#active && this.#active !== RELAY_ROW });
          this.#smartDnsAt = host;
          this.#smartDnsError = null;
        } catch (err) {
          this.#smartDnsError = smartDnsProblem(err);
        }
      }
      // only with port 53 held: then no whole-system session, here or in another Foxhole, has the tun
      await this.#followGateway(GATEWAY && want && !!this.#smartDns);
      this.#changed();
    }));
  }

  /** The router runs even with the VPN off: the device gets all its Internet through it. */
  async #followGateway(want) {
    if (this.#gateway && (!want || this.#gatewayPort !== this.#port)) {
      await this.#gateway().catch(() => {});
      this.#gateway = null;
    }
    if (!want) (this.#gatewayError = null), (this.#routerNeedsHelper = false);
    if (!want || this.#gateway) return;
    const proxyPort = this.#port;
    try {
      this.#routerNeedsHelper = !(await helperReady());
      if (this.#routerNeedsHelper) return; // Settings asks
      this.#gateway = await startGateway({
        ...(await helperFor("", () => this.#tun2socks())),
        proxyPort,
        onExit: (code) => {
          const stop = this.#gateway;
          this.#gateway = null;
          this.#gatewayError = `tun2socks stopped (${code})`;
          void stop?.().catch(() => {}).finally(() => this.#changed());
        },
      });
      this.#gatewayPort = proxyPort;
      this.#gatewayError = null;
    } catch (err) {
      this.#gatewayError = err.message;
    }
  }

  setPort(port) {
    if (!validPort(port)) return void this.#note("settings", "error", "A port is a number from 1 to 65535.");
    return this.#changeSetting({ port });
  }

  /** The login other devices give; both empty: none. HTTP Basic splits the username from the password at the first ":". */
  setLogin(username, password) {
    if (typeof username !== "string" || typeof password !== "string") return;
    if ((this.#settings.share || this.#settings.appsProxy) && (!username || !password)) {
      return void this.#note("settings", "error", "Turn off network sharing before clearing proxy credentials.");
    }
    if (username.includes(":")) return void this.#note("settings", "error", "A username can't contain “:”.");
    if (Buffer.byteLength(username) > 255 || Buffer.byteLength(password) > 255) return void this.#note("settings", "error", "255 bytes at most.");
    return this.#changeSetting({ username, password });
  }
  /** The Apps Script relay for a blocked vpn.mozilla.org (httprelay.ts): both parts set it, both empty clear it. The ID may be the web app's URL. */
  async setRelay(id, authKey, via = "settings") {
    const text = String(id ?? "").trim();
    // an empty key field keeps the saved key ("type to replace"): the window never has it
    const key = String(authKey ?? "").trim() || (text ? (this.#settings.relay?.authKey ?? "") : "");
    if (Boolean(text) !== Boolean(key)) return void this.#note("settings", "error", "Enter both the deployment ID and the auth key, or clear both to turn the relay off.");
    if (text && !deploymentId(text)) return void this.#note("settings", "error", "That isn't a Deployment ID or web app URL: copy it again from Google.");
    const was = this.#settings.relay;
    const relay = text ? { deploymentId: deploymentId(text), authKey: key } : undefined;
    const ok = await this.#changeSetting({ relay });
    // turned on, or another one: first, whether it works (the setup's at once; the fields' as they save themselves)
    if (ok === true && relay && (via === "wizard" || relay.deploymentId !== was?.deploymentId || relay.authKey !== was?.authKey)) void this.#testRelay(relay, via);
    return ok;
  }
  /**
   * Settings' Check (relaymode.ts relayVerdict) of the relay as its fields have it, saved or not: the deployment ID typed
   * there, and the auth key typed there or else the saved one (the window never gets that, so its field shows empty).
   */
  async checkRelay(id, authKey, via = "check") {
    const saved = this.#settings.relay;
    const text = String(id ?? "").trim();
    const did = deploymentId(text);
    const key = String(authKey ?? "").trim() || saved?.authKey;
    if (!did) return { tone: "error", text: text ? "That isn't a Deployment ID or web app URL: copy it again from Google." : "Type the Deployment ID first." };
    if (!key) return { tone: "error", text: "Type the auth key first." };
    const unsaved = did !== saved?.deploymentId || key !== saved?.authKey;
    // the dialog's Check again keeps its dialog (via: what turned the relay on)
    return this.#testRelay({ deploymentId: did, authKey: key }, ["wizard", "device", "import"].includes(via) ? via : "check", { unsaved });
  }

  /**
   * Tests a relay (relaymode.ts relayTest): it answers with its ID and key, steadily and how fast, it reaches Mozilla,
   * and its script's current; each step in state() as it's done (relayTest), for the window's dialog or Settings.
   * `via`: settings (its fields saved), wizard, device (sent from another; `from`), import, or check (Settings' Check).
   * A newer test, or the relay turned off, leaves this one's answer unshown.
   */
  async #testRelay({ deploymentId: did, authKey }, via, extra = {}) {
    const id = ++this.#relayTests;
    const put = (r) => {
      if (id !== this.#relayTests) return;
      this.#relayTest = { id, via, from: null, unsaved: false, ...extra, ...r };
      if (r.tone && !extra.unsaved) this.#relayOld = r.old;
      this.#changed();
    };
    const r = await relayTest({ relay: { url: relayUrl(did), key: authKey }, server: null }, put);
    put(r);
    log(`relay test (${via}): ${r.title}${r.steps.map((x) => `; ${x.tone}: ${x.text}`).join("")}`);
    return this.#relayTest;
  }

  /** The window's relay dialog, closed: Settings still shows the test's answer. */
  closeRelayTest() {
    if (this.#relayTest) this.#relayTest = { ...this.#relayTest, closed: true };
    this.#changed();
  }
  /** The setup wizard's content (relaysetup.ts): its steps, and the script as highlighted tokens with the key's placeholder. */
  relaySetup() {
    return { steps: STEPS, tokens: highlightJs(relayTemplate()), placeholder: KEY_PLACEHOLDER };
  }

  /** Saves a change and applies it: a new address or port restarts a running proxy. */
  async #changeSetting(patch) {
    const next = { ...this.#settings, ...patch };
    try {
      saveSettings(next);
    } catch (err) {
      return void this.#note("settings", "error", `Couldn't save: ${err.message}`);
    }
    this.#settings = next;
    this.#settingsNote = null;
    if ("relay" in patch) {
      if (!next.relay) (this.#relayTests++, (this.#relayTest = null));
      this.#relayOld = false; // another relay, or none: what's known of the old one's script is no more
      useRelay(this.#relay()); // takes effect at once, no restart
      this.#followRelay();
      // what a blocked Mozilla held up comes through it now: the sign-in's token, and the server list
      if (this.#relay()) {
        if (this.#auth.stage === "offline") void this.#resignIn();
        if (this.#listError) void this.reloadList();
      }
    }
    if ("share" in patch || "port" in patch || "appsProxy" in patch) {
      this.#host = proxyHost(next);
      this.#port = next.port;
      this.#checkFirewall();
      await this.#restartProxy();
    }
    if ("smartDns" in patch || "port" in patch) this.#followSmartDns(); // the router follows the proxy's port
    this.#changed();
    return true;
  }

  /** The Settings panel opened: an old note goes, and the firewall is looked at again. */
  openSettings() {
    this.#settingsNote = null;
    this.refreshAccounts();
    this.#checkFirewall();
    void this.#caTrusted().then((ok) => ((this.#caOk = ok), this.#changed()));
    this.#changed();
  }

  /** The Split tunneling panel opened: an old note goes, and the apps to pick from are looked up again. */
  openSplit() {
    this.#splitNote = null;
    this.#changed();
    this.#appsLoading = true;
    const apps = this.#android ? this.#android.apps() : listApps().then((list) => list.map((a) => ({ id: a.name, ...a })));
    void apps.then(
      (a) => {
        this.#apps = a.map(({ id, name }) => ({ id, name }));
        this.#appsLoading = false;
        this.#changed();
        return this.#loadIcons(a);
      },
      (err) => {
        this.#appsLoading = false;
        this.#changed();
        log(`apps: ${err.message}`);
      },
    );
  }

  /** The icons of apps not seen before; `icon`: where it is (apps.ts), or Android's, drawn there already. */
  async #loadIcons(apps) {
    const fresh = apps.filter((a) => !this.#icons.has(a.id));
    if (!fresh.length) return;
    for (const a of fresh) this.#icons.set(a.id, null); // one look each
    await Promise.all(fresh.map(async (a) => this.#icons.set(a.id, await this.#iconOf(a.icon).catch(() => null))));
    this.#changed();
  }

  /** An icon as a data: URL, or null. */
  async #iconOf(src) {
    if (typeof src !== "string" || !src) return null;
    if (/^data:image\/png;base64,/.test(src)) return src;
    const svg = /\.svg$/i.test(src);
    if (svg || /\.png$/i.test(src)) {
      const b = await readFile(src);
      return b.length <= 256 * 1024 ? `data:image/${svg ? "svg+xml" : "png"};base64,${b.toString("base64")}` : null;
    }
    return this.#fileIcon ? this.#fileIcon(src) : null;
  }

  /** The apps' icons known so far: { id: data: URL }. Apart from the state, which goes to the window every second. */
  appIcons() {
    return Object.fromEntries([...this.#icons].filter(([, url]) => url));
  }

  /** An app rule's name, as the list shows it: on Android its label, not its package. */
  #appName(id) {
    return this.#apps.find((a) => a.id === id)?.name ?? id;
  }

  /** Looks up, in the background, whether a firewall would keep other devices off the proxy's port. */
  #checkFirewall() {
    void firewallHint(this.#settings.port).then((hint) => ((this.#fwHint = hint), this.#changed()));
  }

  /** Starts the proxy on the current address, and remembers which that is. */
  #startProxy() {
    this.#proxyAt = this.#proxyWhere();
    // live: a change applies to the next client. A computer's window gets a port of its own (frameVia). Raman Fox: a
    // phone's, whole-system mode's alone, at a port of its own choosing, with its own login (#internal)
    if (this.#internal()) return startProxy(this.#conn, "127.0.0.1", 0, () => INTERNAL_LOGIN, false);
    return startProxy(this.#conn, this.#host, this.#port, (address) => loginFor(this.#settings, address), !this.#android);
  }

  /** Where the proxy goes: its address and port, or (Raman Fox) the phone's own, at whatever port it got. */
  #proxyWhere() {
    return this.#internal() ? "internal" : `${this.#host}:${this.#port}`;
  }

  /** Moves a running proxy to the current address and port. Not in global mode: tun2socks is tied to the old one. */
  async #restartProxy() {
    if (!this.#proxy) return;
    if (this.#global) {
      // only a real change waits for global off (sharing switched on and back off isn't one)
      this.#proxyStale = this.#proxyWhere() !== this.#proxyAt;
      // Android's whole-system mode is on as long as it's connected: there's no Proxy only to go to
      if (this.#proxyStale) this.#settingsNote = { tone: "warn", text: this.#android ? "Applies the next time you connect." : "Applies when whole-system mode is turned off." };
      return;
    }
    this.#proxyStale = false;
    this.#busy = true;
    this.#changed();
    try {
      await this.#proxy.close();
      this.#proxy = null;
      this.#proxy = await this.#startProxy();
      this.#say("ok", `proxy now on ${this.#proxyAddr()}`);
    } catch (err) {
      // e.g. the port is taken: nothing listens now, so say disconnected
      this.#active = null;
      this.#stopLiveStats();
      this.#say("error", `proxy couldn't start on ${this.#host}:${this.#port}: ${err.message} — disconnected`);
    } finally {
      this.#busy = false;
      this.#refreshNet();
    }
  }

  /**
   * This month's data by site through the VPN (traffic.ts), the biggest first: the Data sheet, which asks while open.
   * Hidden sites only with `showHidden`. `counting`: Usage monitor on, "paused" till Foxhole restarts, or "off"
   * for good; not on, no sites.
   */
  traffic(showHidden = false) {
    const counting = this.#settings.countSites === false ? "off" : this.#countPaused ? "paused" : "on";
    if (counting !== "on") return { counting, since: "", direct: "", canSend: false, hidden: 0, sites: [] };
    const { since, sites: all } = traffic();
    const sp = this.#settings.split;
    const rules = new Map(sp.rules.map((r) => [r.match, r.via]));
    const hidden = new Set(this.#settings.hiddenSites ?? []);
    const used = all.filter((x) => x.vpn > 0);
    const sites = showHidden === true ? used : used.filter((x) => !hidden.has(x.site));
    return {
      counting,
      since: shortDate(new Date(since)),
      direct: all.some((x) => x.direct) ? sizeOf(all.reduce((n, x) => n + x.direct, 0)) : "",
      canSend: sp.default === "vpn", // "send direct" adds a rule, the other way from everything else
      hidden: used.filter((x) => hidden.has(x.site)).length, // this month's hidden ones: the sheet's "show hidden" switch
      // stuck: blocked here (save data found it so) or refusing Iran (not with Russia's sites picked), so it'd stop working direct
      sites: sites.slice(0, 15).map((x) => ({ site: x.site, vpn: x.vpn, size: sizeOf(x.vpn), rule: rules.get(x.site) ?? null, stuck: knownBlocked(x.site) || sanctioned(x.site, countryOf(sp)), hidden: hidden.has(x.site) })),
    };
  }

  /**
   * The Data sheet's Usage monitor: "on"; "paused" till Foxhole restarts (it counts again the next time it starts);
   * or "off" for good (settings' countSites), which forgets this month's list too. True once it's so.
   */
  async setCounting(how) {
    if (how !== "on" && how !== "paused" && how !== "off") return false;
    if ((how === "off") !== (this.#settings.countSites === false) && (await this.#changeSetting({ countSites: how === "off" ? false : undefined })) !== true) return false;
    this.#countPaused = how === "paused";
    setCounting(how === "on");
    if (how === "off") forgetTraffic();
    log(how === "on" ? "usage monitor on" : how === "paused" ? "usage monitor off till Foxhole restarts" : "usage monitor off; this month's list forgotten");
    return true;
  }

  /**
   * What the screens found (motion.ts): the device, as they first start (`facts`, kept once and not looked at again),
   * and whether the system asks for less motion now (`system`, each time it changes). Reduce Motion follows, unless
   * the user chose; reduced by itself where it wasn't, the state's motion.notice says so till it's seen.
   */
  async motionEnv(env) {
    const o = env && typeof env === "object" ? env : {};
    const facts = o.facts && typeof o.facts === "object" ? o.facts : null;
    const system = typeof o.system === "boolean" ? o.system : (this.#motionSystem ?? systemWas(this.#settings.motion));
    const was = this.#settings.motion;
    const next = withEnv(was, facts, system);
    this.#motionSystem = system;
    if (!was?.device && next?.device) {
      const d = next.device;
      log(`this device: a ${d.type === "desktop" ? "computer" : d.type}, its graphics ${d.tier}${d.gpu ? ` (${d.gpu})` : ""}${next.auto && !system ? ": motion reduced" : ""}`);
    }
    if (system !== systemWas(was) && next?.reduce === undefined) log(system ? "the system asks for less motion: motion reduced" : "the system no longer asks for less motion");
    if (JSON.stringify(next) !== JSON.stringify(was)) await this.#changeSetting({ motion: next });
    else this.#changed();
    return this.state().motion;
  }

  /** Settings → Reduce Motion: on or off from now on, whatever the device or the system say. True once it's so. */
  async setReduceMotion(on) {
    if (typeof on !== "boolean") return false;
    if ((await this.#changeSetting({ motion: withChoice(this.#settings.motion, on) })) !== true) return false;
    log(on ? "reduce motion on" : "reduce motion off");
    return true;
  }

  /** The notice that motion's been reduced by itself, seen: not shown again till it newly is. */
  motionNoticeSeen() {
    if (this.#settings.motion?.notice) return this.#changeSetting({ motion: withNoticeSeen(this.#settings.motion) });
  }

  /** Hides a site from the Data list, or shows it there again. */
  hideSite(site, hide) {
    if (typeof site === "string" && site) return this.#changeSetting({ hiddenSites: withHidden(this.#settings.hiddenSites, site, hide === true) });
  }

  setSplitDefault(via) {
    if (via === "vpn" || via === "direct") this.#saveSplit({ ...this.#settings.split, default: via });
  }

  /**
   * A country's sites direct (smart.ts): Iran's ("ir"), Russia's ("ru") or none (null); and save data, Iran's: the rest
   * tried directly first. Save data is kept as it is while Russia's or none are picked, for Iran's next time.
   */
  setSmart(country, probe = !!this.#settings.split.probe) {
    const { probe: _, ...sp } = withCountry(this.#settings.split, country === "ir" || country === "ru" ? country : null);
    this.#saveSplit({ ...sp, ...(probe === true && { probe: true }) });
  }

  /**
   * Notifications around the VPN (proxy.ts pushAround): Google's push messaging directly, where it connects that way,
   * so the VPN's servers don't close its connection every few minutes. Google sees the real IP: off unless picked.
   */
  setPush(on) {
    const { push: _, ...sp } = this.#settings.split;
    this.#saveSplit({ ...sp, ...(on === true && { push: true }) });
  }

  /**
   * Raman Fox: DNS through the VPN (split.ts vpnDnsOn), on by default: sites through the VPN are looked up at its exit,
   * and save data's tries through it too (proxy.ts vpnLookup). Off: those tries ask the network's own DNS again.
   */
  setVpnDns(on) {
    const { dnsLocal: _, ...sp } = this.#settings.split;
    this.#saveSplit({ ...sp, ...(on === false && { dnsLocal: true }) });
  }

  toggleRule(match) {
    const sp = this.#settings.split;
    this.#saveSplit({ ...sp, rules: sp.rules.map((r) => (r.match === match ? { ...r, via: flip(r.via) } : r)) });
  }

  removeRule(match) {
    const sp = this.#settings.split;
    this.#saveSplit({ ...sp, rules: sp.rules.filter((r) => r.match !== match) });
  }

  /**
   * Adds a typed site or app, going the other way than everything else, or `via` (the check's offer, which switches
   * the site's rule if it has one). True once it's in the list.
   */
  addRule(text, via) {
    const sp = this.#settings.split;
    const t = String(text ?? "").trim();
    let match = typeof text === "string" ? parseRule(text) : null;
    const app = match && appOf(match);
    if (app !== null && this.#android) {
      // Android's rules name packages: a typed name is the app's label
      const a = this.#apps.find((x) => x.id === app) ?? this.#apps.find((x) => x.name.toLowerCase() === app.toLowerCase());
      if (!a) {
        this.#note("split", "error", `No app called “${app.slice(0, 40)}” on this ${this.#android.tv ? "TV" : "phone"}: pick one below.`);
        return false;
      }
      match = `app:${a.id}`;
    }
    if (!match) {
      this.#note("split", "error", t ? `Not a site, or an app: “${t.slice(0, 40)}”. Try bbc.co.uk, *.ir or 1.2.3.4 or Telegram.` : "Type a site, or an app first.");
      return false;
    }
    const had = sp.rules.find((r) => r.match.toLowerCase() === match.toLowerCase());
    if (had && (via === "vpn" || via === "direct")) return this.#saveSplit({ ...sp, rules: sp.rules.map((r) => (r === had ? { ...r, via } : r)) });
    if (had) {
      this.#note("split", "warn", `${appOf(match) !== null ? this.#appName(appOf(match)) : match} is already in the list.`);
      return false;
    }
    return this.#saveSplit({ ...sp, rules: [...sp.rules, { match, via: via === "vpn" || via === "direct" ? via : flip(sp.default) }] });
  }

  /**
   * Blocked or sanctioned? `text`'s site tried directly and, connected, through the VPN (proxy.ts checkSite): the verdict,
   * each way's try, how it goes now, and the way to offer when that's not what the verdict wants. Null if not a site.
   */
  async checkSite(text) {
    const site = parseSite(String(text ?? ""));
    if (!site || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(site)) {
      this.#note("split", "error", "Type a site's name to check it, like x.com.");
      return null;
    }
    const { direct, vpn } = await checkSite(this.#active && this.#active !== RELAY_ROW ? this.#conn : null, site);
    const country = countryOf(this.#settings.split); // Russia's picked: Russia's filter, and no Iranian sanctions
    const verdict = verdictOf(site, direct, vpn, country);
    const [title, more] = verdictText(verdict, direct, vpn, country);
    const now = wayOf(site);
    const want = wantOf(verdict);
    return {
      site,
      verdict,
      title,
      more,
      direct: tryText(direct),
      vpn: tryText(vpn),
      now, // "probe": save data decides, the way the verdict wants
      offer: want && now !== "probe" && now !== want ? want : null,
    };
  }

  // ── Shield (blocker.ts): block lists, and the user's own rules

  #shield() {
    return blockerOf(this.#settings.blocker);
  }

  /** A block list on or off. */
  setBlockList(id, on) {
    if (!LIST_IDS.includes(id)) return false;
    const b = this.#shield();
    return this.#saveShield({ ...b, lists: LIST_IDS.filter((l) => (l === id ? on === true : b.lists.includes(l))) });
  }

  /** Adds a typed site to block, or with `via` "allow" to let through whatever list has it; true once it's in the list. */
  addBlockRule(text, via) {
    const t = String(text ?? "").trim();
    const match = typeof text === "string" ? parseSite(text) : null;
    if (!match) {
      this.#note("shield", "error", t ? `Not a site: “${t.slice(0, 40)}”. Try ads.example.com, *.example.com or 1.2.3.4.` : "Type a site first.");
      return false;
    }
    const b = this.#shield();
    const rules = b.rules ?? [];
    const want = via === "allow" ? "allow" : "block";
    const had = rules.find((r) => r.match === match);
    if (had?.via === want) {
      this.#note("shield", "warn", `${match} is already in the list.`);
      return false;
    }
    return this.#saveShield({ ...b, rules: had ? rules.map((r) => (r === had ? { match, via: want } : r)) : [...rules, { match, via: want }] });
  }

  toggleBlockRule(match) {
    const b = this.#shield();
    return this.#saveShield({ ...b, rules: (b.rules ?? []).map((r) => (r.match === match ? { match, via: r.via === "block" ? "allow" : "block" } : r)) });
  }

  removeBlockRule(match) {
    const { rules = [], ...b } = this.#shield();
    const left = rules.filter((r) => r.match !== match);
    return this.#saveShield(left.length ? { ...b, rules: left } : b);
  }

  /**
   * Shield's YouTube switch (youtube.ts): its ads taken out in this device's browsers, once it trusts Foxhole's certificate,
   * which is asked for then. Turned on, apps found refusing the certificate are tried again. Not on a TV.
   */
  setYoutubeAds(on) {
    if (this.#android?.tv) return false;
    const { youtube, ...b } = this.#shield();
    if (on) forgetRefusers();
    if (!this.#saveShield(on ? { ...b, youtube: true } : b)) return false;
    if (on)
      void this.#caTrusted().then((ok) => {
        this.#caOk = ok;
        if (!ok) (this.#trustAsk = "youtube"), (this.#trustFor = "youtube");
        this.#changed();
      });
    return true;
  }

  /** Saves Shield's settings: the proxy and DNS read them live, macOS's DNS relay is told, and a list turned on is got. */
  #saveShield(blocker) {
    const next = { ...this.#settings, blocker };
    try {
      saveSettings(next);
    } catch (err) {
      this.#note("shield", "error", `Couldn't save: ${err.message}`);
      return false;
    }
    this.#settings = next;
    this.#shieldNote = null;
    this.#global?.blockerChanged?.();
    void refreshBlocker();
    this.#changed();
    return true;
  }

  /** Shield as the window shows it: each list, on with its state (blocking, being got, not got) or off; the user's rules. */
  #shieldView() {
    const b = this.#shield();
    return {
      lists: LIST_IDS.map((id) => (b.lists.includes(id) ? { id, on: true, ...listState(id) } : { id, on: false })),
      rules: b.rules ?? [],
      youtube: !!b.youtube,
    };
  }

  /** Saves the rules: the proxy reads them live, so the next connection follows them. */
  #saveSplit(split) {
    const next = { ...this.#settings, split };
    try {
      saveSettings(next);
    } catch (err) {
      this.#note("split", "error", `Couldn't save: ${err.message}`);
      return false;
    }
    this.#settings = next;
    this.#global?.splitChanged();
    this.#splitNote = null;
    this.#changed();
    return true;
  }

  /**
   * The Locations: the relay first when one is set up, then the countries. Not on a TV: its apps don't trust relay
   * mode's certificate (Android's own store, which apps leave out), so there the relay only reaches Mozilla.
   */
  #rows() {
    return [...this.#heads(), ...this.#countries];
  }

  /** The rows before the countries: the relay, once one's set up (not on a TV), and "Fastest here", once there are countries. */
  #heads() {
    return [...(this.#relay() && !this.#android?.tv ? [RELAY_ROW] : []), ...(this.#countries.length ? [FASTEST_ROW] : [])];
  }

  /**
   * The Locations as shown (the window's, the phone's, the tray's): the relay first, then "Fastest here", then the
   * countries in Settings' sort (servercheck.ts sortLocations), by their names in the app's language (fa.js and ru.js
   * foxholeCountry).
   */
  #shownRows() {
    const lang = this.#settings.lang ?? "en";
    const name = (c) => globalThis.foxholeCountry?.(lang, c.code) ?? label(c);
    return [...this.#heads(), ...sortLocations(this.#countries, this.#settings.sort ?? "speed", (c) => this.#servers.of(c), name, lang)];
  }

  /** Where "Fastest here" goes: the one it's connected to, else the quickest that answers here now (null: none heard yet). */
  #fastestTo() {
    return this.#viaFastest && this.#active ? this.#active : this.#servers.best(this.#countries);
  }

  /** A row as the window gets it (state's countries): `here`, whether it answers on this network; `score`, 1-100 quality; "Fastest here"'s, its pick's, and `to`, the pick. */
  #rowView(c) {
    const row = { code: c.code, name: label(c), locked: c.locked, available: c.available, here: null, score: null };
    if (c === RELAY_ROW) return row;
    if (c !== FASTEST_ROW) return { ...row, here: this.#servers.of(c), score: this.#servers.scoreOf(c) };
    const to = this.#fastestTo();
    const sv = this.#servers.summary(this.#countries);
    // none picked yet: being looked at, or none answers here
    const here = to ? this.#servers.of(to) : sv?.checking ? { s: "checking" } : sv?.looked ? { s: "blocked" } : null;
    return { ...row, name: "Fastest here", here, score: to ? this.#servers.scoreOf(to) : null, to: to?.code ?? null };
  }

  /** Relay mode follows the relay's settings: through the new relay, or off without one. */
  #followRelay() {
    if (this.#active === RELAY_ROW) void (this.#relay() ? this.connect(RELAY_CODE) : this.disconnect());
  }

  /** The relay as set up in Settings, or null. */
  #relay() {
    return loadRelay(this.#settings);
  }

  /** Connected through the relay (relaymode.ts), not Firefox VPN. */
  #relayOn() {
    return this.#active === RELAY_ROW && !!this.#conn?.relay;
  }

  /** After connecting to the relay: asks to trust foxhole's certificate, if this computer doesn't yet (sites won't open). */
  async #askTrust() {
    this.#caOk = await this.#caTrusted();
    this.#trustAsk = !this.#caOk && this.#relayOn() && "relay";
    if (this.#trustAsk) this.#trustFor = "relay";
    this.#changed();
  }

  /** The trust question's "Not now". */
  dismissTrust() {
    this.#trustAsk = false;
    this.#changed();
  }

  trustCa() {
    return this.#trust(true);
  }

  untrustCa() {
    return this.#trust(false);
  }

  /** Trusts foxhole's certificate (`add`), or stops: macOS and Windows ask in a window of their own, Linux for the password here. */
  async #trust(add, priv) {
    if (this.#busy) return;
    this.#trustAsk = false;
    if (process.platform === "linux" && !priv) {
      if (!(await isPrivileged())) return void ((this.#pw = { error: null, checking: false, for: add ? "trust" : "untrust" }), this.#changed());
      priv = await adminPriv(true);
    }
    this.#busy = true;
    this.#say("info", process.platform === "darwin" ? "macOS asks for your password…" : process.platform === "win32" ? "Windows asks you to confirm: choose Yes…" : add ? "trusting the certificate…" : "removing the certificate…");
    try {
      const todo = await (this.#android?.setCaTrust ?? setCaTrust)(add, priv); // Android: the rest is in its Settings
      this.#caOk = await this.#caTrusted();
      if (todo) this.#say("warn", todo);
      else if (!add) this.#say("info", "certificate removed");
      else if (this.#caOk) this.#say("ok", this.#trustFor === "youtube" ? "Certificate trusted. Restart your browser, then YouTube's ads are gone." : "Certificate trusted. Restart your browser, then sites open through the relay.");
      else this.#say("warn", "certificate added, but not trusted yet");
    } catch (err) {
      this.#say("error", `certificate ${add ? "not trusted" : "not removed"}: ${err.message}`);
    } finally {
      this.#busy = false;
      this.#changed();
    }
  }

  /** Copies what makes terminal tools trust relay mode's certificate and use the proxy (as `foxhole env` prints). */
  copyEnv() {
    loadCa(); // the files it names must be there
    this.#copy(envLines(`127.0.0.1:${this.#proxy?.port ?? this.#port}`).join("\n") + "\n");
  }

  logs() {
    return logLines;
  }

  copy(text) {
    if (typeof text === "string") this.#copy(text);
  }

  /** The upstream VPN server currently connected to (for live DPI diagnostics); null when off or in relay mode. */
  activeServer() {
    return this.#active && !this.#relayOn() ? (this.#conn?.server ?? null) : null;
  }

  /** Copies a privacy-sanitized shareable diagnostic report + recent logs; false when there's none yet. */
  copyLogs() {
    if (!logLines.length) return false;
    return this.copyDiagnostics();
  }

  /** Copies a privacy-sanitized shareable diagnostic report (operator, Anti-DPI, live DPI test, network check, and logs). */
  copyDiagnostics() {
    this.#copy(
      formatDiagnosticReport({
        version: VERSION,
        platform: this.#android ? (this.#android.tv ? "android-tv" : "android") : process.platform,
        activeRoute: this.#active ? label(this.#active) : null,
        relayOn: this.#relayOn(),
        lines: logLines,
      }),
    );
    return true;
  }

  /** Quitting: puts global mode's routes and DNS back, then closes the proxy. */
  async shutdown() {
    this.#cancelPostConnectCheck();
    flushNetProfiles();
    if (this.#global) {
      this.#restoring = true;
      this.#changed();
      await this.#global.stop().catch(() => {});
    }
    await this.#gateway?.().catch(() => {});
    await this.#proxy?.close();
    this.#receiver?.close();
    this.#smartDns?.close();
    void this.#share?.then((server) => server?.close());
  }

  /** The window showed the hot config's notice, and it was closed: not again. */
  newsShown(text) {
    if (text === newNotice()) noticeShown(text);
    this.#changed();
  }

  /** Who reads Foxhole's news here (news.ts Reader): in Settings' language, on a phone, a TV or a computer's app. */
  #reader() {
    const on = this.#android ? [this.#android.tv ? "tv" : "android"] : ["desktop", { win32: "windows", darwin: "mac" }[process.platform] ?? "linux"];
    return { lang: this.#settings.lang ?? "en", on };
  }

  /**
   * The news as the state has them (news.ts newsState). Whatever goes wrong in them is theirs alone: null, and a line
   * in the log the first time, where a throw would leave every screen without its state.
   */
  #news() {
    try {
      return newsState(this.#reader(), () => this.#changed());
    } catch (e) {
      if (!this.#newsFailed) log(`news: ${e?.message ?? e}`);
      this.#newsFailed = true;
      return null;
    }
  }

  /** Foxhole's news, every post for this device, the newest first (news.ts PostView): Settings → News asks for them apart from the state. */
  posts() {
    return postList(this.#reader());
  }

  /** A post's pictures, as data: URLs by the `src` its blocks have (news.ts postImages): those kept here, the rest got now. */
  postImages(id) {
    return postImages(id, this.#reader().lang);
  }

  /** A post was shown, and closed or its button pressed: it doesn't come up again. */
  postSeen(id) {
    postSeen(id, this.#reader());
    this.#changed();
  }

  /** Whether `url` is an address one of the news' posts links (its button's, a link's, a video's page): what main.js opens of them. */
  newsLink(url) {
    return newsLink(url);
  }

  /**
   * One of those addresses as a QR code (qr.ts), for a device nothing on which opens it (a TV without a browser): a
   * phone's camera reads it off the screen. Null for any other address, or one too long for a code.
   */
  postQr(url) {
    if (!newsLink(url)) return null;
    try {
      return qrSvgPath(url);
    } catch {
      return null;
    }
  }

  /** The main screen showed these cards' badges (badges.ts): their days start. */
  badgesSeen(cards) {
    badgesSeen(cards);
  }

  /** A card with a badge was clicked: after its fifth click, it's gone. */
  badgeClicked(card) {
    badgeClicked(card);
    this.#changed();
  }

  /** A dialog with an OK; `kind` "relay": in the relay's colors, "signedOut": with sign-out's icon (the window's renderNotice). */
  #alert(text, title = "Already signed in", kind = "account") {
    this.#notice = { title, text, kind, id: (this.#notice?.id ?? 0) + 1 };
    this.#changed();
  }

  /** The toast's message; `act`, what its button does (#message), if it has one. */
  #say(tone, text, act = null) {
    // an error or warning is in the Logs too (the toast cuts it at two lines): `line`, the one a tap on the toast opens at
    let line;
    if (tone === "error" || tone === "warn") {
      line = logLines.slice(-20).findLast((l) => l.slice(10) === text); // logged already (proxy.ts warn)
      if (!line) log(text), (line = logLines[logLines.length - 1]);
    }
    this.#message = { tone, text, line, id: (this.#message?.id ?? 0) + 1, ...(act && { act }) };
    this.#changed();
  }

  /** None of the locations answers here, as the last look heard (not one under way). */
  #noneAnswer() {
    const sv = this.#servers.summary(this.#countries);
    return !!sv?.looked && !sv.checking && sv.ok === 0;
  }

  /** With Firefox VPN blocked here: the relay's button, its setup's if there's none yet; none on a TV (its apps don't trust relay mode). */
  #relayAct() {
    if (this.#android?.tv) return null;
    return this.#relay() ? { kind: "relay" } : { kind: "setupRelay" };
  }

  /**
   * The VPN's connections fail while the network's fine (proxy.ts onServerTrouble): the server in use is looked at, and
   * if it's silent, all of them (servercheck.ts trouble). Another of the location's servers answers: connected to it.
   * The location's blocked here now: "Fastest here" moves on to the quickest that answers by itself, else the toast
   * says so, its button to that one, or to the relay when none answers. One look at a time.
   */
  async #serverTrouble() {
    const country = this.#active;
    const server = this.#conn?.server;
    if (!country || country === RELAY_ROW || !server || this.#busy || this.#lost || this.#troubleRun) return;
    this.#troubleRun = this.#servers.trouble(this.#countries, country, server);
    let found;
    try {
      found = await this.#troubleRun;
    } finally {
      this.#troubleRun = null;
    }
    // moved meanwhile, or off: what was found is the Locations', not the toast's
    if (!found || found.kind === "fine" || this.#active !== country || this.#busy || this.#conn?.server !== server) return;
    const name = label(country);
    if (found.kind === "server") {
      log(`server: ${server.hostname} doesn't answer on this network now; another of ${country.code}'s does`);
      return void this.connect(this.#viaFastest ? FASTEST_CODE : country.code);
    }
    if (found.to && this.#viaFastest) {
      log(`server: ${country.code} got blocked on this network; to the quickest that answers`);
      await this.connect(FASTEST_CODE);
      if (this.#active && this.#active !== country) this.#say("ok", `${name} got blocked on this network · moved to ${label(this.#active)}`);
      return;
    }
    if (found.to) this.#say("warn", `${name} got blocked on this network`, { kind: "connect", code: found.to.code, from: country.code });
    else if (this.#settings.autoFailover !== false && this.#relay() && !this.#android?.tv) {
      recordDirectBlocked(true);
      if (this.#settings.failoverOrder === "direct-fronting-relay") rotateFront();
      log(`failover: all Firefox VPN locations got blocked on this network; switching to Relay + Fronting`);
      await this.connect(RELAY_CODE);
      if (this.#active === RELAY_ROW) this.#say("ok", `${name} got blocked on this network · switched to Relay + Fronting`);
    } else this.#say("error", `${name} got blocked on this network, as all of Firefox VPN's locations are`, this.#relayAct());
  }

  /** Cancels any scheduled or in-flight automatic post-connect network check. */
  #cancelPostConnectCheck() {
    this.#postCheckGen++;
    if (this.#postCheckTimer) {
      clearTimeout(this.#postCheckTimer);
      this.#postCheckTimer = null;
    }
  }

  /**
   * Schedules an automatic post-connect network check (sites reachability, Anti-DPI status, and
   * IP/DNS leak test) right after connecting, without slowing down the connect itself.
   */
  #schedulePostConnectCheck() {
    this.#cancelPostConnectCheck();
    if (process.env.FOXHOLE_NO_AUTO_CHECK === "1" || this.#settings.postConnectCheck === false) return;
    const country = this.#active;
    const server = this.#conn?.server;
    // Skip against local mock test servers (127.0.0.1) so unit tests keep deterministic timing
    if (!country || server?.hostname === "127.0.0.1") return;
    const gen = this.#postCheckGen;
    this.#postCheckTimer = setTimeout(() => {
      this.#postCheckTimer = null;
      void this.#runPostConnectCheck(gen, country, server, false);
    }, 1500);
    this.#postCheckTimer.unref?.();
  }

  /** Runs the post-connect network check (auto or manual) and records the report for Settings. */
  async #runPostConnectCheck(gen, country, server, manual) {
    const via = this.via();
    if (gen !== this.#postCheckGen || this.#active !== country || !via || this.#busy || this.#lost) return null;
    const relay = this.#relayOn();
    const expected = !relay && /^[A-Z]{2}$/i.test(country.code) ? country.code.toUpperCase() : null;
    this.#netCheckRunning = true;
    this.#changed();
    let report;
    try {
      report = await postConnectCheck({
        proxy: via,
        expectedCountry: expected,
        routeLabel: label(country),
        serverHost: server?.hostname ?? null,
        relayMode: relay,
      });
    } catch (err) {
      log(`netcheck: ${err.message}`);
      return null;
    } finally {
      this.#netCheckRunning = false;
      this.#changed();
    }
    if (gen !== this.#postCheckGen || this.#active !== country || this.#busy || this.#lost) return null;
    this.#netCheckReport = report;
    if (!relay && server && report.services.speedKbps > 0) this.#servers.recordSpeed(server, report.services.speedKbps);
    // Feed real post-connect check outcome into the on-device Smart Learning bandit arm
    const activeSmart = currentSmartDecision();
    if (this.#settings.antiDpiMode === "smart" && activeSmart) {
      const ratio = report.services.ok / Math.max(1, report.services.total);
      const reward = report.status === "ok" ? 0.85 + 0.15 * ratio : report.status === "degraded" ? 0.35 : 0;
      recordSmartArmOutcome(activeSmart.arm.id, {
        ok: report.status === "ok",
        handshakeMs: report.services.avgMs || undefined,
        reward,
        weight: 0.75,
      });
    }
    this.#changed();
    if (!report.needsSwitch) {
      this.#say("ok", report.summary);
      return report;
    }
    // Route is blocked, severely degraded, or leaking: find the best alternative route
    const alt = !relay ? this.#servers.best(this.#countries, country) : null;
    if (!manual && this.#settings.autoFailover !== false && report.status === "blocked" && (this.#viaFastest || !relay)) {
      if (alt) {
        log(`netcheck: ${country.code} blocked after connect; automatically switching to ${alt.code}`);
        await this.connect(this.#viaFastest ? FASTEST_CODE : alt.code);
        if (this.#active && this.#active !== country) this.#say("ok", `${report.summary} · switched to ${label(this.#active)}`);
        return report;
      }
      if (!relay && this.#relay() && !this.#android?.tv) {
        recordDirectBlocked(true);
        if (this.#settings.failoverOrder === "direct-fronting-relay") rotateFront();
        log("netcheck: all direct routes blocked after connect; automatically switching to Relay + Fronting");
        await this.connect(RELAY_CODE);
        if (this.#active === RELAY_ROW) this.#say("ok", "Direct VPN blocked · switched to Relay + Fronting");
        return report;
      }
    }
    const act = alt ? { kind: "connect", code: alt.code, from: country.code } : !relay ? this.#relayAct() : null;
    this.#say(report.status === "leak" || report.status === "blocked" ? "error" : "warn", report.summary, act);
    return report;
  }

  /** Settings → Post-connect network check: runs the network check immediately on demand. */
  async runNetworkCheck() {
    if (this.#netCheckRunning) return this.#netCheckView();
    if (!this.#active || !this.via()) {
      this.#say("warn", "Connect first to check the network");
      return null;
    }
    const gen = this.#postCheckGen;
    await this.#runPostConnectCheck(gen, this.#active, this.#conn?.server ?? null, true);
    return this.#netCheckView();
  }

  /** Settings → Diagnostics: runs a live DPI probe + ECH & DNS poisoning check and stores results in state. */
  async runDpiTest() {
    if (this.#dpiTestRunning) return this.#dpiTestView();
    const srv = this.activeServer() ?? this.#countries.flatMap((c) => c.servers).find((s) => !s.quarantined) ?? null;
    const target = srv && srv.hostname !== "127.0.0.1"
      ? { host: srv.hostname, port: srv.port, ip: srv.ip }
      : { host: "p.m1.fastly-masque.net", port: 2499 };
    this.#dpiTestRunning = true;
    this.#changed();
    try {
      this.#dpiTestReport = await probeDpi(target);
      return this.#dpiTestView();
    } catch (err) {
      log(`dpi: ${err.message}`);
      return null;
    } finally {
      this.#dpiTestRunning = false;
      this.#changed();
    }
  }

  #netCheckView() {
    const r = this.#netCheckReport;
    if (!r) return null;
    return {
      status: r.status,
      summary: r.summary,
      route: r.route,
      dpiStrategy: r.dpiStrategy,
      ok: r.services.ok,
      total: r.services.total,
      avgMs: r.services.avgMs,
      speedKbps: r.services.speedKbps,
      leakStatus: r.leak.status,
      leakReasons: r.leak.reasons,
      at: r.at,
    };
  }

  #dpiTestView() {
    const r = this.#dpiTestReport;
    if (!r) return null;
    return {
      host: r.host,
      verdict: r.verdict,
      recommended: r.recommended,
      echAvailable: r.echAvailable,
      echPublicName: r.echPublicName,
      dnsPoisoned: r.dnsPoisoned,
      results: r.results.map((x) => ({ strategy: x.strategy, ok: x.ok, ms: x.ms })),
      at: r.at,
    };
  }

  /** Verifies the live VPN tunnel after a network/operator switch and automatically reconnects if it stopped answering. */
  async #verifyAfterNetworkSwitch() {
    if (this.#settings.autoReconnect === false) return;
    const country = this.#active;
    const conn = this.#conn;
    if (!country || !conn || this.#busy || this.#lost) return;
    const relay = this.#relayOn();
    const ok = await (relay ? relayCheck({ relay: conn.relay, server: null }) : conn.server ? checkVpn(conn, conn.server) : Promise.resolve())
      .then(() => true, () => false);
    if (ok || this.#active !== country || this.#busy || this.#lost) return;
    log(`network switch: active route ${country.code} stopped answering; reconnecting automatically`);
    this.#say("warn", "Network changed · reconnecting…");
    await this.connect(this.#viaFastest ? FASTEST_CODE : country.code);
  }

  /** Starts or stops the silent dead-tunnel watchdog interval. */
  #syncWatchdog() {
    if (this.#settings.tunnelWatchdog === false) {
      if (this.#watchdogTimer) {
        clearInterval(this.#watchdogTimer);
        this.#watchdogTimer = null;
      }
      return;
    }
    if (this.#watchdogTimer) return;
    this.#watchdogTimer = setInterval(() => void this.#watchdogTick(), 45_000);
    this.#watchdogTimer.unref?.();
  }

  /** Probes an idle tunnel and refreshes the warm pool + reconnects if it silently stopped answering. */
  async #watchdogTick() {
    if (this.#settings.tunnelWatchdog === false || this.#watchdogChecking) return;
    const country = this.#active;
    const conn = this.#conn;
    if (!country || !conn || !conn.server || this.#busy || this.#lost || this.#relayOn()) return;
    if (Date.now() - lastTunnelActivityAt() < 45_000) return;
    this.#watchdogChecking = true;
    try {
      const ok = await checkVpn(conn, conn.server).then(() => true, () => false);
      if (ok || this.#active !== country || this.#busy || this.#lost) return;
      log(`watchdog: silent dead tunnel detected on ${country.code}; refreshing warm pool and reconnecting`);
      refreshWarmPool(conn.server);
      this.#say("warn", "Silent tunnel drop detected · reconnecting…");
      await this.connect(this.#viaFastest ? FASTEST_CODE : country.code);
    } finally {
      this.#watchdogChecking = false;
    }
  }

  /** True when `err` indicates the current account's monthly VPN data quota is exhausted. */
  #quotaExceeded(err) {
    if (!err) return false;
    if (err instanceof GuardianError && (err.status === 429 || err.status === 402)) return true;
    return /quota|data limit|monthly limit|bandwidth.*limit|exhausted/i.test(String(err.message ?? ""));
  }

  /** Finds the next signed-in account that hasn't hit its quota yet, or null. */
  #nextQuotaAccount() {
    if (this.#settings.autoAccountSwitch === false) return null;
    const cur = this.#accounts.current;
    const others = this.#ids().filter((id) => id !== cur && !this.#quotaTried.has(id));
    if (!others.length) return null;
    // Prefer an account known to have remaining data, otherwise any untried account that isn't signed out
    const withData = others.find((id) => {
      const o = this.#others.get(id);
      return o?.usage && (o.usage.unlimited || o.usage.remaining > 0);
    });
    return withData ?? others.find((id) => this.#others.get(id)?.error !== "signed out") ?? null;
  }

  #canSwitchAccountForQuota() {
    return !this.#quotaSwitching && this.#nextQuotaAccount() !== null;
  }

  /** Switches to another signed-in account when the active account's quota runs out, and reconnects automatically. */
  async #switchAccountForQuota(targetCode) {
    if (this.#quotaSwitching || this.#settings.autoAccountSwitch === false) return false;
    const cur = this.#accounts.current;
    this.#quotaTried.add(cur);
    const next = this.#nextQuotaAccount();
    if (!next) return false;
    this.#quotaSwitching = true;
    try {
      log(`account failover: quota exhausted on ${cur}; switching to ${next}`);
      this.#say("warn", "VPN quota reached · switching to another account…");
      if (this.#active) await this.disconnect();
      this.#saveAccounts({ ...this.#accounts, current: next });
      this.#switchTo = next;
      this.#afterToken = () => void this.connect(targetCode);
      void this.#resignIn();
      return true;
    } finally {
      this.#quotaSwitching = false;
    }
  }

  #note(where, tone, text) {
    if (where === "split") this.#splitNote = { tone, text };
    else if (where === "shield") this.#shieldNote = { tone, text };
    else this.#settingsNote = { tone, text };
    this.#changed();
  }

  #changed() {
    this.emit("change");
  }

  /** Everything the window shows. */
  state() {
    const u = this.#conn?.usage;
    const sp = this.#settings.split;
    const listed = new Set(sp.rules.map((r) => r.match));
    const gc = this.#globalCountry;
    return {
      version: VERSION,
      news: newNotice(), // the hot config's notice, till the window has shown it (newsShown)
      // Foxhole's news (news.ts NewsState): how many posts there are and how many not shown here yet, and the one to
      // bring up now, in a dialog, till it's closed (postSeen); null while there are none. The rest are asked for (posts)
      posts: this.#news(),
      // Reduce Motion (motion.ts): whether to draw without animations, 3D or blur, why, and the notice to show once
      motion: motionView(this.#settings.motion, this.#motionSystem ?? systemWas(this.#settings.motion)),
      badges: badges(), // the cards' New and Updated (badges.ts), by card: till clicked 5 times or 2 weeks have gone by
      netRules: this.#settings.networks ?? {},
      update: this.#updates?.state() ?? null,
      platform: process.platform,
      auth: this.#auth,
      email: this.#email,
      // here: whether its servers answer on this network (servercheck.ts Here), null for the relay and while not known
      countries: this.#shownRows().map((c) => this.#rowView(c)),
      servers: this.#servers.summary(this.#countries), // the Locations' head: a look under way, or how many answer

      listError: this.#listError,
      selected: this.#selected,
      active: this.#active?.code ?? null,
      global: this.#global || this.#leavingGlobal ? (gc?.code ?? null) : null,
      globalOn: !!this.#global || this.#leavingGlobal,
      busy: this.#busy,
      connecting: this.#connecting,
      offline: this.#offline && { ...this.#offline, checking: this.#offlineLook }, // a connect waiting for the internet
      lost: this.#active ? this.#lost : null, // connected, and the internet's gone ("offline") or abroad's cut off ("cut")
      message: this.#message,
      usage: usageView(u),
      accounts: this.#accountList(),
      avatars: [...this.#avatars.values()].filter(Boolean).length, // more pictures: the window asks for them (avatars)
      firefoxEmail: this.#firefoxEmail,
      low: this.#low(),
      notice: this.#notice,
      entitled: this.#entitled,
      unentitledAsk: this.#unentitledAsk,
      switched: this.#switched,
      tv: !!this.#android?.tv,
      tvWait: this.#tvView(),
      share: this.#shareView(),
      phoneApp: !!this.#phoneApk, // "Foxhole on your phone": a computer's
      phone: this.#phoneApk ? this.#phoneView() : null,
      net: this.#net ?? null,
      netChecking: this.#net === undefined,
      ip: this.#ip ?? null,
      ipChecking: this.#ip === undefined,
      // Raman Fox: the phone's own proxy (#internal) has no address to show: it's whole-system mode's alone
      proxy: this.#active ? (this.#internal() ? { addr: "", shared: false, internal: true } : { addr: this.#proxyAddr(), shared: this.#host === "0.0.0.0" }) : null,
      splitSummary: splitSummary(sp),
      // the relay's auth key stays in the main process, out of the window; the id (it's in a URL) and whether a key is set are shown
      helper: ["linux", "darwin", "win32"].includes(process.platform) ? helperInstalled() : null, // null: no network helper here
      wantGlobal: !this.#settings.proxyOnly, // the mode shown while off
      settings: {
        ...this.#settings,
        relay: this.#settings.relay ? { deploymentId: this.#settings.relay.deploymentId, set: true } : null,
        shadowsocks: this.#settings.shadowsocks
          ? {
              host: this.#settings.shadowsocks.host,
              port: this.#settings.shadowsocks.port,
              method: this.#settings.shadowsocks.method,
              name: this.#settings.shadowsocks.name ?? null,
              plugin: this.#settings.shadowsocks.plugin ?? null,
              pluginHost: this.#settings.shadowsocks.pluginHost ?? null,
              pluginPath: this.#settings.shadowsocks.pluginPath ?? null,
              pluginTls: this.#settings.shadowsocks.pluginTls === true,
              set: true,
            }
          : null,
      },
      lanIp: lanIp(),
      shareTg: this.#telegram(),
      smartDns: SMART_DNS ? { on: !!this.#smartDns, error: this.#smartDnsError, yields: this.#smartDnsYields } : null, // null: not on a phone
      smartRouter: GATEWAY ? { on: !!this.#gateway, error: this.#gatewayError, needsHelper: this.#routerNeedsHelper } : null,
      fwHint: this.#fwHint,
      settingsNote: this.#settingsNote,
      split: {
        default: sp.default,
        defaultHits: hits.get("") ?? 0,
        smart: countryOf(sp), // "ir", "ru" or null: whose sites go direct
        probe: !!sp.probe,
        push: !!sp.push, // notifications around the VPN (the phone's switch)
        vpnDns: !sp.dnsLocal, // Raman Fox: DNS through the VPN (the phone's switch)
        smartHits: smartHits(sp),
        rules: sp.rules.map((r) => ({ ...r, hits: hits.get(r.match) ?? 0, app: appOf(r.match) !== null ? this.#appName(appOf(r.match)) : null })),
        recent: recentSites.filter((s) => !listed.has(s)).slice(0, 30),
        apps: this.#apps.filter((a) => !listed.has(`app:${a.id}`)),
        appsLoading: this.#appsLoading,
        canTypeApp: !this.#android, // a computer's rules take any app's name, one not running too; Android's name installed ones
        icons: [...this.#icons.values()].filter(Boolean).length, // more drawn: the window asks for them (appIcons)
      },
      splitNote: this.#splitNote,
      shield: this.#shieldView(),
      shieldNote: this.#shieldNote,
      pw: this.#pw,
      relayOn: this.#relayOn(),
      relayStats: this.#relayOn() ? { ...relayStats } : null,
      caOk: this.#caOk ?? null,
      trustAsk: this.#trustAsk,
      restoring: this.#restoring,
      blocked: this.#blocked,
      blockedRegion: this.#blockedRegion,
      blockedHost: this.#blockedHost,
      relayGot: this.#relayGot,
      relayTest: this.#relayTest,
      relayOld: this.#relayOld,
      operator: operatorSummary(),
      netCheck: { running: this.#netCheckRunning, report: this.#netCheckView() },
      dpiTest: { running: this.#dpiTestRunning, report: this.#dpiTestView() },
      cleanIp: { running: this.#cleanIpRunning, report: this.#cleanIpReport },
      liveStats: this.#active ? this.#liveStats : null,
      ping: this.#active ? this.#ping : null,
      outboundTest: { running: this.#outboundTestRunning, result: this.#outboundTestResult },
      speedTest: { running: this.#speedTestRunning, progress: this.#speedTestProgress, error: this.#speedTestError, history: this.#speedHistory },
    };
  }
}
