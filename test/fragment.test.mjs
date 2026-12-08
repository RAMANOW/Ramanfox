// Anti-DPI TLS ClientHello fragmentation: SNI parser, record/TCP splitting, and live TLS handshakes over a wire tap.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; // self-signed localhost cert

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import {
  DECOY_SNIS,
  DEFAULT_FRAGMENT,
  FRAGMENT_PROFILES,
  paddedTlsOptions,
  SSL_OP_TLSEXT_PADDING,
  FragmentDuplex,
  antiDpiOn,
  buildFakeClientHello,
  closeFragmentBridge,
  connectFragmentedTls,
  currentFragment,
  ensureFragmentBridge,
  findSniRange,
  fragmentForAttempt,
  fragmentOn,
  normalizeFragment,
  noteFragmentSuccess,
  resetFragmentMemory,
  resolveFragmentConfig,
  setAntiDpi,
  splitTcpChunks,
  splitTlsClientHello,
  useFragment,
} from "../dist/fragment.js";
import { resetNetProfiles, setNetProfilePath } from "../dist/netprofile.js";

setTimeout(() => {
  console.error("FAIL - fragment test timed out");
  process.exit(1);
}, 15_000).unref();

/** Builds a minimal, syntactically valid TLS ClientHello record with optional SNI and extra padding extension. */
function makeClientHello(hostname, padBytes = 0) {
  const exts = [];
  if (padBytes > 0) {
    const pad = Buffer.alloc(4 + padBytes, 0x41);
    pad.writeUInt16BE(0x0015, 0); // padding extension
    pad.writeUInt16BE(padBytes, 2);
    exts.push(pad);
  }
  if (hostname) {
    const nameBuf = Buffer.from(hostname, "ascii");
    const entry = Buffer.alloc(3 + nameBuf.length);
    entry[0] = 0x00; // host_name
    entry.writeUInt16BE(nameBuf.length, 1);
    nameBuf.copy(entry, 3);
    const ext = Buffer.alloc(4 + 2 + entry.length);
    ext.writeUInt16BE(0x0000, 0); // server_name
    ext.writeUInt16BE(2 + entry.length, 2);
    ext.writeUInt16BE(entry.length, 4);
    entry.copy(ext, 6);
    exts.push(ext);
  }
  const extAll = Buffer.concat(exts);
  const body = Buffer.concat([
    Buffer.from([0x03, 0x03]), // legacy_version TLS 1.2
    Buffer.alloc(32, 0x22), // random
    Buffer.from([0x00]), // session_id len = 0
    Buffer.from([0x00, 0x02, 0x13, 0x01]), // cipher_suites: TLS_AES_128_GCM_SHA256
    Buffer.from([0x01, 0x00]), // compression_methods: null
    Buffer.from([extAll.length >> 8, extAll.length & 0xff]),
    extAll,
  ]);
  const hs = Buffer.alloc(4 + body.length);
  hs[0] = 0x01; // ClientHello
  hs[1] = (body.length >> 16) & 0xff;
  hs[2] = (body.length >> 8) & 0xff;
  hs[3] = body.length & 0xff;
  body.copy(hs, 4);
  const rec = Buffer.alloc(5 + hs.length);
  rec[0] = 0x16; // Handshake
  rec[1] = 0x03;
  rec[2] = 0x01;
  rec.writeUInt16BE(hs.length, 3);
  hs.copy(rec, 5);
  return rec;
}

const detRand = (min, max) => Math.floor((min + max) / 2);

// 1. SNI parser
const host = "p.m1.fastly-masque.net";
const hello = makeClientHello(host);
const sni = findSniRange(hello);
assert.ok(sni, "SNI found in ClientHello");
assert.equal(sni.hostname, host);
assert.equal(hello.subarray(5 + sni.start, 5 + sni.end).toString("ascii"), host);
assert.equal(findSniRange(makeClientHello(null)), null, "no SNI extension returns null");
assert.equal(findSniRange(Buffer.from("GET / HTTP/1.1\r\n\r\n")), null, "non-TLS returns null");
assert.equal(findSniRange(hello.subarray(0, 20)), null, "truncated record returns null");

// 2. TLS record splitting
const parts = splitTlsClientHello(hello, DEFAULT_FRAGMENT, detRand);
assert.ok(parts.length >= 3, `expected multiple TLS records, got ${parts.length}`);
const reassembled = [];
for (const p of parts) {
  assert.equal(p[0], 0x16, "every fragment is a TLS Handshake record");
  assert.equal(p[1], 0x03);
  assert.equal(p[2], 0x01);
  assert.equal(p.readUInt16BE(3), p.length - 5, "record length matches payload");
  assert.ok(!p.includes(Buffer.from(host, "ascii")), "no single TLS record contains the full SNI hostname");
  reassembled.push(p.subarray(5));
}
assert.deepEqual(Buffer.concat(reassembled), hello.subarray(5), "reassembled handshake payload is byte-identical");

// Trailing bytes after the ClientHello record are preserved intact
const trailing = Buffer.from([0x14, 0x03, 0x03, 0x00, 0x01, 0x01]);
const withTrail = splitTlsClientHello(Buffer.concat([hello, trailing]), DEFAULT_FRAGMENT, detRand);
assert.deepEqual(withTrail.at(-1), trailing, "trailing bytes preserved");

// Large post-quantum-sized ClientHello (1600 bytes) stays bounded and still splits SNI
const pqHello = makeClientHello(host, 1400);
const pqParts = splitTlsClientHello(pqHello, DEFAULT_FRAGMENT, detRand);
assert.ok(pqParts.length <= 10, `fragment count stays bounded (got ${pqParts.length})`);
for (const p of pqParts) assert.ok(!p.includes(Buffer.from(host, "ascii")), "SNI is still split in large post-quantum ClientHello");
assert.deepEqual(Buffer.concat(pqParts.map((p) => p.subarray(5))), pqHello.subarray(5));

// Non-ClientHello and disabled mode pass through untouched
const httpReq = Buffer.from("GET / HTTP/1.1\r\nHost: example.com\r\n\r\n");
assert.deepEqual(splitTlsClientHello(httpReq, DEFAULT_FRAGMENT, detRand), [httpReq]);
assert.deepEqual(splitTlsClientHello(hello, { ...DEFAULT_FRAGMENT, enabled: false }, detRand), [hello]);

// 3. TCP chunk splitting
const tcpParts = splitTcpChunks(hello, { ...DEFAULT_FRAGMENT, mode: "tcp" }, detRand);
assert.ok(tcpParts.length >= 3);
assert.deepEqual(Buffer.concat(tcpParts), hello, "TCP chunks reassemble byte-identically");
for (const p of tcpParts) assert.ok(!p.includes(Buffer.from(host, "ascii")), "no single TCP chunk contains the full SNI");

// 4. Config normalization & live toggles
const norm = normalizeFragment({ minLength: -5, maxLength: 2, minIntervalMs: -1, maxIntervalMs: 0 });
assert.equal(norm.minLength, 1);
assert.equal(norm.maxLength, 2);
assert.equal(norm.minIntervalMs, 0);
assert.equal(norm.maxIntervalMs, 0);
setAntiDpi(false);
assert.equal(antiDpiOn(), false);
assert.equal(fragmentOn(), false);
setAntiDpi(true);
assert.equal(antiDpiOn(), true);
assert.equal(currentFragment().mode, "tlshello");
useFragment(() => ({ ...DEFAULT_FRAGMENT }));

// 4b. Adaptive multi-strategy escalation (8 profiles including tlshello-stealth), sni-ultra, ch-head, and Fake-SNI decoy
const profDir = mkdtempSync(path.join(os.tmpdir(), "ramanfox-frag-prof-"));
setNetProfilePath(path.join(profDir, "netprofiles.json"));
resetNetProfiles();
resetFragmentMemory();
const t0 = 1_000_000;
assert.equal(FRAGMENT_PROFILES.length, 10);
for (let i = 0; i < FRAGMENT_PROFILES.length; i++) {
  assert.deepEqual(fragmentForAttempt(host, i, t0), FRAGMENT_PROFILES[i], `attempt ${i}: ${FRAGMENT_PROFILES[i].name}`);
}
// sni-ultra splits the SNI hostname into 3+ fragments
const sniUltraParts = splitTlsClientHello(hello, FRAGMENT_PROFILES[2], detRand);
assert.ok(sniUltraParts.length >= 5, `sni-ultra produced ${sniUltraParts.length} fragments`);
for (const p of sniUltraParts) assert.ok(!p.includes(Buffer.from(host, "ascii")));
assert.deepEqual(Buffer.concat(sniUltraParts.map((p) => p.subarray(5))), hello.subarray(5));

// ch-head splits right after byte 2 of ClientHello handshake header
const chHeadParts = splitTlsClientHello(hello, FRAGMENT_PROFILES[3], detRand);
assert.equal(chHeadParts[0].length, 5 + 2, "ch-head first TLS record carries exactly 2 payload bytes");
assert.deepEqual(Buffer.concat(chHeadParts.map((p) => p.subarray(5))), hello.subarray(5));

// Fake-SNI decoy ClientHello builder
const decoy = buildFakeClientHello(DECOY_SNIS[1]);
assert.equal(findSniRange(decoy)?.hostname, DECOY_SNIS[1], "fake ClientHello carries valid decoy SNI");

noteFragmentSuccess(host, FRAGMENT_PROFILES.find((p) => p.name === "tcp"), t0);
assert.equal(fragmentForAttempt(host, 0, t0 + 1000).mode, "tcp", "winning strategy promoted to attempt 0");
assert.equal(fragmentForAttempt(host, 1, t0 + 1000).mode, "tlshello", "remaining strategies still follow on retries");
setAntiDpi(false);
assert.equal(fragmentForAttempt(host, 0, t0).enabled, false, "global off disables all escalation attempts");
setAntiDpi(true);
useFragment(() => ({ ...DEFAULT_FRAGMENT }));
resetFragmentMemory();
resetNetProfiles();
setNetProfilePath(null);
rmSync(profDir, { recursive: true, force: true });

// 5. Live end-to-end TLS server with a raw TCP wire-tap verifying fragmentation on the wire
const dir = mkdtempSync(path.join(os.tmpdir(), "ramanfox-frag-"));
try {
  const keyFile = path.join(dir, "k.pem");
  const certFile = path.join(dir, "c.pem");
  execFileSync(
    "openssl",
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", keyFile, "-out", certFile, "-days", "1", "-subj", `/CN=${host}`],
    { stdio: "ignore" },
  );

  let lastSni = "";
  const tlsServer = tls.createServer({ key: readFileSync(keyFile), cert: readFileSync(certFile), ALPNProtocols: ["http/1.1"] }, (sock) => {
    lastSni = sock.servername ?? "";
    sock.on("data", (d) => sock.write(Buffer.concat([Buffer.from("echo:"), d])));
  });
  await new Promise((r) => tlsServer.listen(0, "127.0.0.1", r));
  const tlsPort = tlsServer.address().port;

  // Wire-tap TCP proxy: records every raw client->server TCP chunk before forwarding to tlsServer
  let captured = [];
  const tap = net.createServer((client) => {
    const up = net.connect(tlsPort, "127.0.0.1");
    client.on("data", (chunk) => {
      captured.push(Buffer.from(chunk));
      up.write(chunk);
    });
    up.on("data", (chunk) => client.write(chunk));
    client.on("end", () => up.end());
    up.on("end", () => client.end());
    client.on("error", () => up.destroy());
    up.on("error", () => client.destroy());
  });
  await new Promise((r) => tap.listen(0, "127.0.0.1", r));
  const tapPort = tap.address().port;

  /** Parses TLS record headers from concatenated wire bytes to count Handshake (0x16) records in the ClientHello. */
  function countInitialHandshakeRecords(chunks) {
    const all = Buffer.concat(chunks);
    let p = 0;
    let count = 0;
    while (p + 5 <= all.length && all[p] === 0x16) {
      const len = all.readUInt16BE(p + 3);
      if (p + 5 + len > all.length) break;
      count++;
      p += 5 + len;
    }
    return count;
  }

  async function roundTrip(cfg, waitConnectFirst) {
    captured = [];
    lastSni = "";
    const raw = net.connect(tapPort, "127.0.0.1");
    if (waitConnectFirst) await new Promise((res, rej) => (raw.once("connect", res), raw.once("error", rej)));
    const sock = connectFragmentedTls(raw, { servername: host, ALPNProtocols: ["http/1.1"] }, cfg);
    await new Promise((res, rej) => (sock.once("secureConnect", res), sock.once("error", rej)));
    const reply = await new Promise((res, rej) => {
      sock.once("data", res);
      sock.once("error", rej);
      sock.write("hello-anti-dpi");
    });
    assert.equal(lastSni, host, "server saw full SNI after reassembly");
    assert.equal(reply.toString(), "echo:hello-anti-dpi");
    sock.destroy();
    return captured;
  }

  await ensureFragmentBridge();

  // 5a. tlshello mode (pre-connected socket, as in proxy.ts dialServer)
  const tlsChunks = await roundTrip({ ...DEFAULT_FRAGMENT, mode: "tlshello", minIntervalMs: 8, maxIntervalMs: 12 }, true);
  assert.ok(countInitialHandshakeRecords(tlsChunks) >= 3, `expected >=3 TLS Handshake records on wire, got ${countInitialHandshakeRecords(tlsChunks)}`);
  for (const c of tlsChunks) assert.ok(!c.includes(Buffer.from(host, "ascii")), "full SNI never appeared in a single TCP segment (tlshello)");

  // 5b. tlshello mode (still-connecting socket, as in guardian.ts dialFirst)
  const connectingChunks = await roundTrip({ ...DEFAULT_FRAGMENT, mode: "tlshello", minIntervalMs: 8, maxIntervalMs: 12 }, false);
  assert.ok(countInitialHandshakeRecords(connectingChunks) >= 3, "connecting socket still emitted fragmented TLS records");
  for (const c of connectingChunks) assert.ok(!c.includes(Buffer.from(host, "ascii")), "full SNI never appeared in a single TCP segment (connecting)");

  // 5c. tcp mode
  const tcpWire = await roundTrip({ ...DEFAULT_FRAGMENT, mode: "tcp", minIntervalMs: 8, maxIntervalMs: 12 }, true);
  assert.ok(tcpWire.length >= 2, `expected multiple TCP chunks in tcp mode, got ${tcpWire.length}`);
  for (const c of tcpWire) assert.ok(!c.includes(Buffer.from(host, "ascii")), "full SNI never appeared in a single TCP segment (tcp)");

  // 5d. off mode
  await roundTrip({ ...DEFAULT_FRAGMENT, enabled: false, mode: "off" }, true);

  // 5e. early destroy mid-fragmentation leaves no unhandled error or leaked timer
  const rawEarly = net.connect(tapPort, "127.0.0.1");
  await new Promise((r) => rawEarly.once("connect", r));
  const dup = new FragmentDuplex(rawEarly, { ...DEFAULT_FRAGMENT, minIntervalMs: 100, maxIntervalMs: 100 });
  dup.on("error", () => {});
  dup.write(hello);
  setTimeout(() => dup.destroy(new Error("aborted")), 15);
  await new Promise((r) => dup.once("close", r));

  closeFragmentBridge();
  tap.close();
  tlsServer.close();
} finally {
  rmSync(dir, { recursive: true, force: true });
}

// 6. Mode & strategy resolver + Iran 2026 tlshello-stealth profile + pinned priority
{
  resetFragmentMemory();
  const stealth = resolveFragmentConfig("strong", "auto");
  assert.equal(stealth.name, "tlshello-stealth");
  assert.equal(stealth.strategy, "sni-ultra");
  assert.ok(stealth.minIntervalMs >= 18 && stealth.maxIntervalMs >= 50, "stealth uses wide timing jitter for stateful DPI");
  assert.equal(stealth.pinned, true);

  assert.equal(resolveFragmentConfig("off", "tlshello").enabled, false, "off mode disables fragmentation even if strategy is set");
  assert.equal(resolveFragmentConfig("auto", "tcp").mode, "tcp", "explicit strategy overrides auto mode");
  assert.equal(resolveFragmentConfig("auto", "auto").pinned, undefined, "auto+auto stays unpinned for operator learning");

  // Pinned config wins attempt 0 even after a different learned strategy was recorded
  noteFragmentSuccess("p.m1.fastly-masque.net", FRAGMENT_PROFILES.find((p) => p.name === "tcp"));
  useFragment(() => resolveFragmentConfig("strong", "auto"));
  assert.equal(fragmentForAttempt("p.m1.fastly-masque.net", 0).name, "tlshello-stealth", "pinned strong mode leads attempt 0");
  assert.notEqual(fragmentForAttempt("p.m1.fastly-masque.net", 1).name, "tlshello-stealth", "retry attempt still escalates");
  useFragment(DEFAULT_FRAGMENT);
  resetFragmentMemory();
}

// 7. RFC 7685 TLS ClientHello padding (OpenSSL-generated, transcript-safe)
{
  const padded = resolveFragmentConfig("auto", "tlshello-padded");
  assert.equal(padded.pad, true, "tlshello-padded sets pad=true");
  const stealthPad = resolveFragmentConfig("auto", "tlshello-stealth-padded");
  assert.equal(stealthPad.pad, true, "tlshello-stealth-padded sets pad=true");
  assert.equal(stealthPad.strategy, "sni-ultra");
  const opts = paddedTlsOptions({ servername: "vpn.mozilla.org" }, padded);
  assert.equal((opts.secureOptions & SSL_OP_TLSEXT_PADDING) !== 0, true, "SSL_OP_TLSEXT_PADDING applied");
  assert.ok(opts.ecdhCurve, "classic key share set so ClientHello lands in paddable size range");

  // Verify OpenSSL emits RFC 7685 padding extension (0x0015) on the wire
  let hasPadExt = false;
  const padSrv = net.createServer((sock) => {
    const chunks = [];
    sock.on("data", (d) => {
      chunks.push(d);
      const all = Buffer.concat(chunks);
      // Reassemble fragmented TLS Handshake records into a single ClientHello payload
      let off = 0;
      const hs = [];
      while (off + 5 <= all.length && all[off] === 0x16) {
        const len = all.readUInt16BE(off + 3);
        if (off + 5 + len > all.length) break;
        hs.push(all.subarray(off + 5, off + 5 + len));
        off += 5 + len;
      }
      const payload = Buffer.concat(hs);
      if (payload.length < 44 || payload[0] !== 0x01) return;
      const hsLen = (payload[1] << 16) | (payload[2] << 8) | payload[3];
      if (payload.length < 4 + hsLen) return;
      let p = 4 + 2 + 32;
      p += 1 + payload[p];
      p += 2 + payload.readUInt16BE(p);
      p += 1 + payload[p];
      const extEnd = p + 2 + payload.readUInt16BE(p);
      p += 2;
      while (p + 4 <= extEnd) {
        const t = payload.readUInt16BE(p);
        const l = payload.readUInt16BE(p + 2);
        if (t === 0x0015) hasPadExt = true;
        p += 4 + l;
      }
      sock.destroy();
    });
  });
  await new Promise((r) => padSrv.listen(0, "127.0.0.1", r));
  const raw = net.connect(padSrv.address().port, "127.0.0.1");
  await new Promise((r) => {
    const c = connectFragmentedTls(raw, { servername: "www.google.com", rejectUnauthorized: false }, padded);
    c.on("error", () => r());
    c.on("close", () => r());
  });
  padSrv.close();
  assert.equal(hasPadExt, true, "padded ClientHello carries RFC 7685 extension 0x0015");
}

console.log("ok - Anti-DPI TLS ClientHello fragmentation: SNI split, RFC 7685 padding, stealth jitter, mode resolver, live handshakes, and clean teardown");
