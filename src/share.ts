// Sharing Foxhole with the family's other devices, with no internet: its settings (the relay, split tunneling's sites)
// in a link, and on Android the app itself. The sharing device shows a QR code of its page on the local network (its
// Wi-Fi, or its phone's hotspot): a phone's camera opens it, to download the app (from an Android phone, its own APK)
// and to open the settings in Foxhole. The settings ride in the page link's #fragment, which a browser never sends:
// the page only hands them on. Elsewhere, the link goes as text (foxhole://settings?d=…), pasted into Foxhole.
// A computer's page gives the Android app too, got for the phone (the desktop app's "Foxhole on your phone",
// gui/phoneapk.js): the page waits while it comes, then the phone, Foxhole on it, signs in from the computer.
import { createReadStream, statSync } from "node:fs";
import http from "node:http";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { deploymentId, keyOk } from "./relaysetup.js";
import { DEFAULTS, parseSettings, type Settings } from "./settings.js";
import { appOf, type Split } from "./split.js";
import { sanitizeImportedProfiles, type SharedProfile } from "./netprofile.js";

/** The port the page waits on (the TV's sign-in has 47533). */
export const SHARE_PORT = 47534;
const PACKAGE = "com.ramanow.ramanfox"; // Raman Fox's applicationId (Foxhole's: io.github.diercohen.foxhole)

/** What a link carries: split tunneling with its sites (apps are each device's own), the relay, or both. */
export interface Shared {
  split?: Split;
  relay?: { deploymentId: string; authKey: string };
  profiles?: SharedProfile[];
}

/** Split tunneling as it's shared: its sites, not its apps; null when it's as it comes, with nothing to share. Pure. */
function sharedSplit(split: Split): Split | null {
  const { push: _, dnsLocal: __, ...rest } = split; // notifications around the VPN, DNS through it: this device's own choices
  const s = { ...rest, rules: split.rules.filter((r) => appOf(r.match) === null) };
  return s.rules.length || s.smart || s.probe || s.default !== "vpn" ? s : null;
}

/** The link's data: `s`'s split tunneling and, with `relay`, its relay, deflated, in base64url; null if neither is set. Pure. */
export function shareData(s: Settings, relay: boolean): string | null {
  const split = sharedSplit(s.split);
  const shared: Shared = { ...(split && { split }), ...(relay && s.relay && { relay: s.relay }) };
  return shared.split || shared.relay ? deflateRawSync(JSON.stringify(shared)).toString("base64url") : null;
}

/** The link to paste into Foxhole. Pure. */
export const shareLink = (data: string): string => `foxhole://settings?d=${data}`;

/** A foxhole://settings?d=… link carrying learned Smart AI operator profiles & clean IPs; null when empty. Pure. */
export function exportProfilesLink(profiles: SharedProfile[]): string | null {
  const clean = sanitizeImportedProfiles(profiles);
  if (!clean.length) return null;
  return shareLink(deflateRawSync(JSON.stringify({ profiles: clean })).toString("base64url"));
}

/** The settings in a link (foxhole://settings?d=…, or the page's http://…/#…), or in its data alone; null if none. Pure. */
export function parseShared(text: string): Shared | null {
  const t = text.replace(/\s+/g, ""); // a messenger may have broken it into lines
  const data = t.match(/(?:[?&]d=|#)([\w-]+)$/)?.[1] ?? (/^[\w-]+$/.test(t) ? t : null);
  if (!data) return null;
  try {
    // a link may come from any web page (Android opens Foxhole with it): no more than 1 MB out of it
    const o = JSON.parse(inflateRawSync(Buffer.from(data, "base64url"), { maxOutputLength: 1 << 20 }).toString("utf8"));
    if (!o || typeof o !== "object") return null;
    const s = parseSettings(JSON.stringify({ split: o.split, relay: o.relay })); // each part checked as the settings file's
    if (s.relay && (deploymentId(s.relay.deploymentId) !== s.relay.deploymentId || !keyOk(s.relay.authKey))) return null; // as the setup takes them
    const split = o.split ? sharedSplit(s.split) : null;
    const profiles = o.profiles ? sanitizeImportedProfiles(o.profiles) : [];
    const hasProfiles = profiles.length > 0;
    return split || s.relay || hasProfiles
      ? { ...(split && { split }), ...(s.relay && { relay: s.relay }), ...(hasProfiles && { profiles }) }
      : null;
  } catch {
    return null;
  }
}

/** What `sh` sets, a line each, as it would here (`mine`: what's set already). Pure. */
export function sharedWhat(sh: Shared, mine: Settings = DEFAULTS): string[] {
  const what: string[] = [];
  if (sh.relay) {
    const id = sh.relay.deploymentId;
    const same = mine.relay?.deploymentId === id && mine.relay.authKey === sh.relay.authKey;
    what.push(`VPN relay ${id.slice(0, 8)}…${id.slice(-4)}${same ? ", yours already" : mine.relay ? ", in place of yours" : ""}`);
  }
  if (sh.split) {
    const t = sh.split, own = mine.split;
    const fresh = t.rules.filter((r) => !own.rules.some((x) => x.match === r.match && x.via === r.via)).length;
    const parts = [
      ...(t.default !== own.default ? [t.default === "direct" ? "only the sites listed use the VPN" : "every other site through the VPN"] : []),
      ...(t.smart === "ru" ? ["Russian sites direct"] : t.smart ? ["Iranian sites direct"] : []),
      ...(t.probe && (t.smart ?? own.smart) !== "ru" ? ["Save data"] : []), // Iran's: with Russia's it's only kept
      ...(t.rules.length ? [`${t.rules.length} site${t.rules.length === 1 ? "" : "s"}${fresh < t.rules.length ? ` (${fresh} new)` : ""}`] : []),
    ];
    what.push(`Split tunneling: ${parts.join(", ") || "as yours is"}`);
  }
  if (sh.profiles?.length) {
    what.push(`Smart profiles: ${sh.profiles.length} operator${sh.profiles.length === 1 ? "" : "s"}`);
  }
  return what;
}

/**
 * `mine` with `sh` imported: its relay in place of mine, its sites with my rules (its own win), its default, its
 * country's sites direct in place of mine (none there: mine), and its save data turned on (not mine off); and what that
 * does, said. Pure.
 */
export function importPlan(mine: Settings, sh: Shared): { split?: Split; relay?: Shared["relay"]; profiles?: SharedProfile[]; what: string[] } {
  const t = sh.split, own = mine.split;
  const split: Split | undefined = t && {
    default: t.default,
    rules: [...own.rules.filter((r) => !t.rules.some((x) => x.match === r.match)), ...t.rules],
    ...((t.smart ?? own.smart) && { smart: t.smart ?? own.smart }),
    ...((own.probe || t.probe) && { probe: true }),
    ...(own.push && { push: true }),
    ...(own.dnsLocal && { dnsLocal: true }),
  };
  return { ...(split && { split }), ...(sh.relay && { relay: sh.relay }), ...(sh.profiles?.length && { profiles: sh.profiles }), what: sharedWhat(sh, mine) };
}

export interface ShareServer {
  close(): void;
}

/** The APK the page gives, as it is when asked: here (`file`), else on its way here (a computer's: gui/phoneapk.js), or not got. */
export interface ApkNow {
  file: string | null;
  version: string | null;
  getting?: boolean; // on its way here: the page waits for it
  progress?: number | null; // how far it's come, in percent
  error?: string | null; // why it couldn't be got
}

/** A t`…` tag: the page's words in the app's language (fa.js foxholeWords); the English as written by default. */
export type Words = (strings: TemplateStringsArray, ...values: unknown[]) => string;
const ENGLISH: Words = (strings, ...values) => strings.reduce((out, s, i) => out + String(values[i - 1]) + s);

/**
 * Serves the page a phone's camera opens from the QR code, on `port` of every interface, and `apk` for it to download:
 * Android's own (its file, of `version`), or a computer's, got for the phone (a function: as it is at each ask). The
 * page of a `computer` waits while the app comes, says how the phone signs in from there after, and tells an iPhone
 * what works for it. `t` and `lang`: the page's words and language. A download under way when it's closed still finishes.
 */
export async function serveShare(opts: { name: string; version?: string; apk: string | null | (() => ApkNow); computer?: boolean; t?: Words; lang?: string; port?: number }): Promise<ShareServer> {
  const now = (): ApkNow => (typeof opts.apk === "function" ? opts.apk() : { file: opts.apk, version: opts.version ?? null });
  const server = http.createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0];
    const apk = now();
    let size = 0;
    try {
      size = apk.file ? statSync(apk.file).size : 0;
    } catch {
      /* gone: updated meanwhile */
    }
    const file = size && apk.version ? `/RamanFox-${apk.version}.apk` : null;
    if (req.method !== "GET") return void res.writeHead(405).end();
    if (file && path === file) {
      res.writeHead(200, { "content-type": "application/vnd.android.package-archive", "content-length": size, "content-disposition": `attachment; filename="RamanFox-${apk.version}.apk"` });
      return void createReadStream(apk.file as string).on("error", () => res.destroy()).pipe(res);
    }
    if (path !== "/") return void res.writeHead(404).end();
    const html = page({ name: opts.name, apk, href: file, size, computer: !!opts.computer, t: opts.t ?? ENGLISH, lang: opts.lang ?? "en" });
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(html);
  });
  await new Promise<void>((resolve, reject) => server.once("error", reject).listen(opts.port ?? SHARE_PORT, "0.0.0.0", () => resolve()));
  return { close: () => void server.close() };
}

/**
 * The page: the app to download (where it's found, or how far it's come to the computer), and the settings in its
 * #fragment to open in Foxhole.
 */
function page(o: { name: string; apk: ApkNow; href: string | null; size: number; computer: boolean; t: Words; lang: string }): string {
  const { apk, t } = o;
  const from = o.name.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const there = `<b>${from || "Foxhole"}</b>`;
  const mb = Math.round(o.size / 1e6);
  // a computer's: the app's still on its way to it, or it couldn't get it; the page asks again every few seconds
  const wait = !o.href && o.computer;
  const get = o.href && o.computer
    ? `<a class="btn" href="${o.href}">${t`Download Foxhole ${apk.version}`}</a>
<ol>${t`<li>Chrome warns before it downloads an app from outside Google Play: tap <b>Keep</b>, then <b>Download anyway</b>.</li>`}
${t`<li>Open it, and let Chrome install apps when Android asks. Then tap <b>Install</b>.</li>`}
${t`<li>Open Foxhole and tap <b>Sign in from another device</b>: ${there} signs it in.</li>`}</ol>
<p class="fine">${t`For Android phones and TVs · ${mb} MB, from ${there} over this Wi-Fi: no internet needed.`}</p>`
    : o.href
      ? `<a class="btn" href="${o.href}">${t`Download Foxhole ${apk.version}`}</a>
<p class="fine">${t`For Android phones and TVs · ${mb} MB. Chrome warns before it downloads an app from outside Google Play: tap <b>Keep</b>, then <b>Download anyway</b>. Let it install apps when Android asks, install, then come back here.`}</p>`
      : wait && apk.error && !apk.getting
        ? `<p>${t`${there} couldn't get Foxhole for this phone. See why there, and try again: this page follows.`}</p>`
        : wait
          ? `<p class="wait"><i></i>${apk.progress != null ? t`${there} is getting Foxhole for this phone: ${apk.progress}%` : t`${there} is getting Foxhole for this phone…`}</p>
<p class="fine">${t`This page shows its download as soon as it's there.`}</p>`
          : `<p>${t`Foxhole for Android, Windows, Mac and Linux is on <a href="https://github.com/RAMANOW/Ramanfox/releases/latest">GitHub</a>; or get it from a phone that has it, on the same Wi-Fi: <b>Settings → Share Foxhole</b>.`}</p>`;
  // no iPhone app: what a computer's Foxhole can do for one
  const ios = o.computer ? `<p id="ios" hidden>${t`There's no Foxhole for iPhone. Foxhole on ${there} can still open blocked sites on it: there, <b>Settings → Smart DNS for a TV or console</b>.`}</p>` : "";
  return `<!doctype html><html lang="${o.lang === "fa" || o.lang === "ru" ? o.lang : "en"}"${o.lang === "fa" ? ' dir="rtl"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Foxhole</title><style>body{font:17px/1.5 system-ui,sans-serif;background:#07060c;color:#f6f3fb;margin:0;padding:32px 24px;text-align:center}
.btn{display:inline-block;margin:14px 0;padding:14px 26px;border-radius:14px;background:#ff7a1a;color:#fff;font-weight:700;text-decoration:none;border:0;font:inherit}
p{color:#cfc8dc}.fine{font-size:14px;color:#9d95ad}a{color:#ffb070}h3{margin-top:36px}b{unicode-bidi:isolate}
ol{max-width:30em;margin:6px auto;padding-inline-start:1.4em;text-align:start;color:#cfc8dc;font-size:15px}li{margin:6px 0}
.wait i{display:inline-block;width:14px;height:14px;margin-inline-end:10px;border:2px solid #ff7a1a;border-right-color:transparent;border-radius:50%;vertical-align:-2px;animation:s 1s linear infinite}@keyframes s{to{transform:rotate(1turn)}}
input{width:100%;box-sizing:border-box;padding:10px;border-radius:10px;border:1px solid #3a3346;background:#15121d;color:#f6f3fb;font:13px ui-monospace,monospace;direction:ltr}</style></head>
<body><h2>${from ? t`Foxhole from ${from}` : "Foxhole"}</h2><p>${t`Firefox's free VPN, on this device too.`}</p>
<div id="get">${get}</div>${ios}
<div id="s" hidden><h3>${t`Settings from ${from || "Foxhole"}`}</h3><p>${t`Their VPN relay or split tunneling, for Foxhole here.`}</p>
<a class="btn" id="open" hidden>${t`Open in Foxhole`}</a>
<p class="fine">${t`Or copy this link, then in Foxhole: <b>Settings → Import settings</b>.`}</p>
<input id="link" readonly><button class="btn" id="copy" type="button">${t`Copy the link`}</button></div>
<script>var ios=${o.computer}&&/iPhone|iPad|iPod/.test(navigator.userAgent);if(ios){document.getElementById("get").hidden=true;document.getElementById("ios").hidden=false}
else if(${wait})setTimeout(function(){location.reload()},3000);
var d=location.hash.slice(1);if(/^[\\w-]+$/.test(d)){var l="foxhole://settings?d="+d,o=document.getElementById("open");
document.getElementById("s").hidden=false;document.getElementById("link").value=l;
if(/Android/i.test(navigator.userAgent)){o.hidden=false;o.href="intent://settings?d="+d+"#Intent;scheme=foxhole;package=${PACKAGE};S.browser_fallback_url="+encodeURIComponent(location.href)+";end"}
document.getElementById("copy").onclick=function(){var i=document.getElementById("link");i.select();document.execCommand("copy");this.textContent=${JSON.stringify(t`Copied`)}}}</script>
</body></html>`;
}
