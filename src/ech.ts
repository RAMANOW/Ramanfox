// Encrypted Client Hello (ECH, RFC 9849) & DNS HTTPS RR (RFC 9460) discovery and parsing (Raman Fox).
//
// Fetches ECHConfigList records via DNS-over-HTTPS (HTTPS RR type 65), parses both textual
// (DoH JSON) and binary DNS RDATA representations, decodes ECHConfig metadata (version 0xfe0d,
// KEM ID, public_name), caches entries per host, and detects whether the running Node/OpenSSL
// runtime exposes native TLS ECH options.

import tls from "node:tls";

export interface EchConfigEntry {
  /** ECH version (0xfe0d for RFC 9849). */
  version: number;
  /** 1-byte ECH config identifier. */
  configId: number;
  /** HPKE KEM identifier (e.g. 0x0020 = DHKEM(X25519, HKDF-SHA256)). */
  kemId: number;
  /** Outer (plaintext) SNI public name carried in the ECH ClientHelloOuter. */
  publicName: string;
  /** Raw ECHConfig bytes. */
  raw: Buffer;
}

export interface EchLookupResult {
  host: string;
  /** Raw ECHConfigList bytes (ready to pass to an ECH-capable TLS stack). */
  configList: Buffer;
  /** Base64-encoded ECHConfigList. */
  base64: string;
  /** Decoded ECHConfig entries. */
  configs: EchConfigEntry[];
  /** Timestamp (ms) when fetched. */
  at: number;
}

const ECH_VERSION_DRAFT13_RFC = 0xfe0d;
const SVC_PARAM_ECH = 5;
const CACHE_TTL_MS = 10 * 60_000;
const cache = new Map<string, { value: EchLookupResult | null; at: number }>();

/** Decodes an RFC 9849 ECHConfigList buffer into its constituent ECHConfig entries. Pure. */
export function decodeEchConfigList(buf: Buffer): EchConfigEntry[] {
  if (buf.length < 4) return [];
  const totalLen = buf.readUInt16BE(0);
  if (totalLen + 2 > buf.length) return [];
  const end = 2 + totalLen;
  const out: EchConfigEntry[] = [];
  let p = 2;

  while (p + 4 <= end) {
    const version = buf.readUInt16BE(p);
    const len = buf.readUInt16BE(p + 2);
    const entryStart = p;
    p += 4;
    if (p + len > end) break;
    const entryEnd = p + len;

    if (version === ECH_VERSION_DRAFT13_RFC && len >= 12) {
      let q = p;
      const configId = buf[q++];
      const kemId = buf.readUInt16BE(q);
      q += 2;
      if (q + 2 <= entryEnd) {
        const pkLen = buf.readUInt16BE(q);
        q += 2 + pkLen;
      }
      if (q + 2 <= entryEnd) {
        const csLen = buf.readUInt16BE(q);
        q += 2 + csLen;
      }
      // maximum_name_length (1 byte) + public_name length (1 byte) + public_name bytes
      if (q + 2 <= entryEnd) {
        q += 1; // maximum_name_length
        const nameLen = buf[q++];
        if (q + nameLen <= entryEnd && nameLen > 0) {
          const publicName = buf.toString("ascii", q, q + nameLen);
          out.push({ version, configId, kemId, publicName, raw: Buffer.from(buf.subarray(entryStart, entryEnd)) });
        }
      }
    }
    p = entryEnd;
  }
  return out;
}

/** Extracts an ECHConfigList Buffer from textual HTTPS RR RDATA (e.g. `1 . alpn="h2" ech=AEX+...`). Pure. */
export function parseHttpsEchText(rdataText: string): Buffer | null {
  const m = /\bech="?([A-Za-z0-9+/=_-]{16,})"?/.exec(rdataText);
  if (!m) return null;
  try {
    const buf = Buffer.from(m[1], "base64");
    return decodeEchConfigList(buf).length > 0 ? buf : null;
  } catch {
    return null;
  }
}

/** Extracts an ECHConfigList Buffer from binary RFC 9460 HTTPS RR RDATA (SvcParamKey = 5). Pure. */
export function parseHttpsEchRdata(rdata: Buffer): Buffer | null {
  if (rdata.length < 4) return null;
  let p = 2; // SvcPriority (2 bytes)
  // Skip TargetName wire labels
  while (p < rdata.length) {
    const labelLen = rdata[p++];
    if (labelLen === 0) break;
    if (labelLen >= 0xc0 || p + labelLen > rdata.length) return null;
    p += labelLen;
  }
  // Walk SvcParams: uint16 key, uint16 len, value
  while (p + 4 <= rdata.length) {
    const key = rdata.readUInt16BE(p);
    const len = rdata.readUInt16BE(p + 2);
    p += 4;
    if (p + len > rdata.length) return null;
    if (key === SVC_PARAM_ECH) {
      const val = Buffer.from(rdata.subarray(p, p + len));
      return decodeEchConfigList(val).length > 0 ? val : null;
    }
    p += len;
  }
  return null;
}

/** True if the running Node.js TLS module exposes native ECH client configuration options. */
export function runtimeSupportsEch(): boolean {
  // OpenSSL 3.5+ / future Node builds expose ECH support on tls; safely feature-detected without throwing.
  const t = tls as unknown as Record<string, unknown>;
  return typeof t.ECH_GREASE === "string" || typeof t.setDefaultEchConfigList === "function";
}

export type EchJsonFetch = (url: string, timeoutMs: number) => Promise<string>;

async function defaultJsonFetch(url: string, timeoutMs: number): Promise<string> {
  const res = await fetch(url, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

/**
 * Looks up an ECHConfigList for `host` via Cloudflare DoH JSON (`type=HTTPS`), caching results
 * for CACHE_TTL_MS. Returns null if the domain publishes no ECH config or DoH is unreachable.
 */
export async function fetchEchConfig(
  host: string,
  fetcher: EchJsonFetch = defaultJsonFetch,
  timeoutMs = 5_000,
  now = Date.now(),
): Promise<EchLookupResult | null> {
  const key = host.toLowerCase();
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.value;

  const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(key)}&type=HTTPS`;
  try {
    const text = await fetcher(url, timeoutMs);
    const json = JSON.parse(text) as { Answer?: Array<{ type?: number; data?: string }> };
    for (const ans of json.Answer ?? []) {
      if (ans.type !== 65 || typeof ans.data !== "string") continue;
      let buf = parseHttpsEchText(ans.data);
      // Cloudflare DoH JSON may also return hex RFC3597 format: `\# <len> <hex...>`
      if (!buf && ans.data.startsWith("\\#")) {
        const hex = ans.data.replace(/^\\#\s+\d+\s+/, "").replace(/\s+/g, "");
        if (/^[0-9a-f]+$/i.test(hex) && hex.length % 2 === 0) {
          buf = parseHttpsEchRdata(Buffer.from(hex, "hex"));
        }
      }
      if (buf) {
        const configs = decodeEchConfigList(buf);
        if (configs.length > 0) {
          const result: EchLookupResult = { host: key, configList: buf, base64: buf.toString("base64"), configs, at: now };
          cache.set(key, { value: result, at: now });
          return result;
        }
      }
    }
    cache.set(key, { value: null, at: now });
    return null;
  } catch {
    return null;
  }
}

/** Clears cached ECH discovery entries (tests / network change). */
export function resetEchCache(): void {
  cache.clear();
}
