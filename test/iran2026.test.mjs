// Automated tests for RamanFox v2.6.0 Iran 2026-2027 Anti-Censorship Hardening:
// 1. Universal pre-tunnel DNS sinkhole (10.10.34.x) rescue for *.fastly-masque.net & external hosts
// 2. Hardened tlshello-iran2026 dual-header + per-label SNI shredding & Browser TLS JA3/JA4 camouflage
// 3. Post-handshake DPI blackhole rejection in probeCleanIp (net4people #626 grey-connection defense)
// 4. Fronted + Anti-DPI-fragmented Apps Script relay with 302 script.googleusercontent.com redirect
// 5. Pure-TS Shadowsocks SIP003 obfs-http & v2ray-plugin WebSocket+TLS transports
// 6. Settings persistence for ir-strict, tlshello-iran2026, browserTls, and SS plugin fields
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";

import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import https from "node:https";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";

import { withFastlyFallback, isIranSinkholeIp, clearBootstrapCache, DOH_PROVIDERS } from "../dist/dns.js";
import {
  BROWSER_TLS_CIPHERS,
  FRAGMENT_PROFILES,
  browserTlsOptions,
  buildFakeClientHello,
  closeFragmentBridge,
  connectFragmentedTls,
  ensureFragmentBridge,
  splitTlsClientHello,
  useBrowserTls,
} from "../dist/fragment.js";
import { probeCleanIp, CLOUDFLARE_CANDIDATES, FASTLY_CANDIDATES, GOOGLE_CANDIDATES } from "../dist/cleanip.js";
import { postAppsScriptFronted, parseEnvelope } from "../dist/httprelay.js";
import {
  decodeSsAddress,
  deriveMasterKey,
  deriveSessionKey,
  dialShadowsocks,
  encodeWsClientFrame,
  parseSsUri,
} from "../dist/shadowsocks.js";
import { parseSettings } from "../dist/settings.js";

function aeadSeal(algo, key, nonce, plain) {
  const c = createCipheriv(algo, key, nonce, { authTagLength: 16 });
  return Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
}
function aeadOpen(algo, key, nonce, sealed) {
  const d = createDecipheriv(algo, key, nonce, { authTagLength: 16 });
  d.setAuthTag(sealed.subarray(sealed.length - 16));
  return Buffer.concat([d.update(sealed.subarray(0, sealed.length - 16)), d.final()]);
}

const tmpDir = mkdtempSync(path.join(os.tmpdir(), "ramanfox-iran2026-"));
const keyPem = path.join(tmpDir, "key.pem");
const certPem = path.join(tmpDir, "cert.pem");
execFileSync(
  "openssl",
  ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", keyPem, "-out", certPem, "-days", "1", "-subj", "/CN=localhost"],
  { stdio: "ignore" },
);
const tlsCreds = { key: readFileSync(keyPem), cert: readFileSync(certPem) };

const listen = (srv) => new Promise((resolve) => srv.listen(0, "127.0.0.1", () => resolve(srv.address().port)));

try {
  // ── 1. Universal DNS Sinkhole (10.10.34.x) Rescue ───────────────────────────────────────────────────────────────
  clearBootstrapCache();
  assert.equal(isIranSinkholeIp("10.10.34.34"), true);
  assert.equal(isIranSinkholeIp("10.10.34.36"), true);
  assert.equal(isIranSinkholeIp("0.0.0.0"), true);
  assert.equal(isIranSinkholeIp("127.0.0.1"), false, "localhost mock IPs are never treated as Iran sinkhole");
  assert.ok(DOH_PROVIDERS.some((p) => p.host === "mozilla.cloudflare-dns.com" && p.ips.includes("104.16.248.249")));

  const bootCalls = [];
  const hardenedLookup = withFastlyFallback(
    (host, _opts, cb) => {
      if (host === "de-fra.m1.fastly-masque.net") return cb(null, [{ address: "10.10.34.34", family: 4 }]);
      if (host === "my-ss.example.com") return cb(null, [{ address: "10.10.34.35", family: 4 }]);
      if (host === "local-test.example.com") return cb(null, [{ address: "127.0.0.1", family: 4 }]);
      return cb(null, [{ address: "146.75.1.5", family: 4 }]);
    },
    async (host) => {
      bootCalls.push(host);
      if (host === "de-fra.m1.fastly-masque.net") return ["151.101.113.194"];
      if (host === "my-ss.example.com") return ["198.51.100.42"];
      return [];
    },
  );
  const askAll = (h) => new Promise((r, j) => hardenedLookup(h, { all: true }, (e, a) => (e ? j(e) : r(a))));
  const masqueAddrs = await askAll("de-fra.m1.fastly-masque.net");
  assert.deepEqual(masqueAddrs.map((a) => a.address), ["151.101.113.194"], "regional MASQUE server rescued without global anycast override");
  const ssAddrs = await askAll("my-ss.example.com");
  assert.deepEqual(ssAddrs.map((a) => a.address), ["198.51.100.42"], "external Shadowsocks domain rescued from 10.10.34.35 sinkhole");
  const localAddrs = await askAll("local-test.example.com");
  assert.deepEqual(localAddrs.map((a) => a.address), ["127.0.0.1"], "127.0.0.1 unit-test resolution preserved");
  assert.deepEqual(bootCalls, ["de-fra.m1.fastly-masque.net", "my-ss.example.com"]);

  // ── 2. Hardened tlshello-iran2026 & Browser TLS Fingerprint vs Simulated Stateful SNI DPI ───────────────────────
  const iranProfile = FRAGMENT_PROFILES.find((p) => p.name === "tlshello-iran2026");
  assert.ok(iranProfile && iranProfile.pad === true && iranProfile.strategy === "iran-2026");
  const fakeCh = buildFakeClientHello("de-fra.m1.fastly-masque.net");
  const records = splitTlsClientHello(fakeCh, iranProfile);
  assert.ok(records.length >= 6, `expected >=6 TLS records, got ${records.length}`);
  assert.equal(records[0].readUInt16BE(3), 2, "record 0 holds only 2-byte ClientHello handshake header prefix");
  assert.equal(records[1].readUInt16BE(3), 3, "record 1 holds next 3 handshake header bytes");
  for (const rec of records) {
    const s = rec.toString("latin1");
    assert.equal(s.includes("fastly-masque"), false, "no TLS record carries intact 'fastly-masque' label");
  }

  const btOpts = browserTlsOptions({}, true);
  assert.equal(btOpts.ciphers, BROWSER_TLS_CIPHERS);
  assert.equal(btOpts.ecdhCurve, "X25519:P-256:P-384");

  await ensureFragmentBridge();
  const realTlsBackend = tls.createServer(tlsCreds, (s) => {
    s.on("data", (d) => s.end(Buffer.concat([Buffer.from("OK:"), d])));
  });
  const backendPort = await listen(realTlsBackend);

  // Simulated DPI proxy: resets connection if ANY single TLS record contains "fastly-masque"
  let dpiInspectedRecords = 0;
  const dpiBox = net.createServer((client) => {
    const up = net.connect(backendPort, "127.0.0.1");
    let buf = Buffer.alloc(0);
    let passed = false;
    client.on("data", (chunk) => {
      if (passed) return up.write(chunk);
      buf = Buffer.concat([buf, chunk]);
      while (buf.length >= 5 && buf[0] === 0x16) {
        const len = buf.readUInt16BE(3);
        if (buf.length < 5 + len) break;
        const rec = buf.subarray(0, 5 + len);
        buf = buf.subarray(5 + len);
        dpiInspectedRecords++;
        if (rec.toString("latin1").includes("fastly-masque")) {
          client.destroy();
          up.destroy();
          return;
        }
        up.write(rec);
      }
      if (dpiInspectedRecords >= 5) {
        passed = true;
        if (buf.length) {
          up.write(buf);
          buf = Buffer.alloc(0);
        }
      }
    });
    up.pipe(client);
    client.on("error", () => up.destroy());
    up.on("error", () => client.destroy());
  });
  const dpiPort = await listen(dpiBox);

  const dpiReply = await new Promise((resolve, reject) => {
    const raw = net.connect(dpiPort, "127.0.0.1");
    const sock = connectFragmentedTls(raw, { servername: "de-fra.m1.fastly-masque.net" }, iranProfile);
    let out = "";
    sock.once("secureConnect", () => sock.write("PING"));
    sock.on("data", (d) => (out += d.toString("utf8")));
    sock.once("end", () => resolve(out));
    sock.once("error", reject);
  });
  assert.equal(dpiReply, "OK:PING", "tlshello-iran2026 bypasses TLS-record SNI DPI and exchanges encrypted data");
  assert.ok(dpiInspectedRecords >= 5);
  dpiBox.close();
  realTlsBackend.close();

  // ── 3. Clean IP Post-Handshake Blackhole Rejection (net4people #626 defense) ────────────────────────────────────
  assert.ok(CLOUDFLARE_CANDIDATES.includes("188.114.96.3") && FASTLY_CANDIDATES.length >= 14 && GOOGLE_CANDIDATES.length >= 10);

  const greyServer = tls.createServer(tlsCreds, (s) => {
    // Completes TLS handshake (secureConnect), then blackholes/drops as soon as HTTP data arrives!
    s.once("data", () => s.destroy());
  });
  const greyPort = await listen(greyServer);

  const cleanServer = tls.createServer(tlsCreds, (s) => {
    s.once("data", () => s.end("HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"));
  });
  const cleanPort = await listen(cleanServer);

  const greyRes = await probeCleanIp("127.0.0.1", "mozilla.cloudflare-dns.com", 1500, greyPort);
  assert.equal(greyRes.ok, false, "post-handshake blackholed IP is rejected by probeCleanIp");

  const cleanRes = await probeCleanIp("127.0.0.1", "mozilla.cloudflare-dns.com", 2000, cleanPort);
  assert.equal(cleanRes.ok, true, "real HTTP-answering edge IP is accepted by probeCleanIp");
  greyServer.close();
  cleanServer.close();

  // ── 4. Fronted + Fragmented Apps Script Relay with 302 Redirect to script.googleusercontent.com ─────────────────
  const seenFrontSnis = [];
  const seenFrontHosts = [];
  const frontGoogleSrv = https.createServer(tlsCreds, (req, res) => {
    seenFrontSnis.push(req.socket.servername);
    seenFrontHosts.push(req.headers.host);
    if (req.socket.servername === "script.google.com") {
      req.socket.destroy();
      return;
    }
    if (req.headers.host === "script.google.com") {
      res.writeHead(302, { Location: `https://script.googleusercontent.com/macros/echo?k=1` });
      res.end();
      return;
    }
    if (req.headers.host === "script.googleusercontent.com") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ s: 200, h: { "x-via": "fronted" }, b: Buffer.from("PASS_OK").toString("base64") }));
      return;
    }
    res.writeHead(404).end();
  });
  const frontGooglePort = await listen(frontGoogleSrv);
  const localFrontAgent = new https.Agent({ keepAlive: false, rejectUnauthorized: false });
  const frontedRes = await postAppsScriptFronted(
    "https://script.google.com/macros/s/AKfycbx1234567890123456/exec",
    JSON.stringify({ k: "secret", u: "https://vpn.mozilla.org/api/v1/fpn/token", m: "GET", h: {} }),
    { dialHost: "127.0.0.1", dialPort: frontGooglePort, agent: localFrontAgent, timeoutMs: 5000 },
  );
  assert.equal(frontedRes.status, 200);
  assert.equal(Buffer.from(parseEnvelope(frontedRes.text).b, "base64").toString("utf8"), "PASS_OK");
  assert.deepEqual(seenFrontHosts, ["script.google.com", "script.googleusercontent.com"]);
  assert.ok(seenFrontSnis.every((s) => s !== "script.google.com"), "SNI never exposed script.google.com");
  frontGoogleSrv.close();

  // ── 5. Pure-TS Shadowsocks SIP003 obfs-http & v2ray-plugin WebSocket+TLS ────────────────────────────────────────
  const psk16 = randomBytes(16).toString("base64");
  const obfsUri = `ss://${Buffer.from(`2022-blake3-aes-128-gcm:${psk16}`).toString("base64url")}@127.0.0.1:8388/?plugin=${encodeURIComponent("obfs-local;obfs=http;obfs-host=www.speedtest.net")}#IranObfs`;
  const parsedObfs = parseSsUri(obfsUri);
  assert.ok(parsedObfs);
  assert.equal(parsedObfs.plugin, "obfs-http");
  assert.equal(parsedObfs.pluginHost, "www.speedtest.net");

  const wsUri = `ss://${Buffer.from("chacha20-ietf-poly1305:my-secret-pass").toString("base64url")}@127.0.0.1:443/?plugin=${encodeURIComponent("v2ray-plugin;tls;host=cdn.example.com;path=/ws-ray")}#IranWS`;
  const parsedWs = parseSsUri(wsUri);
  assert.ok(parsedWs);
  assert.equal(parsedWs.plugin, "v2ray-ws");
  assert.equal(parsedWs.pluginTls, true);
  assert.equal(parsedWs.pluginHost, "cdn.example.com");
  assert.equal(parsedWs.pluginPath, "/ws-ray");
  assert.equal(parseSsUri(`ss://${Buffer.from("aes-128-gcm:pw").toString("base64")}@1.2.3.4:443/?plugin=${encodeURIComponent("v2ray-plugin;mode=quic")}`), null, "unsupported QUIC plugin rejected cleanly");

  // 5a. End-to-end AEAD Shadowsocks over simple-obfs (obfs=http)
  const obfsCfg = { host: "127.0.0.1", port: 0, method: "aes-128-gcm", password: "obfs-password", plugin: "obfs-http", pluginHost: "www.speedtest.net" };
  const obfsMaster = deriveMasterKey("aes-128-gcm", obfsCfg.password);
  let sawHttpDisguise = false;

  const obfsServer = net.createServer((sock) => {
    let stripped = false;
    let buf = Buffer.alloc(0);
    let rxKey = null;
    const rxNonce = Buffer.alloc(12);
    let stage = "salt";
    let nextLen = 0;
    const srvSalt = randomBytes(16);
    const txKey = deriveSessionKey("aes-128-gcm", obfsMaster, srvSalt);
    const txNonce = Buffer.alloc(12);
    let sentHeader = false;
    const inc = (n) => { for (let i = 0; i < 12; i++) { n[i] = (n[i] + 1) & 0xff; if (n[i] !== 0) break; } };

    const sendReply = (plain) => {
      const lenBlk = aeadSeal("aes-128-gcm", txKey, txNonce, Buffer.from([plain.length >> 8, plain.length & 0xff]));
      inc(txNonce);
      const payBlk = aeadSeal("aes-128-gcm", txKey, txNonce, plain);
      inc(txNonce);
      const frame = sentHeader ? Buffer.concat([lenBlk, payBlk]) : ((sentHeader = true), Buffer.concat([Buffer.from("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\n\r\n"), srvSalt, lenBlk, payBlk]));
      sock.write(frame);
    };

    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      if (!stripped) {
        const idx = buf.indexOf("\r\n\r\n");
        if (idx < 0) return;
        const head = buf.toString("latin1", 0, idx);
        if (head.startsWith("GET / HTTP/1.1") && head.includes("Host: www.speedtest.net")) sawHttpDisguise = true;
        stripped = true;
        buf = buf.subarray(idx + 4);
      }
      while (buf.length > 0) {
        if (stage === "salt") {
          if (buf.length < 16) return;
          rxKey = deriveSessionKey("aes-128-gcm", obfsMaster, buf.subarray(0, 16));
          buf = buf.subarray(16);
          stage = "len";
        } else if (stage === "len") {
          if (buf.length < 18) return;
          const l = aeadOpen("aes-128-gcm", rxKey, rxNonce, buf.subarray(0, 18));
          inc(rxNonce);
          nextLen = l.readUInt16BE(0);
          buf = buf.subarray(18);
          stage = "pay";
        } else {
          if (buf.length < nextLen + 16) return;
          const p = aeadOpen("aes-128-gcm", rxKey, rxNonce, buf.subarray(0, nextLen + 16));
          inc(rxNonce);
          buf = buf.subarray(nextLen + 16);
          stage = "len";
          const addr = decodeSsAddress(p, 0);
          const msg = addr ? p.subarray(addr.nextOffset) : p;
          sendReply(Buffer.concat([Buffer.from("OBFS:"), msg]));
        }
      }
    });
  });
  obfsCfg.port = await listen(obfsServer);

  const obfsStream = await dialShadowsocks(obfsCfg, { host: "example.com", port: 443 }, 5000);
  const obfsEcho = await new Promise((resolve, reject) => {
    obfsStream.once("data", (d) => resolve(d.toString("utf8")));
    obfsStream.once("error", reject);
    obfsStream.write("hello-iran");
  });
  assert.equal(sawHttpDisguise, true, "wire traffic started with valid HTTP GET Host: www.speedtest.net");
  assert.equal(obfsEcho, "OBFS:hello-iran");
  obfsStream.destroy();
  obfsServer.close();

  // 5b. End-to-end Shadowsocks over v2ray-plugin WebSocket + Fragmented TLS (wss)
  const wsCfg = {
    host: "127.0.0.1",
    port: 0,
    method: "chacha20-ietf-poly1305",
    password: "ws-tls-password",
    plugin: "v2ray-ws",
    pluginHost: "cdn.example.com",
    pluginPath: "/ws-ray",
    pluginTls: true,
  };
  const wsMaster = deriveMasterKey("chacha20-ietf-poly1305", wsCfg.password);
  let sawWsUpgrade = false;

  const wsTlsServer = tls.createServer(tlsCreds, (tlsSock) => {
    let upgraded = false;
    let wsBuf = Buffer.alloc(0);
    let ssBuf = Buffer.alloc(0);
    let rxKey = null;
    const rxNonce = Buffer.alloc(12);
    let stage = "salt";
    let nextLen = 0;
    const srvSalt = randomBytes(32);
    const txKey = deriveSessionKey("chacha20-ietf-poly1305", wsMaster, srvSalt);
    const txNonce = Buffer.alloc(12);
    let sentSalt = false;
    const inc = (n) => { for (let i = 0; i < 12; i++) { n[i] = (n[i] + 1) & 0xff; if (n[i] !== 0) break; } };

    const sendWsBinary = (payload) => {
      const head = payload.length < 126 ? Buffer.from([0x82, payload.length]) : Buffer.from([0x82, 126, payload.length >> 8, payload.length & 0xff]);
      tlsSock.write(Buffer.concat([head, payload]));
    };

    const onSsBytes = (chunk) => {
      ssBuf = Buffer.concat([ssBuf, chunk]);
      while (ssBuf.length > 0) {
        if (stage === "salt") {
          if (ssBuf.length < 32) return;
          rxKey = deriveSessionKey("chacha20-ietf-poly1305", wsMaster, ssBuf.subarray(0, 32));
          ssBuf = ssBuf.subarray(32);
          stage = "len";
        } else if (stage === "len") {
          if (ssBuf.length < 18) return;
          const l = aeadOpen("chacha20-poly1305", rxKey, rxNonce, ssBuf.subarray(0, 18));
          inc(rxNonce);
          nextLen = l.readUInt16BE(0);
          ssBuf = ssBuf.subarray(18);
          stage = "pay";
        } else {
          if (ssBuf.length < nextLen + 16) return;
          const p = aeadOpen("chacha20-poly1305", rxKey, rxNonce, ssBuf.subarray(0, nextLen + 16));
          inc(rxNonce);
          ssBuf = ssBuf.subarray(nextLen + 16);
          stage = "len";
          const addr = decodeSsAddress(p, 0);
          const msg = addr ? p.subarray(addr.nextOffset) : p;
          const replyPlain = Buffer.concat([Buffer.from("WSS:"), msg]);
          const lenBlk = aeadSeal("chacha20-poly1305", txKey, txNonce, Buffer.from([replyPlain.length >> 8, replyPlain.length & 0xff]));
          inc(txNonce);
          const payBlk = aeadSeal("chacha20-poly1305", txKey, txNonce, replyPlain);
          inc(txNonce);
          sendWsBinary(sentSalt ? Buffer.concat([lenBlk, payBlk]) : ((sentSalt = true), Buffer.concat([srvSalt, lenBlk, payBlk])));
        }
      }
    };

    tlsSock.on("data", (d) => {
      wsBuf = Buffer.concat([wsBuf, d]);
      if (!upgraded) {
        const idx = wsBuf.indexOf("\r\n\r\n");
        if (idx < 0) return;
        const head = wsBuf.toString("latin1", 0, idx);
        const key = head.match(/^sec-websocket-key:\s*([^\r\n]+)/im)?.[1]?.trim();
        if (head.startsWith("GET /ws-ray HTTP/1.1") && head.includes("Host: cdn.example.com") && key) {
          sawWsUpgrade = true;
          const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
          tlsSock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
          upgraded = true;
          wsBuf = wsBuf.subarray(idx + 4);
        }
      }
      while (upgraded && wsBuf.length >= 6) {
        const opcode = wsBuf[0] & 0x0f;
        const masked = (wsBuf[1] & 0x80) !== 0;
        let len = wsBuf[1] & 0x7f;
        let off = 2;
        if (len === 126) {
          if (wsBuf.length < 8) return;
          len = wsBuf.readUInt16BE(2);
          off = 4;
        }
        const mask = masked ? wsBuf.subarray(off, off + 4) : null;
        if (masked) off += 4;
        if (wsBuf.length < off + len) return;
        const payload = Buffer.from(wsBuf.subarray(off, off + len));
        if (mask) for (let i = 0; i < len; i++) payload[i] ^= mask[i & 3];
        wsBuf = wsBuf.subarray(off + len);
        if (opcode === 0x02) onSsBytes(payload);
      }
    });
  });
  wsCfg.port = await listen(wsTlsServer);

  const wsStream = await dialShadowsocks(wsCfg, { host: "mozilla.org", port: 443 }, 6000);
  const wsEcho = await new Promise((resolve, reject) => {
    wsStream.once("data", (d) => resolve(d.toString("utf8")));
    wsStream.once("error", reject);
    wsStream.write("cdn-fronted-ss");
  });
  assert.equal(sawWsUpgrade, true, "completed RFC 6455 WebSocket upgrade over fragmented TLS");
  assert.equal(wsEcho, "WSS:cdn-fronted-ss");
  assert.equal(encodeWsClientFrame(Buffer.from("hi"), 0x02, Buffer.from([1, 2, 3, 4]))[0], 0x82);
  wsStream.destroy();
  wsTlsServer.close();

  // ── 6. Settings Persistence ─────────────────────────────────────────────────────────────────────────────────────
  const saved = parseSettings(
    JSON.stringify({
      regionPreset: "ir-strict",
      antiDpiMode: "strong",
      fragmentStrategy: "tlshello-iran2026",
      browserTls: false,
      outboundMode: "chain",
      shadowsocks: wsCfg,
    }),
  );
  assert.equal(saved.regionPreset, "ir-strict");
  assert.equal(saved.fragmentStrategy, "tlshello-iran2026");
  assert.equal(saved.browserTls, false);
  assert.equal(saved.shadowsocks?.plugin, "v2ray-ws");
  assert.equal(saved.shadowsocks?.pluginHost, "cdn.example.com");
  assert.equal(saved.shadowsocks?.pluginPath, "/ws-ray");
  assert.equal(saved.shadowsocks?.pluginTls, true);

  useBrowserTls(true);
  console.log("ok - Iran 2026-2027 censorship hardening: DNS sinkhole rescue, tlshello-iran2026 + Browser TLS, Clean IP HTTP probe, fronted Apps Script relay, and SS WS+TLS / obfs-http");
} finally {
  closeFragmentBridge();
  rmSync(tmpDir, { recursive: true, force: true });
}
