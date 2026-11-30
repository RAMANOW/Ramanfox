// Raman Fox 2.2.0: the leak test (Home → "Leak test"). While connected, it asks a few public, no-account services what
// they see, through the VPN's own path (the core's local proxy, controller.js via(): the same one the phone's apps go
// through): the public IP with its country and network, and the DNS resolvers that looked names up for it. It sends
// nothing about the user or the device; no SDK, no analytics.
//
//  - IP: ipleak.net's JSON (https://ipleak.net/json/: ip, country, ASN, ISP) and Cloudflare's trace
//    (https://www.cloudflare.com/cdn-cgi/trace: ip=, loc=), the second a fallback and a second opinion on the country.
//  - DNS: bash.ws's DNS leak test: an id (https://bash.ws/id), ten names under it asked for (http://<n>.<id>.bash.ws/,
//    through the proxy, so they're looked up where the phone's apps' names are), then what its DNS servers saw
//    (https://bash.ws/dnsleak/test/<id>?json: the resolvers, each with its country and ASN).
// Each is tried over HTTPS first and plain HTTP after (relay mode's HTTPS can meet its own certificate).
import http from "node:http";
import { download, basicAuth, type DownloadVia } from "./global.js";

export type LeakProxy = NonNullable<DownloadVia["proxy"]>;

/** What a service saw: one IP with where it is. */
export interface Seen {
  ip: string;
  country: string; // ISO code, upper case ("" not known)
  countryName: string;
  asn: string; // "AS16509 Amazon.com Inc." ("" not known)
}

export interface LeakResult {
  status: "ok" | "leak" | "error"; // error: no IP could be had (nothing judged)
  expected: string | null; // the location connected to (ISO code), null: not known (relay)
  ip: Seen | null;
  ipFrom: string[]; // the services that answered for the IP
  dns: Seen[]; // the resolvers seen
  dnsChecked: boolean; // bash.ws answered
  reasons: string[]; // why it's a leak: "ip-iran", "ip-not-exit", "dns-iran"
  errors: string[]; // what couldn't be asked (service: why), shown small
  at: number; // ms since 1970
}

/** A GET's text, as fetched: `https` through the proxy's CONNECT, `http` in absolute form through it. */
export type Fetch = (url: string, timeoutMs: number) => Promise<string>;

const MAX = 64 * 1024;

/** Plain HTTP through the proxy, the request in absolute form (as netinfo.ts publicIp does). */
function httpVia(proxy: LeakProxy, url: string, timeoutMs: number): Promise<string> {
  const u = new URL(url);
  return new Promise((resolve, reject) => {
    const req = http.get(
      { host: proxy.host, port: proxy.port, path: u.href, headers: { Host: u.host, ...(proxy.login && { "Proxy-Authorization": basicAuth(proxy.login) }) }, timeout: timeoutMs },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (d: string) => {
          body += d;
          if (body.length > MAX) req.destroy(new Error("too big"));
        });
        res.on("end", () => ((res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300 ? resolve(body) : reject(new Error(`HTTP ${res.statusCode}`))));
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("timed out"))).on("error", reject);
  });
}

/** The fetch the test uses on a phone: through `proxy`, the VPN's own path. */
export function viaProxy(proxy: LeakProxy): Fetch {
  return async (url, timeoutMs) => {
    if (url.startsWith("http://")) return httpVia(proxy, url, timeoutMs);
    return (await download(url, proxy, () => {}, 3, { max: MAX, signal: AbortSignal.timeout(timeoutMs) })).toString("utf8");
  };
}

/** HTTPS first, then the same over plain HTTP. */
async function either(get: Fetch, url: string, timeoutMs: number): Promise<string> {
  try {
    return await get(url, timeoutMs);
  } catch (err) {
    if (!url.startsWith("https://")) throw err;
    return get(`http://${url.slice(8)}`, timeoutMs);
  }
}

const isIp = (s: unknown): s is string => typeof s === "string" && s.length <= 45 && /^[0-9a-f.:]+$/i.test(s) && /[.:]/.test(s);
const upper = (s: unknown) => (typeof s === "string" ? s.trim().toUpperCase() : "");
const str = (s: unknown) => (typeof s === "string" ? s.trim() : "");

/** ipleak.net's JSON. Pure. */
export function parseIpleak(text: string): Seen | null {
  try {
    const j = JSON.parse(text);
    if (!isIp(j?.ip)) return null;
    const asn = j.as_number ? `AS${j.as_number}${j.isp_name ? ` ${j.isp_name}` : ""}` : str(j.isp_name);
    return { ip: j.ip, country: upper(j.country_code), countryName: str(j.country_name), asn };
  } catch {
    return null;
  }
}

/** Cloudflare's trace (ip=, loc= lines). Pure. */
export function parseTrace(text: string): Seen | null {
  const ip = text.match(/^ip=(.+)$/m)?.[1]?.trim();
  if (!isIp(ip)) return null;
  const loc = upper(text.match(/^loc=(.+)$/m)?.[1]);
  return { ip, country: loc === "XX" || loc === "T1" ? "" : loc, countryName: "", asn: "" };
}

/** bash.ws's answer: the IP it saw (type "ip") and the resolvers (type "dns"). Pure. */
export function parseBashWs(text: string): { ip: Seen | null; dns: Seen[] } | null {
  try {
    const j = JSON.parse(text);
    if (!Array.isArray(j)) return null;
    const of = (e: any): Seen => ({ ip: e.ip, country: upper(e.country), countryName: str(e.country_name), asn: str(e.asn) });
    const ip = j.find((e) => e?.type === "ip" && isIp(e.ip));
    const dns = j.filter((e) => e?.type === "dns" && isIp(e.ip)).map(of);
    return { ip: ip ? of(ip) : null, dns };
  } catch {
    return null;
  }
}

const IRAN = "IR";

/**
 * The verdict. A leak: the IP the internet sees is in Iran; or no service puts it in the country connected to; or a
 * resolver that looked the names up is in Iran. A resolver elsewhere is how it should be (the VPN's exit asks its own,
 * often in a nearby country). Pure.
 */
export function judge(p: { expected: string | null; ip: Seen | null; ipCountries: string[]; dns: Seen[]; dnsChecked: boolean; ipFrom: string[]; errors: string[]; at?: number }): LeakResult {
  const reasons: string[] = [];
  const countries = [...new Set(p.ipCountries.map(upper).filter(Boolean))];
  if (p.ip) {
    if (countries.includes(IRAN)) reasons.push("ip-iran");
    else if (p.expected && countries.length > 0 && !countries.includes(p.expected.toUpperCase())) reasons.push("ip-not-exit");
  }
  if (p.dns.some((d) => d.country === IRAN)) reasons.push("dns-iran");
  const status = !p.ip ? (reasons.length ? "leak" : "error") : reasons.length ? "leak" : "ok";
  return { status, expected: p.expected, ip: p.ip, ipFrom: p.ipFrom, dns: p.dns, dnsChecked: p.dnsChecked, reasons, errors: p.errors, at: p.at ?? Date.now() };
}

const why = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 120);

/** The test: through `get` (viaProxy on a phone), `expected` the location connected to. Takes some 3 to 15 seconds. */
export async function leakTest(get: Fetch, expected: string | null, timeoutMs = 10_000): Promise<LeakResult> {
  const errors: string[] = [];
  const ipleak = either(get, "https://ipleak.net/json/", timeoutMs).then(parseIpleak, (err) => (errors.push(`ipleak.net: ${why(err)}`), null));
  const trace = either(get, "https://www.cloudflare.com/cdn-cgi/trace", timeoutMs).then(parseTrace, (err) => (errors.push(`cloudflare.com: ${why(err)}`), null));
  const dnsRun = (async () => {
    try {
      const id = (await either(get, "https://bash.ws/id", timeoutMs)).trim();
      if (!/^[a-z0-9]{4,40}$/i.test(id)) throw new Error("no id");
      // ten names, each looked up by whatever resolves the VPN's names; their answers don't matter
      await Promise.allSettled(Array.from({ length: 10 }, (_, n) => get(`http://${n}.${id}.bash.ws/`, 5000)));
      await new Promise((r) => setTimeout(r, 800)); // its servers write down what they saw
      const seen = parseBashWs(await either(get, `https://bash.ws/dnsleak/test/${id}?json`, timeoutMs));
      if (!seen) throw new Error("unexpected answer");
      return seen;
    } catch (err) {
      errors.push(`bash.ws: ${why(err)}`);
      return null;
    }
  })();
  const [a, b, d] = await Promise.all([ipleak, trace, dnsRun]);
  const ipFrom = [...(a ? ["ipleak.net"] : []), ...(b ? ["cloudflare.com"] : [])];
  // ipleak's has the network's name; Cloudflare's is the fallback, bash.ws's the last
  const ip = a ?? (b && d?.ip?.ip === b.ip ? { ...b, country: b.country || d.ip.country, countryName: d.ip.countryName, asn: d.ip.asn } : b) ?? d?.ip ?? null;
  // every country a service put the IP it saw in (two may see two IPs, an IPv4 and an IPv6: an Iranian one is a leak)
  const ipCountries = [a, b, d?.ip].filter((x): x is Seen => !!x).map((x) => x.country);
  if (d?.ip && !a && !b) ipFrom.push("bash.ws");
  return judge({ expected, ip, ipCountries, dns: d?.dns ?? [], dnsChecked: !!d, ipFrom, errors });
}
