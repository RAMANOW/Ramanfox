// Foxhole's own Mozilla sign-in (accounts.ts): Mozilla's page as Firefox opens it for its VPN, in a window of its own,
// as the phone app has it (mobile's ui/SignIn.kt). signin.cjs answers its WebChannel as Firefox would, and the session it hands
// over goes to `done` once Mozilla has confirmed it (fxalogin.ts PageSignIn): the app adds it to the accounts (main.js),
// and its internal sign-in app hands it to the terminal's foxhole (start.js). The page talks to Firefox only: the window
// says it's Firefox. A fresh, in-memory session each time, nothing left behind.
// Once the user's part is over, Foxhole's own page covers Mozilla's (signinpage.js, put in each page of the sign-in):
// "One moment…" while Mozilla's asked whether the sign-in's confirmed, then "Signed in" till the window closes by itself.
import { BrowserWindow, ipcMain, shell } from "electron";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PageSignIn } from "./dist/fxalogin.js";

/** Foxhole's part in Mozilla's page (in the page's own world, as signin.cjs's): what covers it once the user's part is over. */
const PAGE = readFileSync(new URL("signinpage.js", import.meta.url), "utf8");

/** The window's words in Settings' language, for its tag `t` (foxholeWords): its title, and what covers Mozilla's page. */
export const signInWords = (t) => ({
  title: t`Sign in to your Mozilla account`,
  wait: t`One moment…`,
  done: t`Signed in`,
  doneText: t`Foxhole is finishing up. This page closes by itself.`,
});

/** Firefox on Windows, a version of now (a new one comes every 4 weeks; 144 came out 2025-10-14). */
const firefoxUa = () => {
  const v = 144 + Math.floor((Date.now() - Date.UTC(2025, 9, 14)) / (28 * 86_400_000));
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:${v}.0) Gecko/20100101 Firefox/${v}.0`;
};
const B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
/** 43 base64url characters, as a SHA-256 in base64url: what the page takes for the OAuth state and PKCE challenge. */
const random43 = () => Array.from({ length: 43 }, (_, i) => B64URL[Math.floor(Math.random() * 64) & (i === 42 ? 0x3c : 0x3f)]).join("");
/** The page Firefox opens to sign in for its VPN. Its OAuth code goes unused (no one has the challenge's verifier). */
const signInUrl = () =>
  `https://accounts.firefox.com/?${new URLSearchParams({
    context: "oauth_webchannel_v1", service: "vpn", client_id: "5882386c6d801776", state: random43(), code_challenge: random43(),
    code_challenge_method: "S256", access_type: "offline", response_type: "code", action: "email", entrypoint: "foxhole",
  })}`;

/** Mozilla's own sites (and the Google and Apple sign-ins it offers) open in the sign-in; any other link, in the browser. */
const SIGN_IN_HOSTS = /^https:\/\/([\w-]+\.)*(firefox\.com|mozilla\.org|mozilla\.com|google\.com|gstatic\.com|apple\.com)(\/|:|$)/;
/** Mozilla's sign-in itself: where its channel's heard, and Foxhole's part goes. */
const MOZILLA = /^https:\/\/accounts\.firefox\.com(\/|$)/;
let signInWin = null;
let page = null; // what the window's page handed over (PageSignIn), till it's given to `done` and the window's closed
let tell = () => {}; // Foxhole's word to its part in the window's page (signinpage.js foxholeSignInPage)

/**
 * Opens the sign-in window (or brings it up): `done` gets the session once Mozilla has confirmed it, as by a code from
 * the email; `closed`, once the window's closed and what it handed over has been looked at a last time. `words`
 * (signInWords), in a language read right to left (`rtl`) or not, and Reduce Motion (`calm`), for what covers Mozilla's
 * page from then on. `show` false: a test's window, drawn off screen.
 */
export function openSignIn({ words = {}, rtl = false, calm = false, parent, done, closed = () => {}, show = true }) {
  if (signInWin) return signInWin.focus();
  const handed = (page = new PageSignIn((account) => {
    said({ state: "done" }); // the user's part is over: the page says so till the app's signed in with it (closeSignIn)
    done(account);
  }));
  const win = (signInWin = new BrowserWindow({
    width: 520, height: 760, parent, title: words.title, show, backgroundColor: "#ffffff", autoHideMenuBar: true,
    webPreferences: { preload: fileURLToPath(new URL("signin.cjs", import.meta.url)), partition: `signin-${Date.now()}`, sandbox: true, contextIsolation: true, offscreen: !show },
  }));
  const wc = win.webContents;
  const said = (tell = (m) => {
    if (win.isDestroyed() || !MOZILLA.test(wc.getURL())) return;
    void wc.executeJavaScript(`window.foxholeSignInPage && window.foxholeSignInPage(${JSON.stringify(m)})`).catch(() => {}); // the page gone meanwhile
  });
  wc.setUserAgent(firefoxUa());
  wc.setWindowOpenHandler(({ url }) => {
    if (SIGN_IN_HOSTS.test(url)) void wc.loadURL(url);
    else void shell.openExternal(url);
    return { action: "deny" };
  });
  wc.on("will-navigate", (e, url) => {
    if (SIGN_IN_HOSTS.test(url)) return;
    e.preventDefault();
    void shell.openExternal(url);
  });
  // Foxhole's part, in each of Mozilla's pages (its first is the edge's check of the browser), with its words; a page
  // loaded once the session's given says so from the start
  wc.on("dom-ready", () => {
    if (!MOZILLA.test(wc.getURL())) return;
    void wc.executeJavaScript(PAGE).then(() => said({ words, rtl, calm, ...(handed.given && { state: "done" }) }), () => {});
  });
  win.on("closed", () => {
    if (signInWin === win) signInWin = null;
    if (tell === said) tell = () => {};
    // the code typed, but the page's last step failed (its red alert) or the window closed first: Mozilla says
    void handed.closed().finally(() => {
      if (page === handed) page = null;
      closed();
    });
  });
  void win.loadURL(signInUrl());
}

/**
 * Closes the window once what it handed over was given to `done` and the app's sign-in with it is over (main.js, on
 * each state, its auth `stage`): signed in, or it can't be for now, which the main window says (PageSignIn settled).
 */
export function closeSignIn(stage) {
  if (page?.settled(stage)) signInWin?.close();
}

ipcMain.on("signin", (e, json) => {
  if (!signInWin || e.sender !== signInWin.webContents || !MOZILLA.test(e.senderFrame?.url ?? "")) return;
  let m;
  try {
    m = JSON.parse(json);
  } catch {
    return;
  }
  const asked = page;
  if (m?.t === "login") asked.login(m.account);
  else if (m?.t === "done") {
    // the page's last step, once the sign-in is confirmed (as by a code from the email): given, the window stays till
    // the app's signed in with it; with no session to give (the page never handed one over), there's nothing to wait for
    asked.confirmed();
    if (!asked.given) signInWin.close();
  } else if (m?.t === "wait") {
    // the page has heard from Mozilla that the user's part is over, and covers itself ("One moment…"): Mozilla's asked
    // at once. Confirmed, the session's given (and the page told, above); not, Mozilla's page is shown again
    const n = Number.isSafeInteger(m.n) ? m.n : 0;
    void asked.look().then((yes) => yes === false && asked === page && tell({ state: "none", n }));
  }
});
