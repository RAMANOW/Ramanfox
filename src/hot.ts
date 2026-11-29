// Hot config: fixes for Iran's filtering that can't wait for a release (the 146.75 → 151.101 one needed one), and a
// notice for every user. The developer signs hot.json in the repo with an Ed25519 key (sign-hot.mjs); each run gets it
// from mirrors on three CDNs, through the VPN when connected, else directly, else through the user's relay, and keeps
// the newest that verifies in ~/.config/foxhole-vpn/hot.json. One older than that is refused, so a censor replaying an
// old file can't undo a fix. Without one (or after its "expires") the built-in values hold.
import { createPublicKey, verify } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { log } from "./log.js";
import { userHome } from "./profile.js";
import { MISSING, fetchAnswer } from "./smart.js";

/** What hot.json's "data" sets. */
export interface Hot {
  issued: string; // ISO time: a newer file replaces an older one, never the reverse
  expires?: string; // ISO time from which it's ignored
  notice?: string; // for every user: a dialog in the app, a line in the TUI and the CLI
  /** For Mozilla's hosts, addresses to try after the DNS answer's: one starting with a key adds each value, with its last number when the value ends in "." (dns.ts). */
  fallback?: Record<string, string[]>;
  fronted?: string[]; // more of Google's sites relay mode sends straight to Google (relaymode.ts)
  /**
   * YouTube's ads (youtube.ts), as data only (a leaked key mustn't mean code in every user's YouTube): more keys of its
   * answers to rename, as "adPlacements" is; more parts of its pages to hide, as CSS selectors.
   */
  youtube?: { keys?: string[]; hide?: string[] };
}

/** The developer's key: what it signed is taken, nothing else (its other half stays on the developer's computer). */
export const KEY = createPublicKey({ key: Buffer.from("MCowBQYDK2VwAyEAaI7LDlK8MSWd7EkfjgPqkgVVhFBvFFhmw7aGvppFVsQ=", "base64"), format: "der", type: "spki" });
const REPO = "Diercohen/foxhole-vpn";
/** Where a file of the repo is got from: GitHub's own, jsDelivr on Fastly and on Cloudflare, githack on Cloudflare (all answered from Iran, 2026-11). */
export const mirrorsOf = (path: string): string[] => [
  `https://raw.githubusercontent.com/${REPO}/main/${path}`,
  `https://cdn.jsdelivr.net/gh/${REPO}@main/${path}`,
  `https://testingcf.jsdelivr.net/gh/${REPO}@main/${path}`,
  `https://raw.githack.com/${REPO}/main/${path}`,
];
/**
 * Raman Fox: the developer's signed channels are switched off. Foxhole's hot.json and its news feed are signed by
 * Foxhole's developer and fetched from Foxhole's repo; Raman Fox never fetches them, never reads ones kept on disk, and
 * always runs on its built-in values (signedFile below).
 */
export const HOT_DISABLED = true;
/** Where hot.json is got from. */
export const MIRRORS = mirrorsOf("hot.json");
const HOUR = 3600_000;

/**
 * What a file the developer signed ({ data, sig }: hot.json, the news' feed) has as its data, if its "sig" signs it
 * with `key`; else null. What's signed is `as` and then JSON.stringify of the data: hot.json's is the data alone, and
 * each other file says which it is first (the news': news.ts SIGNED_AS), so that one of them, put where another is
 * asked for, isn't taken for it: both are signed with the one key, and newer than the one kept. Pure.
 */
export function signedData(text: string | null, key = KEY, as = ""): Record<string, unknown> | null {
  try {
    const { data, sig } = JSON.parse(text ?? "");
    return typeof sig === "string" && verify(null, Buffer.from(as + JSON.stringify(data)), key, Buffer.from(sig, "base64")) && data && typeof data === "object" ? data : null;
  } catch {
    return null;
  }
}

/** hot.json's youtube, checked: keys are words, selectors can't leave their rule or the style element; else none. Pure. */
function youtubeOf(y: unknown): { youtube?: Hot["youtube"] } {
  const o = (y && typeof y === "object" ? y : {}) as { keys?: unknown; hide?: unknown };
  const list = (a: unknown, ok: RegExp) => (Array.isArray(a) && a.length && a.every((s) => typeof s === "string" && ok.test(s)) ? (a as string[]) : undefined);
  const keys = list(o.keys, /^[A-Za-z][A-Za-z0-9_]{2,63}$/);
  const hide = list(o.hide, /^[^{}<@\\;]{1,300}$/); // > is a selector's: ytd-x:has(> ad-y)
  return keys || hide ? { youtube: { ...(keys && { keys }), ...(hide && { hide }) } } : {};
}

/** hot.json's data if its "sig" signs it (JSON.stringify of it) with `key`, with its fields as they should be; else null. Pure. */
export function parseHot(text: string | null, key = KEY): Hot | null {
  try {
    const data = signedData(text, key) as Record<string, any> | null;
    if (!data) return null;
    const time = (t: unknown) => typeof t === "string" && Number.isFinite(Date.parse(t));
    const strings = (a: unknown): a is string[] => Array.isArray(a) && a.every((s) => typeof s === "string");
    if (!time(data.issued) || (data.expires !== undefined && !time(data.expires))) return null;
    return {
      issued: data.issued,
      ...(data.expires && { expires: data.expires }),
      ...(typeof data.notice === "string" && data.notice.trim() && { notice: data.notice.trim() }),
      ...(data.fallback && typeof data.fallback === "object" && Object.values(data.fallback).every(strings) && { fallback: data.fallback }),
      ...(strings(data.fronted) && { fronted: data.fronted }),
      ...youtubeOf(data.youtube),
    };
  } catch {
    return null;
  }
}

/** `a` was issued after `b` (or there's no `b`): the one to keep. Pure. */
export const later = (a: { issued: string }, b: { issued: string } | null): boolean => !b || Date.parse(a.issued) > Date.parse(b.issued);

/** Of hot.json's texts from the mirrors, the newest that verifies with `key`; null if none does. Pure. */
export function newestHot(texts: (string | null)[], key = KEY): { text: string; hot: Hot } | null {
  let best: { text: string; hot: Hot } | null = null;
  for (const text of texts) {
    const h = parseHot(text, key);
    if (h && (!best || later(h, best.hot))) best = { text: text as string, hot: h };
  }
  return best;
}

/**
 * A file the developer signs in the repo, kept here (hot.json; the news' feed, news.ts): `name`, its file in
 * ~/.config/foxhole-vpn; `urls`, its mirrors; `parse`, what a text of it holds if it's signed, else null; `what`, the
 * log's word for it; `max`, the most bytes it may be (a mirror's answer of more is dropped as it comes).
 * kept(): the newest that verified (undefined till read: one older is still refused).
 * refresh(): keeps the mirrors' newest, if it's newer than the one here. Each start calls it; then it's every 6 hours,
 * or 10 minutes after one didn't come (by then it may come through the VPN). After one comes, not again for an hour.
 * In the background: it never throws. on(cb): `cb` is called when a newer one comes in.
 * `optional`: there may be none of it yet (the news, before their first post). A mirror that says so (404) is taken
 * at its word: the relay isn't asked (its day's requests are the user's), and the next look is in 6 hours.
 */
export function signedFile<T extends { issued: string }>({ name, urls, parse, what, max, optional = false }: { name: string; urls: string[]; parse: (text: string | null) => T | null; what: string; max: number; optional?: boolean }): {
  kept: () => T | null;
  refresh: () => Promise<void>;
  on: (cb: () => void) => void;
} {
  // Raman Fox: Foxhole's signed channels (hot.json and the news' feed) are switched off: never fetched, never read
  if (HOT_DISABLED) return { kept: () => null, refresh: () => Promise.resolve(), on: () => {} };
  const file = () => join(userHome(), ".config", "foxhole-vpn", name);
  let kept: T | null | undefined; // the one kept here, expired or not (an older one is still refused); undefined till read
  const read = (): T | null => {
    if (kept === undefined) {
      try {
        kept = parse(readFileSync(file(), "utf8"));
      } catch {
        kept = null;
      }
    }
    return kept;
  };
  /** Of the mirrors' texts, the newest that verifies; null if none does. */
  const newest = (texts: (string | null)[]): { text: string; value: T } | null => {
    let best: { text: string; value: T } | null = null;
    for (const text of texts) {
      const v = parse(text);
      if (v && (!best || later(v, best.value))) best = { text: text as string, value: v };
    }
    return best;
  };
  /**
   * From every mirror at once, through the VPN when connected or else directly (smart.ts fetchAnswer: each within
   * half a minute by each way, so one that only trickles doesn't hold the others' answers back), and through the relay
   * when none of those verifies: the newest. MISSING: there's none yet (`optional`, and a mirror says so).
   */
  const fetchNewest = async (): Promise<{ text: string; value: T } | typeof MISSING | null> => {
    const answers = await Promise.all(urls.map((url) => fetchAnswer(url, { max, within: 30_000 })));
    const got = newest(answers.map((a) => (Buffer.isBuffer(a) ? a.toString("utf8") : null)));
    if (got) return got;
    if (optional && answers.includes(MISSING)) return MISSING;
    const [{ relayInUse }, { relayRequest }] = await Promise.all([import("./guardian.js"), import("./httprelay.js")]);
    const relay = relayInUse();
    return relay && newest(await Promise.all(urls.map((url) => relayRequest(relay, { method: "GET", url }).then((r) => (r.ok ? r.text() : null)).catch(() => null))));
  };
  const listeners: (() => void)[] = [];
  let gotAt = -Infinity; // by the run's own clock (performance.now): the computer's, set back, would end the looks
  let again: NodeJS.Timeout | undefined;
  const refresh = async (): Promise<void> => {
    if (performance.now() - gotAt < HOUR) return;
    clearTimeout(again);
    const got = await fetchNewest();
    again = setTimeout(() => void refreshed(), got ? 6 * HOUR : 10 * 60_000).unref();
    if (!got) return log(`${what}: no mirror answered`);
    gotAt = performance.now();
    if (got === MISSING || !later(got.value, read())) return;
    kept = got.value;
    try {
      mkdirSync(join(file(), ".."), { recursive: true });
      writeFileSync(`${file()}.new`, got.text); // as it came, signature and all: verified again when read
      renameSync(`${file()}.new`, file());
    } catch (e) {
      log(`${what}: not kept (${(e as Error).message}), for this run only`); // a background task: it mustn't throw
    }
    log(`${what} of ${got.value.issued} in`);
    for (const cb of listeners) cb();
  };
  const refreshed = (): Promise<void> => refresh().catch((e) => log(`${what}: ${(e as Error).message}`));
  return { kept: read, refresh: refreshed, on: (cb) => void listeners.push(cb) };
}

const hotFile = signedFile<Hot>({ name: "hot.json", urls: MIRRORS, parse: (text) => parseHot(text), what: "hot config", max: 262_144 });

/** The hot config in force: the newest that verified, till it expires; null: the built-in values. */
export function hot(): Hot | null {
  const h = hotFile.kept();
  return h && !(h.expires && Date.parse(h.expires) <= Date.now()) ? h : null;
}

let seen: string | null | undefined; // the notice the app last showed on this device
const seenFile = () => join(userHome(), ".config", "foxhole-vpn", "hot-seen.txt");

/** The notice, unless the app here has shown it already (noticeShown); null if there's none. */
export function newNotice(): string | null {
  const n = hot()?.notice ?? null;
  if (seen === undefined) {
    try {
      seen = readFileSync(seenFile(), "utf8");
    } catch {
      seen = null;
    }
  }
  return n !== seen ? n : null;
}

/** The app has shown `text`: not again, till another notice comes. */
export function noticeShown(text: string): void {
  seen = text;
  writeFileSync(seenFile(), text); // beside hot.json, which had it
}

/** Calls `cb` when a newer hot config comes in. */
export const onHot = hotFile.on;

/**
 * Keeps the newest hot.json, if it's newer than the one here (signedFile's refresh: each start, then every 6 hours, or
 * 10 minutes after one didn't come). In the background: it never throws.
 */
export const refreshHot = hotFile.refresh;
