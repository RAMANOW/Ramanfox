// The badges on the main screen's cards (Shield's New, Split tunneling's Updated), in the desktop and phone apps. Each
// shows on a device till its card's been clicked BADGE_CLICKS times there, or BADGE_DAYS have gone by since the app
// there first showed it (badgesSeen), whichever comes first; then it's gone, by itself. And BADGE_CUTOFF_DAYS after its
// round's day, it's gone everywhere: a device that never showed it (a new install, a phone the app was put on again, a
// version from before it got a year later) doesn't show what was new or updated long ago.
//
// - To show one again, on every device (those that showed it before too), for its clicks and days again: give it a
//   new `round`, the day it's given (YYYY-MM-DD, UTC). One a device has shown before isn't shown there again.
// - To show a badge on another card: add it here, and draw it there (app.js renderBadges, Home.kt Cards).
// - To hide one before its time: take it out of BADGES.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { userHome } from "./profile.js";

/** The cards that can have a badge, and its word: New or Updated. */
export type BadgeCard = "shield" | "split" | "locations";
export type BadgeWord = "new" | "updated";
export interface Badge {
  card: BadgeCard;
  word: BadgeWord;
  round: string; // its day, YYYY-MM-DD: from it, its cutoff (one that isn't a day is never shown)
}

export const BADGES: readonly Badge[] = [
  { card: "shield", word: "new", round: "2026-11-20" },
  { card: "split", word: "updated", round: "2026-11-24" },
  // which locations work here, the quickest first, and "Fastest here": on the Location card, and a wide window's Locations
  { card: "locations", word: "updated", round: "2026-11-25" },
];

export const BADGE_DAYS = 14;
export const BADGE_CLICKS = 5;
export const BADGE_CUTOFF_DAYS = 60;
const DAY = 86_400_000;

/** When a round's badge is shown nowhere any more (ms since 1970): BADGE_CUTOFF_DAYS after its day; NaN for one that isn't a day. Pure. */
export const cutoffOf = (b: Badge): number => (/^\d{4}-\d{2}-\d{2}$/.test(b.round) ? Date.parse(`${b.round}T00:00:00Z`) + BADGE_CUTOFF_DAYS * DAY : NaN);

/** A badge's round on this device: when it was first shown (ms since 1970), and how often its card's been clicked since. */
export interface Shown {
  at: number;
  clicks: number;
}
/** Each round shown on this device, by "card@round". */
export type Seen = Record<string, Shown>;
export type Badges = Partial<Record<BadgeCard, BadgeWord>>;

const roundOf = (b: Badge) => `${b.card}@${b.round}`;

/** A badge's round as shown here, if it was: one first shown later than `now` (a clock set back since) starts again. Pure. */
const shownAt = (seen: Seen, b: Badge, now: number): Shown | undefined => {
  const s = seen[roundOf(b)];
  return s && s.at <= now ? s : undefined;
};

/**
 * The badges shown at `now`, by card: before their round's cutoff, those not shown here yet, or shown less than
 * BADGE_DAYS ago and clicked less than BADGE_CLICKS times. Pure.
 */
export function shownBadges(badges: readonly Badge[], seen: Seen, now: number): Badges {
  const out: Badges = {};
  for (const b of badges) {
    if (!(now < cutoffOf(b))) continue; // past it, or no day to go by
    const s = shownAt(seen, b, now);
    if (!s || (now - s.at < BADGE_DAYS * DAY && s.clicks < BADGE_CLICKS)) out[b.card] = b.word;
  }
  return out;
}

/** `seen` with `cards`' badges shown at `now`: those shown before keep their first time and clicks. Other rounds stay, so an old one never comes back. Pure. */
export function withSeen(badges: readonly Badge[], seen: Seen, cards: readonly string[], now: number): Seen {
  const out = { ...seen };
  for (const b of badges) if (cards.includes(b.card) && !shownAt(seen, b, now)) out[roundOf(b)] = { at: now, clicks: 0 };
  return out;
}

/** `seen` with `card` clicked at `now`, if it has a badge: shown then, if it wasn't before. Pure. */
export function withClick(badges: readonly Badge[], seen: Seen, card: string, now: number): Seen {
  const b = badges.find((x) => x.card === card);
  if (!b) return seen;
  const s = shownAt(seen, b, now) ?? { at: now, clicks: 0 };
  return { ...seen, [roundOf(b)]: { at: s.at, clicks: Math.min(s.clicks + 1, BADGE_CLICKS) } };
}

/** What a file holds of the rounds shown: each with its time and clicks, the rest dropped. Pure. */
export function parseSeen(text: string | null): Seen {
  try {
    const o: unknown = JSON.parse(text ?? "");
    if (!o || typeof o !== "object" || Array.isArray(o)) return {};
    const ok = (v: unknown): v is Shown => {
      const s = v as Partial<Shown> | null;
      return !!s && typeof s === "object" && Number.isFinite(s.at) && Number.isInteger(s.clicks) && (s.clicks as number) >= 0;
    };
    return Object.fromEntries(Object.entries(o).filter(([k, v]) => k.length <= 100 && ok(v)).map(([k, v]) => [k, { at: v.at, clicks: v.clicks }]));
  } catch {
    return {};
  }
}

const file = () => join(userHome(), ".config", "foxhole-vpn", "badges.json");
let seen: Seen | undefined;
const kept = (): Seen => {
  if (seen === undefined) {
    try {
      seen = parseSeen(readFileSync(file(), "utf8"));
    } catch {
      seen = {}; // none yet
    }
  }
  return seen;
};

/** `next` kept, here and in the file, if it's changed. One that can't be written is only kept for this run. */
function keep(next: Seen): void {
  if (JSON.stringify(next) === JSON.stringify(kept())) return;
  seen = next;
  try {
    mkdirSync(dirname(file()), { recursive: true, mode: 0o700 });
    writeFileSync(file(), JSON.stringify(next, null, 2) + "\n");
  } catch {
    /* kept for this run */
  }
}

/** The badges to show now, by card (Controller.state's `badges`). */
export const badges = (now = Date.now()): Badges => shownBadges(BADGES, kept(), now);

/** The app has shown these cards' badges (on screen, the main screen's): their days start, if they hadn't. */
export function badgesSeen(cards: unknown, now = Date.now()): void {
  keep(withSeen(BADGES, kept(), Array.isArray(cards) ? cards.filter((c): c is string => typeof c === "string") : [], now));
}

/** A card's been clicked: one click less for its badge, if it has one. */
export function badgeClicked(card: unknown, now = Date.now()): void {
  if (typeof card === "string") keep(withClick(BADGES, kept(), card, now));
}
