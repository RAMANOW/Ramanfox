// Foxhole for Android, for a phone or TV on this computer's network (the window's "Foxhole on your phone"): the latest
// release's APK, got the way updates come (ways.ts: through Firefox VPN while it's on; else directly, then through
// Firefox VPN opened for it, then the relay), so the phone, with no VPN yet where GitHub is blocked or crawls, needs
// no way there of its own. It's kept in the app's own folder (not Downloads: it isn't this computer's), the newest
// only, and share.ts's page gives it to the phone over the Wi-Fi.
import { closeSync, existsSync, mkdirSync, openSync, readSync, readdirSync, renameSync, rmSync, statSync, statfsSync } from "node:fs";
import { join } from "node:path";
import { download, throughWays, triedText } from "./dist/ways.js";
import { log } from "./dist/log.js";
import { newer, VERSION } from "./dist/update.js";
import { ASSET, RELEASES, latest } from "./updater.js";

const SEMVER = /^\d+\.\d+\.\d+$/;
const [PRE, POST] = ASSET.apk("\0").split("\0");
const NEED = 2e8; // free on the disk for it: the APK (77 MB in 1.3.3), with room to spare

/** The versions of the APKs whole in `dir` (not a .part), newest first. */
function whole(dir) {
  let names = [];
  try {
    names = readdirSync(dir);
  } catch {} // not made yet
  return names
    .map((n) => (n.startsWith(PRE) && n.endsWith(POST) ? n.slice(PRE.length, n.length - POST.length) : ""))
    .filter((v) => SEMVER.test(v))
    .sort((a, b) => (newer(a, b) ? -1 : newer(b, a) ? 1 : 0));
}

/** The file starts as a ZIP does, as an APK is one: not a page that came in its place (a Wi-Fi's sign-in page, an error). */
function isZip(file) {
  const fd = openSync(file, "r");
  try {
    const head = Buffer.alloc(4);
    return readSync(fd, head, 0, 4, 0) === 4 && head.equals(Buffer.from("PK\x03\x04", "latin1"));
  } finally {
    closeSync(fd);
  }
}

export class PhoneApk {
  #dir; // the app's own folder for it
  #ways; // () => the ways to GitHub, in the order they're tried (ways.ts updateWays)
  #changed;
  #version = null; // the version being got: the latest release's, once GitHub's said which
  #progress = null; // its download, in percent
  #via = null; // the way it's coming by: "direct", "vpn" or "relay"
  #error = null; // why the last try failed
  #getting = null; // the try under way: { done, stop } (an AbortController)

  constructor({ dir, ways, changed }) {
    this.#dir = dir;
    this.#ways = ways;
    this.#changed = changed;
  }

  /** The newest APK here, whole: { file, version, size }; null if there's none. */
  #here() {
    for (const version of whole(this.#dir)) {
      const file = join(this.#dir, ASSET.apk(version));
      try {
        return { file, version, size: statSync(file).size };
      } catch {} // gone meanwhile
    }
    return null;
  }

  /**
   * For the window and the phone's page: the APK to give (`file`), once it's the newest: while a try's under way, the
   * one here waits for GitHub to say which is the latest, and for that one to come if it's another. Else the one
   * coming: its `version` (null till GitHub's said), how far (`progress`), by which way (`via`). `error`: why the last
   * try failed (the one here, if any, is given then).
   */
  now() {
    const here = this.#here();
    const ready = !!here && !(this.#getting && here.version !== this.#version);
    return {
      file: ready ? here.file : null,
      version: ready ? here.version : this.#version,
      size: ready ? here.size : null,
      getting: !ready && !!this.#getting,
      progress: ready ? null : this.#progress,
      via: ready ? null : this.#via,
      error: this.#error,
    };
  }

  /**
   * Gets the latest release's APK, unless it's here already. Resolves true once it's here, false if the try failed
   * (`now().error` says why) or was stopped. A try under way is the one; after stop(), a new one waits for it to end.
   */
  get() {
    const was = this.#getting;
    if (was && !was.stop.signal.aborted) return was.done;
    const stop = new AbortController();
    const done = (was?.done ?? Promise.resolve())
      .then(() => this.#get(stop.signal))
      .catch((err) => {
        log(`phone app: ${err.message}`);
        this.#error = err.message;
        return false;
      })
      .finally(() => {
        if (this.#getting?.stop !== stop) return; // a newer try took over
        [this.#getting, this.#progress, this.#via] = [null, null, null];
        this.#changed();
      });
    this.#getting = { done, stop };
    return done;
  }

  /** Stops a download under way (the window's dialog closed): what came stays, for the next try to carry on from. */
  stop() {
    this.#getting?.stop.abort(new Error("stopped"));
  }

  async #get(signal) {
    [this.#version, this.#error] = [null, null];
    this.#changed();
    const ways = this.#ways();
    let v;
    try {
      // the latest release's (where /releases/latest redirects); this app's own if GitHub answers without one
      v = (await throughWays(ways, (way) => latest(way), signal)) ?? VERSION;
    } catch (err) {
      if (signal.aborted) return false;
      log(`phone app: ${err.message}`);
      if (this.#here()) return true; // GitHub out of reach: the one here will do
      this.#error = this.#why(err);
      return false;
    }
    if (signal.aborted) return false;
    this.#version = v;
    const here = this.#here();
    if (here && !newer(v, here.version)) return true; // the newest is here already
    const name = ASSET.apk(v);
    const file = join(this.#dir, name);
    try {
      mkdirSync(this.#dir, { recursive: true });
      for (const n of readdirSync(this.#dir)) if (n.endsWith(".part") && n !== `${name}.part`) rmSync(join(this.#dir, n), { force: true }); // another version's
      const { bavail, bsize } = statfsSync(this.#dir);
      if (bavail * bsize < NEED) throw new Error(`it needs ${NEED / 1e9} GB free on the disk`);
      this.#progress = 0;
      this.#changed();
      // into .part, carried on from there after a break (by any way, the next try too), then renamed: a file by its own name is whole
      await throughWays(ways, (way, last) => {
        this.#via = way.via;
        this.#changed();
        return download(`${RELEASES}/download/v${v}/${name}`, `${file}.part`, way, (p) => {
          if (p === this.#progress) return;
          this.#progress = p;
          this.#changed();
        }, { last, signal });
      }, signal);
      if (!isZip(`${file}.part`)) {
        rmSync(`${file}.part`, { force: true });
        throw new Error("the download isn't an Android app");
      }
      renameSync(`${file}.part`, file);
      log(`phone app: Foxhole ${v} for Android is here, for a phone`);
    } catch (err) {
      if (signal.aborted) return false; // what came stays, for the next try
      if (err.code === "ENOSPC") rmSync(`${file}.part`, { force: true }); // the space back, rather than part of it
      log(`phone app: ${err.message}`);
      this.#error = this.#why(err, file);
      return !!here; // the one here, older, is given meanwhile
    }
    // the older ones go: one being sent to a phone finishes first (Windows keeps it open: then it goes the next time)
    for (const old of whole(this.#dir))
      if (old !== v)
        try {
          rmSync(join(this.#dir, ASSET.apk(old)), { force: true });
        } catch {}
    return true;
  }

  /** A failure as the window says it, after "Foxhole for Android: " (as updater.js says an update's). */
  #why(err, file = null) {
    const some = !!file && existsSync(`${file}.part`) && statSync(`${file}.part`).size > 0;
    const tried = triedText(err.tried);
    return err.status === 404 ? "this release has no Android app yet"
      : err.code === "ENOSPC" ? "the disk is full"
      : !err.status && err.tried ? (some || !tried ? "the download broke off; try again and it carries on where it stopped" : `couldn't download it ${tried}`)
      : err.message;
  }
}
