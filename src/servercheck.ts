// Which of Firefox VPN's servers answer on this network, looked at in the background, so the Locations say which are
// blocked here before one's picked. Where a network drops most of Fastly's addresses, a pick of a blocked one meant 12 s
// of waiting to be told so (proxy.ts checkVpn): in Iran one evening (2026-11-25) 27 of the 34 servers didn't answer, the
// same ones each time, while Firefox's own VPN worked, on one of the 7 that did. A look is a server's TLS handshake
// (proxy.ts knockServer): no pass, so Mozilla counts nothing, and a few KB each.
import type { Country, Server } from "./serverlist.js";
import { knockServer, reach } from "./proxy.js";
import { log } from "./log.js";
import { getServerMetric, recordServerMetric, serverQualityPercent, serverScoreOnOperator } from "./netprofile.js";

/**
 * A location as heard here (ServerCheck.of): "ok" (its quickest server's ms, when a look timed it), "blocked" (none of
 * its servers answered), "checking" (being looked at, not heard yet).
 */
export type Here = { s: "ok"; ms?: number } | { s: "blocked" } | { s: "checking" };

/**
 * What the Locations' head says (ServerCheck.summary): a look under way, `done` of its `total` servers heard so far; once
 * one's ended (`looked`), how many of the `of` locations answer (`ok`), and when it ended (`at`, ms since 1970: "3 min ago").
 */
export interface HereSummary {
  checking: boolean;
  done: number;
  total: number;
  looked: boolean;
  ok: number;
  of: number;
  at: number | null;
}

/**
 * The "Fastest here" location (the Locations' row under the relay's): whichever answers here quickest, picked as it
 * connects (ServerCheck.quickest), and picked again if that one's blocked here later (controller.js #serverTrouble).
 */
export const FASTEST_CODE = "FASTEST";

/** What a look at the server in use found, its connections failing (ServerCheck.trouble). */
export type Trouble = { kind: "fine" } | { kind: "server" } | { kind: "blocked"; to: Country | null };

/**
 * How the Locations are listed (Settings sort): "speed", the default, the quickest here first: those that answer by
 * their ms, then those not known yet, then the blocked, then any with no servers; "free", Firefox's own way, its free
 * locations first, then the paid, each by name; "name", all by name.
 */
export type LocSort = "free" | "name" | "speed";

// Persian's letters in its alphabet's order (Arabic's forms beside Persian's own: ك as ک, ي and ى as ی), for names
// compared without Intl: in Unicode's numbers پ چ ژ ک گ ی come after every Arabic letter, and ه before و
const FA_ORDER = "ءآأاإبپتثجچحخدذرزژسشصضطظعغفقكکگلمنوؤهةيیىئ";
const FA_SAME: Record<string, string> = { "ك": "ک", "ي": "ی", "ى": "ی", "أ": "ا", "إ": "ا", "ؤ": "و", "ة": "ه", "ئ": "ی" };
/** A name's key for comparing without Intl: Persian's letters by their place in its alphabet, the rest as they are, case aside. Pure. */
const plainKey = (s: string) =>
  [...s.toLowerCase()].map((ch) => {
    const i = FA_ORDER.indexOf(FA_SAME[ch] ?? ch);
    return i < 0 ? ch : String.fromCharCode(0x0600 + i); // all of them before Arabic's letters' own numbers
  }).join("");

/**
 * How names compare in `lang`'s alphabet: Intl's collator; where Node has no Intl (Android's: nodejs-mobile is built
 * without ICU), by plainKey, which has Persian's order and is near enough for Russian's and English's.
 */
function collator(lang: string): { compare: (a: string, b: string) => number } {
  if (typeof Intl === "undefined" || typeof Intl.Collator !== "function") {
    return { compare: (a, b) => ((a = plainKey(a)), (b = plainKey(b)), a < b ? -1 : a > b ? 1 : 0) };
  }
  try {
    return new Intl.Collator(lang);
  } catch {
    return new Intl.Collator(); // a language this Node has no rules for: Unicode's own order, near enough for any
  }
}

/**
 * `list` in `by`'s order (LocSort), by `name` (the name shown, in `lang`'s alphabet), `here` as a look heard it
 * (ServerCheck.of). Ties go Firefox's way. Pure.
 */
export function sortLocations<C extends Country>(list: C[], by: LocSort, here: (c: C) => Here | null, name: (c: C) => string, lang = "en"): C[] {
  const col = collator(lang);
  const tier = (c: C) => (!c.locked && c.available ? 0 : c.locked ? 2 : 1); // free, none to use, paid (tui.ts order)
  const speed = (c: C) => {
    if (!c.available) return 4;
    const h = here(c);
    return h?.s === "ok" ? (h.ms ?? 1e6) / 1e7 : h?.s === "blocked" ? 3 : 2; // answered: under 1, the quicker the less
  };
  const named = new Map(list.map((c) => [c, name(c)]));
  return [...list].sort(
    (a, b) => (by === "speed" ? speed(a) - speed(b) : 0) || (by === "name" ? 0 : tier(a) - tier(b)) || col.compare(named.get(a)!, named.get(b)!),
  );
}

/** A look older than this is done again as the list is looked at (the window shown, the Locations opened, a key pressed). */
export const STALE_MS = 10 * 60_000;
// Looks at once: a blocked server is a silence, waited out (proxy.ts KNOCK_MS), so 34 servers take two or three of those
const EACH = 16;
// A server's time heard again within this of the one it's shown with (or a tenth of it, for the far ones) stays as
// shown: the Fastest sort doesn't swap two rows over a few ms between looks, and the list says what it's sorted by.
const STEADY_MS = 25;

type Heard = { ok: boolean; ms?: number };
/** A server's key in the book: its name and port (one name could serve on two). */
const id = (s: Pick<Server, "hostname" | "port">) => `${s.hostname}:${s.port}`;
/** The time to show for a server heard in `ms`, as it was heard before (`was`): the old one, if this isn't far from it. Pure. */
const steady = (was: Heard | undefined, ms: number) =>
  was?.ok && was.ms !== undefined && Math.abs(ms - was.ms) < Math.max(STEADY_MS, was.ms / 10) ? was.ms : ms;

/** The servers' looks and what they heard, on this network (forget: another's). */
export class ServerCheck {
  #heard = new Map<string, Heard>(); // by the server's id
  #looking = new Set<string>();
  #round: Promise<void> | null = null;
  #gen = 0; // forget(): what a look under way hears is the old network's
  #at = 0; // when the last look ended; 0: none on this network
  #done = 0;
  #total = 0;
  #told = ""; // the last look's log line: one that heard the same isn't logged
  readonly #wake = new Set<() => void>(); // what waits for a look to hear a server answer (quickest)
  readonly #changed: () => void;
  readonly #knock: (s: Server) => Promise<number | null | undefined>;
  readonly #online: () => Promise<boolean>;
  readonly #useProfile: boolean;

  /**
   * `changed`: what of() and summary() say has changed. `knock`: the look at a server (knockServer). `online`: whether
   * the network reaches the world, when no server answered (a network that's down isn't every server blocked); it can't
   * be told in global mode, where the VPN in use says it does.
   */
  constructor(
    changed: () => void,
    knock?: (s: Server) => Promise<number | null | undefined>,
    online: () => Promise<boolean> = async () => ((r) => r === "online" || r === null)(await reach()),
  ) {
    this.#changed = changed;
    this.#useProfile = !knock; // real network looks learn & apply per-operator speed/stability profiles
    this.#knock = knock ?? ((s) => knockServer(s));
    this.#online = online;
  }

  /** Looks at `countries`' servers, each name once, if the last look is older than STALE_MS (`force`: anyway); one look at a time. */
  look(countries: Country[], force = false): Promise<void> {
    if (this.#round) return this.#round;
    if (!force && this.#at && Date.now() - this.#at < STALE_MS) return Promise.resolve();
    const usable = countries.flatMap((c) => c.servers.filter((s) => !s.quarantined).map((s) => [c.code, s] as const));
    const servers = [...new Map(usable.map(([, s]) => [id(s), s])).values()];
    if (!servers.length) return Promise.resolve();
    const round: Promise<void> = this.#run(servers, new Map(usable.map(([code, s]) => [id(s), code]))).finally(() => {
      if (this.#round === round) this.#round = null;
      this.#changed();
    });
    return (this.#round = round);
  }

  async #run(servers: Server[], codes: Map<string, string>): Promise<void> {
    const gen = this.#gen;
    // Probe servers with the best historical speed/stability on this operator first so "Fastest here" wakes up fast.
    const queue = this.#useProfile
      ? [...servers].sort((a, b) => (serverScoreOnOperator(id(a)) ?? 5000) - (serverScoreOnOperator(id(b)) ?? 5000))
      : [...servers];
    const silent: string[] = []; // not said till a server's answered, or the network's looked at: it may be down
    let answered = false;
    let cantTell = false;
    this.#done = 0;
    this.#total = servers.length;
    for (const s of servers) this.#looking.add(id(s));
    this.#changed();
    // what's heard, said: a server's no longer being looked at
    const said = (name: string, h: Heard | null) => {
      this.#looking.delete(name);
      if (h) this.#heard.set(name, h);
      else this.#heard.delete(name);
    };
    const one = async (s: Server) => {
      let ms = await this.#knock(s).catch(() => null);
      // one that answered before, silent now: looked at once more before it's said to be blocked (a few packets lost)
      if (ms === null && gen === this.#gen && this.#heard.get(id(s))?.ok) ms = await this.#knock(s).catch(() => null);
      if (gen !== this.#gen) return;
      if (ms === undefined) return void ((cantTell = true), this.#looking.delete(id(s)));
      this.#done++;
      if (ms === null) {
        silent.push(id(s)); // still "checking" meanwhile
        if (this.#useProfile) recordServerMetric(id(s), { ok: false });
      } else {
        answered = true;
        said(id(s), { ok: true, ms: steady(this.#heard.get(id(s)), ms) });
        if (this.#useProfile) recordServerMetric(id(s), { ok: true, ms });
      }
      if (answered) for (const name of silent.splice(0)) said(name, { ok: false });
      this.#changed();
      if (ms !== null) for (const wake of this.#wake) wake();
    };
    await Promise.all(
      Array.from({ length: Math.min(EACH, queue.length) }, async () => {
        for (let s; !cantTell && gen === this.#gen && (s = queue.shift()); ) await one(s);
      }),
    );
    if (gen !== this.#gen) return;
    for (const s of queue) this.#looking.delete(id(s));
    // can't tell now: as it was, and looked at again on the next ask
    if (cantTell) return void silent.forEach((name) => this.#looking.delete(name));
    if (silent.length) {
      const online = await this.#online();
      if (gen !== this.#gen) return;
      // the network's down: nothing's known of the servers, and they're looked at again on the next ask
      for (const name of silent) said(name, online ? { ok: false } : null);
      if (!online) return;
    }
    this.#at = Date.now();
    this.#log(codes);
  }

  /** A look that heard otherwise than the last one is logged: which locations answer, by code. */
  #log(codes: Map<string, string>): void {
    const of = new Set(codes.values());
    const ok = [...new Set([...this.#heard].filter(([name, h]) => h.ok && codes.has(name)).map(([name]) => codes.get(name)!))].sort();
    const line =
      ok.length === of.size ? `servers: all ${of.size} locations answer on this network`
      : !ok.length ? `servers: none of the ${of.size} locations answer on this network: it blocks them`
      : `servers: ${ok.length} of ${of.size} locations answer on this network (${ok.join(" ")}); it blocks the rest`;
    if (line !== this.#told) log((this.#told = line));
  }

  /** What a connect found of `server` (its check, proxy.ts checkVpn), or a look at the one in use (trouble): it answered (`ok`), or didn't. */
  heard(server: Pick<Server, "hostname" | "port">, ok: boolean): void {
    const was = this.#heard.get(id(server));
    this.#heard.set(id(server), ok ? { ok, ms: was?.ok ? was.ms : undefined } : { ok });
    if (this.#useProfile) recordServerMetric(id(server), { ok, ...(ok && was?.ms !== undefined ? { ms: was.ms } : {}) });
    this.#changed();
  }

  /** Records real measured download throughput (KB/s) for `server` on the current operator. */
  recordSpeed(server: Pick<Server, "hostname" | "port">, kbps: number): void {
    if (this.#useProfile && kbps > 0) recordServerMetric(id(server), { ok: true, kbps });
  }

  /** Whether `server` answers here; undefined: not known. */
  answers(server: Pick<Server, "hostname" | "port">): boolean | undefined {
    return this.#heard.get(id(server))?.ok;
  }

  /** Another network: what was heard was the last one's. */
  forget(): void {
    this.#gen++;
    this.#heard.clear();
    this.#looking.clear();
    this.#round = null;
    this.#at = 0;
    this.#told = "";
    this.#changed();
  }

  /** `c` as heard here: ok, blocked or checking; null when not known (not looked at yet, or it has no servers). */
  of(c: Country): Here | null {
    const usable = c.servers.filter((s) => !s.quarantined);
    let ms: number | undefined;
    let ok = false;
    let heard = 0;
    let looking = false;
    for (const s of usable) {
      const h = this.#heard.get(id(s));
      if (h) heard++;
      if (h?.ok) (ok = true), h.ms !== undefined && (ms = Math.min(ms ?? Infinity, h.ms));
      if (this.#looking.has(id(s))) looking = true;
    }
    if (ok) return ms === undefined ? { s: "ok" } : { s: "ok", ms };
    if (usable.length && heard === usable.length) return { s: "blocked" };
    return looking ? { s: "checking" } : null;
  }

  /** Smart server quality score (1-100, higher is better) for `c` on the active network, or null if unknown/blocked. */
  scoreOf(c: Country): number | null {
    let best: number | null = null;
    for (const s of c.servers) {
      if (s.quarantined) continue;
      const h = this.#heard.get(id(s));
      if (!h?.ok) continue;
      const q = serverQualityPercent(this.#useProfile ? getServerMetric(id(s)) : undefined, h.ms);
      if (q !== null && (best === null || q > best)) best = q;
    }
    return best;
  }

  /** The Locations' head (HereSummary); null before any look, and while none is under way. */
  summary(countries: Country[]): HereSummary | null {
    if (!this.#round && !this.#at) return null;
    const ok = countries.filter((c) => this.of(c)?.s === "ok").length;
    const of = countries.filter((c) => c.servers.some((s) => !s.quarantined)).length;
    return { checking: !!this.#round, done: this.#done, total: this.#total, looked: !!this.#at, ok, of, at: this.#at || null };
  }

  /** The quickest & most stable location that answers here, other than those in `but`: what a connect to a blocked one suggests. */
  best(countries: Country[], ...but: (Country | null | undefined)[]): Country | null {
    const not = new Set(but.map((c) => c?.code));
    let best: Country | null = null;
    let bestScore = Infinity;
    for (const c of countries) {
      const h = this.of(c);
      if (not.has(c.code) || h?.s !== "ok") continue;
      let score = h.ms ?? 1e9; // answered at a connect, not timed: after the timed ones
      if (this.#useProfile) {
        for (const s of c.servers) {
          if (s.quarantined || !this.#heard.get(id(s))?.ok) continue;
          const ps = serverScoreOnOperator(id(s));
          if (ps !== null) score = Math.min(score, ps);
        }
      }
      if (score < bestScore) (best = c), (bestScore = score);
    }
    return best;
  }

  /**
   * "Fastest here"'s pick (FASTEST_CODE), other than those in `but` (tried, and blocked): the quickest that answers as
   * last heard, if any did (and looked at again, if that's old); else the first a look hears, the one under way or one
   * now, it being the quickest of those looked at; null once the look's ended with none. `signal` stops the wait.
   */
  async quickest(countries: Country[], but: Country[] = [], signal?: AbortSignal): Promise<Country | null> {
    const known = this.best(countries, ...but);
    if (known) return void this.look(countries), known;
    const round = this.look(countries, true).catch(() => {}); // none heard: looked at now (or the look under way waited for)
    return new Promise<Country | null>((resolve, reject) => {
      const done = (c: Country | null) => {
        this.#wake.delete(hear);
        signal?.removeEventListener("abort", stop);
        resolve(c);
      };
      const hear = () => {
        const c = this.best(countries, ...but);
        if (c) done(c);
      };
      const stop = () => {
        this.#wake.delete(hear);
        reject(signal!.reason);
      };
      if (signal?.aborted) return stop();
      this.#wake.add(hear);
      signal?.addEventListener("abort", stop, { once: true });
      void round.then(() => this.#wake.has(hear) && done(this.best(countries, ...but)));
    });
  }

  /**
   * The VPN's connections fail through `server`, `country`'s, while the network's fine (proxy.ts onServerTrouble): it's
   * looked at once more, and if it's silent, every server (a look, now). "fine": it answers, and the trouble's elsewhere;
   * "server": another of `country`'s does; "blocked": none of its do, `to` the quickest location that does, if one does.
   * Null when that can't be told now (global mode's tun going up or down, or the network's gone meanwhile).
   */
  async trouble(countries: Country[], country: Country, server: Server): Promise<Trouble | null> {
    const ms = await this.#knock(server).catch(() => null);
    if (ms === undefined) return null;
    if (ms !== null) return this.heard(server, true), { kind: "fine" };
    this.heard(server, false);
    await this.look(countries, true);
    if (this.answers(server)) return { kind: "fine" }; // the look heard it after all: a moment's loss
    const now = this.of(country);
    if (!now || now.s === "checking") return null; // the look found the network down, or couldn't tell: nothing's known
    if (now.s === "ok") return { kind: "server" };
    return { kind: "blocked", to: this.best(countries, country) };
  }
}
