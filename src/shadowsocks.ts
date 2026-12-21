// Pure TypeScript Shadowsocks client (AEAD SIP004 + Shadowsocks 2022 SIP022) for RamanFox.
// Supports TCP and UDP relay, replay protection (bounded SaltFilter + SIP022 timestamp & UDP window),
// and ss:// URI parsing (SIP002, SIP022, legacy). Zero external dependencies; Node 18+ compatible.
// Credentials stay strictly on-device and are never logged.

import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual, type CipherGCM, type DecipherGCM } from "node:crypto";
import dgram from "node:dgram";
import net from "node:net";
import { Duplex } from "node:stream";
import type { ShadowsocksConfig } from "./settings.js";

export type SsCipherMethod =
  | "aes-128-gcm"
  | "aes-256-gcm"
  | "chacha20-ietf-poly1305"
  | "2022-blake3-aes-128-gcm"
  | "2022-blake3-aes-256-gcm";

interface CipherSpec {
  algo: "aes-128-gcm" | "aes-256-gcm" | "chacha20-poly1305";
  ecbAlgo?: "aes-128-ecb" | "aes-256-ecb";
  keyLen: number;
  saltLen: number;
  sip022: boolean;
}

export const SS_CIPHERS: Readonly<Record<SsCipherMethod, CipherSpec>> = Object.freeze({
  "aes-128-gcm": { algo: "aes-128-gcm", keyLen: 16, saltLen: 16, sip022: false },
  "aes-256-gcm": { algo: "aes-256-gcm", keyLen: 32, saltLen: 32, sip022: false },
  "chacha20-ietf-poly1305": { algo: "chacha20-poly1305", keyLen: 32, saltLen: 32, sip022: false },
  "2022-blake3-aes-128-gcm": { algo: "aes-128-gcm", ecbAlgo: "aes-128-ecb", keyLen: 16, saltLen: 16, sip022: true },
  "2022-blake3-aes-256-gcm": { algo: "aes-256-gcm", ecbAlgo: "aes-256-ecb", keyLen: 32, saltLen: 32, sip022: true },
});

const TAG_LEN = 16;
const NONCE_LEN = 12;
const MAX_CHUNK_LEN = 0x3fff; // 16,383 bytes per Shadowsocks AEAD spec
const SIP022_MAX_SKEW_SEC = 30;
const SIP022_SESSION_CONTEXT = "shadowsocks 2022 session subkey";

// ── Pure-TypeScript BLAKE3 (single-chunk key derivation, exact per BLAKE3 spec) ─────────────────────────────────
// Node 18 (Android) lacks OpenSSL BLAKE3. SIP022 only needs BLAKE3 derive_key over <= 64-byte inputs.

const B3_IV = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);
const B3_MSG_PERM = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];
const B3_CHUNK_START = 1;
const B3_CHUNK_END = 2;
const B3_ROOT = 8;
const B3_DERIVE_KEY_CONTEXT = 32;
const B3_DERIVE_KEY_MATERIAL = 64;

const rotr32 = (x: number, n: number) => ((x >>> n) | (x << (32 - n))) >>> 0;

function b3G(st: Uint32Array, a: number, b: number, c: number, d: number, mx: number, my: number): void {
  st[a] = (st[a] + st[b] + mx) >>> 0;
  st[d] = rotr32(st[d] ^ st[a], 16);
  st[c] = (st[c] + st[d]) >>> 0;
  st[b] = rotr32(st[b] ^ st[c], 12);
  st[a] = (st[a] + st[b] + my) >>> 0;
  st[d] = rotr32(st[d] ^ st[a], 8);
  st[c] = (st[c] + st[d]) >>> 0;
  st[b] = rotr32(st[b] ^ st[c], 7);
}

function b3Round(st: Uint32Array, m: Uint32Array): void {
  b3G(st, 0, 4, 8, 12, m[0], m[1]);
  b3G(st, 1, 5, 9, 13, m[2], m[3]);
  b3G(st, 2, 6, 10, 14, m[4], m[5]);
  b3G(st, 3, 7, 11, 15, m[6], m[7]);
  b3G(st, 0, 5, 10, 15, m[8], m[9]);
  b3G(st, 1, 6, 11, 12, m[10], m[11]);
  b3G(st, 2, 7, 8, 13, m[12], m[13]);
  b3G(st, 3, 4, 9, 14, m[14], m[15]);
}

function b3Compress(cv: Uint32Array, block: Uint8Array, blockLen: number, counter: bigint, flags: number): Uint32Array {
  const m = new Uint32Array(16);
  const dv = new DataView(block.buffer, block.byteOffset, block.byteLength);
  for (let i = 0; i < 16; i++) m[i] = dv.getUint32(i * 4, true);

  const st = new Uint32Array(16);
  st.set(cv, 0);
  st[8] = B3_IV[0];
  st[9] = B3_IV[1];
  st[10] = B3_IV[2];
  st[11] = B3_IV[3];
  st[12] = Number(counter & 0xffffffffn);
  st[13] = Number((counter >> 32n) & 0xffffffffn);
  st[14] = blockLen >>> 0;
  st[15] = flags >>> 0;

  let cur = m;
  for (let r = 0; r < 7; r++) {
    b3Round(st, cur);
    if (r < 6) {
      const next = new Uint32Array(16);
      for (let i = 0; i < 16; i++) next[i] = cur[B3_MSG_PERM[i]];
      cur = next;
    }
  }
  for (let i = 0; i < 8; i++) {
    st[i] = (st[i] ^ st[i + 8]) >>> 0;
    st[i + 8] = (st[i + 8] ^ cv[i]) >>> 0;
  }
  return st;
}

function b3ChunkHash(keyWords: Uint32Array, input: Uint8Array, baseFlags: number, outLen: number): Buffer {
  // Single-chunk BLAKE3 (up to 1024 bytes; SIP022 inputs are <= 64 bytes)
  let cv: Uint32Array = new Uint32Array(keyWords);
  let pos = 0;
  let blocks = 0;
  const total = input.length;
  while (total - pos > 64) {
    const blk = input.subarray(pos, pos + 64);
    const fl = baseFlags | (blocks === 0 ? B3_CHUNK_START : 0);
    cv = b3Compress(cv, blk, 64, 0n, fl).subarray(0, 8);
    pos += 64;
    blocks++;
  }
  const rem = total - pos;
  const last = new Uint8Array(64);
  last.set(input.subarray(pos), 0);
  const lastFlags = baseFlags | (blocks === 0 ? B3_CHUNK_START : 0) | B3_CHUNK_END | B3_ROOT;

  const out = Buffer.alloc(outLen);
  let outPos = 0;
  let counter = 0n;
  while (outPos < outLen) {
    const words = b3Compress(cv, last, rem, counter++, lastFlags);
    const bytes = Buffer.allocUnsafe(64);
    for (let i = 0; i < 16; i++) bytes.writeUInt32LE(words[i], i * 4);
    const take = Math.min(64, outLen - outPos);
    bytes.copy(out, outPos, 0, take);
    outPos += take;
  }
  return out;
}

/** Standard BLAKE3 hash (up to 1024-byte input). Pure. */
export function blake3Hash(input: Uint8Array, outLen = 32): Buffer {
  return b3ChunkHash(B3_IV, input, 0, outLen);
}

/** Official BLAKE3 derive_key(context, keyMaterial, outLen) used by Shadowsocks 2022 (SIP022). Pure. */
export function blake3DeriveKey(context: string, keyMaterial: Uint8Array, outLen = 32): Buffer {
  const ctxKeyBytes = b3ChunkHash(B3_IV, Buffer.from(context, "utf8"), B3_DERIVE_KEY_CONTEXT, 32);
  const ctxKey = new Uint32Array(8);
  for (let i = 0; i < 8; i++) ctxKey[i] = ctxKeyBytes.readUInt32LE(i * 4);
  return b3ChunkHash(ctxKey, keyMaterial, B3_DERIVE_KEY_MATERIAL, outLen);
}

// ── Key derivation & AEAD helpers ───────────────────────────────────────────────────────────────────────────────

/** Legacy Shadowsocks EVP_BytesToKey (MD5) master key derivation. Pure. */
export function evpBytesToKey(password: string, keyLen: number): Buffer {
  const pw = Buffer.from(password, "utf8");
  const out: Buffer[] = [];
  let prev = Buffer.alloc(0);
  let len = 0;
  while (len < keyLen) {
    prev = createHash("md5").update(prev).update(pw).digest();
    out.push(prev);
    len += prev.length;
  }
  return Buffer.concat(out, len).subarray(0, keyLen);
}

/** Derives master key / PSK for `method` from `password`. Throws on invalid SIP022 base64 PSK length. Pure. */
export function deriveMasterKey(method: SsCipherMethod, password: string): Buffer {
  const spec = SS_CIPHERS[method];
  if (!spec.sip022) return evpBytesToKey(password, spec.keyLen);
  const psk = Buffer.from(password.trim(), "base64");
  if (psk.length !== spec.keyLen) {
    throw new Error(`Shadowsocks 2022 (${method}) requires a ${spec.keyLen}-byte base64 key`);
  }
  return psk;
}

/** Derives per-session subkey for AEAD (HKDF-SHA1) or SIP022 (BLAKE3 derive_key). Pure. */
export function deriveSessionKey(method: SsCipherMethod, masterKey: Buffer, salt: Buffer): Buffer {
  const spec = SS_CIPHERS[method];
  if (spec.sip022) {
    return blake3DeriveKey(SIP022_SESSION_CONTEXT, Buffer.concat([masterKey, salt]), spec.keyLen);
  }
  return Buffer.from(hkdfSync("sha1", masterKey, salt, Buffer.from("ss-subkey"), spec.keyLen));
}

function incNonce(nonce: Buffer): void {
  for (let i = 0; i < nonce.length; i++) {
    nonce[i] = (nonce[i] + 1) & 0xff;
    if (nonce[i] !== 0) break;
  }
}

function aeadSeal(algo: CipherSpec["algo"], key: Buffer, nonce: Buffer, plaintext: Buffer): Buffer {
  const c = createCipheriv(algo, key, nonce, { authTagLength: TAG_LEN } as never) as unknown as CipherGCM;
  const ct = Buffer.concat([c.update(plaintext), c.final()]);
  return Buffer.concat([ct, c.getAuthTag()]);
}

function aeadOpen(algo: CipherSpec["algo"], key: Buffer, nonce: Buffer, ciphertextWithTag: Buffer): Buffer {
  if (ciphertextWithTag.length < TAG_LEN) throw new Error("Shadowsocks AEAD chunk truncated");
  const ct = ciphertextWithTag.subarray(0, ciphertextWithTag.length - TAG_LEN);
  const tag = ciphertextWithTag.subarray(ciphertextWithTag.length - TAG_LEN);
  const d = createDecipheriv(algo, key, nonce, { authTagLength: TAG_LEN } as never) as unknown as DecipherGCM;
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]);
}

// ── Replay protection ───────────────────────────────────────────────────────────────────────────────────────────

/** Bounded salt replay filter rejecting duplicate salts from a server or attacker. */
export class SaltFilter {
  readonly #seen = new Set<string>();
  readonly #max: number;
  constructor(max = 8192) {
    this.#max = max;
  }
  /** Returns true if `salt` is fresh (and records it); false if replayed. */
  checkAndAdd(salt: Buffer): boolean {
    const key = salt.toString("hex");
    if (this.#seen.has(key)) return false;
    this.#seen.add(key);
    if (this.#seen.size > this.#max) {
      const oldest = this.#seen.keys().next().value;
      if (oldest !== undefined) this.#seen.delete(oldest);
    }
    return true;
  }
  clear(): void {
    this.#seen.clear();
  }
}

const globalSaltFilter = new SaltFilter();

/** Resets the global salt replay filter (for tests). */
export function resetSaltFilter(): void {
  globalSaltFilter.clear();
}

// ── SOCKS5 / Shadowsocks address framing ────────────────────────────────────────────────────────────────────────

function ipv6ToBytes(ip: string): Buffer {
  const [head, tail = ""] = ip.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...h, ...Array(8 - h.length - t.length).fill("0"), ...t] : h;
  const b = Buffer.alloc(16);
  full.forEach((g, i) => b.writeUInt16BE(parseInt(g, 16) || 0, i * 2));
  return b;
}

/** Encodes `host:port` in Shadowsocks / SOCKS5 address format (ATYP + addr + port). Pure. */
export function encodeSsAddress(host: string, port: number): Buffer {
  const p = Buffer.allocUnsafe(2);
  p.writeUInt16BE(port & 0xffff, 0);
  if (net.isIPv4(host)) {
    return Buffer.concat([Buffer.from([0x01, ...host.split(".").map(Number)]), p]);
  }
  if (net.isIPv6(host)) {
    return Buffer.concat([Buffer.from([0x04]), ipv6ToBytes(host), p]);
  }
  const name = Buffer.from(host, "utf8");
  if (name.length > 255) throw new Error("hostname too long");
  return Buffer.concat([Buffer.from([0x03, name.length]), name, p]);
}

/** Decodes a Shadowsocks / SOCKS5 address at `offset`. Returns `{ host, port, nextOffset }` or null if truncated. Pure. */
export function decodeSsAddress(buf: Buffer, offset = 0): { host: string; port: number; nextOffset: number } | null {
  if (offset >= buf.length) return null;
  const atyp = buf[offset];
  if (atyp === 0x01) {
    if (offset + 7 > buf.length) return null;
    const host = [...buf.subarray(offset + 1, offset + 5)].join(".");
    return { host, port: buf.readUInt16BE(offset + 5), nextOffset: offset + 7 };
  }
  if (atyp === 0x03) {
    if (offset + 2 > buf.length) return null;
    const len = buf[offset + 1];
    if (offset + 4 + len > buf.length) return null;
    const host = buf.toString("utf8", offset + 2, offset + 2 + len);
    return { host, port: buf.readUInt16BE(offset + 2 + len), nextOffset: offset + 4 + len };
  }
  if (atyp === 0x04) {
    if (offset + 19 > buf.length) return null;
    const parts: string[] = [];
    for (let i = 0; i < 16; i += 2) parts.push(buf.readUInt16BE(offset + 1 + i).toString(16));
    return { host: parts.join(":"), port: buf.readUInt16BE(offset + 17), nextOffset: offset + 19 };
  }
  return null;
}

// ── ss:// URI Parser (SIP002, SIP022, Legacy) ───────────────────────────────────────────────────────────────────

function decodeBase64Flexible(s: string): string {
  const clean = s.replace(/-/g, "+").replace(/_/g, "/");
  const pad = clean.length % 4 === 0 ? "" : "=".repeat(4 - (clean.length % 4));
  return Buffer.from(clean + pad, "base64").toString("utf8");
}

/**
 * Parses a Shadowsocks `ss://` link (SIP002, SIP022, or legacy base64) into a validated `ShadowsocksConfig`.
 * Returns null if malformed or using an unsupported cipher. Pure.
 */
export function parseSsUri(raw: string): ShadowsocksConfig | null {
  const text = raw.trim();
  if (!/^ss:\/\//i.test(text)) return null;
  const hashIdx = text.indexOf("#");
  const name = hashIdx >= 0 ? decodeURIComponentSafe(text.slice(hashIdx + 1)).trim().slice(0, 80) : undefined;
  const body = (hashIdx >= 0 ? text.slice(5, hashIdx) : text.slice(5)).split("?")[0];
  if (!body) return null;

  let method = "";
  let password = "";
  let host = "";
  let portStr = "";

  const atIdx = body.lastIndexOf("@");
  if (atIdx >= 0) {
    // SIP002 or SIP022: userinfo@host:port
    const userinfo = body.slice(0, atIdx);
    const hostPort = body.slice(atIdx + 1);
    const decodedUser = userinfo.includes(":") ? decodeURIComponentSafe(userinfo) : decodeBase64Flexible(userinfo);
    const colon = decodedUser.indexOf(":");
    if (colon <= 0) return null;
    method = decodedUser.slice(0, colon).trim().toLowerCase();
    password = decodedUser.slice(colon + 1);
    const hp = splitHostPort(hostPort);
    if (!hp) return null;
    host = hp.host;
    portStr = hp.port;
  } else {
    // Legacy: ss://BASE64(method:password@host:port)
    const decoded = decodeBase64Flexible(body);
    const la = decoded.lastIndexOf("@");
    if (la <= 0) return null;
    const creds = decoded.slice(0, la);
    const colon = creds.indexOf(":");
    if (colon <= 0) return null;
    method = creds.slice(0, colon).trim().toLowerCase();
    password = creds.slice(colon + 1);
    const hp = splitHostPort(decoded.slice(la + 1));
    if (!hp) return null;
    host = hp.host;
    portStr = hp.port;
  }

  if (!(method in SS_CIPHERS)) return null;
  const port = Number(portStr);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  if (!host || host.length > 253 || !password) return null;
  // Validate SIP022 base64 PSK length eagerly so invalid links are rejected on import
  try {
    deriveMasterKey(method as SsCipherMethod, password);
  } catch {
    return null;
  }
  return { host, port, method, password, ...(name ? { name } : {}) };
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function splitHostPort(hp: string): { host: string; port: string } | null {
  const s = hp.trim().replace(/\/$/, "");
  if (s.startsWith("[")) {
    const close = s.indexOf("]");
    if (close < 0 || s[close + 1] !== ":") return null;
    return { host: s.slice(1, close), port: s.slice(close + 2) };
  }
  const colon = s.lastIndexOf(":");
  if (colon <= 0) return null;
  return { host: s.slice(0, colon), port: s.slice(colon + 1) };
}

// ── Shadowsocks TCP Duplex Stream (AEAD + SIP022) ───────────────────────────────────────────────────────────────

export class ShadowsocksTcpStream extends Duplex {
  readonly #raw: net.Socket;
  readonly #method: SsCipherMethod;
  readonly #spec: CipherSpec;
  readonly #masterKey: Buffer;
  readonly #targetAddr: Buffer;
  readonly #saltFilter: SaltFilter;
  readonly #nowSec: () => number;

  // Encrypt state
  #txSalt: Buffer | null = null;
  #txKey: Buffer | null = null;
  readonly #txNonce = Buffer.alloc(NONCE_LEN);
  #headerSent = false;

  // Decrypt state
  #rxBuf = Buffer.alloc(0);
  #rxKey: Buffer | null = null;
  readonly #rxNonce = Buffer.alloc(NONCE_LEN);
  #rxStage: "salt" | "sip022-fixed" | "sip022-init" | "len" | "payload" = "salt";
  #rxNextLen = 0;

  constructor(
    raw: net.Socket,
    cfg: ShadowsocksConfig,
    target: { host: string; port: number },
    opts: { saltFilter?: SaltFilter; nowSec?: () => number } = {},
  ) {
    super();
    this.#raw = raw;
    this.#method = cfg.method as SsCipherMethod;
    this.#spec = SS_CIPHERS[this.#method];
    if (!this.#spec) throw new Error(`Unsupported Shadowsocks cipher: ${cfg.method}`);
    this.#masterKey = deriveMasterKey(this.#method, cfg.password);
    this.#targetAddr = encodeSsAddress(target.host, target.port);
    this.#saltFilter = opts.saltFilter ?? globalSaltFilter;
    this.#nowSec = opts.nowSec ?? (() => Math.floor(Date.now() / 1000));

    raw.on("data", (d: Buffer) => this.#onRawData(d));
    raw.on("end", () => {
      if (!this.destroyed) this.push(null);
    });
    raw.on("error", (err: Error) => {
      if (!this.destroyed) this.destroy(err);
    });
    raw.on("close", () => {
      if (!this.destroyed) this.destroy();
    });
  }

  #sealChunk(plain: Buffer): Buffer {
    const out: Buffer[] = [];
    for (let off = 0; off < plain.length; off += MAX_CHUNK_LEN) {
      const part = plain.subarray(off, Math.min(plain.length, off + MAX_CHUNK_LEN));
      const lenBuf = Buffer.allocUnsafe(2);
      lenBuf.writeUInt16BE(part.length, 0);
      out.push(aeadSeal(this.#spec.algo, this.#txKey!, this.#txNonce, lenBuf));
      incNonce(this.#txNonce);
      out.push(aeadSeal(this.#spec.algo, this.#txKey!, this.#txNonce, part));
      incNonce(this.#txNonce);
    }
    return Buffer.concat(out);
  }

  #buildInitialFrame(firstPayload: Buffer): Buffer {
    this.#txSalt = randomBytes(this.#spec.saltLen);
    this.#txKey = deriveSessionKey(this.#method, this.#masterKey, this.#txSalt);
    if (!this.#spec.sip022) {
      // AEAD (SIP004): salt + AEAD chunks carrying targetAddr + firstPayload
      return Buffer.concat([this.#txSalt, this.#sealChunk(Buffer.concat([this.#targetAddr, firstPayload]))]);
    }
    // SIP022 TCP Request:
    // salt + AEAD(fixedHeader: type=0(1) + timestamp(8) + varHeaderLen(2)) + AEAD(varHeader: addr + padLen(2) + padding + initPayload)
    const initTake = Math.min(firstPayload.length, MAX_CHUNK_LEN - this.#targetAddr.length - 64);
    const initPayload = firstPayload.subarray(0, initTake);
    const rest = firstPayload.subarray(initTake);
    const padLen = initPayload.length === 0 ? 1 + (randomBytes(1)[0] % 32) : 0;
    const padLenBuf = Buffer.allocUnsafe(2);
    padLenBuf.writeUInt16BE(padLen, 0);
    const varHeader = Buffer.concat([this.#targetAddr, padLenBuf, Buffer.alloc(padLen), initPayload]);

    const fixed = Buffer.alloc(11);
    fixed[0] = 0x00; // Client stream type
    fixed.writeBigUInt64BE(BigInt(this.#nowSec()), 1);
    fixed.writeUInt16BE(varHeader.length, 9);

    const encFixed = aeadSeal(this.#spec.algo, this.#txKey, this.#txNonce, fixed);
    incNonce(this.#txNonce);
    const encVar = aeadSeal(this.#spec.algo, this.#txKey, this.#txNonce, varHeader);
    incNonce(this.#txNonce);

    return rest.length
      ? Buffer.concat([this.#txSalt, encFixed, encVar, this.#sealChunk(rest)])
      : Buffer.concat([this.#txSalt, encFixed, encVar]);
  }

  #onRawData(chunk: Buffer): void {
    if (this.destroyed) return;
    this.#rxBuf = Buffer.concat([this.#rxBuf, chunk]);
    try {
      while (true) {
        if (this.#rxStage === "salt") {
          if (this.#rxBuf.length < this.#spec.saltLen) return;
          const salt = this.#rxBuf.subarray(0, this.#spec.saltLen);
          this.#rxBuf = this.#rxBuf.subarray(this.#spec.saltLen);
          if (!this.#saltFilter.checkAndAdd(salt)) {
            throw new Error("Shadowsocks replay detected: duplicate server salt");
          }
          this.#rxKey = deriveSessionKey(this.#method, this.#masterKey, salt);
          this.#rxStage = this.#spec.sip022 ? "sip022-fixed" : "len";
        } else if (this.#rxStage === "sip022-fixed") {
          const fixedLen = 1 + 8 + this.#spec.saltLen + 2;
          if (this.#rxBuf.length < fixedLen + TAG_LEN) return;
          const enc = this.#rxBuf.subarray(0, fixedLen + TAG_LEN);
          this.#rxBuf = this.#rxBuf.subarray(fixedLen + TAG_LEN);
          const dec = aeadOpen(this.#spec.algo, this.#rxKey!, this.#rxNonce, enc);
          incNonce(this.#rxNonce);
          if (dec[0] !== 0x01) throw new Error("Shadowsocks 2022 invalid response header type");
          const ts = Number(dec.readBigUInt64BE(1));
          if (Math.abs(this.#nowSec() - ts) > SIP022_MAX_SKEW_SEC) {
            throw new Error("Shadowsocks 2022 response timestamp outside ±30s replay window");
          }
          const echoedSalt = dec.subarray(9, 9 + this.#spec.saltLen);
          if (!this.#txSalt || !timingSafeEqual(echoedSalt, this.#txSalt)) {
            throw new Error("Shadowsocks 2022 response salt mismatch");
          }
          this.#rxNextLen = dec.readUInt16BE(9 + this.#spec.saltLen);
          this.#rxStage = this.#rxNextLen > 0 ? "sip022-init" : "len";
        } else if (this.#rxStage === "sip022-init") {
          if (this.#rxBuf.length < this.#rxNextLen + TAG_LEN) return;
          const enc = this.#rxBuf.subarray(0, this.#rxNextLen + TAG_LEN);
          this.#rxBuf = this.#rxBuf.subarray(this.#rxNextLen + TAG_LEN);
          const dec = aeadOpen(this.#spec.algo, this.#rxKey!, this.#rxNonce, enc);
          incNonce(this.#rxNonce);
          this.#rxStage = "len";
          if (!this.push(dec)) this.#raw.pause();
        } else if (this.#rxStage === "len") {
          if (this.#rxBuf.length < 2 + TAG_LEN) return;
          const encLen = this.#rxBuf.subarray(0, 2 + TAG_LEN);
          this.#rxBuf = this.#rxBuf.subarray(2 + TAG_LEN);
          const lenBuf = aeadOpen(this.#spec.algo, this.#rxKey!, this.#rxNonce, encLen);
          incNonce(this.#rxNonce);
          const n = lenBuf.readUInt16BE(0) & 0x3fff;
          if (n === 0) throw new Error("Shadowsocks zero-length chunk");
          this.#rxNextLen = n;
          this.#rxStage = "payload";
        } else {
          if (this.#rxBuf.length < this.#rxNextLen + TAG_LEN) return;
          const encPay = this.#rxBuf.subarray(0, this.#rxNextLen + TAG_LEN);
          this.#rxBuf = this.#rxBuf.subarray(this.#rxNextLen + TAG_LEN);
          const plain = aeadOpen(this.#spec.algo, this.#rxKey!, this.#rxNonce, encPay);
          incNonce(this.#rxNonce);
          this.#rxStage = "len";
          if (!this.push(plain)) this.#raw.pause();
        }
      }
    } catch (err) {
      this.destroy(err as Error);
    }
  }

  override _read(): void {
    if (!this.#raw.destroyed) this.#raw.resume();
  }

  override _write(chunk: Buffer | string, encoding: BufferEncoding, callback: (error?: Error | null) => void): void {
    if (this.destroyed || this.#raw.destroyed) return callback(new Error("Shadowsocks socket closed"));
    try {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding);
      let frame: Buffer;
      if (!this.#headerSent) {
        this.#headerSent = true;
        frame = this.#buildInitialFrame(buf);
      } else {
        frame = this.#sealChunk(buf);
      }
      this.#raw.write(frame, callback);
    } catch (err) {
      callback(err as Error);
    }
  }

  override _final(callback: (error?: Error | null) => void): void {
    if (this.#raw.destroyed) return callback();
    if (!this.#headerSent) {
      this.#headerSent = true;
      try {
        this.#raw.write(this.#buildInitialFrame(Buffer.alloc(0)));
      } catch {
        /* ignore */
      }
    }
    this.#raw.end(callback);
  }

  override _destroy(error: Error | null, callback: (error?: Error | null) => void): void {
    if (!this.#raw.destroyed) this.#raw.destroy(error ?? undefined);
    callback(error);
  }
}

/** Dials `target` through a Shadowsocks server (`cfg`), returning an encrypted Duplex stream. */
export function dialShadowsocks(
  cfg: ShadowsocksConfig,
  target: { host: string; port: number },
  timeoutMs = 12_000,
  opts: { saltFilter?: SaltFilter; nowSec?: () => number } = {},
): Promise<ShadowsocksTcpStream> {
  return new Promise((resolve, reject) => {
    const raw = net.connect(cfg.port, cfg.host);
    let settled = false;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      raw.destroy();
      reject(err);
    };
    const timer = setTimeout(() => fail(new Error("Shadowsocks connect timed out")), timeoutMs);
    timer.unref?.();
    raw.once("error", fail);
    raw.once("connect", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      raw.removeListener("error", fail);
      try {
        raw.setNoDelay(true);
      } catch {
        /* ignore */
      }
      try {
        resolve(new ShadowsocksTcpStream(raw, cfg, target, opts));
      } catch (err) {
        raw.destroy();
        reject(err);
      }
    });
  });
}

// ── Shadowsocks UDP Relay (AEAD + SIP022) ───────────────────────────────────────────────────────────────────────

function aesEcbEncrypt(algo: "aes-128-ecb" | "aes-256-ecb", key: Buffer, block16: Buffer): Buffer {
  const c = createCipheriv(algo, key, null);
  c.setAutoPadding(false);
  return Buffer.concat([c.update(block16), c.final()]);
}

function aesEcbDecrypt(algo: "aes-128-ecb" | "aes-256-ecb", key: Buffer, block16: Buffer): Buffer {
  const d = createDecipheriv(algo, key, null);
  d.setAutoPadding(false);
  return Buffer.concat([d.update(block16), d.final()]);
}

/** Encodes one Shadowsocks UDP packet (AEAD or SIP022) targeting `host:port`. Pure given session/packet IDs. */
export function encodeSsUdpPacket(
  cfg: ShadowsocksConfig,
  target: { host: string; port: number },
  payload: Buffer,
  opts: { sessionId?: Buffer; packetId?: bigint; nowSec?: number } = {},
): Buffer {
  const method = cfg.method as SsCipherMethod;
  const spec = SS_CIPHERS[method];
  const masterKey = deriveMasterKey(method, cfg.password);
  const addr = encodeSsAddress(target.host, target.port);

  if (!spec.sip022) {
    const salt = randomBytes(spec.saltLen);
    const subkey = deriveSessionKey(method, masterKey, salt);
    const enc = aeadSeal(spec.algo, subkey, Buffer.alloc(NONCE_LEN), Buffer.concat([addr, payload]));
    return Buffer.concat([salt, enc]);
  }
  // SIP022 UDP: AES-ECB(psk, sessionId(8) + packetId(8)) + AEAD(sessionSubkey, nonce=plainHeader[4..16], body)
  const sid = opts.sessionId ?? randomBytes(8);
  const pid = opts.packetId ?? 1n;
  const plainHeader = Buffer.alloc(16);
  sid.copy(plainHeader, 0, 0, 8);
  plainHeader.writeBigUInt64BE(pid, 8);
  const encHeader = aesEcbEncrypt(spec.ecbAlgo!, masterKey, plainHeader);

  const subkey = deriveSessionKey(method, masterKey, sid);
  const nonce = plainHeader.subarray(4, 16);
  const body = Buffer.alloc(1 + 8 + 2);
  body[0] = 0x00; // client UDP packet
  body.writeBigUInt64BE(BigInt(opts.nowSec ?? Math.floor(Date.now() / 1000)), 1);
  body.writeUInt16BE(0, 9); // padLen = 0
  const encBody = aeadSeal(spec.algo, subkey, nonce, Buffer.concat([body, addr, payload]));
  return Buffer.concat([encHeader, encBody]);
}

/** Decodes one Shadowsocks UDP reply packet (AEAD or SIP022) with replay protection. */
export function decodeSsUdpPacket(
  cfg: ShadowsocksConfig,
  packet: Buffer,
  opts: { saltFilter?: SaltFilter; expectedClientSessionId?: Buffer; nowSec?: number } = {},
): { host: string; port: number; payload: Buffer; sessionId?: Buffer; packetId?: bigint } {
  const method = cfg.method as SsCipherMethod;
  const spec = SS_CIPHERS[method];
  const masterKey = deriveMasterKey(method, cfg.password);
  const filter = opts.saltFilter ?? globalSaltFilter;

  if (!spec.sip022) {
    if (packet.length < spec.saltLen + TAG_LEN + 7) throw new Error("Shadowsocks UDP packet too short");
    const salt = packet.subarray(0, spec.saltLen);
    if (!filter.checkAndAdd(salt)) throw new Error("Shadowsocks UDP replay detected");
    const subkey = deriveSessionKey(method, masterKey, salt);
    const plain = aeadOpen(spec.algo, subkey, Buffer.alloc(NONCE_LEN), packet.subarray(spec.saltLen));
    const addr = decodeSsAddress(plain, 0);
    if (!addr) throw new Error("Shadowsocks UDP malformed address");
    return { host: addr.host, port: addr.port, payload: plain.subarray(addr.nextOffset) };
  }

  if (packet.length < 16 + TAG_LEN + 19) throw new Error("Shadowsocks 2022 UDP packet too short");
  const plainHeader = aesEcbDecrypt(spec.ecbAlgo!, masterKey, packet.subarray(0, 16));
  const sid = plainHeader.subarray(0, 8);
  const pid = plainHeader.readBigUInt64BE(8);
  const replayKey = Buffer.concat([sid, plainHeader.subarray(8, 16)]);
  if (!filter.checkAndAdd(replayKey)) throw new Error("Shadowsocks 2022 UDP replay detected");

  const subkey = deriveSessionKey(method, masterKey, sid);
  const nonce = plainHeader.subarray(4, 16);
  const dec = aeadOpen(spec.algo, subkey, nonce, packet.subarray(16));
  if (dec.length < 19 || dec[0] !== 0x01) throw new Error("Shadowsocks 2022 invalid UDP response header");
  const ts = Number(dec.readBigUInt64BE(1));
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - ts) > SIP022_MAX_SKEW_SEC) throw new Error("Shadowsocks 2022 UDP timestamp outside ±30s window");
  if (opts.expectedClientSessionId && !timingSafeEqual(dec.subarray(9, 17), opts.expectedClientSessionId)) {
    throw new Error("Shadowsocks 2022 UDP session ID mismatch");
  }
  const padLen = dec.readUInt16BE(17);
  const addr = decodeSsAddress(dec, 19 + padLen);
  if (!addr) throw new Error("Shadowsocks 2022 UDP malformed address");
  return { host: addr.host, port: addr.port, payload: dec.subarray(addr.nextOffset), sessionId: sid, packetId: pid };
}

/** Reusable Shadowsocks UDP relay client for SOCKS5 UDP ASSOCIATE in Shadowsocks-only mode. */
export class ShadowsocksUdpRelay {
  readonly #cfg: ShadowsocksConfig;
  readonly #sock: dgram.Socket;
  readonly #sessionId = randomBytes(8);
  #packetId = 0n;
  readonly #filter = new SaltFilter();

  constructor(cfg: ShadowsocksConfig, onReply: (host: string, port: number, data: Buffer) => void) {
    this.#cfg = cfg;
    this.#sock = dgram.createSocket(net.isIPv6(cfg.host) ? "udp6" : "udp4");
    this.#sock.on("error", () => {});
    this.#sock.on("message", (msg) => {
      try {
        const dec = decodeSsUdpPacket(this.#cfg, msg, { saltFilter: this.#filter, expectedClientSessionId: this.#sessionId });
        onReply(dec.host, dec.port, dec.payload);
      } catch {
        /* drop malformed or replayed UDP packets */
      }
    });
  }

  send(host: string, port: number, data: Buffer): void {
    try {
      this.#packetId += 1n;
      const pkt = encodeSsUdpPacket(this.#cfg, { host, port }, data, { sessionId: this.#sessionId, packetId: this.#packetId });
      this.#sock.send(pkt, this.#cfg.port, this.#cfg.host);
    } catch {
      /* ignore transient send errors */
    }
  }

  close(): void {
    try {
      this.#sock.close();
    } catch {
      /* ignore */
    }
  }
}
