// Outbound abstraction for RamanFox: decouples the local proxy & Guardian tunnel from the upstream
// transport so traffic can exit via:
//   1. "mozilla"     — Mozilla/Firefox VPN Fastly CONNECT (default)
//   2. "shadowsocks" — User's Shadowsocks server directly (AEAD / SIP022, TCP + UDP)
//   3. "chain"       — Shadowsocks first, then Mozilla CONNECT inside the SS stream (censor only sees SS; final exit IP is Mozilla)
// Kill switch covers every hop: if the SS hop fails, traffic fails closed (never falls back to direct).

import tls from "node:tls";
import type { Duplex } from "node:stream";
import type { OutboundMode, ShadowsocksConfig } from "./settings.js";
import { dialShadowsocks } from "./shadowsocks.js";

export interface OutboundTarget {
  host: string;
  port: number;
}

export interface Outbound {
  readonly mode: OutboundMode;
  dial(target: OutboundTarget): Promise<Duplex>;
}

export interface OutboundConfig {
  mode: OutboundMode;
  shadowsocks: ShadowsocksConfig | null;
}

let activeOutbound: OutboundConfig = { mode: "mozilla", shadowsocks: null };

/** Configures the live outbound mode and Shadowsocks server (called by controller.js & tests). */
export function useOutbound(next: OutboundConfig): void {
  activeOutbound = {
    mode: next.mode === "shadowsocks" || next.mode === "chain" ? next.mode : "mozilla",
    shadowsocks: next.shadowsocks ? { ...next.shadowsocks } : null,
  };
}

/** Returns the active outbound configuration. */
export function currentOutbound(): OutboundConfig {
  return activeOutbound;
}

/**
 * Creates a Mozilla-only outbound wrapping `dialMozilla` (the existing Fastly TLS CONNECT path).
 */
export function createMozillaOutbound(dialMozilla: (target: OutboundTarget) => Promise<Duplex>): Outbound {
  return {
    mode: "mozilla",
    dial: dialMozilla,
  };
}

/**
 * Creates a Shadowsocks-only outbound. Fails closed if no Shadowsocks server is configured or if the
 * SS server is unreachable (Kill Switch: never falls back to direct).
 */
export function createShadowsocksOutbound(cfg: ShadowsocksConfig | null, timeoutMs = 12_000): Outbound {
  return {
    mode: "shadowsocks",
    async dial(target: OutboundTarget): Promise<Duplex> {
      if (!cfg) throw new Error("Shadowsocks server is not configured");
      return dialShadowsocks(cfg, target, timeoutMs);
    },
  };
}

/**
 * Creates a Chain outbound (Shadowsocks first -> Mozilla Fastly CONNECT second).
 * Opens an encrypted Shadowsocks stream to Mozilla's Fastly server, then performs the Mozilla TLS
 * handshake + HTTP CONNECT for `target` inside that Shadowsocks stream.
 * If the Shadowsocks hop dies, the chain fails closed (Kill Switch: never falls back to direct).
 */
export function createChainOutbound(
  cfg: ShadowsocksConfig | null,
  mozillaServer: { hostname: string; ip?: string; port: number },
  handshakeMozilla: (transport: Duplex, target: OutboundTarget) => Promise<Duplex>,
  timeoutMs = 12_000,
): Outbound {
  return {
    mode: "chain",
    async dial(target: OutboundTarget): Promise<Duplex> {
      if (!cfg) throw new Error("Shadowsocks server is not configured for Chain mode");
      const ssStream = await dialShadowsocks(cfg, { host: mozillaServer.ip ?? mozillaServer.hostname, port: mozillaServer.port }, timeoutMs);
      try {
        return await handshakeMozilla(ssStream, target);
      } catch (err) {
        ssStream.destroy();
        throw err;
      }
    },
  };
}

// ── Per-mode / per-hop connection test (real measured exit IP & country) ────────────────────────────────────────

export interface HopCheckResult {
  hop: "shadowsocks" | "mozilla" | "chain";
  ok: boolean;
  ip?: string;
  country?: string;
  ms: number;
  error?: string;
}

export interface OutboundTestResult {
  mode: OutboundMode;
  ok: boolean;
  hops: HopCheckResult[];
  at: number;
}

/**
 * Fetches Cloudflare's `/cdn-cgi/trace` over TLS inside an already-opened `stream` to measure the real
 * exit IP and country code of that hop without relying on third-party trackers.
 */
export function probeExitOverStream(stream: Duplex, timeoutMs = 8000): Promise<{ ip: string; country: string }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const sock = tls.connect({ socket: stream as never, servername: "1.1.1.1", ALPNProtocols: ["http/1.1"] });
    const done = (err: Error | null, res?: { ip: string; country: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.destroy();
      stream.destroy();
      if (err) reject(err);
      else resolve(res!);
    };
    const timer = setTimeout(() => done(new Error("exit IP check timed out")), timeoutMs);
    timer.unref?.();
    let buf = "";
    sock.once("error", (e) => done(e));
    sock.once("secureConnect", () => {
      sock.write("GET /cdn-cgi/trace HTTP/1.1\r\nHost: 1.1.1.1\r\nConnection: close\r\n\r\n");
    });
    sock.on("data", (d: Buffer) => {
      buf += d.toString("latin1");
    });
    sock.once("end", () => {
      const ip = buf.match(/^ip=([^\r\n]+)/m)?.[1]?.trim();
      const country = buf.match(/^loc=([^\r\n]+)/m)?.[1]?.trim();
      if (ip) done(null, { ip, country: country ?? "??" });
      else done(new Error("could not parse exit IP from trace"));
    });
  });
}

/**
 * Tests the configured outbound mode and returns the real exit IP & country of each hop:
 * - "mozilla": tests Mozilla exit
 * - "shadowsocks": tests Shadowsocks exit
 * - "chain": tests Hop 1 (Shadowsocks exit) AND Hop 2 (Chain → Mozilla exit) so the user can verify chain order!
 */
export async function testOutboundMode(opts: {
  mode: OutboundMode;
  shadowsocks: ShadowsocksConfig | null;
  dialMozilla?: (target: OutboundTarget) => Promise<Duplex>;
  dialChain?: (target: OutboundTarget) => Promise<Duplex>;
}): Promise<OutboundTestResult> {
  const hops: HopCheckResult[] = [];
  const target: OutboundTarget = { host: "1.1.1.1", port: 443 };

  const runHop = async (hop: HopCheckResult["hop"], dialer: () => Promise<Duplex>): Promise<HopCheckResult> => {
    const started = Date.now();
    try {
      const s = await dialer();
      const res = await probeExitOverStream(s, 8000);
      return { hop, ok: true, ip: res.ip, country: res.country, ms: Math.max(1, Date.now() - started) };
    } catch (err) {
      return { hop, ok: false, ms: Math.max(1, Date.now() - started), error: (err as Error).message };
    }
  };

  if (opts.mode === "mozilla") {
    if (!opts.dialMozilla) {
      hops.push({ hop: "mozilla", ok: false, ms: 0, error: "Connect to a Mozilla VPN location first" });
    } else {
      hops.push(await runHop("mozilla", () => opts.dialMozilla!(target)));
    }
  } else if (opts.mode === "shadowsocks") {
    if (!opts.shadowsocks) {
      hops.push({ hop: "shadowsocks", ok: false, ms: 0, error: "Shadowsocks server is not configured" });
    } else {
      hops.push(await runHop("shadowsocks", () => dialShadowsocks(opts.shadowsocks!, target, 10_000)));
    }
  } else {
    // Chain: test Hop 1 (Shadowsocks) AND Hop 2 (Shadowsocks -> Mozilla)
    if (!opts.shadowsocks) {
      hops.push({ hop: "shadowsocks", ok: false, ms: 0, error: "Shadowsocks server is not configured" });
    } else {
      hops.push(await runHop("shadowsocks", () => dialShadowsocks(opts.shadowsocks!, target, 10_000)));
      if (opts.dialChain) {
        hops.push(await runHop("chain", () => opts.dialChain!(target)));
      } else {
        hops.push({ hop: "chain", ok: false, ms: 0, error: "Connect to a Mozilla VPN location to test Hop 2 (Chain)" });
      }
    }
  }

  return {
    mode: opts.mode,
    ok: hops.length > 0 && hops.every((h) => h.ok),
    hops,
    at: Date.now(),
  };
}
