// Raman Fox 2.0.1: DNS through the VPN as DNS over HTTPS on one HTTP/2 connection through the tunnel (proxy.ts vpnDns,
// vpnLookup), an app's own UDP DNS server answered that way, no network DNS once there's a tunnel; and the phone's own
// proxy login carried by this device's own requests (global.ts httpsGet, netinfo.ts publicIp). Fake servers only.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
import assert from "node:assert";
import dgram from "node:dgram";
import http from "node:http";
import http2 from "node:http2";
import net from "node:net";
import tls from "node:tls";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
process.env.HOME = process.env.USERPROFILE = mkdtempSync(path.join(os.tmpdir(), "ramanfox-dns2-"));
const { startProxy, vpnDns, vpnLookup, closeDoh } = await import("../dist/proxy.js");
const { udpReply, parseUdpRequest } = await import("../dist/udp.js");
const { httpsGet } = await import("../dist/global.js");
const { publicIp } = await import("../dist/netinfo.js");
const { useSplit } = await import("../dist/split.js");
setTimeout(() => (console.error("FAIL - test timed out"), process.exit(1)), 30000).unref();
useSplit(() => ({ default: "vpn", rules: [] }));

const dir = mkdtempSync(path.join(os.tmpdir(), "ramanfox-cert-"));
const key = path.join(dir, "k.pem");
const cert = path.join(dir, "c.pem");
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=localhost"], { stdio: "ignore" });
const listen = (srv) => new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));

// Fake DoH (cloudflare-dns.com): wire answers echo the question with one A record; JSON answers for ?name=
const asked = [];
const doh = http2.createSecureServer({ key: readFileSync(key), cert: readFileSync(cert) });
doh.on("stream", (stream, h) => {
  stream.on("error", () => {});
  asked.push(`${h[":method"]} ${h[":path"]}`);
  if (h[":method"] === "POST") {
    const parts = [];
    stream.on("data", (d) => parts.push(d)).on("end", () => {
      const q = Buffer.concat(parts);
      const a = Buffer.concat([q, Buffer.from([0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 93, 184, 216, 34])]);
      a[2] |= 0x80; // a response
      a.writeUInt16BE(1, 6); // one answer
      stream.respond({ ":status": 200, "content-type": "application/dns-message" });
      stream.end(a);
    });
    return;
  }
  const name = new URL(`https://x${h[":path"]}`).searchParams.get("name");
  stream.respond({ ":status": 200, "content-type": "application/dns-json" });
  stream.end(JSON.stringify(name === "nx.example" ? { Status: 3 } : { Status: 0, Answer: [{ type: 1, data: "203.0.113.7", TTL: 300 }] }));
});
const dohPort = await listen(doh);

// Fake Mozilla proxy: CONNECT cloudflare-dns.com:443 with the pass, then to the fake DoH
const connects = [];
const upstream = tls.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (s) => {
  s.on("error", () => {});
  let buf = Buffer.alloc(0);
  const onData = (d) => {
    buf = Buffer.concat([buf, d]);
    const i = buf.indexOf("\r\n\r\n");
    if (i < 0) return;
    s.removeListener("data", onData);
    const head = buf.toString("latin1", 0, i);
    connects.push(head.split("\r\n")[0]);
    if (!/^CONNECT cloudflare-dns\.com:443 /.test(head) || !/Bearer faketoken/.test(head)) return s.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    const t = net.connect(dohPort, "127.0.0.1", () => {
      s.write("HTTP/1.1 200 OK\r\n\r\n");
      const rest = buf.subarray(i + 4);
      if (rest.length) t.write(rest);
      s.pipe(t).pipe(s);
    });
    t.on("error", () => s.destroy());
  };
  s.on("data", onData);
});
const upPort = await listen(upstream);
const conn = { server: { hostname: "localhost", ip: "127.0.0.1", port: upPort }, async currentPass() { return { token: "faketoken", notBefore: 0, expires: 2 ** 31 }; } };

// a wire question for example.com A, id 0x1234
const question = Buffer.from([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 7, ...Buffer.from("example"), 3, ...Buffer.from("com"), 0, 0, 1, 0, 1]);
const a1 = await vpnDns(conn, question);
assert.ok(a1, "a wire question is answered through the VPN");
assert.equal(a1.readUInt16BE(0), 0x1234, "with the question's ID");
assert.deepEqual([...a1.subarray(-4)], [93, 184, 216, 34], "its answer");
assert.equal(await vpnLookup(conn, "example.org"), "203.0.113.7", "save data's lookup too");
assert.equal(await vpnLookup(conn, "nx.example"), null, "no such name: none");
assert.equal(connects.length, 1, "on one connection through the tunnel, kept");
assert.ok(connects.every((c) => c.startsWith("CONNECT cloudflare-dns.com:443")), "by name, to the DoH server");

// an app's own DNS server over UDP (not the tun's): answered by DoH through the VPN, never to connect-udp or the network
const proxy = await startProxy(conn, "127.0.0.1", 0);
const ctl = net.connect(proxy.port, "127.0.0.1");
const readCtl = () => new Promise((r) => ctl.once("data", r));
await new Promise((r) => ctl.once("connect", r));
ctl.write(Buffer.from([5, 1, 0]));
await readCtl();
ctl.write(Buffer.from([5, 3, 0, 1, 0, 0, 0, 0, 0, 0]));
const relayPort = (await readCtl()).readUInt16BE(8);
const app = dgram.createSocket("udp4");
await new Promise((r) => app.bind(0, "127.0.0.1", r));
const got = new Promise((r) => app.once("message", (m) => r(parseUdpRequest(m))));
app.send(udpReply("8.8.8.8", 53, question), relayPort, "127.0.0.1");
const reply = await got;
assert.deepEqual([reply.host, reply.port], ["8.8.8.8", 53], "from the server the app asked");
assert.equal(reply.data.readUInt16BE(0), 0x1234, "its answer, through the VPN");
assert.ok(asked.filter((a) => a.startsWith("POST")).length >= 2, "as DNS over HTTPS");
ctl.destroy();
app.close();
await proxy.close();

// the tunnel's gone (the server down): no answer, and no network DNS asked: undefined, so the site goes through the VPN
closeDoh();
upstream.close();
const down = { ...conn, server: { ...conn.server, port: 9 } };
assert.equal(await vpnLookup(down, "unknown-site.example"), undefined, "no tunnel answer: undefined (through the VPN), not the network's DNS");
assert.equal(await vpnDns(down, question), null, "a wire question: no answer");

// the phone's own proxy login (controller.js INTERNAL_LOGIN): this device's own requests carry it
const login = { username: "rfabc", password: "s3cret" };
const want = `Basic ${Buffer.from("rfabc:s3cret").toString("base64")}`;
const seen = [];
const fakeProxy = http.createServer((req, res) => {
  seen.push(req.headers["proxy-authorization"]);
  res.end("ip=198.51.100.9\n");
});
fakeProxy.on("connect", (req, sock) => {
  seen.push(req.headers["proxy-authorization"]);
  sock.end("HTTP/1.1 403 Forbidden\r\n\r\n");
});
const fpPort = await listen(fakeProxy);
await httpsGet("https://example.com/", { host: "127.0.0.1", port: fpPort, login }).catch(() => {});
await publicIp({ host: "127.0.0.1", port: fpPort, login }, 1, true);
assert.deepEqual(seen, [want, want], "httpsGet's CONNECT and publicIp's GET sign in to the proxy");
fakeProxy.close();
doh.close();
console.log("ok - DNS over HTTPS through the VPN (one connection, by name), an app's own UDP DNS answered so, no network DNS with a tunnel; the phone's proxy login on its own requests");
process.exit(0);
