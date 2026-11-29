// Smart split tunneling: a country's sites and services go direct, the rest through the VPN: Iran's or Russia's, as
// picked (split.ts Split.smart). Iran's banks and payment gateways refuse foreign addresses, traffic inside Iran costs
// less (half price on most plans), and none of it should spend the VPN's monthly data; Russia's banks, Gosuslugi and
// many of its shops turn foreign addresses away too. A site is the country's by its name (its own domains, .ir or
// .ru, .su, .рф…, or on a list of its sites outside them: bootmortis/iran-hosted-domains' 57,000 names, v2fly's
// category-ru) or by its address (the country's, from ipverse/country-ip-blocks). They ship in assets/lists. While a
// country is picked, the first connection of a run gets its new ones through the VPN once a week (refreshLists).
//
// Save data (split.probe), with Iran's: a site on neither list goes direct too when it opens that way, else through the
// VPN, and it's remembered as blocked for a few days (proxy.ts tries it). Sites that refuse Iranian addresses go through
// the VPN without a try: their refusal is inside TLS, where proxy.ts can't see it. Chocolate4U/Iran-v2ray-rules'
// sanctioned.txt names them. It's fetched, not shipped, since it's GPL. Russia's filter slows sites down as well as
// blocking them (YouTube), which a try can't tell from a slow site, so Russia's have no save data.
import net from "node:net";
import { gunzipSync } from "node:zlib";
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { userHome } from "./profile.js";
import { log } from "./log.js";
import type { Via } from "./split.js";

const shipped = (name: string) => fileURLToPath(new URL(`./assets/lists/${name}`, import.meta.url));
/** Where lists got at runtime are kept: smart's, and Shield's (blocker.ts). */
export const folder = (): string => join(userHome(), ".config", "foxhole-vpn", "lists");

/** A country whose sites smart can send direct: Iran or Russia. */
export type Country = "ir" | "ru";

const IPVERSE = "https://raw.githubusercontent.com/ipverse/country-ip-blocks/master/country";
export const SOURCES = {
  domains: "https://github.com/bootmortis/iran-hosted-domains/releases/latest/download/domains.txt",
  ips4: `${IPVERSE}/ir/ipv4-aggregated.txt`,
  ips6: `${IPVERSE}/ir/ipv6-aggregated.txt`,
  sanctioned: "https://raw.githubusercontent.com/Chocolate4U/Iran-v2ray-rules/release/sanctioned.txt",
  // v2fly's category-ru with its includes resolved, as MetaCubeX builds it for Clash every day (GPL: fetched, not
  // shipped; the list shipped is v2fly's own, MIT, resolved alike)
  ruDomains: "https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/category-ru.list",
  ruIps4: `${IPVERSE}/ru/ipv4-aggregated.txt`,
  ruIps6: `${IPVERSE}/ru/ipv6-aggregated.txt`,
};

/**
 * Each country's lists: its own top-level domains (as punycode), the files its sites outside them and its addresses
 * are kept in, where new ones come from, and the fewest lines a new one may have (fewer: a cut-off file, or a portal's
 * page). Russia's domains are v2fly's tld-ru: .ru, .su, .рф, .москва, .moscow, .tatar, and the Cyrillic .дети, .рус,
 * .онлайн, .сайт and .орг.
 */
const COUNTRIES: Record<Country, { tlds: string[]; domains: string; ips: string; from: { domains: string; ips4: string; ips6: string }; min: { domains: number; ips: number } }> = {
  ir: {
    tlds: ["ir"],
    domains: "iran-domains.txt",
    ips: "iran-ips.txt",
    from: { domains: SOURCES.domains, ips4: SOURCES.ips4, ips6: SOURCES.ips6 },
    min: { domains: 10_000, ips: 500 },
  },
  ru: {
    tlds: ["ru", "su", "xn--p1ai", "xn--80adxhks", "moscow", "tatar", "xn--d1acj3b", "xn--p1acf", "xn--80asehdb", "xn--80aswg", "xn--c1avg"],
    domains: "russia-domains.txt",
    ips: "russia-ips.txt",
    from: { domains: SOURCES.ruDomains, ips4: SOURCES.ruIps4, ips6: SOURCES.ruIps6 },
    min: { domains: 300, ips: 3000 },
  },
};
const FRESH_MS = 7 * 24 * 3600_000;
const BLOCKED_MS = 3 * 24 * 3600_000; // a site found blocked uses the VPN without a try for this long

/** A list's names or ranges: no comments or blank lines, v2ray's "domain:"/"full:" and Clash's "+." dropped, lowercased. Pure. */
export function listLines(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split("\n")) {
    const l = raw.trim().toLowerCase().replace(/^(domain:|full:|\+\.)/, "");
    if (l && !l.startsWith("#")) out.push(l);
  }
  return out;
}

const v4num = (ip: string): number => ip.split(".").reduce((n, o) => n * 256 + Number(o), 0);

/** An IPv6 address (net.isIPv6's) as a number, an IPv4 tail ("::ffff:1.2.3.4") read too; null if it isn't one. Pure. */
function v6num(ip: string): bigint | null {
  let s = ip.replace(/%.*$/, ""); // a zone ("fe80::1%eth0")
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s)?.[1];
  if (tail) {
    const n = v4num(tail);
    s = `${s.slice(0, -tail.length)}${Math.floor(n / 65536).toString(16)}:${(n % 65536).toString(16)}`;
  }
  const [head, rest, more] = s.split("::");
  if (more !== undefined) return null;
  const h = head ? head.split(":") : [];
  const t = rest === undefined ? null : rest ? rest.split(":") : [];
  const groups = t ? [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t] : h;
  if (groups.length !== 8 || !groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null;
  return groups.reduce((n, g) => (n << 16n) | BigInt(parseInt(g, 16)), 0n);
}

/** Index of the last of `starts` at or below `x` (sorted), or -1. Pure. */
function floor<T extends number | bigint>(starts: T[], x: T): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= x) lo = mid + 1;
    else hi = mid - 1;
  }
  return hi;
}

/** Ranges as [first, last], sorted and merged where one `touches` the next (overlaps it, or ends just before it). Pure. */
function merged<T extends number | bigint>(ranges: [T, T][], touches: (end: T, next: T) => boolean): { starts: T[]; ends: T[] } {
  ranges.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const starts: T[] = [];
  const ends: T[] = [];
  for (const [a, b] of ranges) {
    const last = ends.length - 1;
    if (last >= 0 && touches(ends[last], a)) {
      if (b > ends[last]) ends[last] = b;
    } else starts.push(a), ends.push(b);
  }
  return { starts, ends };
}

/**
 * Address ranges, each family's sorted and merged, looked up by binary search: Russia's 11,000 in a few µs, where a
 * BlockList takes some 300 µs on a computer (it tries each in turn), and each connection asks. An IPv4 address mapped
 * into IPv6 (::ffff:1.2.3.4) is looked up as the IPv4 one, as a BlockList does.
 */
export class Ranges {
  readonly #v4: { starts: number[]; ends: number[] };
  readonly #v6: { starts: bigint[]; ends: bigint[] };

  constructor(v4: [number, number][], v6: [bigint, bigint][]) {
    this.#v4 = merged(v4, (end, next) => next <= end + 1);
    this.#v6 = merged(v6, (end, next) => next <= end + 1n);
  }

  /** True when `addr` is in a range (`_family` as a BlockList's check takes it: the address says it). */
  check(addr: string, _family?: string): boolean {
    const kind = net.isIP(addr);
    if (kind === 4) return this.#in4(v4num(addr));
    if (kind !== 6) return false;
    const n = v6num(addr);
    if (n === null) return false;
    if (n >> 32n === 0xffffn) return this.#in4(Number(n & 0xffffffffn));
    const i = floor(this.#v6.starts, n);
    return i >= 0 && n <= this.#v6.ends[i];
  }

  #in4(n: number): boolean {
    const i = floor(this.#v4.starts, n);
    return i >= 0 && n <= this.#v4.ends[i];
  }
}

/** The CIDRs in `lines` as Ranges (malformed ones skipped). Pure. */
export function rangesOf(lines: string[]): Ranges {
  const v4: [number, number][] = [];
  const v6: [bigint, bigint][] = [];
  for (const l of lines) {
    const [addr, bits, more] = l.split("/");
    if (more !== undefined || !/^\d{1,3}$/.test(bits ?? "")) continue;
    const b = Number(bits);
    if (net.isIPv4(addr) && b <= 32) {
      const size = 2 ** (32 - b);
      const first = Math.floor(v4num(addr) / size) * size;
      v4.push([first, first + size - 1]);
    } else if (net.isIPv6(addr) && b <= 128) {
      const n = v6num(addr);
      if (n === null) continue;
      const size = 1n << BigInt(128 - b);
      const first = (n / size) * size;
      v6.push([first, first + size - 1n]);
    }
  }
  return new Ranges(v4, v6);
}

/** `name` or the domain it's under is in `set`. Pure. */
export function under(set: Set<string>, name: string): boolean {
  for (let d = name; ; ) {
    if (set.has(d)) return true;
    const i = d.indexOf(".");
    if (i < 0) return false;
    d = d.slice(i + 1);
  }
}

interface Lists {
  domains: Set<string>;
  ips: Ranges;
}
const lists: Partial<Record<Country, Lists>> = {}; // each country's, read when first asked about
let sanctionedSet: Set<string> | null = null;

// the lists that ship, by the name they're got under (sanctioned.txt doesn't: until it comes, nothing is skipped)
const SHIPPED: Record<string, string> = {
  "iran-domains.txt": "iran-domains.txt.gz",
  "iran-ips.txt": "iran-ips.txt",
  "russia-domains.txt": "russia-domains.txt.gz",
  "russia-ips.txt": "russia-ips.txt.gz",
};

/** A list got lately, else the one shipped, else empty. */
function readList(name: string): string {
  try {
    return readFileSync(join(folder(), name), "utf8");
  } catch {
    if (!SHIPPED[name]) return "";
    try {
      const raw = readFileSync(shipped(SHIPPED[name]));
      return SHIPPED[name].endsWith(".gz") ? gunzipSync(raw).toString("utf8") : raw.toString("utf8");
    } catch {
      return "";
    }
  }
}

/** A country's lists, read on first use. */
function listsOf(c: Country): Lists {
  return (lists[c] ??= {
    domains: new Set(listLines(readList(COUNTRIES[c].domains))),
    ips: rangesOf(listLines(readList(COUNTRIES[c].ips))),
  });
}

const name = (host?: string) => (host && !net.isIP(host) ? host.toLowerCase().replace(/\.$/, "") : undefined);

/** True for a site of `country`: by its name (its domains, or on its list), else by its address (`ip`, or `host` as one). */
export function local(country: Country, host?: string, ip?: string): boolean {
  const n = name(host);
  if (n && (COUNTRIES[country].tlds.some((t) => n === t || n.endsWith(`.${t}`)) || under(listsOf(country).domains, n))) return true;
  const addr = ip ?? (host && net.isIP(host) ? host : undefined);
  return !!addr && listsOf(country).ips.check(addr);
}

/** True for an Iranian site: by its name (.ir, or on the list), else by its address (`ip`, or `host` as one). */
export const iranian = (host?: string, ip?: string): boolean => local("ir", host, ip);

/**
 * True for a site that refuses Iranian addresses (sanctions): never tried directly. Its list is Iran's: with Russia's
 * sites picked (`country`), none is (none picked, it's Iran's, as smart was Iran's alone before).
 */
export function sanctioned(host?: string, country: Country | null = null): boolean {
  const n = name(host);
  return country !== "ru" && !!n && under((sanctionedSet ??= new Set(listLines(readList("sanctioned.txt")))), n);
}

/** Iran's DNS answers a blocked name with its filter's own address (a page saying it's blocked), 10.10.34.x, or for IPv6 one that spells it: 2001:4188:2:600:10:10:34:36. Pure. */
export const filterAddress = (ip: string): boolean => /^10\.10\.34\.\d{1,3}$/.test(ip) || /:10:10:34:[0-9a-f]{1,4}$/i.test(ip);

// ── Sites found blocked: a file of name → until when, so they use the VPN without a try

let blocked: Map<string, number> | null = null;
let saving: ReturnType<typeof setTimeout> | null = null;

function blockedMap(): Map<string, number> {
  if (blocked) return blocked;
  blocked = new Map();
  try {
    const o = JSON.parse(readFileSync(join(folder(), "blocked.json"), "utf8")) as Record<string, unknown>;
    for (const [k, v] of Object.entries(o)) if (typeof v === "number" && v > Date.now()) blocked.set(k, v);
  } catch {
    /* none yet */
  }
  return blocked;
}

/**
 * The site a name is part of, as the filter blocks it: "rr3---sn-4g5e.googlevideo.com": "googlevideo.com",
 * "www.bbc.co.uk": "bbc.co.uk". Pure.
 * ponytail: a guess at the public suffix list (a short label under a country's TLD is taken for one, "co.uk"); a
 * wrong guess only learns more or less than the site, so more of it is tried or goes through the VPN.
 */
export function siteOf(n: string): string {
  const l = n.split(".");
  return l.slice(l.length > 2 && l[l.length - 1].length === 2 && l[l.length - 2].length <= 3 ? -3 : -2).join(".");
}

/** True while `host`'s site is remembered as blocked. */
export function knownBlocked(host?: string): boolean {
  const n = name(host);
  return !!n && (blockedMap().get(siteOf(n)) ?? 0) > Date.now();
}

/** Remembers `host`'s site as blocked for BLOCKED_MS (saved a moment later, once for a burst). */
export function learnBlocked(host?: string): void {
  const h = name(host);
  if (!h) return;
  const n = siteOf(h);
  if (!knownBlocked(n)) log(`smart: ${n} is blocked here, so it uses the VPN`);
  blockedMap().set(n, Date.now() + BLOCKED_MS);
  saving ??= setTimeout(() => {
    saving = null;
    try {
      mkdirSync(folder(), { recursive: true });
      writeFileSync(join(folder(), "blocked.json"), JSON.stringify(Object.fromEntries(blockedMap())));
    } catch (err) {
      log(`smart: can't save the blocked sites: ${(err as Error).message}`);
    }
  }, 2000);
  saving.unref?.();
}

// ── Blocked or sanctioned? A site tried both ways, directly and through the VPN (proxy.ts checkSite)

/** One way's try of a site's page: the HTTP status it answered with, or why it didn't. */
export type Try = { status: number } | { fail: "filter" | "dns" | "cut" | "silent" | "tls" };
export type Verdict = "blocked" | "sanctioned" | "partly" | "open" | "down" | "unknown";

const answered = (t: Try | null): t is { status: number } => !!t && "status" in t;
const refused = (t: Try | null) => answered(t) && (t.status === 403 || t.status === 451);

/**
 * What a site's tries say (null: not tried): Iran's filter blocks it, it refuses Iran (sanctions: turned away
 * directly, let in through the VPN), partly (on the sanctioned list, which names a site for any part of it that
 * refuses Iran, GitHub's Copilot, ChatGPT's sign-in, yet its page opens), it opens directly, it opens neither way, or
 * it can't be told. Without a try, what the lists say. With Russia's sites picked (`country`), the same of Russia's
 * filter and Russia, without the list, which is Iran's. Pure but for them.
 */
export function verdictOf(site: string, direct: Try | null, vpn: Try | null, country: Country | null = null): Verdict {
  const listed = sanctioned(site, country);
  if (!direct) return vpn && !answered(vpn) ? "down" : listed ? "partly" : knownBlocked(site) ? "blocked" : "unknown";
  if (answered(direct)) {
    if (!refused(direct)) return listed ? "partly" : "open";
    // a 403 through the VPN too is the site's own (a bot check), not Iran's
    return (answered(vpn) && !refused(vpn)) || listed ? "sanctioned" : "unknown";
  }
  if (direct.fail === "filter") return "blocked";
  if (answered(vpn)) return listed ? "sanctioned" : "blocked"; // a CDN turns Iran away as the filter does, dropping it
  if (vpn) return "down";
  return direct.fail === "cut" || knownBlocked(site) ? "blocked" : "unknown"; // a connection cut once the name's sent: the filter's way
}

/** A try for people: "opens", "refused (403)", "cut off"… Pure. */
export function tryText(t: Try | null): string {
  if (!t) return "not tried";
  if (answered(t)) return refused(t) ? `refused (${t.status})` : "opens";
  return { filter: "the filter's address", dns: "no such name", cut: "cut off", silent: "no answer", tls: "a wrong certificate" }[t.fail];
}

/** A verdict for people: what it is, and what that means (or why it can't be told); of Russia with its sites picked. Pure. */
export function verdictText(v: Verdict, direct: Try | null, vpn: Try | null, country: Country | null = null): [string, string] {
  const ru = country === "ru";
  if (v === "blocked") return [ru ? "Blocked in Russia" : "Blocked by Iran's filter", "It opens only through the VPN."];
  if (v === "sanctioned") return ru ? ["Refuses Russia (sanctions)", "It turns Russian addresses away: it needs the VPN."] : ["Refuses Iran (sanctions)", "It turns Iranian addresses away: it needs the VPN."];
  if (v === "partly") return ["Partly sanctioned", direct ? "Its page opens; sign-in or parts of it may turn Iran away." : "It's on the sanctions list: some or all of it turns Iran away."];
  // Russia slows some sites down (YouTube) where it doesn't block them: a page that opens can still crawl
  if (v === "open") return ["Not blocked", ru ? "It opens directly, but Russia slows some sites down: if it's slow direct, keep it on the VPN." : "It opens directly: it can skip the VPN, saving data."];
  if (v === "down") return ["Doesn't open", direct ? "Not directly, nor through the VPN: it may be down." : "Not through the VPN: it may be down."];
  return [
    "Can't tell",
    !direct ? "Whole system mode on a Mac doesn't try sites directly." : !vpn ? "Connect, and it's tried through the VPN too, to compare." : "It turned the check away both ways, as a bot check does.",
  ];
}

/** The way a verdict wants its site to go, if any. Pure. */
export const wantOf = (v: Verdict): Via | null => (v === "open" ? "direct" : v === "blocked" || v === "sanctioned" ? "vpn" : null);

// ── Keeping the lists new

let via: { host: string; port: number; login?: { username: string; password: string } } | null = null; // the proxy, to get them through the VPN
const refreshing = new Map<Country, Promise<void>>(); // each country's refresh, kept an hour once it's done

/** Where the proxy listens: new lists are got through it (proxy.ts sets this as it starts). */
export function listsVia(proxy: { host: string; port: number; login?: { username: string; password: string } } | null): void {
  via = proxy;
}

/** How much a small file's answer may be: `max` bytes, as sent or unpacked; `within` ms from the asking to its last byte, by each way. */
export interface FetchLimit {
  max?: number;
  within?: number;
}
/** A server's answer that it has no such file (404). */
export const MISSING = Symbol("missing");

/**
 * What `url` answers, through the VPN when connected (else, or failing that, directly): its bytes; MISSING if its
 * server says it has none there (a file that isn't published yet: asking another way gets the same); null if neither
 * way gets an answer, or it's more than `limit` lets it be.
 */
export async function fetchAnswer(url: string, limit: FetchLimit = {}): Promise<Buffer | typeof MISSING | null> {
  const { download } = await import("./global.js"); // global.ts imports the proxy, which imports this: only at run time
  for (const proxy of via ? [via, undefined] : [undefined]) {
    try {
      return await download(url, proxy, undefined, 5, { max: limit.max, ...(limit.within && { signal: AbortSignal.timeout(limit.within) }) });
    } catch (e) {
      if ((e as { status?: number }).status === 404) return MISSING;
      /* the next way */
    }
  }
  return null;
}

/** `url`'s bytes, by fetchAnswer's ways; null if neither gets them. */
export const fetchBytes = async (url: string, limit: FetchLimit = {}): Promise<Buffer | null> => {
  const got = await fetchAnswer(url, limit);
  return got === MISSING ? null : got;
};

/** `url`'s text, by fetchBytes' ways; null if neither gets it. */
export const fetchText = async (url: string, limit: FetchLimit = {}): Promise<string | null> => (await fetchBytes(url, limit))?.toString("utf8") ?? null;

/** True when `file` was got over a week ago, or never (the one shipped is in use). */
function stale(file: string): boolean {
  try {
    return Date.now() - statSync(join(folder(), file)).mtimeMs > FRESH_MS;
  } catch {
    return true;
  }
}

/** Keeps a list got, if it has `min` lines at least (else it's a cut-off file or a portal's page): read again on the next use. */
function save(file: string, lines: string[], min: number): void {
  if (lines.length < min) return log(`smart: ${file}: only ${lines.length} lines came, kept the old one`);
  mkdirSync(folder(), { recursive: true });
  writeFileSync(join(folder(), `${file}.new`), lines.join("\n") + "\n");
  renameSync(join(folder(), `${file}.new`), join(folder(), file));
  if (file === "sanctioned.txt") sanctionedSet = null;
  for (const c of Object.keys(COUNTRIES) as Country[]) if (file === COUNTRIES[c].domains || file === COUNTRIES[c].ips) delete lists[c];
}

/**
 * Once an hour at most, gets `country`'s lists older than a week (none picked: Iran's, as smart was Iran's alone
 * before), and with Iran's the sanctioned list first: through the VPN first, then directly. A download that doesn't
 * look like its list (a captive portal's page, a cut-off file) is dropped, and tried again on a call an hour on (first
 * called before connecting, GitHub may be out of reach). In the background; the old lists stay till then. Resolves
 * once the sanctioned list is in, or isn't coming (it's first: small, and a site's check waits for it); Russia's have
 * none to wait for.
 */
export function refreshLists(country: Country | null = null): Promise<void> {
  const c = country ?? "ir";
  const { tlds, domains, ips, from, min } = COUNTRIES[c];
  let p = refreshing.get(c);
  if (!p) {
    p = new Promise<void>((sanctionedIn) => void (async () => {
      if (c === "ir" && stale("sanctioned.txt")) {
        const t = await fetchText(SOURCES.sanctioned);
        if (t) save("sanctioned.txt", listLines(t).filter((d) => /^[a-z0-9.-]+$/.test(d)), 500);
      }
      sanctionedIn();
      if (stale(domains)) {
        const t = await fetchText(from.domains);
        if (t) save(domains, listLines(t).filter((d) => !tlds.some((x) => d === x || d.endsWith(`.${x}`)) && /^[a-z0-9.-]+$/.test(d)), min.domains);
      }
      if (stale(ips)) {
        const [v4, v6] = await Promise.all([fetchText(from.ips4), fetchText(from.ips6)]);
        if (v4 && v6) save(ips, listLines(v4 + "\n" + v6).filter((l) => l.includes("/")), min.ips);
      }
    })()
      .catch((err) => log(`smart: can't get new lists: ${(err as Error).message}`))
      .finally(() => (sanctionedIn(), setTimeout(() => refreshing.delete(c), 3600_000).unref())));
    refreshing.set(c, p);
  }
  return p;
}
