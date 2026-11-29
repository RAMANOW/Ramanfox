// Raman Fox: DNS through the VPN (split.ts vpnDnsOn, proxy.ts vpnLookup/dohAnswer, settings.ts, share.ts), on by default.
import assert from "node:assert";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "ramanfox-dns-"));
process.env.HOME = home;
process.env.USERPROFILE = home;

const { vpnDnsOn, useSplit } = await import("../dist/split.js");
const { parseSettings } = await import("../dist/settings.js");
const { shareData, importPlan } = await import("../dist/share.js");
const { dohAnswer, vpnLookup } = await import("../dist/proxy.js");

// on unless turned off; kept in the file only when off
assert.equal(vpnDnsOn({ default: "vpn", rules: [] }), true, "on by default");
assert.equal(vpnDnsOn({ default: "vpn", rules: [], dnsLocal: true }), false, "turned off");
assert.equal(parseSettings(JSON.stringify({ split: { default: "vpn", rules: [] } })).split.dnsLocal, undefined);
assert.equal(parseSettings(JSON.stringify({ split: { default: "vpn", rules: [], dnsLocal: true } })).split.dnsLocal, true);
assert.equal(parseSettings(JSON.stringify({ split: { default: "vpn", rules: [], dnsLocal: "yes" } })).split.dnsLocal, undefined, "only true turns it off");

// this device's own choice: not in a shared link, kept on import
const mine = parseSettings(JSON.stringify({ split: { default: "vpn", rules: [{ match: "a.com", via: "direct" }], dnsLocal: true } }));
const link = shareData(mine, false);
assert.ok(link, "the rules are shared");
assert.equal(importPlan(parseSettings("{}"), { split: { default: "vpn", rules: [], dnsLocal: true } }).split.dnsLocal, undefined, "a link can't turn it off here");
assert.equal(importPlan(mine, { split: { default: "vpn", rules: [] } }).split.dnsLocal, true, "an import keeps it off here");

// a DNS-over-HTTPS JSON answer
const ans = (o) => dohAnswer(JSON.stringify(o));
assert.deepEqual(ans({ Status: 0, Answer: [{ type: 5, data: "x.cdn.net.", TTL: 30 }, { type: 1, data: "93.184.216.34", TTL: 120 }] }), { ip: "93.184.216.34", ttl: 120 });
assert.deepEqual(ans({ Status: 0, Answer: [{ type: 1, data: "1.2.3.4", TTL: 5 }] }), { ip: "1.2.3.4", ttl: 60 }, "kept a minute at least");
assert.deepEqual(ans({ Status: 0, Answer: [{ type: 1, data: "1.2.3.4", TTL: 86400 }] }), { ip: "1.2.3.4", ttl: 3600 }, "an hour at most");
assert.deepEqual(ans({ Status: 3 }), { ip: null, ttl: 300 }, "no such name is an answer");
assert.equal(ans({ Status: 2 }), null, "a server failure isn't");
assert.equal(dohAnswer("<html>"), null);
assert.deepEqual(ans({ Status: 0, Answer: [{ type: 1, data: "not an address" }] }), { ip: null, ttl: 300 });

// with no VPN tunnel (relay mode, not connected) it's the network's own lookup, as before
useSplit(() => ({ default: "vpn", rules: [] }));
assert.ok(["127.0.0.1", "::1"].includes(await vpnLookup({ relay: true, server: null }, "localhost")));
console.log("ok - DNS through the VPN: on by default, this device's own, DoH answers read, the network's DNS without a tunnel");
