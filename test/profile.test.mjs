// Which Firefox profile foxhole reads, with fake installs in a throwaway HOME. No Firefox needed.
import assert from "node:assert";
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, rmSync, chmodSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findAccount, startApart } from "../dist/profile.js";

const home = mkdtempSync(join(tmpdir(), "foxhole-profile-"));
process.env.HOME = home; // userHome() reads it on each call
const DEB = join(home, ".mozilla", "firefox");
const SNAP = join(home, "snap", "firefox", "common", ".mozilla", "firefox"); // Ubuntu's own Firefox

/** A profile in `root`, signed in as `email` (null: signed out), last used `ago` seconds back. */
function profile(root, email, ago) {
  mkdirSync(join(root, "p.default-release"), { recursive: true });
  writeFileSync(join(root, "profiles.ini"), "[Profile0]\nName=default\nIsRelative=1\nPath=p.default-release\nDefault=1\n");
  const data = email ? { accountData: { email, verified: true, sessionToken: "aa" } } : null;
  writeFileSync(join(root, "p.default-release", "signedInUser.json"), JSON.stringify(data));
  const prefs = join(root, "p.default-release", "prefs.js");
  writeFileSync(prefs, "");
  const t = Date.now() / 1000 - ago;
  utimesSync(prefs, t, t);
}

profile(SNAP, "snap@example.com", 10);
assert.equal(findAccount()?.email, "snap@example.com", "Ubuntu's snap Firefox is found");

profile(DEB, "old@example.com", 3600); // left over from before Firefox became a snap
assert.equal(findAccount()?.email, "snap@example.com", "the snap's live profile beats a stale ~/.mozilla");

profile(DEB, "deb@example.com", 1); // Mozilla's .deb, used now; the snap one is the stale one
assert.equal(findAccount()?.email, "deb@example.com", "a live ~/.mozilla beats a stale snap profile");

profile(DEB, null, 1); // signed out in the Firefox in use
assert.equal(findAccount()?.signedIn, false, "signed out where it counts, despite an older signed-in profile");

// Unreadable (macOS's privacy protection says EPERM; a chmod gives EACCES, the same path): no crash, and how to allow it
if (process.platform !== "win32" && process.getuid() !== 0) {
  profile(DEB, "deb@example.com", 1);
  chmodSync(join(DEB, "profiles.ini"), 0);
  const a = findAccount();
  assert.equal(a?.signedIn, false, "an unreadable profile isn't taken as signed in");
  assert.equal(a?.blocked?.code, "EACCES");
  assert.equal(a.blocked.path, join(DEB, "profiles.ini"));
  assert.match(a.blocked.message, process.platform === "darwin" ? /Full Disk Access/ : /chown/, "it says how to allow it");
  chmodSync(join(DEB, "profiles.ini"), 0o644);
  chmodSync(join(DEB, "p.default-release", "signedInUser.json"), 0); // the sign-in itself: not skipped as "signed out"
  assert.equal(findAccount()?.blocked?.path, join(DEB, "p.default-release", "signedInUser.json"));
  chmodSync(join(DEB, "p.default-release", "signedInUser.json"), 0o644);
  assert.equal(findAccount()?.blocked, undefined, "readable again: found as before");
}

// Firefox started apart from Foxhole: on Linux through systemd-run, in a scope of its own, and directly where that
// can't make one. Stand-ins for both on a PATH of its own, each writing down how it was called.
if (process.platform === "linux") {
  const bin = join(home, "bin");
  mkdirSync(bin);
  const said = join(home, "said");
  const script = (name, body) => (writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`), chmodSync(join(bin, name), 0o755));
  const called = async () => {
    for (let i = 0; i < 100 && !existsSync(said); i++) await new Promise((r) => setTimeout(r, 30));
    await new Promise((r) => setTimeout(r, 150)); // and whatever else is on its way
    const lines = readFileSync(said, "utf8").trim().split("\n");
    rmSync(said);
    return lines;
  };
  const path = process.env.PATH;
  process.env.PATH = `${bin}:/usr/bin:/bin`;
  script("firefox", `echo "firefox $*" >> ${said}`);

  // systemd-run makes the scope and becomes the program
  script("systemd-run", `echo "systemd-run $*" >> ${said}\nwhile [ "$1" != "--" ]; do shift; done; shift\nexec "$@"`);
  startApart("firefox", ["about:preferences#sync"], "firefox");
  let lines = await called();
  assert.match(lines[0], /^systemd-run --user --scope --collect --quiet --slice=app\.slice --unit=app-firefox-[0-9a-f]{8}\.scope -- firefox about:preferences#sync$/, "in a scope of its own, named as an app's");
  assert.deepEqual(lines.slice(1), ["firefox about:preferences#sync"], "started once, by systemd-run");

  // no user manager to ask: it ends with an error, having started nothing
  script("systemd-run", `echo "systemd-run failed" >> ${said}\nexit 1`);
  startApart("firefox", ["about:preferences#sync"], "firefox");
  lines = await called();
  assert.deepEqual(lines, ["systemd-run failed", "firefox about:preferences#sync"], "no scope made: started directly");

  // no systemd-run at all
  rmSync(join(bin, "systemd-run"));
  process.env.PATH = bin;
  startApart("firefox", ["about:preferences#sync"], "firefox");
  lines = await called();
  assert.deepEqual(lines, ["firefox about:preferences#sync"], "no systemd-run: started directly");
  process.env.PATH = path;
}

rmSync(home, { recursive: true, force: true });
console.log("ok - Firefox profile: snap, Flatpak and ~/.mozilla, the one in use first; an unreadable one says how to allow it; Firefox started in a scope of its own, or directly");
