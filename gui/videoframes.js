// A video in one of the news' posts (renderer/app.js postVideo) plays in YouTube's or Aparat's own player, in a frame:
// the one thing of the window that's another site's. What such a frame may do, and how it reaches its site.

/** The players' sites: index.html's frame-src has the same two. */
export const VIDEO_FRAMES = { youtube: "https://www.youtube-nocookie.com", aparat: "https://www.aparat.com" };

/**
 * Whether a permission is asked for by Foxhole's own page: the window's main frame, which is a file of the app's. Not
 * a frame in it, whatever it has loaded: a player's own frame of about:blank, or of a blob: or data: address, is the
 * player's all the same.
 */
const own = (details, url) => details?.isMainFrame === true && /^file:/i.test(url ?? "");

/**
 * The window's session, set for them, once. The page is Foxhole's own and may ask what it needs (its camera reads a QR
 * code); a frame in it gets its full screen and nothing else. YouTube's player asks who shows it, by the Referer
 * (with none it plays nothing: its "Error 153"), and a page that's a file sends none: `referer` goes with the player's
 * page. What the players kept the last time (cookies, their storage) is forgotten.
 */
export function guardFrames(ses, referer) {
  ses.setPermissionRequestHandler((_wc, permission, callback, details) => callback(own(details, details?.requestingUrl) || permission === "fullscreen"));
  ses.setPermissionCheckHandler((_wc, permission, origin, details) => own(details, origin) || permission === "fullscreen");
  ses.webRequest.onBeforeSendHeaders({ urls: [`${VIDEO_FRAMES.youtube}/embed/*`] }, (details, callback) => callback({ requestHeaders: { ...details.requestHeaders, Referer: referer } }));
  void ses.clearStorageData({ storages: ["cookies"] }).catch(() => {}); // the page keeps none of its own
  for (const origin of Object.values(VIDEO_FRAMES)) void ses.clearStorageData({ origin }).catch(() => {});
}

/**
 * How the frames reach their sites (Electron's session.setProxy): through Foxhole's own proxy while the VPN's on
 * (`via`: its host and the port it has for the window, the controller's frameVia), as a browser set to it would, the
 * names looked up there too (YouTube's blocked where many of Foxhole's users are); else as the system has it. Nothing
 * else of the window uses the network: its page is a file.
 */
export const frameProxy = (via) => (via ? { mode: "fixed_servers", proxyRules: `socks5://${via.host.includes(":") ? `[${via.host}]` : via.host}:${via.port}` } : { mode: "system" });

/** Keeps the session on `frameProxy` as the VPN comes and goes: returns what's called with each `via` (null: none). */
export function frameRouter(ses) {
  let now = JSON.stringify(frameProxy(null)); // a session starts as the system has it
  return (via) => {
    const config = frameProxy(via);
    if (JSON.stringify(config) === now) return;
    now = JSON.stringify(config);
    // a connection opened the other way isn't used again
    void ses.setProxy(config).then(() => ses.closeAllConnections()).catch(() => {});
  };
}
