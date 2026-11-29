// node signin.test.mjs: the sign-in window's session, from Mozilla's page to signed in (controller.js signedIn, with
// fxalogin.ts PageSignIn as signinwindow.js and the phone's core have it). On a first start, where the sign-in waits
// to be told how: the session's signed in with at once, not at the wait's next look a second on; meanwhile the window
// stays (its page says "Signed in"), and closes once the app's signed in with it. An account the app has already isn't
// taken up, and the window closes on what there is. Mozilla's account server is a stand-in.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.HOME = mkdtempSync(join(tmpdir(), "foxhole-gui-signin-")); // userHome()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (ok, ms = 5000) => {
  for (const end = Date.now() + ms; !ok() && Date.now() < end; ) await sleep(10);
  return ok();
};
const TOKEN_MS = 150; // how long Mozilla takes to make the VPN's token
let tokenAsked = 0; // when it was asked for one
globalThis.fetch = async (url) => {
  const { hostname, pathname } = new URL(url);
  if (hostname !== "api.accounts.firefox.com" || !pathname.endsWith("/oauth/token")) return new Response("not here", { status: 503 });
  tokenAsked ||= Date.now();
  await sleep(TOKEN_MS);
  return Response.json({ access_token: "at", expires_in: 86400 });
};
const { Controller } = await import("./controller.js");
const { PageSignIn } = await import("./dist/fxalogin.js");
(await import("./dist/guardian.js")).useDirect((url, init) => fetch(url, init)); // Mozilla, directly: the fetch() stood in for above
const c = new Controller({ copy: () => {}, updates: { state: () => ({}), on() {} } });

/** A sign-in window on `c`, as main.js has it: its page's session given to the app, and closed as each state allows. */
function signInWindow() {
  const w = { page: new PageSignIn((account) => ((w.given = Date.now()), c.signedIn(account))), given: 0, closed: 0, stages: [] };
  const each = () =>
    setTimeout(() => {
      const { stage } = c.state().auth;
      if (w.closed) return;
      if (w.stages.at(-1) !== stage) w.stages.push(stage);
      if (w.page.settled(stage)) (w.closed = Date.now()), c.off("change", each);
    }, 50); // (main.js sends each state on within 50 ms)
  c.on("change", each);
  return w;
}

// a first start: no account, so the sign-in waits to be told how (its wait looks each second)
c.retrySignIn();
assert.ok(await until(() => c.state().auth.stage === "choose"));
await sleep(120); // (well clear of the wait's look)
let w = signInWindow();
w.page.login({ uid: "u1", email: "me@example.com", sessionToken: "a".repeat(64), verified: true });
assert.ok(w.given, "confirmed as the password's in: given at once");
assert.ok(await until(() => w.closed), "the window closes");
assert.ok(tokenAsked - w.given < 250, `the VPN's token asked for at once, not a second on (${tokenAsked - w.given} ms)`);
assert.deepEqual(w.stages, ["checking", "ready"], "the app's sign-in, as the window saw it: not what it was at before");
assert.equal(c.state().auth.stage, "ready");
assert.ok(w.closed - w.given < TOKEN_MS + 400, `closed as soon as it's signed in with (${w.closed - w.given} ms)`);
assert.equal(c.state().notice.title, "Signed in");

// another account, added while signed in: the window stays through its sign-in, though the app was "ready" just before
tokenAsked = 0;
w = signInWindow();
w.page.login({ uid: "u2", email: "two@example.com", sessionToken: "b".repeat(64), verified: true });
assert.equal(c.state().auth.stage, "checking", "taken up at once");
assert.ok(!w.page.settled(c.state().auth.stage), "not closed on the account before");
assert.ok(await until(() => w.closed));
assert.deepEqual(w.stages, ["checking", "ready"]);
assert.ok(w.closed - w.given >= TOKEN_MS, "not before its token's there");
assert.equal(c.state().accounts.find((a) => a.current)?.email, "two@example.com", "and it's the one in use");

// an account the app has already (signed in to again): not taken up, an alert says so, and the window goes at once
tokenAsked = 0;
w = signInWindow();
w.page.login({ uid: "u2", email: "two@example.com", sessionToken: "c".repeat(64), verified: true });
assert.equal(c.state().notice.title, "Already signed in");
assert.ok(await until(() => w.closed, 1500), "closed on what there is");
assert.deepEqual(w.stages, ["ready"]);
assert.equal(tokenAsked, 0, "nothing new to sign in with");
console.log("ok - the sign-in window's session: signed in with at once on a first start (not a second on), the window closed once it is; another account's, through its own sign-in; one the app has, at once");
process.exit(0); // (the Controller's looks at the network go on)
