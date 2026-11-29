// node vpncheck.test.mjs: the window says connected only once the internet opens through Firefox VPN (controller.js, on
// proxy.ts checkVpn). A server that doesn't answer on this network: not connected, and why. Whole-system mode with no
// internet through it doesn't stay on, and Android has no Proxy only: it disconnects, saying whether the VPN carries;
// Android's VPN refused, or taken away (another VPN app), disconnects too. A
// sign-in that's ended while connected disconnects and asks to sign in again; a token Guardian refuses at a connect is
// got anew, and the connect goes on by itself, once. "Fastest here": its pick, the next quickest when that's blocked by
// then, and none answering said with the relay's button. The location in use blocked while connected: said with a
// button to one that answers, or the relay's; through "Fastest here", moved by itself. Another VPN on (Windscribe's
// routes): whole-system mode says which before a password's asked. An account that hasn't turned on Firefox's VPN, turned on
// since: the window's back to its colors as it's come back to, and as a connect gets its pass. Android's VPN stands in for whole-system mode (no root here);
// Mozilla's account server, the server list and Guardian are stand-ins, the VPN's server a TLS one; `ip` and `ps` too.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; // the stand-in server's own certificate
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.HOME = mkdtempSync(join(tmpdir(), "foxhole-gui-vpncheck-")); // userHome()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (ok, ms = 8000) => {
  for (const end = Date.now() + ms; !ok() && Date.now() < end; ) await sleep(25);
  return ok();
};
setTimeout(() => (console.error("FAIL - test timed out"), process.exit(1)), 60_000).unref();

// a free port for the proxy, not 1080
const free = net.createServer();
await new Promise((r) => free.listen(0, "127.0.0.1", r));
const proxyPort = free.address().port;
free.close();
mkdirSync(join(process.env.HOME, ".config", "foxhole-vpn"), { recursive: true });
writeFileSync(join(process.env.HOME, ".config", "foxhole-vpn", "settings.json"), JSON.stringify({ port: proxyPort }));

// Firefox VPN's server: answers each CONNECT's page while `vpn` is "ok", refuses it (403) while "refuse", says nothing
// while "silent" to a connect's look through it (`held`: so many), which hangs on it
const dir = mkdtempSync(join(tmpdir(), "foxhole-gui-vpncheck-cert-"));
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "k.pem"), "-out", join(dir, "c.pem"), "-days", "1", "-subj", "/CN=localhost"], { stdio: "ignore" });
let vpn = "ok";
let held = 0;
const tlsKeys = { key: readFileSync(join(dir, "k.pem")), cert: readFileSync(join(dir, "c.pem")) };
const answer = (s) => {
  s.on("error", () => {});
  s.once("data", (d) => {
    if (vpn === "silent" && !String(d).includes("vpn.mozilla.org")) return void held++;
    if (vpn === "refuse") return void s.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    s.write("HTTP/1.1 200 OK\r\n\r\n");
    s.once("data", () => s.end("HTTP/1.1 200 OK\r\nContent-Length: 7\r\n\r\n1.2.3.4"));
  });
};
const server = tls.createServer(tlsKeys, answer);
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const server2 = tls.createServer(tlsKeys, answer); // the Netherlands', added to the list later
await new Promise((r) => server2.listen(0, "127.0.0.1", r));
const closed = net.createServer();
await new Promise((r) => closed.listen(0, "127.0.0.1", r));
const nowhere = closed.address().port; // a server the network blocks: nothing answers there
closed.close();

// the network: the world opens (proxy.ts reach: not offline, so a failure is the VPN's)
const door = net.createServer((sock) => sock.destroy());
await new Promise((r) => door.listen(0, "127.0.0.1", r));
const realConnect = net.connect;
const cut = new Set(); // the servers' ports this network blocks now: a connection there's refused, as at `nowhere`
net.connect = (o, ...rest) => {
  if (typeof o === "object" && o.host === "127.0.0.1" && cut.has(o.port)) return realConnect({ ...o, port: nowhere }, ...rest);
  if (typeof o !== "object" || !/digikala|aparat|^ya\.ru$|^vk\.com$|cloudflare\.com$|microsoft/.test(o.host ?? "") || o.port !== 443) return realConnect(o, ...rest);
  const { lookup: _, ...to } = o;
  return realConnect({ ...to, host: "127.0.0.1", port: door.address().port }, ...rest);
};
// Mozilla: its account server (a token, or the sign-in ended: errno 110) and the server list (two locations)
let signedIn = true;
const list = { data: [
  { code: "DE", name: "Germany", cities: [{ servers: [{ hostname: "127.0.0.1", port: server.address().port }] }] },
  { code: "JP", name: "Japan", cities: [{ servers: [{ hostname: "127.0.0.1", port: nowhere }] }] },
] };
globalThis.fetch = async (url) => {
  const { hostname } = new URL(url);
  if (hostname === "api.accounts.firefox.com")
    return signedIn ? Response.json({ access_token: "at", expires_in: 86400 }) : Response.json({ errno: 110, message: "Invalid authentication token" }, { status: 401 });
  if (hostname === "firefox.settings.services.mozilla.com") return Response.json(list);
  return new Response("not here", { status: 503 });
};
// Guardian: a pass (always due again: it's near its end), or the token refused once the sign-in's ended, or for the
// next `refusals` passes (a token it won't take, though the account server gives one); 403 while the account hasn't
// turned on Firefox's VPN (`turnedOn`). `looks`: the times it's asked whether it has
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
let refusals = 0;
let turnedOn = true;
let looks = 0;
const realRequest = https.request;
https.request = (o, cb) => {
  if (o?.servername !== "vpn.mozilla.org") return realRequest(o, cb);
  const req = Object.assign(new EventEmitter(), { destroy() {} });
  req.end = () =>
    setImmediate(() => {
      if (o.path === "/api/v1/fpn/status") looks++;
      const ok = signedIn && !(o.path === "/api/v1/fpn/token" && o.method === "GET" && refusals > 0 && refusals--);
      const res = Object.assign(new EventEmitter(), { statusCode: !ok ? 401 : turnedOn ? 200 : 403, rawHeaders: [] });
      cb(res);
      if (ok && turnedOn && o.method === "GET") res.emit("data", Buffer.from(JSON.stringify({ token: `${b64({})}.${b64({ nbf: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 60 })}.x` })));
      res.emit("end");
    });
  return req;
};
// Android's VPN for whole-system mode: the internet opens through it or not (`through`); refused (`refused`, why), and
// taken away by Android (`exited(why)`: another VPN app, or Settings, as main.mjs globalSession tells it)
let through = true;
let refused = null;
let exited = () => {};
let sessions = 0, stopped = 0;
const android = {
  network: async () => "Wi-Fi",
  globalSession: () => ({
    async start() {
      sessions++;
      if (refused) throw new Error(refused);
    },
    async stop() { stopped++; },
    onExit(cb) { exited = cb; },
    onNetworkChange() {},
    async addServer() {},
    verifyExitIp: async () => (through ? "1.2.3.4" : null),
  }),
};
const { Controller } = await import("./controller.js");
(await import("./dist/guardian.js")).useDirect((url, init) => fetch(url, init)); // Mozilla, directly: the fetch() stood in for above
const c = new Controller({ copy: () => {}, updates: { state: () => ({}), on() {} }, android, connectLimit: 5000 });
const { logLines } = await import("./dist/log.js");
c.signedIn({ uid: "u1", email: "me@example.com", sessionToken: "a".repeat(64) });
assert.ok(await until(() => c.state().auth.stage === "ready"), "signed in");
await c.reloadList();
const text = () => c.state().message?.text ?? "";

// ── which servers answer here (servercheck.ts): looked at as the list came, before any's picked ─────────────────
const here = (code) => c.state().countries.find((x) => x.code === code)?.here;
assert.ok(await until(() => c.state().servers?.looked), "looked at as the list came");
const { at, ...head } = c.state().servers;
assert.deepEqual(head, { checking: false, done: 2, total: 2, looked: true, ok: 1, of: 2 }, "the head's count: 1 of 2");
assert.ok(at <= Date.now() && at > Date.now() - 10_000, "and when");
assert.equal(c.state().selected, "FASTEST", "a new install's on \"Fastest here\"");
assert.equal(here("DE")?.s, "ok", "Germany answers here");
assert.ok(here("DE").ms >= 1, "how quickly");
assert.deepEqual(here("JP"), { s: "blocked" }, "Japan doesn't");
c.checkServers(); // the window's list in view again: not looked at again so soon
assert.equal(c.state().servers.checking, false, "not looked at again so soon");
c.checkServers(true); // its head's button: at once
assert.equal(c.state().servers.checking, true, "its button: looked at again at once");
assert.ok(await until(() => !c.state().servers.checking));

// the Locations' sort (controller.js setSort): the quickest here first unless another's picked, kept in settings.json
const settingsFile = () => JSON.parse(readFileSync(join(process.env.HOME, ".config", "foxhole-vpn", "settings.json"), "utf8"));
assert.equal(c.state().settings.sort, undefined, "the default");
assert.deepEqual(c.state().countries.map((x) => x.code), ["FASTEST", "DE", "JP"], "\"Fastest here\", then the one that answers first");
await c.setSort("free");
assert.equal(c.state().settings.sort, "free");
assert.equal(settingsFile().sort, "free", "kept");
await c.setSort("name");
assert.equal(c.state().settings.sort, "name");
await c.setSort("speed");
assert.equal(c.state().settings.sort, undefined, "the default again: no key");
assert.ok(!("sort" in settingsFile()));
await c.setSort("ping");
assert.equal(c.state().settings.sort, undefined, "not a sort: nothing");

// ── a server that doesn't answer on this network: not connected, and why ───────────────────────────────────────
await c.connect("JP");
assert.equal(c.state().active, null, "not connected");
assert.equal(c.state().proxy, null, "no proxy left on");
assert.equal(text(), "connect failed: Japan is blocked on this network", "in so many words");
assert.deepEqual(c.state().message.act, { kind: "connect", code: "DE", from: "JP" }, "its button: the location that answers");
assert.ok(logLines.some((l) => /vpn check: 127\.0\.0\.1:\d+: Firefox VPN's server doesn't answer on this network \(ECONNREFUSED\): it seems blocked here$/.test(l)), "why, in the log");
assert.deepEqual(here("JP"), { s: "blocked" }, "what the connect found, the list says");
await sleep(300); // the look at the network (netState) after it: online, so it stays said
assert.match(text(), /^connect failed: Japan is blocked/);

// it answers: connected
await c.connect("DE");
assert.equal(c.state().active, "DE", text());
assert.equal(text(), "connected");
// a move to the one that doesn't answer: refused before anything moves, the connection there was carries on
await c.connect("JP");
assert.equal(c.state().active, "DE", "still on Germany");
assert.equal(text(), "connect failed: Japan is blocked on this network");
assert.equal(c.state().message.act, undefined, "no button to Germany, it's on it");

// ── whole-system mode with no internet through it, the VPN carrying: it goes, and on Android, which has no Proxy only
// (mobile/node/main.mjs), the connection with it (a computer's proxy stays: no root here for its whole-system mode)
through = false;
await c.toggleGlobal();
assert.equal(sessions, 1);
assert.equal(stopped, 1, "whole-system mode taken down");
assert.equal(c.state().globalOn, false);
assert.equal(c.state().active, null, "disconnected: nothing to stay in");
assert.equal(text(), "global failed: no internet through it, though the VPN works (a DNS problem?) — disconnected");
// with it: on, connected again first (as main.mjs connects, then goes on to whole-system mode)
through = true;
await c.connect("DE");
await c.toggleGlobal();
assert.equal(c.state().globalOn, true);
assert.equal(text(), "global ON · exit IP 1.2.3.4");
await c.toggleGlobal(); // off again (the core can; Android's screens have no switch)
assert.equal(c.state().globalOn, false);
assert.equal(c.state().active, "DE");
// Android takes its VPN away (another VPN app, or Settings): the connection goes too
await c.toggleGlobal();
assert.equal(c.state().globalOn, true);
exited("another VPN app, or Settings");
assert.ok(await until(() => text() === "Android's VPN stopped (another VPN app, or Settings) — disconnected"), text());
assert.deepEqual([c.state().globalOn, c.state().active, c.state().proxy], [false, null, null]);
// Android's VPN refused (its question answered no): not connected either
await c.connect("DE");
refused = "Android's VPN wasn't allowed";
await c.toggleGlobal();
assert.deepEqual([c.state().globalOn, c.state().active], [false, null]);
assert.equal(text(), "global failed: Android's VPN wasn't allowed — disconnected");
refused = null;
await c.connect("DE");
assert.equal(c.state().active, "DE");

// ── carrying nothing either: it disconnects ───────────────────────────────────────────────────────────────────
through = false;
vpn = "refuse";
await c.toggleGlobal();
assert.equal(c.state().globalOn, false);
assert.equal(c.state().active, null, "disconnected, rather than say connected");
assert.equal(text(), "global failed: Firefox VPN's server refused it: HTTP/1.1 403 Forbidden — disconnected");
vpn = "ok";
through = true;

// ── Mozilla refuses the VPN's token at a connect, a new one too: another's got, and the connect goes by itself ──────
// (where it said to quit and open Foxhole again); refused on that one too, it's said, not tried again
refusals = 2; // the token in hand, and the new one Connection asks for at once
await c.connect("DE");
assert.equal(text(), "getting a new token from Mozilla…");
assert.ok(await until(() => c.state().active === "DE"), "connected by itself, on a new token");
await c.disconnect();
refusals = 4;
await c.connect("DE");
assert.ok(await until(() => /^Mozilla refused the VPN's token: Proxy pass: login rejected/.test(text())), `refused again: said (${text()})`);
await sleep(1500);
assert.equal(c.state().active, null, "not connected, nor tried again");
assert.equal(refusals, 0);
assert.equal(c.state().auth.stage, "ready");

// ── a connect that hangs (the server takes the connection, then says nothing): the orb, a Cancel meanwhile, stops it at
// once, the connection there was carrying on; Disconnect stops it and disconnects; with neither, it gives up in its time
await c.connect("DE");
assert.equal(c.state().active, "DE");
vpn = "silent";
let moving = c.connect("DE");
assert.ok(await until(() => c.state().busy && c.state().connecting === "DE" && held > 0), "connecting, at its look");
let since = Date.now();
await c.power();
await moving;
assert.ok(Date.now() - since < 1000, "stopped at once");
assert.equal(c.state().busy, false);
assert.equal(c.state().connecting, null);
assert.equal(c.state().active, "DE", "the connection there was carries on");
assert.equal(text(), "cancelled");
assert.match(logLines.at(-1), /connect: cancelled after [\d.]+ s, while checking the internet through 127\.0\.0\.1$/, "the log says where it was");
moving = c.connect("DE");
assert.ok(await until(() => c.state().busy));
await c.disconnect();
await moving;
assert.equal(c.state().active, null, "disconnected");
assert.equal(c.state().proxy, null);
assert.equal(text(), "disconnected");
since = Date.now();
await c.connect("DE");
assert.ok(Date.now() - since > 4500 && Date.now() - since < 8000, `in its time (${Date.now() - since} ms)`);
assert.equal(c.state().active, null);
assert.equal(c.state().busy, false);
assert.equal(text(), "connect failed: no answer within 5 s, while checking the internet through 127.0.0.1");
vpn = "ok";

// ── "Fastest here": the quickest that answers here, the one picked staying "Fastest here" ───────────────────────────
const fastest = () => c.state().countries.find((x) => x.code === "FASTEST");
assert.deepEqual({ ...fastest(), here: fastest().here?.s }, { code: "FASTEST", name: "Fastest here", locked: false, available: true, here: "ok", to: "DE" }, "where it goes: Germany");
await c.connect("FASTEST");
assert.equal(c.state().active, "DE", "connected there");
assert.equal(c.state().selected, "FASTEST", "the one picked stays \"Fastest here\"");
assert.equal(readFileSync(join(process.env.HOME, ".config", "foxhole-vpn", "country"), "utf8"), "FASTEST", "and is remembered");
await c.disconnect();

// another that answers: the Netherlands
const portOf = { DE: server.address().port, NL: server2.address().port };
list.data.splice(1, 0, { code: "NL", name: "Netherlands", cities: [{ servers: [{ hostname: "127.0.0.1", port: portOf.NL }] }] });
await c.reloadList();
c.checkServers(true);
assert.ok(await until(() => here("NL")?.s === "ok" && !c.state().servers.checking), "the Netherlands answers here too");

// its pick blocked by the time it's tried (the look said otherwise): the next quickest
const pick = fastest().to;
const next = pick === "DE" ? "NL" : "DE";
cut.add(portOf[pick]);
await c.connect("FASTEST");
assert.equal(c.state().active, next, `${pick} blocked: on to ${next}`);
assert.ok(logLines.some((l) => l.endsWith(`connect: ${pick} is blocked here; to ${next}, the next quickest…`)), "the log says so");
assert.deepEqual(here(pick), { s: "blocked" }, "what the connect found, the list says");
await c.disconnect();

// none answers: said, the relay's setup its button (none's set up)
cut.add(portOf[next]);
c.checkServers(true);
assert.ok(await until(() => !c.state().servers.checking && c.state().servers.ok === 0), "none answers here now");
assert.deepEqual(fastest().here, { s: "blocked" }, "\"Fastest here\" too");
await c.connect("FASTEST");
assert.equal(c.state().active, null);
assert.equal(text(), "connect failed: Firefox VPN is blocked on this network");
assert.deepEqual(c.state().message.act, { kind: "setupRelay" }, "its button: the relay's setup");
cut.clear();
c.checkServers(true);
assert.ok(await until(() => !c.state().servers.checking && c.state().servers.ok === 2));

// ── the location in use blocked while connected (proxy.ts onServerTrouble): the proxy's connections there fail, the
// internet works: said, with a button to one that answers; none does, the relay's; through "Fastest here", moved by
// itself. A failure looks at the network twice a minute at most: the clock's put forward for each (and left so: put back,
// the passes got meanwhile would look new, not due again as Guardian's stand-in has them)
let skew = 0;
const realNow = Date.now;
Date.now = () => realNow() + skew;
const throughProxy = () =>
  new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port: proxyPort, path: "http://api.ipify.org/", headers: { Host: "api.ipify.org" }, timeout: 5000 }, (res) => (res.resume(), resolve()));
    req.on("error", resolve).on("timeout", () => (req.destroy(), resolve()));
  });
await c.connect("DE");
assert.equal(c.state().active, "DE");
cut.add(portOf.DE);
skew += 31_000;
await throughProxy();
assert.ok(await until(() => text() === "Germany got blocked on this network"), `said (${text()})`);
assert.equal(c.state().message.tone, "warn");
assert.deepEqual(c.state().message.act, { kind: "connect", code: "NL", from: "DE" }, "its button: the Netherlands");
assert.equal(c.state().active, "DE", "still on it: the user's to say");
await c.connect("NL"); // the button
assert.equal(c.state().active, "NL");
cut.add(portOf.NL);
skew += 31_000;
await throughProxy();
assert.ok(await until(() => text() === "Netherlands got blocked on this network, as all of Firefox VPN's locations are"), `said (${text()})`);
assert.deepEqual(c.state().message.act, { kind: "setupRelay" }, "its button: the relay's setup");
await c.disconnect();
cut.clear();
c.checkServers(true);
assert.ok(await until(() => !c.state().servers.checking && c.state().servers.ok === 2));
await c.connect("FASTEST");
const was = c.state().active;
const other = was === "DE" ? "NL" : "DE";
cut.add(portOf[was]);
skew += 31_000;
await throughProxy();
assert.ok(await until(() => c.state().active === other && !c.state().busy), `moved by itself (${text()})`);
assert.equal(text(), `${was === "DE" ? "Germany" : "Netherlands"} got blocked on this network · moved to ${other === "DE" ? "Germany" : "Netherlands"}`);
assert.equal(c.state().selected, "FASTEST", "still \"Fastest here\"");
await c.disconnect();
cut.clear();

// ── the account hasn't turned on Firefox's VPN (Guardian answers 403): a connect says so, the window in red with how
// to. Turned on in Firefox since, the window's back to its colors while a connect's still under way (Mozilla's pass says
// so), where it stayed red, connected too, till the next look; and by itself as the window's come back to ────────────
assert.equal(c.state().entitled, true, "turned on, so far");
const asks = c.state().unentitledAsk;
turnedOn = false;
await c.connect("DE");
assert.equal(c.state().active, null);
assert.equal(text(), "this account hasn't turned on Firefox's VPN yet");
assert.equal(c.state().entitled, false, "the window's in red");
assert.equal(c.state().unentitledAsk, asks + 1, "with how to turn it on");
// the window come back to, the VPN still not turned on: looked at, the how-to not put up again; not at each focus
skew += 16_000;
looks = 0;
c.backInView();
assert.ok(await until(() => looks === 1), "looked at as the window's come back to");
await sleep(100);
assert.equal(c.state().entitled, false, "still not");
assert.equal(c.state().unentitledAsk, asks + 1, "the how-to isn't put up again");
turnedOn = true; // in Firefox: the VPN button, Get started
c.backInView();
await sleep(200);
assert.equal(looks, 1, "not looked at again so soon");
assert.equal(c.state().entitled, false, "nothing's found it out yet");
// the orb: connecting, held at its look through the server, the window's back to its colors already
vpn = "silent";
const heldBefore = held;
moving = c.connect("DE");
assert.ok(await until(() => c.state().busy && c.state().connecting === "DE" && held > heldBefore), "connecting, at its look");
assert.equal(c.state().entitled, true, "back to its colors while connecting: Mozilla gave a pass");
assert.equal(looks, 1, "its pass says so, with no look for it");
vpn = "ok";
await c.power(); // Cancel
await moving;
assert.equal(c.state().entitled, true, "and stays so");
await c.connect("DE");
assert.equal(c.state().active, "DE", text());
assert.equal(c.state().entitled, true, "connected, in its colors");
await c.disconnect();
// turned off again, then on in Firefox with no connect: the window come back to finds out at once
turnedOn = false;
await c.connect("DE");
assert.equal(c.state().entitled, false);
assert.equal(c.state().unentitledAsk, asks + 2, "the how-to again");
turnedOn = true;
skew += 16_000;
c.backInView();
assert.ok(await until(() => c.state().entitled === true), "back to its colors as the window's come back to");
assert.equal(c.state().unentitledAsk, asks + 2);
c.backInView();
await sleep(100);
assert.equal(looks, 2, "turned on: not looked at any more");

// ── the sign-in ends while connected: disconnected, and the window asks to sign in again ──────────────────────────
await c.connect("DE");
assert.equal(c.state().active, "DE");
signedIn = false;
// a page through the proxy: its pass is due, Guardian refuses the token, the new one's refused too (errno 110)
await new Promise((resolve) => {
  const req = http.get({ host: "127.0.0.1", port: proxyPort, path: "http://api.ipify.org/", headers: { Host: "api.ipify.org" }, timeout: 5000 }, (res) => (res.resume(), resolve()));
  req.on("error", resolve).on("timeout", () => (req.destroy(), resolve()));
});
assert.ok(await until(() => c.state().auth.stage === "expired"), "Sign in again");
assert.equal(c.state().active, null, "disconnected");

// ── another VPN taking all the traffic (Windscribe's routes): whole-system mode says so before a password's asked ──────
if (process.platform === "linux") {
  const bin = mkdtempSync(join(tmpdir(), "foxhole-gui-vpncheck-bin-"));
  const routes = "0.0.0.0/1 via 10.146.52.1 dev tun0\ndefault via 192.168.0.1 dev wlo1 proto dhcp metric 20600\n128.0.0.0/1 via 10.146.52.1 dev tun0\n";
  writeFileSync(join(bin, "ip"), `#!/bin/sh\nprintf '${routes.replace(/\n/g, "\\n")}'\n`, { mode: 0o755 });
  writeFileSync(join(bin, "ps"), "#!/bin/sh\nprintf 'helper\\nWindscribe\\nwindscribeopenv\\nclash-verge-ser\\n'\n", { mode: 0o755 });
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  const desktop = new Controller({ copy: () => {}, updates: { state: () => ({}), on() {} } });
  await desktop.toggleGlobal();
  assert.equal(desktop.state().message?.text, "global failed: Another VPN is on (Windscribe, on tun0) and takes all the traffic: turn it off for whole-system mode; the proxy works alongside it");
  assert.equal(desktop.state().pw, null, "no password asked for");
  assert.equal(desktop.state().globalOn, false);
  process.env.PATH = path;
}

net.connect = realConnect;
https.request = realRequest;
server.close();
server2.close();
door.close();
console.log("ok - vpn check: connected only once the internet opens through the server (a move to one that doesn't keeps the one there was); whole-system mode with none through it goes, and on Android the connection with it, saying whether the VPN carries; Android's VPN refused or taken away disconnects too; an ended sign-in disconnects and asks to sign in again; a refused token at a connect, got anew and connected by itself, once; a connect that hangs, cancelled at once (a move's, the connection there was staying), ended by Disconnect, or given up on in its time; \"Fastest here\" picks the quickest, the next when that's blocked, and says none answers with the relay's button; the location in use blocked: said with a button, or moved by itself through \"Fastest here\"; Firefox's VPN turned on for the account since it was found not to be: back to its colors while a connect's under way, and as the window's come back to; another VPN on, whole-system mode says which before a password");
process.exit(0);
