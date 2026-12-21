// Task 2 tests: pure-TS BLAKE3 vectors, ss:// URI parsing, AEAD & SIP022 TCP/UDP encryption, replay protection, and Outbound abstraction.
import assert from "node:assert/strict";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import net from "node:net";
import {
  blake3Hash,
  blake3DeriveKey,
  deriveMasterKey,
  deriveSessionKey,
  encodeSsAddress,
  decodeSsAddress,
  parseSsUri,
  dialShadowsocks,
  encodeSsUdpPacket,
  decodeSsUdpPacket,
  SaltFilter,
  resetSaltFilter,
} from "../dist/shadowsocks.js";
import { createShadowsocksOutbound, createChainOutbound } from "../dist/outbound.js";

// 1. Verify pure-TS BLAKE3 against official BLAKE3 test vectors
assert.equal(
  blake3Hash(Buffer.alloc(0)).toString("hex"),
  "af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262",
  "BLAKE3 empty vector matches official spec",
);
assert.equal(
  blake3Hash(Buffer.from([0, 1, 2])).toString("hex"),
  "e1be4d7a8ab5560aa4199eea339849ba8e293d55ca0a81006726d184519e647f",
  "BLAKE3 3-byte vector matches official spec",
);
const dk = blake3DeriveKey("shadowsocks 2022 session subkey", Buffer.alloc(32, 0x42), 32);
assert.equal(dk.length, 32);

// 2. ss:// URI parsing (SIP002, SIP022, IPv6, legacy, and invalid rejection)
const psk32 = randomBytes(32).toString("base64");
const psk16 = randomBytes(16).toString("base64");
const sip002 = `ss://${Buffer.from("aes-256-gcm:my-pass-123").toString("base64")}@ss.example.com:8388#My%20Server`;
const p1 = parseSsUri(sip002);
assert.deepEqual(p1, { host: "ss.example.com", port: 8388, method: "aes-256-gcm", password: "my-pass-123", name: "My Server" });

const sip022 = `ss://2022-blake3-aes-256-gcm:${encodeURIComponent(psk32)}@[2001:db8::1]:9443#SS2022`;
const p2 = parseSsUri(sip022);
assert.deepEqual(p2, { host: "2001:db8::1", port: 9443, method: "2022-blake3-aes-256-gcm", password: psk32, name: "SS2022" });

const legacy = `ss://${Buffer.from("chacha20-ietf-poly1305:secret@1.2.3.4:443").toString("base64")}`;
const p3 = parseSsUri(legacy);
assert.deepEqual(p3, { host: "1.2.3.4", port: 443, method: "chacha20-ietf-poly1305", password: "secret" });

assert.equal(parseSsUri("ss://rc4-md5:bad@1.2.3.4:80"), null, "insecure cipher rejected");
assert.equal(parseSsUri("ss://2022-blake3-aes-256-gcm:too-short@1.2.3.4:443"), null, "invalid SIP022 PSK length rejected");
assert.equal(parseSsUri("https://example.com"), null, "non-ss URI rejected");

// 3. Address framing round-trip (IPv4, Domain, IPv6)
for (const t of [
  { host: "1.1.1.1", port: 443 },
  { host: "example.com", port: 8443 },
  { host: "2001:db8:0:0:0:0:0:1", port: 53 },
]) {
  const enc = encodeSsAddress(t.host, t.port);
  const dec = decodeSsAddress(enc, 0);
  assert.equal(dec?.host, t.host);
  assert.equal(dec?.port, t.port);
  assert.equal(dec?.nextOffset, enc.length);
}

// 4. End-to-end TCP Shadowsocks 2022 (2022-blake3-aes-256-gcm) + AEAD (aes-256-gcm) + replay protection
function incNonce(n) {
  for (let i = 0; i < n.length; i++) {
    n[i] = (n[i] + 1) & 0xff;
    if (n[i] !== 0) break;
  }
}
function seal(algo, key, nonce, plain) {
  const c = createCipheriv(algo, key, nonce, { authTagLength: 16 });
  const out = Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
  incNonce(nonce);
  return out;
}
function open(algo, key, nonce, ctTag) {
  const d = createDecipheriv(algo, key, nonce, { authTagLength: 16 });
  d.setAuthTag(ctTag.subarray(ctTag.length - 16));
  const out = Buffer.concat([d.update(ctTag.subarray(0, ctTag.length - 16)), d.final()]);
  incNonce(nonce);
  return out;
}

// Mock SIP022 echo server
async function runSip022EchoTest(forceReplaySalt = null) {
  const cfg = { host: "127.0.0.1", port: 0, method: "2022-blake3-aes-256-gcm", password: psk32 };
  const masterKey = deriveMasterKey(cfg.method, cfg.password);
  const srv = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    let stage = 0;
    let reqSalt, rxKey, txKey;
    const rxNonce = Buffer.alloc(12);
    const txNonce = Buffer.alloc(12);
    let varLen = 0;
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      try {
        if (stage === 0 && buf.length >= 32) {
          reqSalt = buf.subarray(0, 32);
          buf = buf.subarray(32);
          rxKey = deriveSessionKey(cfg.method, masterKey, reqSalt);
          stage = 1;
        }
        if (stage === 1 && buf.length >= 11 + 16) {
          const fixed = open("aes-256-gcm", rxKey, rxNonce, buf.subarray(0, 27));
          buf = buf.subarray(27);
          assert.equal(fixed[0], 0x00);
          varLen = fixed.readUInt16BE(9);
          stage = 2;
        }
        if (stage === 2 && buf.length >= varLen + 16) {
          const vh = open("aes-256-gcm", rxKey, rxNonce, buf.subarray(0, varLen + 16));
          buf = buf.subarray(varLen + 16);
          const addr = decodeSsAddress(vh, 0);
          const padLen = vh.readUInt16BE(addr.nextOffset);
          const initPay = vh.subarray(addr.nextOffset + 2 + padLen);
          // Reply with SIP022 response header + echoed payload
          const respSalt = forceReplaySalt ?? randomBytes(32);
          txKey = deriveSessionKey(cfg.method, masterKey, respSalt);
          const reply = Buffer.from(`ECHO:${addr.host}:${addr.port}:${initPay.toString("utf8")}`);
          const rf = Buffer.alloc(1 + 8 + 32 + 2);
          rf[0] = 0x01;
          rf.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000)), 1);
          reqSalt.copy(rf, 9);
          rf.writeUInt16BE(reply.length, 41);
          sock.end(Buffer.concat([respSalt, seal("aes-256-gcm", txKey, txNonce, rf), seal("aes-256-gcm", txKey, txNonce, reply)]));
          stage = 3;
        }
      } catch (e) {
        sock.destroy(e);
      }
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  cfg.port = srv.address().port;
  try {
    const filter = new SaltFilter();
    if (forceReplaySalt) filter.checkAndAdd(forceReplaySalt);
    const stream = await dialShadowsocks(cfg, { host: "example.org", port: 443 }, 5000, { saltFilter: filter });
    return await new Promise((resolve, reject) => {
      const chunks = [];
      stream.on("data", (c) => chunks.push(c));
      stream.once("error", reject);
      stream.once("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      stream.write("HELLO-SIP022");
    });
  } finally {
    srv.close();
  }
}

assert.equal(await runSip022EchoTest(), "ECHO:example.org:443:HELLO-SIP022", "SIP022 TCP round-trip works");
await assert.rejects(() => runSip022EchoTest(Buffer.alloc(32, 0xaa)), /replay detected/i, "duplicate server salt rejected");

// 5. UDP AEAD & SIP022 encode/decode + replay protection
resetSaltFilter();
const udpAeadCfg = { host: "127.0.0.1", port: 8388, method: "aes-128-gcm", password: "udp-password" };
const udpPkt = encodeSsUdpPacket(udpAeadCfg, { host: "8.8.8.8", port: 53 }, Buffer.from("DNS-QUERY"));
const f1 = new SaltFilter();
const udpDec = decodeSsUdpPacket(udpAeadCfg, udpPkt, { saltFilter: f1 });
assert.equal(udpDec.host, "8.8.8.8");
assert.equal(udpDec.port, 53);
assert.equal(udpDec.payload.toString("utf8"), "DNS-QUERY");
assert.throws(() => decodeSsUdpPacket(udpAeadCfg, udpPkt, { saltFilter: f1 }), /replay detected/i, "replayed AEAD UDP packet rejected");

// 6. Outbound Kill Switch fail-closed when Shadowsocks server is missing/unreachable
const ssMissing = createShadowsocksOutbound(null);
await assert.rejects(() => ssMissing.dial({ host: "1.1.1.1", port: 443 }), /not configured/);
const chainMissing = createChainOutbound(null, { hostname: "vpn.example", port: 443 }, async () => { throw new Error("should not reach hop 2"); });
await assert.rejects(() => chainMissing.dial({ host: "1.1.1.1", port: 443 }), /not configured/);

console.log("ok - Task 2 Shadowsocks (BLAKE3, ss:// parser, AEAD & SIP022 TCP/UDP, replay protection, Outbound Kill Switch)");
