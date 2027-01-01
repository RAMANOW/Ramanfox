// User settings, edited in the TUI's Settings popup and kept between runs.
// Command-line flags (--host, --port) still win for the run they're given on.
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { userHome } from "./profile.js";
import type { ProxyLogin } from "./proxy.js";
import { NO_SPLIT, appOf, parseApp, parseSite, type Split, type Via } from "./split.js";
import { parseBlocker, type Blocker } from "./blocker.js";
import { parseMotion, type Motion } from "./motion.js";

export interface Settings {
  share: boolean; // proxy reachable from other devices on this network (0.0.0.0), not just this computer
  port: number; // proxy port (SOCKS5 and HTTP)
  username: string; // proxy login asked from other devices; both empty: none
  password: string;
  split: Split; // split tunneling: which sites and apps use the VPN, which go direct
  // Optional Apps Script relay for reaching Guardian where vpn.mozilla.org is blocked (see httprelay.ts). Hand-set
  // in this file or given via FOXHOLE_RELAY_ID/KEY; not shown or edited in the UI. The authKey is a shared secret.
  relay?: { deploymentId: string; authKey: string };
  proxyOnly?: boolean; // connecting doesn't go on to whole-system mode, the default: the mode last picked (TUI, desktop app)
  smartDns?: boolean; // this computer is the DNS server of the home's TV, console, iPhone: blocked sites through the VPN (smartdns.ts)
  networks?: Record<string, NetRule>; // what joining a network does, by its name as netinfo.ts network() gives it
  lang?: "en" | "fa" | "ckb" | "ru"; // the desktop and phone apps' language (Settings → Language): their window, tray and notification
  hiddenSites?: string[]; // sites left out of the Data list (TUI and app), till its "show hidden" switch is on
  countSites?: false; // Data's "Usage monitor" turned off for good (traffic.ts setCounting); on, no key
  blocker?: Blocker; // Shield (blocker.ts): the block lists on, YouTube's ads, the user's own rules; none: its defaults
  sort?: "free" | "name"; // how the Locations are listed (servercheck.ts sortLocations): Firefox's, free ones first, or by name; none: the quickest here first
  appsProxy?: boolean; // Raman Fox (phone): the proxy open to other apps on this phone, at `port`; off: whole-system mode's alone (controller.js #internal)
  motion?: Motion; // Settings → Reduce Motion (motion.ts): the device as the apps first found it, the user's choice, the notice
  // Raman Fox Anti-DPI, Operator Profile, Failover & Stability settings (omitted when at default to keep settings.json clean)
  antiDpiMode?: Exclude<AntiDpiMode, "auto">;
  fragmentStrategy?: Exclude<FragmentStrategyChoice, "auto">;
  operatorOverride?: string;
  autoFailover?: false;
  failoverOrder?: Exclude<FailoverOrder, "direct-relay-fronting">;
  killSwitch?: false;
  autoReconnect?: false;
  postConnectCheck?: false;
  tunnelWatchdog?: false; // silent dead-tunnel watchdog (proxy.ts lastTunnelActivityAt); on, no key
  autoAccountSwitch?: false; // switch to another signed-in account when the VPN quota runs out; on, no key
  startOnBoot?: true; // Raman Fox (phone): connect automatically after the phone boots; off, no key
  theme?: Exclude<ThemeId, "classic">; // Raman Fox UI theme (amoled, ocean, purple); classic: omitted
  regionPreset?: RegionPreset; // Hiddify-style quick region preset (ir, ru, cn, free)
  customFragLength?: string; // optional manual TLS fragment byte range "min-max" (e.g. "10-40")
  customFragInterval?: string; // optional manual TLS fragment delay range "min-max" ms (e.g. "5-15")
  showSpeedBar?: false; // live speed & traffic bar on Home screen; on, no key
  autoCleanIp?: true; // auto-scan Clean IPs when switching operator/network; off, no key
  browserTls?: false; // mimic modern browser TLS ciphers/curves against JA3/JA4 DPI; on, no key
  outboundMode?: Exclude<OutboundMode, "mozilla">; // "shadowsocks" | "chain"; "mozilla" (default) omitted
  shadowsocks?: ShadowsocksConfig; // on-device Shadowsocks server config (never logged or sent elsewhere)
}

export type OutboundMode = "mozilla" | "shadowsocks" | "chain";
export type SsPluginMode = "obfs-http" | "v2ray-ws";

export interface ShadowsocksConfig {
  host: string;
  port: number;
  method: string;
  password: string;
  name?: string;
  plugin?: SsPluginMode;
  pluginHost?: string;
  pluginPath?: string;
  pluginTls?: boolean;
}

export type ThemeId = "classic" | "amoled" | "ocean" | "purple";
export type RegionPreset = "ir" | "ir-strict" | "ru" | "cn" | "free";

/** Parses a "min-max" integer range (or single int "n" as [n, n]) within [lo, hi]; null if invalid. Pure. */
export function parseRange(raw: unknown, lo: number, hi: number): [number, number] | null {
  if (typeof raw !== "string") return null;
  const m = raw.trim().match(/^(\d{1,4})(?:\s*-\s*(\d{1,4}))?$/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = m[2] !== undefined ? Number(m[2]) : a;
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < lo || b > hi || a > b) return null;
  return [a, b];
}

/** Canonicalizes a validated "min-max" range string, or undefined when invalid/empty. Pure. */
export function normalizeRange(raw: unknown, lo: number, hi: number): string | undefined {
  const r = parseRange(raw, lo, hi);
  return r ? `${r[0]}-${r[1]}` : undefined;
}

export type AntiDpiMode = "smart" | "auto" | "standard" | "strong" | "off";
export type FragmentStrategyChoice = "auto" | "tlshello" | "tlshello-sni-split" | "tlshello-ch-split" | "tlshello-stealth" | "tlshello-padded" | "tlshello-stealth-padded" | "tlshello-iran2026" | "tcp";
export type FailoverOrder = "direct-relay-fronting" | "direct-fronting-relay" | "relay-fronting-direct";

const OPERATOR_IDS = new Set(["irancell", "mci", "rightel", "shatel", "tci", "mobinnet", "asiatech", "parsonline", "hiweb", "zitel", "respina", "afranet"]);
const FRAG_STRATEGIES = new Set(["tlshello", "tlshello-sni-split", "tlshello-ch-split", "tlshello-stealth", "tlshello-padded", "tlshello-stealth-padded", "tlshello-iran2026", "tcp"]);

/** A network's rule: connect on joining it; or pause there (disconnect, and connect again as before on leaving it). */
export type NetRule = "connect" | "pause";

/** A network that can have a rule: one Foxhole can tell apart (not offline, nor a Wi-Fi whose name it can't see). Pure. */
export const ruleable = (n: string | null | undefined): n is string => !!n && !/^(Wi-Fi|Wi-Fi · name hidden|Online)$/.test(n);

/** `rules` with `net`'s rule set to `rule` (null: none), or undefined when none are left (the file stays clean). Pure. */
export function withNetRule(rules: Settings["networks"], net: string, rule: NetRule | null): Settings["networks"] {
  const { [net]: _, ...rest } = rules ?? {};
  const next = rule === "connect" || rule === "pause" ? { ...rest, [net]: rule } : rest;
  return Object.keys(next).length ? next : undefined;
}

/**
 * What joining network `n` does by `rules`, given the connection (`paused`: by a network's rule): pause there, resume
 * on leaving the network that paused it, connect, or nothing. Pure.
 */
export function onJoin(rules: Settings["networks"], n: string | null, s: { active: boolean; paused: boolean }): "connect" | "pause" | "resume" | null {
  if (!ruleable(n)) return null; // nothing to go by: it may be the same network
  const rule = rules?.[n];
  if (rule === "pause") return s.active ? "pause" : null;
  if (s.active) return null;
  return s.paused ? "resume" : rule === "connect" ? "connect" : null;
}

/** `list` with `site` hidden or shown again, or undefined when none are left (the file stays clean). Pure. */
export function withHidden(list: string[] | undefined, site: string, hide: boolean): string[] | undefined {
  const next = (list ?? []).filter((x) => x !== site);
  if (hide) next.push(site);
  return next.length ? next : undefined;
}

export const DEFAULTS: Settings = { share: false, port: 1080, username: "", password: "", split: NO_SPLIT };

const settingsFile = () => join(userHome(), ".config", "foxhole-vpn", "settings.json");

export const validPort = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 65535;

const isVia = (v: unknown): v is Via => v === "vpn" || v === "direct";

/** The split rules a file holds, each checked like a typed one; anything else dropped. Pure. */
function parseSplit(v: unknown): Split {
  const o = (v && typeof v === "object" ? v : {}) as { default?: unknown; rules?: unknown; smart?: unknown; probe?: unknown; push?: unknown; dnsLocal?: unknown };
  const rules: Split["rules"] = [];
  for (const r of Array.isArray(o.rules) ? (o.rules as { match?: unknown; via?: unknown }[]) : []) {
    const match = typeof r?.match === "string" ? (appOf(r.match) !== null ? parseApp(r.match) : parseSite(r.match)) : null;
    if (match && isVia(r.via) && !rules.some((x) => x.match === match)) rules.push({ match, via: r.via });
  }
  // smart (true: Iran's sites, "ru": Russia's), probe and push only when on, to keep the file clean
  return {
    default: isVia(o.default) ? o.default : NO_SPLIT.default,
    rules,
    ...(o.smart === true && { smart: true }),
    ...(o.smart === "ru" && { smart: "ru" as const }),
    ...(o.probe === true && { probe: true }),
    ...(o.push === true && { push: true }),
    ...(o.dnsLocal === true && { dnsLocal: true }), // Raman Fox: DNS through the VPN turned off
  };
}

/** The relay a file holds, if both parts are non-empty strings; else undefined. Pure. */
function parseRelay(v: unknown): Settings["relay"] {
  const o = (v && typeof v === "object" ? v : {}) as { deploymentId?: unknown; authKey?: unknown };
  return typeof o.deploymentId === "string" && o.deploymentId && typeof o.authKey === "string" && o.authKey
    ? { deploymentId: o.deploymentId, authKey: o.authKey }
    : undefined;
}

/** Keeps only well-formed values, falling back to the defaults. Pure. */
export function parseSettings(json: string): Settings {
  let o: Partial<Record<keyof Settings, unknown>> = {};
  try {
    const v: unknown = JSON.parse(json);
    if (v && typeof v === "object") o = v;
  } catch {
    /* corrupt file: defaults */
  }
  return {
    share: typeof o.share === "boolean" ? o.share : DEFAULTS.share,
    port: validPort(o.port) ? o.port : DEFAULTS.port,
    username: typeof o.username === "string" ? o.username : DEFAULTS.username,
    password: typeof o.password === "string" ? o.password : DEFAULTS.password,
    split: parseSplit(o.split),
    // kept so a hand-added relay survives the next save; no key at all when unset, to keep the file clean
    ...(parseRelay(o.relay) ? { relay: parseRelay(o.relay) } : {}),
    ...(o.proxyOnly === true ? { proxyOnly: true } : {}),
    ...(o.smartDns === true ? { smartDns: true } : {}),
    ...(parseNetworks(o.networks) && { networks: parseNetworks(o.networks) }),
    ...(o.lang === "en" || o.lang === "fa" || o.lang === "ckb" || o.lang === "ru" ? { lang: o.lang } : {}),
    ...(parseHidden(o.hiddenSites) && { hiddenSites: parseHidden(o.hiddenSites) }),
    ...(o.countSites === false && { countSites: false as const }),
    ...(parseBlocker(o.blocker) && { blocker: parseBlocker(o.blocker) }),
    ...(o.sort === "free" || o.sort === "name" ? { sort: o.sort } : {}),
    ...(parseMotion(o.motion) && { motion: parseMotion(o.motion) }),
    ...(o.appsProxy === true && { appsProxy: true }),
    ...(o.antiDpiMode === "smart" || o.antiDpiMode === "standard" || o.antiDpiMode === "strong" || o.antiDpiMode === "off" ? { antiDpiMode: o.antiDpiMode } : {}),
    ...(typeof o.fragmentStrategy === "string" && FRAG_STRATEGIES.has(o.fragmentStrategy) ? { fragmentStrategy: o.fragmentStrategy as Exclude<FragmentStrategyChoice, "auto"> } : {}),
    ...(typeof o.operatorOverride === "string" && OPERATOR_IDS.has(o.operatorOverride) ? { operatorOverride: o.operatorOverride } : {}),
    ...(o.autoFailover === false && { autoFailover: false as const }),
    ...(o.failoverOrder === "direct-fronting-relay" || o.failoverOrder === "relay-fronting-direct" ? { failoverOrder: o.failoverOrder } : {}),
    ...(o.killSwitch === false && { killSwitch: false as const }),
    ...(o.autoReconnect === false && { autoReconnect: false as const }),
    ...(o.postConnectCheck === false && { postConnectCheck: false as const }),
    ...(o.tunnelWatchdog === false && { tunnelWatchdog: false as const }),
    ...(o.autoAccountSwitch === false && { autoAccountSwitch: false as const }),
    ...(o.startOnBoot === true && { startOnBoot: true as const }),
    ...(o.theme === "amoled" || o.theme === "ocean" || o.theme === "purple" ? { theme: o.theme } : {}),
    ...(o.regionPreset === "ir" || o.regionPreset === "ir-strict" || o.regionPreset === "ru" || o.regionPreset === "cn" || o.regionPreset === "free" ? { regionPreset: o.regionPreset } : {}),
    ...(normalizeRange(o.customFragLength, 1, 1024) ? { customFragLength: normalizeRange(o.customFragLength, 1, 1024) } : {}),
    ...(normalizeRange(o.customFragInterval, 0, 500) ? { customFragInterval: normalizeRange(o.customFragInterval, 0, 500) } : {}),
    ...(o.showSpeedBar === false && { showSpeedBar: false as const }),
    ...(o.autoCleanIp === true && { autoCleanIp: true as const }),
    ...(o.browserTls === false && { browserTls: false as const }),
    ...(o.outboundMode === "shadowsocks" || o.outboundMode === "chain" ? { outboundMode: o.outboundMode } : {}),
    ...(parseShadowsocks(o.shadowsocks) ? { shadowsocks: parseShadowsocks(o.shadowsocks) } : {}),
  };
}

const SS_METHODS = new Set([
  "aes-128-gcm",
  "aes-256-gcm",
  "chacha20-ietf-poly1305",
  "2022-blake3-aes-128-gcm",
  "2022-blake3-aes-256-gcm",
]);

function parseShadowsocks(v: unknown): ShadowsocksConfig | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Partial<ShadowsocksConfig>;
  if (typeof o.host !== "string" || !o.host.trim() || o.host.length > 253) return undefined;
  if (!validPort(o.port)) return undefined;
  if (typeof o.method !== "string" || !SS_METHODS.has(o.method)) return undefined;
  if (typeof o.password !== "string" || !o.password || o.password.length > 512) return undefined;
  const plugin: SsPluginMode | undefined = o.plugin === "obfs-http" || o.plugin === "v2ray-ws" ? o.plugin : undefined;
  const pluginHost = typeof o.pluginHost === "string" && o.pluginHost.trim() && o.pluginHost.length <= 253 ? o.pluginHost.trim() : undefined;
  const pluginPath = typeof o.pluginPath === "string" && o.pluginPath.startsWith("/") && o.pluginPath.length <= 256 ? o.pluginPath : undefined;
  return {
    host: o.host.trim(),
    port: o.port,
    method: o.method,
    password: o.password,
    ...(typeof o.name === "string" && o.name.trim() ? { name: o.name.trim().slice(0, 80) } : {}),
    ...(plugin ? { plugin } : {}),
    ...(plugin && pluginHost ? { pluginHost } : {}),
    ...(plugin === "v2ray-ws" && pluginPath ? { pluginPath } : {}),
    ...(plugin === "v2ray-ws" && o.pluginTls === true ? { pluginTls: true } : {}),
  };
}

/** Generates a strong random proxy username & password for LAN/app sharing (never logged). */
export function generateProxyCredentials(): { username: string; password: string } {
  return {
    username: `rf-${randomBytes(4).toString("hex")}`,
    password: randomBytes(18).toString("base64url"),
  };
}

/**
 * Ensures non-empty proxy credentials whenever `share` or `appsProxy` is enabled.
 * Migrates existing users who had sharing on with empty credentials; preserves user-chosen credentials. Pure.
 */
export function ensureShareCredentials(s: Settings): { settings: Settings; generated: boolean } {
  if (!s.share && !s.appsProxy) return { settings: s, generated: false };
  if (s.username && s.password) return { settings: s, generated: false };
  const gen = generateProxyCredentials();
  return {
    settings: {
      ...s,
      username: s.username || gen.username,
      password: s.password || gen.password,
    },
    generated: true,
  };
}

/** The hidden sites a file holds, or undefined for none. Pure. */
function parseHidden(v: unknown): string[] | undefined {
  const ok = [...new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !!x && x.length <= 253) : [])];
  return ok.length ? ok : undefined;
}

/** The network rules a file holds, or undefined for none. Pure. */
function parseNetworks(v: unknown): Settings["networks"] {
  const ok = Object.entries(v && typeof v === "object" ? v : {}).filter(([n, r]) => ruleable(n) && n.length <= 100 && (r === "connect" || r === "pause"));
  return ok.length ? Object.fromEntries(ok) : undefined;
}

/**
 * The login a proxy client at `address` must give, or null for none. Only other devices are
 * asked: apps on this computer, and foxhole's own tun2socks and DNS relay, connect freely. Pure.
 */
export function loginFor(s: Settings, address: string | undefined): ProxyLogin | null {
  if (!s.username && !s.password) return null;
  const local = !address || address.startsWith("127.") || address === "::1" || address.startsWith("::ffff:127.");
  return local ? null : { username: s.username, password: s.password };
}

export function loadSettings(): Settings {
  try {
    return parseSettings(readFileSync(settingsFile(), "utf8"));
  } catch {
    return { ...DEFAULTS };
  }
}

/** Throws if the file can't be written; the TUI shows why. Private (0600): it may hold the proxy password. */
export function saveSettings(s: Settings): void {
  mkdirSync(dirname(settingsFile()), { recursive: true, mode: 0o700 });
  writeFileSync(settingsFile(), JSON.stringify(s, null, 2) + "\n", { mode: 0o600 });
  chmodSync(settingsFile(), 0o600); // mode above only applies when the file is new
}

/**
 * Telegram's link that sets a SOCKS5 proxy: t.me's, for a phone's camera (Telegram takes it even where t.me itself is
 * blocked), or with `app` its own tg:// one, which Telegram on this device opens. Pure.
 */
export function telegramLink(host: string, port: number, login?: ProxyLogin | null, app = false): string {
  // %20, not URLSearchParams' "+", for a space: Telegram may not read a "+" as one
  const q = { server: host, port: String(port), ...(login && (login.username || login.password) && { user: login.username, pass: login.password }) };
  return `${app ? "tg://" : "https://t.me/"}socks?${Object.entries(q).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;
}

/** The address the proxy listens on. */
export const proxyHost = (s: Settings): string => (s.share ? "0.0.0.0" : "127.0.0.1");
