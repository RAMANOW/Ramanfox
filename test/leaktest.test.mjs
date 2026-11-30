// node test/leaktest.test.mjs (after npm run build): Raman Fox 2.2.0's leak test (src/leaktest.ts). The parsers and the
// verdict, then the whole test through a stand-in proxy (its login checked, HTTPS refused so plain HTTP is used), the
// services' answers its own. LEAK_LIVE=1: once more through a real local proxy to the real services.
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { parseIpleak, parseTrace, parseBashWs, judge, leakTest, viaProxy } from "../dist/leaktest.js";

const US = { ip: "52.26.208.45", country: "US", countryName: "United States", asn: "AS16509 Amazon.com, Inc." };

// parsers
assert.deepEqual(parseIpleak(JSON.stringify({ ip: "52.26.208.45", country_code: "US", country_name: "United States", as_number: 16509, isp_name: "Amazon.com, Inc." })), US);
assert.equal(parseIpleak("<html>"), null);
assert.equal(parseIpleak(JSON.stringify({ ip: "not an ip" })), null);
assert.deepEqual(parseTrace("fl=1\nip=5.160.1.2\nloc=IR\n"), { ip: "5.160.1.2", country: "IR", countryName: "", asn: "" });
assert.equal(parseTrace("loc=US\n"), null);
assert.equal(parseTrace("ip=1.2.3.4\nloc=XX\n").country, "");
const bw = parseBashWs(JSON.stringify([
  { ip: "52.26.208.45", country: "us", country_name: "USA", asn: "AS16509 Amazon.com Inc.", type: "ip" },
  { ip: "104.23.161.122", country: "us", country_name: "USA", asn: "AS13335 CloudFlare Inc", type: "dns" },
  { ip: "DNS may be leaking.", country: "", type: "conclusion" },
]));
assert.equal(bw.ip.country, "US");
assert.deepEqual(bw.dns.map((d) => d.ip), ["104.23.161.122"]);
assert.equal(parseBashWs("{}"), null);

// the verdict
const base = { expected: "US", ip: US, ipCountries: ["US"], dns: [{ ...US, ip: "104.23.161.122" }], dnsChecked: true, ipFrom: ["ipleak.net"], errors: [] };
assert.equal(judge(base).status, "ok");
assert.deepEqual(judge({ ...base, ipCountries: ["IR"] }).reasons, ["ip-iran"]);
assert.deepEqual(judge({ ...base, ipCountries: ["US", "IR"] }).reasons, ["ip-iran"]); // an IPv6 seen in Iran
assert.deepEqual(judge({ ...base, ipCountries: ["DE"] }).reasons, ["ip-not-exit"]);
assert.equal(judge({ ...base, ipCountries: ["DE", "US"] }).status, "ok"); // one service puts it where it should be
assert.equal(judge({ ...base, expected: null, ipCountries: ["DE"] }).status, "ok"); // relay: no country to hold it to
assert.equal(judge({ ...base, ipCountries: [] }).status, "ok"); // no country known: not judged on it
assert.deepEqual(judge({ ...base, dns: [{ ...US, ip: "5.1.1.1", country: "IR" }] }).reasons, ["dns-iran"]);
assert.equal(judge({ ...base, dns: [{ ...US, ip: "8.8.8.8", country: "NL" }] }).status, "ok"); // a resolver near the exit
assert.equal(judge({ ...base, ip: null, ipCountries: [] }).status, "error");

// through a stand-in proxy: HTTPS (CONNECT) refused, plain HTTP answered by host
const LOGIN = { username: "rfx", password: "secret" };
const AUTH = `Basic ${Buffer.from("rfx:secret").toString("base64")}`;
function standIn(answers) {
  const asked = [];
  const server = http.createServer((req, res) => {
    if (req.headers["proxy-authorization"] !== AUTH) return res.writeHead(407).end();
    const u = new URL(req.url);
    asked.push(u.host + u.pathname);
    const a = answers(u);
    if (a == null) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": "text/plain" }).end(a);
  });
  server.on("connect", (_req, socket) => socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"));
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ server, asked, proxy: { host: "127.0.0.1", port: server.address().port, login: LOGIN } })));
}
const answersFrom = ({ ipCountry = "US", traceLoc = "US", dnsCountry = "us" } = {}) => (u) => {
  if (u.host === "ipleak.net") return JSON.stringify({ ip: "52.26.208.45", country_code: ipCountry, country_name: "X", as_number: 16509, isp_name: "Amazon" });
  if (u.host === "www.cloudflare.com") return `ip=52.26.208.45\nloc=${traceLoc}\n`;
  if (u.host === "bash.ws" && u.pathname === "/id") return "abc123def4567890";
  if (u.host.endsWith(".abc123def4567890.bash.ws")) return "";
  if (u.host === "bash.ws" && u.pathname === "/dnsleak/test/abc123def4567890") return JSON.stringify([{ ip: "52.26.208.45", country: "us", type: "ip" }, { ip: "1.1.1.1", country: dnsCountry, country_name: "", asn: "AS13335 CloudFlare", type: "dns" }]);
  return null;
};
{
  const { server, asked, proxy } = await standIn(answersFrom());
  const r = await leakTest(viaProxy(proxy), "US", 3000);
  assert.equal(r.status, "ok", JSON.stringify(r));
  assert.equal(r.ip.asn, "AS16509 Amazon");
  assert.deepEqual(r.ipFrom, ["ipleak.net", "cloudflare.com"]);
  assert.equal(r.dnsChecked, true);
  assert.equal(r.dns[0].ip, "1.1.1.1");
  assert.equal(asked.filter((a) => a.endsWith(".abc123def4567890.bash.ws/")).length, 10); // the ten names went through the proxy
  server.close();
}
{
  const { server, proxy } = await standIn(answersFrom({ dnsCountry: "ir" }));
  const r = await leakTest(viaProxy(proxy), "US", 3000);
  assert.equal(r.status, "leak");
  assert.deepEqual(r.reasons, ["dns-iran"]);
  server.close();
}
{
  const { server, proxy } = await standIn(answersFrom({ ipCountry: "IR", traceLoc: "IR" }));
  assert.deepEqual((await leakTest(viaProxy(proxy), "DE", 3000)).reasons, ["ip-iran"]);
  server.close();
}
{
  // a wrong login: nothing answers, so nothing is judged
  const { server, proxy } = await standIn(answersFrom());
  const r = await leakTest(viaProxy({ ...proxy, login: { username: "x", password: "y" } }), "US", 3000);
  assert.equal(r.status, "error");
  assert.equal(r.dnsChecked, false);
  assert.ok(r.errors.length >= 2);
  server.close();
}

// LEAK_LIVE=1: the real services, through a real (local, plain) proxy, as a phone's core would
if (process.env.LEAK_LIVE) {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url);
    const { "proxy-authorization": _, ...headers } = req.headers;
    const up = http.request({ host: u.hostname, port: u.port || 80, path: u.pathname + u.search, method: req.method, headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on("error", () => res.writeHead(502).end());
    req.pipe(up);
  });
  server.on("connect", (req, socket, head) => {
    const [host, port] = req.url.split(":");
    const up = net.connect(Number(port), host, () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      up.write(head);
      up.pipe(socket).pipe(up);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const r = await leakTest(viaProxy({ host: "127.0.0.1", port: server.address().port, login: LOGIN }), null, 12000);
  console.log(JSON.stringify(r, null, 2));
  assert.notEqual(r.status, "error");
  assert.ok(r.ipFrom.includes("ipleak.net") && r.ipFrom.includes("cloudflare.com"));
  assert.equal(r.dnsChecked, true);
  assert.ok(r.dns.length > 0);
  server.close();
}
console.log("leaktest ok");
