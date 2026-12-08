// node test/servercheck.test.mjs: which of Firefox VPN's servers answer on this network (servercheck.ts), for the
// Locations to say before one's picked. The look at a server (proxy.ts knockServer, on the connect's own dial): its TLS
// handshake, the server's hello timed, against one that answers, a port that refuses, one that takes the connection and
// says nothing, one slow to say hello, and one that drops the first handshake's hello. Then the looks' book: a silence
// said only once a server's answered (or the network's found up), a network that's down saying nothing, one look at a
// time and not again till it's old, what a connect heard, another network, the head's count and when, the quickest that
// answers, steady times, a second knock before a server that answered is called blocked, "Fastest here"'s pick, the
// server in use failing, the log, and a pick among a country's servers by what's heard.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0"; // the stand-in server's own certificate

import assert from "node:assert/strict";
import net from "node:net";
import tls from "node:tls";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
process.env.HOME = process.env.USERPROFILE = mkdtempSync(path.join(os.tmpdir(), "foxhole-home-")); // nothing in ~/.config
const { knockServer } = await import("../dist/proxy.js");
const { ServerCheck, STALE_MS, sortLocations } = await import("../dist/servercheck.js");
const { pickServer } = await import("../dist/serverlist.js");
const { logLines } = await import("../dist/log.js");

setTimeout(() => {
  console.error("FAIL - test timed out");
  process.exit(1);
}, 30000).unref();

// ── the look at a server
const dir = mkdtempSync(path.join(os.tmpdir(), "foxhole-servercheck-"));
const key = path.join(dir, "k.pem"), cert = path.join(dir, "c.pem");
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=localhost"], { stdio: "ignore" });
const listen = (server) => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port)));

const answers = tls.createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (s) => s.on("error", () => {}));
const port = await listen(answers);
const ms = await knockServer({ hostname: "localhost", ip: "127.0.0.1", port });
assert.ok(Number.isInteger(ms) && ms >= 1 && ms < 2000, `one that answers: the ms it took (${ms})`);
assert.ok(Number.isInteger(await knockServer({ hostname: "localhost", port })), "by its name, looked up");

const refuses = net.createServer();
const closed = await listen(refuses);
await new Promise((r) => refuses.close(r)); // nothing listens there now
assert.equal(await knockServer({ hostname: "localhost", ip: "127.0.0.1", port: closed }), null, "a port that refuses: null");

const held = [];
const silent = net.createServer((s) => (held.push(s), s.on("error", () => {}))); // takes the connection, never says a word
const quiet = await listen(silent);
let t0 = Date.now();
assert.equal(await knockServer({ hostname: "localhost", ip: "127.0.0.1", port: quiet }, 300), null, "one that's silent: null");
assert.ok(Date.now() - t0 < 1500, "given up on at its time");
held.forEach((s) => s.destroy());

/**
 * A hop in front of `to` (the server that answers): each connection's hello through to it, and its answer `delay` ms
 * later; `hold`: the first connection to send a hello gets no answer, its connection kept (a filter dropping its packets).
 */
function hop(to, { delay = 0, hold = false } = {}) {
  const sockets = [];
  let holding = hold;
  const srv = net.createServer((s) => {
    sockets.push(s);
    s.on("error", () => {});
    s.once("data", (hello) => {
      s.pause();
      if (holding) return void (holding = false);
      const up = net.connect(to, "127.0.0.1", () => (up.write(hello), s.pipe(up)));
      sockets.push(up);
      up.on("error", () => {});
      up.once("data", (answer) => {
        up.pause();
        setTimeout(() => (s.write(answer), up.pipe(s)), delay);
      });
    });
  });
  return { srv, close: () => (sockets.forEach((x) => x.destroy()), srv.close()) };
}

// the server's hello is what's timed, not the connection: here a hop on this computer, which connects at once
const slow = hop(port, { delay: 300 });
const slowMs = await knockServer({ hostname: "localhost", ip: "127.0.0.1", port: await listen(slow.srv) });
assert.ok(slowMs >= 290 && slowMs < 2000, `its hello's round trip, 300 ms late (${slowMs})`);
slow.close();

// the first handshake's hello dropped (its connection taken): after 2 s another route's handshake goes, and gets through;
// what's timed is that hello, not the wait
const dropping = hop(port, { hold: true });
t0 = Date.now();
const droppedMs = await knockServer({ hostname: "localhost", ip: "127.0.0.1", port: await listen(dropping.srv) });
assert.ok(Number.isInteger(droppedMs) && droppedMs < 1000, `answered on another route (${droppedMs})`);
assert.ok(Date.now() - t0 >= 1900, "after the first's hello went unanswered for 2 s");
dropping.close();
answers.close();
silent.close();

// ── the looks' book, on stand-in looks
const server = (hostname) => ({ hostname, port: 2499, quarantined: false });
const country = (code, ...names) => ({ code, name: code, locked: false, available: true, servers: names.map(server) });
const LIST = [country("NL", "nl"), country("BE", "be"), country("US", "us1", "us2"), country("CH")]; // CH: no servers
const wait = (n) => new Promise((r) => setTimeout(r, n));

/** A book whose looks answer as `say` has it, by name: ms, null (silence), undefined (can't tell), after `after` ms. */
function book(say, { online = true, after = 0 } = {}) {
  const asked = [];
  let changes = 0;
  const check = new ServerCheck(
    () => changes++,
    async (s) => (asked.push(s.hostname), await wait(typeof after === "function" ? after(s.hostname) : after), say[s.hostname]),
    async () => online,
  );
  return { check, asked, changes: () => changes };
}

// before any look: nothing known, no head
let { check, asked } = book({ nl: 120, be: null, us1: null, us2: 300 });
assert.equal(check.of(LIST[0]), null);
assert.equal(check.summary(LIST), null, "no head before a look");

// a look: each server once, the blocked country, the country one of whose servers answers (its quickest)
const looking = check.look(LIST);
assert.deepEqual(check.of(LIST[0]), { s: "checking" }, "being looked at");
assert.equal(check.summary(LIST).checking, true);
assert.equal(check.look(LIST), looking, "one look at a time");
await looking;
assert.deepEqual(asked.sort(), ["be", "nl", "us1", "us2"], "each server once");
assert.deepEqual(check.of(LIST[0]), { s: "ok", ms: 120 });
assert.deepEqual(check.of(LIST[1]), { s: "blocked" });
assert.deepEqual(check.of(LIST[2]), { s: "ok", ms: 300 }, "one of its servers answers: it does");
assert.equal(check.of(LIST[3]), null, "no servers: nothing to say");
const { at, ...head } = check.summary(LIST);
assert.deepEqual(head, { checking: false, done: 4, total: 4, looked: true, ok: 2, of: 3 });
assert.ok(at > Date.now() - 5000 && at <= Date.now(), "when the look ended");
assert.equal(check.answers(server("us1")), false);
assert.equal(check.answers(server("us2")), true);
assert.equal(check.answers(server("xx")), undefined);
assert.equal(check.best(LIST)?.code, "NL", "the quickest that answers");
assert.equal(check.best(LIST, LIST[0])?.code, "US", "other than the one asked about");
assert.ok(check.scoreOf(LIST[0]) > check.scoreOf(LIST[2]), "faster NL has higher 1-100 smart score than slower US");
assert.equal(check.scoreOf(LIST[1]), null, "blocked location has no score");
assert.match(logLines.at(-1), /servers: 2 of 3 locations answer on this network \(NL US\); it blocks the rest$/);
const told = logLines.length;

// not again till it's old; forced, at once; the same heard: not logged again
asked.length = 0;
await check.look(LIST);
assert.deepEqual(asked, [], "a look that isn't old isn't done again");
await check.look(LIST, true);
assert.equal(asked.length, 4, "forced: done again");
assert.equal(logLines.length, told, "it heard the same: not logged again");

// a connect's look: what it found, said at once; ok keeps the ms a look timed
check.heard(server("be"), true);
assert.deepEqual(check.of(LIST[1]), { s: "ok" }, "a connect got through: it answers (not timed)");
check.heard(server("nl"), true);
assert.deepEqual(check.of(LIST[0]), { s: "ok", ms: 120 }, "its ms stay");
check.heard(server("nl"), false);
assert.deepEqual(check.of(LIST[0]), { s: "blocked" });
assert.equal(check.best(LIST)?.code, "US", "a timed one before one only a connect heard");

// another network: nothing known
check.forget();
assert.equal(check.of(LIST[0]), null);
assert.equal(check.summary(LIST), null);

// a re-look: what was heard stays said till it's heard anew (no flicker), and a silence waits for a server to answer
({ check } = book({ nl: 120, be: null, us1: null, us2: null }, { after: (n) => (n === "nl" ? 60 : 10) }));
await check.look(LIST);
assert.deepEqual(check.of(LIST[1]), { s: "blocked" });
const again = check.look(LIST, true);
assert.deepEqual(check.of(LIST[1]), { s: "blocked" }, "while looked at again: as it was");
await again;
({ check } = book({ nl: 120, be: null, us1: null, us2: null }, { after: (n) => (n === "nl" ? 80 : 10) }));
const first = check.look(LIST);
await wait(40);
assert.deepEqual(check.of(LIST[1]), { s: "checking" }, "silent, but no server's answered yet: maybe the network, not said");
await first;
assert.deepEqual(check.of(LIST[1]), { s: "blocked" }, "once one answers, it is");

// none answers: the network's looked at; up, every one's blocked; down, nothing's known, and it's looked at again next time
({ check, asked } = book({ nl: null, be: null, us1: null, us2: null }, { online: true }));
await check.look(LIST);
assert.deepEqual(check.of(LIST[0]), { s: "blocked" });
assert.equal(check.summary(LIST).ok, 0);
assert.match(logLines.at(-1), /servers: none of the 3 locations answer on this network: it blocks them$/);
({ check, asked } = book({ nl: null, be: null, us1: null, us2: null }, { online: false }));
await check.look(LIST);
assert.equal(check.of(LIST[0]), null, "the network's down: nothing said of the servers");
assert.equal(check.summary(LIST), null);
asked.length = 0;
await check.look(LIST);
assert.equal(asked.length, 4, "looked at again on the next ask, not kept as a look");

// can't tell now (global mode's tun going up): what was heard stays, looked at again next time
({ check, asked } = book({ nl: undefined, be: undefined, us1: undefined, us2: undefined }));
await check.look(LIST);
assert.equal(check.of(LIST[0]), null);
assert.equal(check.summary(LIST), null);

// a look that ends after its network did: what it heard is the old network's
({ check } = book({ nl: 120, be: null, us1: null, us2: 300 }, { after: 30 }));
const old = check.look(LIST);
check.forget();
await old;
assert.equal(check.of(LIST[0]), null, "the old network's answers aren't kept");
assert.equal(check.summary(LIST), null);
await check.look(LIST);
assert.deepEqual(check.of(LIST[0]), { s: "ok", ms: 120 }, "the new network's own look");

// one name on two ports: two servers
{
  const two = [
    { code: "DE", name: "DE", locked: false, available: true, servers: [{ hostname: "h", port: 1, quarantined: false }] },
    { code: "JP", name: "JP", locked: false, available: true, servers: [{ hostname: "h", port: 2, quarantined: false }] },
  ];
  const ports = new ServerCheck(() => {}, async (s) => (s.port === 1 ? 50 : null), async () => true);
  await ports.look(two);
  assert.deepEqual([ports.of(two[0]), ports.of(two[1])], [{ s: "ok", ms: 50 }, { s: "blocked" }], "each by its name and port");
}

// all answer
({ check } = book({ nl: 1, be: 2, us1: 3, us2: 4 }));
await check.look(LIST);
assert.match(logLines.at(-1), /servers: all 3 locations answer on this network$/);
void STALE_MS;

// steady times: a look's new time for a server is shown only if it's off by 25 ms, or a tenth of a slow one's, or more
{
  const say = { nl: 120 };
  const one = [country("NL", "nl")];
  ({ check } = book(say));
  const again = async (ms) => ((say.nl = ms), await check.look(one, true), check.of(one[0]).ms);
  await check.look(one);
  assert.equal(await again(135), 120, "15 ms off: as it was");
  assert.equal(await again(150), 150, "30 ms off: the new time");
  assert.equal(await again(900), 900);
  assert.equal(await again(980), 900, "80 ms off a slow 900: under a tenth, as it was");
  assert.equal(await again(1000), 1000, "100 ms off: the new time");
}

// one that answered before, silent now: knocked once more before it's said to be blocked (a few packets lost)
{
  const knocked = [];
  let nl = [120];
  const two = [country("NL", "nl"), country("BE", "be")];
  check = new ServerCheck(() => {}, async (s) => (knocked.push(s.hostname), s.hostname === "be" ? 50 : nl.length > 1 ? nl.shift() : nl[0]), async () => true);
  await check.look(two);
  nl = [null, 130];
  knocked.length = 0;
  await check.look(two, true);
  assert.deepEqual(knocked.filter((n) => n === "nl"), ["nl", "nl"], "silent once: knocked again");
  assert.deepEqual(check.of(two[0]), { s: "ok", ms: 120 }, "it answered the second time: as it was (and steady)");
  nl = [null];
  knocked.length = 0;
  await check.look(two, true);
  assert.equal(knocked.filter((n) => n === "nl").length, 2);
  assert.deepEqual(check.of(two[0]), { s: "blocked" }, "silent twice: blocked");
  knocked.length = 0;
  await check.look(two, true);
  assert.equal(knocked.filter((n) => n === "nl").length, 1, "one already blocked: knocked once");
}

// "Fastest here"'s pick (quickest): the quickest heard, other than those tried; none heard, the first a look hears; none
// that answers, null once the look's over; stopped, the wait ends
{
  ({ check } = book({ nl: 120, be: null, us1: null, us2: 300 }));
  await check.look(LIST);
  assert.equal((await check.quickest(LIST))?.code, "NL", "the quickest heard");
  assert.equal((await check.quickest(LIST, [LIST[0]]))?.code, "US", "other than those tried");
  assert.equal(await check.quickest(LIST, [LIST[0], LIST[2]]), null, "none other answers: null, once a look's over");
  ({ check } = book({ nl: 120, be: null, us1: null, us2: 300 }, { after: (n) => (n === "us2" ? 10 : 300) }));
  t0 = Date.now();
  assert.equal((await check.quickest(LIST))?.code, "US", "none heard yet: the first a look hears");
  assert.ok(Date.now() - t0 < 250, "not waiting for the look's end");
  assert.equal(check.summary(LIST).checking, true, "the look goes on");
  ({ check } = book({ nl: null, be: null, us1: null, us2: null }));
  assert.equal(await check.quickest(LIST), null, "none answers here: null");
  ({ check } = book({ nl: null, be: null, us1: null, us2: null }, { after: 200 }));
  const stop = new AbortController();
  const waiting = check.quickest(LIST, [], stop.signal);
  stop.abort(new Error("stopped"));
  await assert.rejects(waiting, /stopped/, "stopped: the wait ends");
}

// the server in use failing while the network's fine (trouble): it's knocked, then they all are
{
  const say = { nl: 120, be: null, us1: null, us2: 300 };
  ({ check } = book(say));
  await check.look(LIST);
  assert.deepEqual(await check.trouble(LIST, LIST[0], server("nl")), { kind: "fine" }, "it answers: the trouble's elsewhere");
  assert.deepEqual(await check.trouble(LIST, LIST[2], server("us1")), { kind: "server" }, "another of its servers answers");
  say.us2 = null;
  assert.deepEqual(await check.trouble(LIST, LIST[2], server("us2")), { kind: "blocked", to: LIST[0] }, "its location blocked now: the quickest that answers");
  say.nl = null;
  assert.deepEqual(await check.trouble(LIST, LIST[0], server("nl")), { kind: "blocked", to: null }, "none answers");
  say.nl = undefined;
  assert.equal(await check.trouble(LIST, LIST[0], server("nl")), null, "can't tell now: null");
  ({ check } = book({ nl: null, be: null, us1: null, us2: null }, { online: false }));
  assert.equal(await check.trouble(LIST, LIST[0], server("nl")), null, "the network's gone meanwhile: nothing known, null");
}

// ── the Locations' sorts (sortLocations): Firefox's way, by name, the quickest here first
{
  const c = (code, name, { locked = false, available = true } = {}) => ({ code, name, locked, available, servers: [] });
  const list = [c("NL", "Netherlands", { locked: true }), c("US", "United States"), c("CH", "Switzerland", { available: false }), c("AT", "Austria", { locked: true }), c("DE", "Germany"), c("JP", "Japan"), c("BE", "Belgium", { locked: true })];
  const heard = { NL: { s: "ok", ms: 124 }, AT: { s: "ok", ms: 90 }, DE: { s: "blocked" }, US: { s: "checking" }, BE: { s: "ok" }, CH: null, JP: null };
  const codes = (by, name = (x) => x.name, lang) => sortLocations(list, by, (x) => heard[x.code] ?? null, name, lang).map((x) => x.code).join(" ");
  assert.equal(codes("free"), "DE JP US CH AT BE NL", "Firefox's: free ones by name, then any with no servers, then the paid by name");
  assert.equal(codes("name"), "AT BE DE JP NL CH US", "all by name");
  assert.equal(codes("speed"), "AT NL BE JP US DE CH", "the quickest first, one heard but not timed after; then not known yet (Firefox's way), the blocked, none to use");
  assert.equal(list[0].code, "NL", "the list as it was: a sorted copy");
  // in the language shown: Persian's alphabet (گ before ل, though not in Unicode's numbers), not the English names'
  const fa = { DE: "گرجستان", JP: "لهستان", US: "آمریکا" };
  assert.equal(codes("name", (x) => fa[x.code] ?? x.name, "fa").split(" ").filter((x) => fa[x]).join(" "), "US DE JP", "by the names shown, in their alphabet");
  // where Node has no Intl (Android's, nodejs-mobile): sorted all the same, Persian in its alphabet's order too
  const intl = globalThis.Intl;
  delete globalThis.Intl;
  try {
    assert.equal(codes("free"), "DE JP US CH AT BE NL", "no Intl: Firefox's way");
    assert.equal(codes("name"), "AT BE DE JP NL CH US", "no Intl: by name");
    assert.equal(codes("speed"), "AT NL BE JP US DE CH", "no Intl: the quickest first");
    assert.equal(codes("name", (x) => fa[x.code] ?? x.name, "fa").split(" ").filter((x) => fa[x]).join(" "), "US DE JP", "no Intl: Persian's alphabet");
    const faNames = { AT: "اتریش", BE: "بلژیک", DE: "پرتغال", JP: "ژاپن", NL: "هلند", US: "ونزوئلا", CH: "یونان" };
    assert.equal(codes("name", (x) => faNames[x.code], "fa"), "AT BE DE JP US NL CH", "no Intl: ب پ ژ … و ه ی, as Persian has them");
  } finally {
    globalThis.Intl = intl;
  }
}

// ── a pick among a country's servers: one that answers, else one not known not to, else any
const us = LIST[2];
for (let i = 0; i < 20; i++) assert.equal(pickServer(us, (s) => s.hostname === "us2")?.hostname, "us2", "the one that answers");
for (let i = 0; i < 20; i++) assert.equal(pickServer(us, (s) => (s.hostname === "us1" ? false : undefined))?.hostname, "us2", "not the one known blocked");
assert.ok(["us1", "us2"].includes(pickServer(us, () => false)?.hostname), "all blocked: any");
assert.ok(["us1", "us2"].includes(pickServer(us)?.hostname), "nothing heard: any");
assert.equal(pickServer(LIST[3], () => true), null, "none: none");

console.log("servercheck: knocks, looks, what's heard and said, steady times, the second knock, the quickest, trouble and the pick all ok");
