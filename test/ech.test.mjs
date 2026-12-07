// ECH (Encrypted Client Hello, RFC 9849) & DNS HTTPS RR (RFC 9460) parsing and DoH discovery tests.
import assert from "node:assert/strict";
import {
  decodeEchConfigList,
  fetchEchConfig,
  parseHttpsEchRdata,
  parseHttpsEchText,
  resetEchCache,
  runtimeSupportsEch,
} from "../dist/ech.js";

/** Builds a valid RFC 9849 ECHConfigList with one 0xfe0d entry for `publicName`. */
function makeEchConfigList(publicName = "cloudflare-ech.com", configId = 7, kemId = 0x0020) {
  const pk = Buffer.alloc(32, 0xab);
  const cipherSuites = Buffer.from([0x00, 0x04, 0x00, 0x01, 0x00, 0x01]); // HKDF-SHA256 / AES-128-GCM
  const name = Buffer.from(publicName, "ascii");
  const contents = Buffer.concat([
    Buffer.from([configId, kemId >> 8, kemId & 0xff]),
    Buffer.from([pk.length >> 8, pk.length & 0xff]),
    pk,
    cipherSuites,
    Buffer.from([64, name.length]), // maximum_name_length=64, public_name len
    name,
    Buffer.from([0x00, 0x00]), // extensions len = 0
  ]);
  const entry = Buffer.alloc(4 + contents.length);
  entry.writeUInt16BE(0xfe0d, 0);
  entry.writeUInt16BE(contents.length, 2);
  contents.copy(entry, 4);
  const list = Buffer.alloc(2 + entry.length);
  list.writeUInt16BE(entry.length, 0);
  entry.copy(list, 2);
  return list;
}

/** Builds binary RFC 9460 HTTPS RR RDATA carrying SvcParamKey=5 (ech). */
function makeHttpsRdata(echList) {
  const alpnVal = Buffer.from([0x02, 0x68, 0x32]); // "h2"
  const alpnParam = Buffer.concat([Buffer.from([0x00, 0x01, 0x00, alpnVal.length]), alpnVal]);
  const echParam = Buffer.concat([Buffer.from([0x00, 0x05, echList.length >> 8, echList.length & 0xff]), echList]);
  // SvcPriority=1, TargetName="." (0x00)
  return Buffer.concat([Buffer.from([0x00, 0x01, 0x00]), alpnParam, echParam]);
}

const echList = makeEchConfigList("cloudflare-ech.com", 42, 0x0020);
const b64 = echList.toString("base64");

// 1. ECHConfigList decoding
const decoded = decodeEchConfigList(echList);
assert.equal(decoded.length, 1);
assert.equal(decoded[0].version, 0xfe0d);
assert.equal(decoded[0].configId, 42);
assert.equal(decoded[0].kemId, 0x0020);
assert.equal(decoded[0].publicName, "cloudflare-ech.com");
assert.deepEqual(decodeEchConfigList(Buffer.from([0x00, 0x01])), [], "truncated ECHConfigList returns []");

// 2. Textual and binary HTTPS RR parsing
const fromText = parseHttpsEchText(`1 . alpn="h2,h3" ech=${b64}`);
assert.ok(fromText && fromText.equals(echList), "parsed ECH from textual HTTPS RR");
assert.equal(parseHttpsEchText(`1 . alpn="h2"`), null, "HTTPS RR without ech returns null");

const rdata = makeHttpsRdata(echList);
const fromBin = parseHttpsEchRdata(rdata);
assert.ok(fromBin && fromBin.equals(echList), "parsed ECH from binary RFC 9460 HTTPS RR");

// 3. DoH discovery (textual + RFC3597 hex) and caching
resetEchCache();
let calls = 0;
const res1 = await fetchEchConfig("example.com", async () => {
  calls++;
  return JSON.stringify({ Answer: [{ type: 65, data: `1 . alpn="h2" ech=${b64}` }] });
});
assert.ok(res1);
assert.equal(res1.configs[0].publicName, "cloudflare-ech.com");
const res1Cached = await fetchEchConfig("example.com", async () => {
  calls++;
  throw new Error("should have used cache");
});
assert.equal(res1Cached?.base64, b64);
assert.equal(calls, 1, "ECH lookup cached");

const resHex = await fetchEchConfig("hex.example.com", async () =>
  JSON.stringify({ Answer: [{ type: 65, data: `\\# ${rdata.length} ${rdata.toString("hex")}` }] }),
);
assert.equal(resHex?.configs[0].publicName, "cloudflare-ech.com", "RFC3597 hex HTTPS RR parsed");

const resNone = await fetchEchConfig("noech.example.com", async () => JSON.stringify({ Answer: [] }));
assert.equal(resNone, null);
assert.equal(typeof runtimeSupportsEch(), "boolean");

console.log("ok - ECH config decoding, RFC 9460 HTTPS RR parsing, and DoH discovery");
