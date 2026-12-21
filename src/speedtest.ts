// Dedicated in-tunnel Speed Test for RamanFox (Ping, Jitter, Download, Upload).
// Always runs through the active local SOCKS5 proxy (never outside the tunnel when VPN is on).
// Hard-capped download (4 MB) + upload (1.5 MB) so tests never burn monthly VPN quota.
// Zero fake numbers, zero trackers; persists a short local history in speedhistory.json (0600).

import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import { dirname, join } from "node:path";
import tls from "node:tls";
import { userHome } from "./profile.js";
import type { OutboundMode } from "./settings.js";

export type SpeedPhase = "ping" | "download" | "upload" | "done";

export interface SpeedProgress {
  phase: SpeedPhase;
  /** 0..100 overall progress percentage. */
  progress: number;
  pingMs?: number;
  jitterMs?: number;
  downMbps?: number;
  upMbps?: number;
  bytesUsed: number;
}

export interface SpeedResult {
  id: string;
  at: number;
  pingMs: number;
  jitterMs: number;
  downMbps: number;
  upMbps: number;
  bytesUsed: number;
  location: string;
  outboundMode: OutboundMode;
}

export const MAX_DOWNLOAD_BYTES = 4_000_000; // 4 MB cap
export const MAX_UPLOAD_BYTES = 1_500_000; // 1.5 MB cap
const MAX_HISTORY = 10;

let customHistoryPath: string | null = null;
const historyFile = () => customHistoryPath ?? join(userHome(), ".config", "foxhole-vpn", "speedhistory.json");

/** Overrides history file path (tests only). */
export function setSpeedHistoryPath(p: string | null): void {
  customHistoryPath = p;
}

/** Loads the saved local speed test history (newest first). */
export function loadSpeedHistory(): SpeedResult[] {
  try {
    const raw = JSON.parse(readFileSync(historyFile(), "utf8"));
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(
        (x): x is SpeedResult =>
          x &&
          typeof x === "object" &&
          typeof x.at === "number" &&
          typeof x.pingMs === "number" &&
          typeof x.jitterMs === "number" &&
          typeof x.downMbps === "number" &&
          typeof x.upMbps === "number" &&
          typeof x.bytesUsed === "number",
      )
      .slice(0, MAX_HISTORY);
  } catch {
    return [];
  }
}

/** Prepends a new measured result to local history (capped at MAX_HISTORY) and persists (0600). */
export function saveSpeedResult(res: SpeedResult): SpeedResult[] {
  const next = [res, ...loadSpeedHistory().filter((x) => x.id !== res.id)].slice(0, MAX_HISTORY);
  try {
    const f = historyFile();
    mkdirSync(dirname(f), { recursive: true, mode: 0o700 });
    writeFileSync(f, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
    chmodSync(f, 0o600);
  } catch {
    /* non-fatal */
  }
  return next;
}

/** Clears local speed test history. */
export function clearSpeedHistory(): void {
  try {
    const f = historyFile();
    mkdirSync(dirname(f), { recursive: true, mode: 0o700 });
    writeFileSync(f, "[]\n", { mode: 0o600 });
    chmodSync(f, 0o600);
  } catch {
    /* non-fatal */
  }
}

/** Computes median ping and mean consecutive jitter (ms) from raw latency samples. Pure. */
export function computePingAndJitter(samples: readonly number[]): { pingMs: number; jitterMs: number } {
  const valid = samples.filter((n) => Number.isFinite(n) && n > 0);
  if (!valid.length) return { pingMs: 0, jitterMs: 0 };
  const sorted = [...valid].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const pingMs = Math.round(sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
  if (valid.length < 2) return { pingMs, jitterMs: 0 };
  let diffSum = 0;
  for (let i = 1; i < valid.length; i++) diffSum += Math.abs(valid[i] - valid[i - 1]);
  const jitterMs = Math.round(diffSum / (valid.length - 1));
  return { pingMs, jitterMs };
}

/** Opens a TCP tunnel to `host:port` through the local SOCKS5 proxy (never direct). */
function socksDial(
  socksHost: string,
  socksPort: number,
  host: string,
  port: number,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("cancelled"));
    const sock = net.connect(socksPort, socksHost);
    let settled = false;
    const done = (err: Error | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      sock.removeListener("data", onData);
      sock.removeListener("error", onErr);
      if (err) {
        sock.destroy();
        reject(err);
      } else {
        resolve(sock);
      }
    };
    const onAbort = () => done(new Error("cancelled"));
    const onErr = (e: Error) => done(e);
    const timer = setTimeout(() => done(new Error("speed test proxy timed out")), timeoutMs);
    timer.unref?.();
    signal?.addEventListener("abort", onAbort, { once: true });

    let stage = 0;
    const onData = (d: Buffer) => {
      if (stage === 0) {
        if (d.length < 2 || d[0] !== 0x05 || d[1] !== 0x00) return done(new Error("SOCKS5 handshake refused"));
        const h = Buffer.from(host, "ascii");
        sock.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, h.length]), h, Buffer.from([port >> 8, port & 0xff])]));
        stage = 1;
      } else {
        if (d.length < 2 || d[1] !== 0x00) return done(new Error(`SOCKS5 connect failed (${d[1] ?? "err"})`));
        done(null);
      }
    };
    sock.on("data", onData);
    sock.once("error", onErr);
    sock.once("connect", () => sock.write(Buffer.from([0x05, 0x01, 0x00])));
  });
}

async function singleHttpPing(socksHost: string, socksPort: number, host: string, path: string, signal?: AbortSignal): Promise<number> {
  const started = Date.now();
  const sock = await socksDial(socksHost, socksPort, host, 80, 4500, signal);
  return new Promise((resolve, reject) => {
    let settled = false;
    let buf = "";
    const done = (err: Error | null, ms?: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      sock.destroy();
      if (err) reject(err);
      else resolve(ms!);
    };
    const onAbort = () => done(new Error("cancelled"));
    const timer = setTimeout(() => done(new Error("ping timed out")), 4500);
    timer.unref?.();
    signal?.addEventListener("abort", onAbort, { once: true });
    sock.once("error", (e) => done(e));
    sock.on("data", (d: Buffer) => {
      buf += d.toString("latin1");
      if (buf.includes("\r\n")) {
        if (/^HTTP\/1\.[01]\s+(204|200|30[12])/i.test(buf)) done(null, Math.max(1, Date.now() - started));
        else done(new Error("unexpected ping status"));
      }
    });
    sock.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
  });
}

async function measureDownload(
  socksHost: string,
  socksPort: number,
  host: string,
  path: string,
  maxBytes: number,
  onChunk: (received: number, mbps: number) => void,
  signal?: AbortSignal,
  tlsOpts?: tls.ConnectionOptions,
): Promise<{ mbps: number; bytes: number }> {
  const raw = await socksDial(socksHost, socksPort, host, 443, 10_000, signal);
  return new Promise((resolve, reject) => {
    const sock = tls.connect({ socket: raw, servername: host, ALPNProtocols: ["http/1.1"], ...tlsOpts });
    let settled = false;
    let headerDone = false;
    let headBuf = Buffer.alloc(0);
    let received = 0;
    let started = 0;
    const done = (err: Error | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      sock.destroy();
      raw.destroy();
      if (err) return reject(err);
      const sec = Math.max(0.05, (Date.now() - (started || Date.now())) / 1000);
      const mbps = Number(((received * 8) / (sec * 1_000_000)).toFixed(2));
      resolve({ mbps, bytes: received });
    };
    const onAbort = () => done(new Error("cancelled"));
    const timer = setTimeout(() => done(received > 0 ? null : new Error("download timed out")), 20_000);
    timer.unref?.();
    signal?.addEventListener("abort", onAbort, { once: true });
    sock.once("error", (e) => done(received > 65536 ? null : e));
    sock.once("secureConnect", () => {
      started = Date.now();
      sock.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n`);
    });
    sock.on("data", (d: Buffer) => {
      if (!headerDone) {
        headBuf = Buffer.concat([headBuf, d]);
        const idx = headBuf.indexOf("\r\n\r\n");
        if (idx < 0) return;
        const status = Number(headBuf.toString("latin1", 0, idx).split(" ")[1]);
        if (status !== 200) return done(new Error(`download HTTP ${status}`));
        headerDone = true;
        started = Date.now();
        const bodyPart = headBuf.subarray(idx + 4);
        received += bodyPart.length;
      } else {
        received += d.length;
      }
      const sec = Math.max(0.05, (Date.now() - started) / 1000);
      onChunk(received, Number(((received * 8) / (sec * 1_000_000)).toFixed(2)));
      if (received >= maxBytes) done(null);
    });
    sock.once("end", () => done(received > 0 ? null : new Error("empty download")));
  });
}

async function measureUpload(
  socksHost: string,
  socksPort: number,
  host: string,
  path: string,
  totalBytes: number,
  onChunk: (sent: number, mbps: number) => void,
  signal?: AbortSignal,
  tlsOpts?: tls.ConnectionOptions,
): Promise<{ mbps: number; bytes: number }> {
  const raw = await socksDial(socksHost, socksPort, host, 443, 10_000, signal);
  return new Promise((resolve, reject) => {
    const sock = tls.connect({ socket: raw, servername: host, ALPNProtocols: ["http/1.1"], ...tlsOpts });
    let settled = false;
    let sent = 0;
    let started = 0;
    const done = (err: Error | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      sock.destroy();
      raw.destroy();
      if (err) return reject(err);
      const sec = Math.max(0.05, (Date.now() - (started || Date.now())) / 1000);
      const mbps = Number(((sent * 8) / (sec * 1_000_000)).toFixed(2));
      resolve({ mbps, bytes: sent });
    };
    const onAbort = () => done(new Error("cancelled"));
    const timer = setTimeout(() => done(sent > 0 ? null : new Error("upload timed out")), 20_000);
    timer.unref?.();
    signal?.addEventListener("abort", onAbort, { once: true });
    sock.once("error", (e) => done(sent >= totalBytes ? null : e));
    sock.once("secureConnect", () => {
      started = Date.now();
      sock.write(`POST ${path} HTTP/1.1\r\nHost: ${host}\r\nContent-Type: application/octet-stream\r\nContent-Length: ${totalBytes}\r\nConnection: close\r\n\r\n`);
      const block = randomBytes(32_768);
      const pump = () => {
        while (!settled && sent < totalBytes) {
          const rem = Math.min(block.length, totalBytes - sent);
          const ok = sock.write(rem === block.length ? block : block.subarray(0, rem));
          sent += rem;
          const sec = Math.max(0.05, (Date.now() - started) / 1000);
          onChunk(sent, Number(((sent * 8) / (sec * 1_000_000)).toFixed(2)));
          if (!ok) {
            sock.once("drain", pump);
            return;
          }
        }
      };
      pump();
    });
    sock.on("data", (d: Buffer) => {
      if (sent >= totalBytes && d.length > 0) done(null);
    });
    sock.once("end", () => done(sent > 0 ? null : new Error("upload closed early")));
  });
}

/**
 * Runs a full capped speed test (Ping + Jitter + Download + Upload) strictly through the active
 * local SOCKS5 proxy (`socksHost:socksPort`). Never runs outside the tunnel.
 */
export async function runSpeedTest(opts: {
  socksHost?: string;
  socksPort: number;
  location: string;
  outboundMode: OutboundMode;
  downloadBytes?: number;
  uploadBytes?: number;
  endpoints?: { pingHost: string; pingPath: string; downHost: string; downPath: string; upHost: string; upPath: string };
  tlsOpts?: tls.ConnectionOptions;
  signal?: AbortSignal;
  onProgress?: (p: SpeedProgress) => void;
  save?: boolean;
}): Promise<SpeedResult> {
  const socksHost = opts.socksHost ?? "127.0.0.1";
  const socksPort = opts.socksPort;
  const dlCap = Math.min(MAX_DOWNLOAD_BYTES, Math.max(65_536, opts.downloadBytes ?? MAX_DOWNLOAD_BYTES));
  const ulCap = Math.min(MAX_UPLOAD_BYTES, Math.max(32_768, opts.uploadBytes ?? MAX_UPLOAD_BYTES));
  const ep = opts.endpoints ?? {
    pingHost: "www.gstatic.com",
    pingPath: "/generate_204",
    downHost: "speed.cloudflare.com",
    downPath: `/__down?bytes=${dlCap}`,
    upHost: "speed.cloudflare.com",
    upPath: "/__up",
  };

  let bytesUsed = 0;
  // 1. Ping & Jitter (5 samples)
  opts.onProgress?.({ phase: "ping", progress: 5, bytesUsed });
  const pings: number[] = [];
  for (let i = 0; i < 5; i++) {
    if (opts.signal?.aborted) throw new Error("cancelled");
    try {
      pings.push(await singleHttpPing(socksHost, socksPort, ep.pingHost, ep.pingPath, opts.signal));
    } catch (err) {
      if (opts.signal?.aborted) throw err;
    }
    const { pingMs, jitterMs } = computePingAndJitter(pings);
    opts.onProgress?.({ phase: "ping", progress: 5 + (i + 1) * 4, pingMs, jitterMs, bytesUsed });
  }
  if (!pings.length) throw new Error("Speed test could not reach the internet through the tunnel");
  const { pingMs, jitterMs } = computePingAndJitter(pings);

  // 2. Download (capped at dlCap)
  opts.onProgress?.({ phase: "download", progress: 25, pingMs, jitterMs, bytesUsed });
  const dl = await measureDownload(
    socksHost,
    socksPort,
    ep.downHost,
    ep.downPath,
    dlCap,
    (rx, mbps) => {
      const frac = Math.min(1, rx / dlCap);
      opts.onProgress?.({ phase: "download", progress: 25 + Math.round(frac * 40), pingMs, jitterMs, downMbps: mbps, bytesUsed: bytesUsed + rx });
    },
    opts.signal,
    opts.tlsOpts,
  );
  bytesUsed += dl.bytes;

  // 3. Upload (capped at ulCap)
  opts.onProgress?.({ phase: "upload", progress: 65, pingMs, jitterMs, downMbps: dl.mbps, bytesUsed });
  const ul = await measureUpload(
    socksHost,
    socksPort,
    ep.upHost,
    ep.upPath,
    ulCap,
    (tx, mbps) => {
      const frac = Math.min(1, tx / ulCap);
      opts.onProgress?.({
        phase: "upload",
        progress: 65 + Math.round(frac * 33),
        pingMs,
        jitterMs,
        downMbps: dl.mbps,
        upMbps: mbps,
        bytesUsed: bytesUsed + tx,
      });
    },
    opts.signal,
    opts.tlsOpts,
  );
  bytesUsed += ul.bytes;

  const result: SpeedResult = {
    id: `${Date.now()}-${randomBytes(3).toString("hex")}`,
    at: Date.now(),
    pingMs,
    jitterMs,
    downMbps: dl.mbps,
    upMbps: ul.mbps,
    bytesUsed,
    location: opts.location,
    outboundMode: opts.outboundMode,
  };
  if (opts.save !== false) saveSpeedResult(result);
  opts.onProgress?.({ phase: "done", progress: 100, pingMs, jitterMs, downMbps: dl.mbps, upMbps: ul.mbps, bytesUsed });
  return result;
}
