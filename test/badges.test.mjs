// The cards' badges (badges.ts): each shown till its card's clicked 5 times or 2 weeks have gone by since it was first
// shown, whichever comes first, and nowhere 60 days after its round's day; a new round shows it again, on a device that
// showed the last one too; kept in ~/.config, in a throwaway HOME.
import assert from "node:assert";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "foxhole-badges-"));
process.env.HOME = home; // userHome(): the file goes here, not in ~/.config
const { BADGES, BADGE_CLICKS, BADGE_CUTOFF_DAYS, BADGE_DAYS, badgeClicked, cutoffOf, badges, badgesSeen, parseSeen, shownBadges, withClick, withSeen } = await import("../dist/badges.js");

const DAY = 86_400_000;
const T = Date.parse("2026-11-24T12:00:00Z");
const list = [
  { card: "shield", word: "new", round: "2026-11-24" },
  { card: "split", word: "updated", round: "2026-11-24" },
];

// not shown yet: shown
assert.deepEqual(shownBadges(list, {}, T), { shield: "new", split: "updated" });

// two weeks from when it's first shown, not from when the app first ran
let seen = withSeen(list, {}, ["shield"], T);
assert.deepEqual(seen, { "shield@2026-11-24": { at: T, clicks: 0 } });
assert.deepEqual(withSeen(list, seen, ["shield"], T + DAY), seen, "shown again: its first time kept");
assert.deepEqual(shownBadges(list, seen, T + BADGE_DAYS * DAY - 1), { shield: "new", split: "updated" });
assert.deepEqual(shownBadges(list, seen, T + BADGE_DAYS * DAY), { split: "updated" }, "two weeks on: gone");

// five clicks, sooner
for (let i = 1; i <= BADGE_CLICKS; i++) {
  seen = withClick(list, seen, "shield", T + i);
  assert.equal(seen["shield@2026-11-24"].clicks, i);
  assert.equal(seen["shield@2026-11-24"].at, T, "clicks keep the first time");
  assert.equal("shield" in shownBadges(list, seen, T + i), i < BADGE_CLICKS, `after ${i} clicks`);
}
assert.equal(withClick(list, seen, "shield", T + 9)["shield@2026-11-24"].clicks, BADGE_CLICKS, "no more counted");
assert.deepEqual(withClick(list, {}, "split", T), { "split@2026-11-24": { at: T, clicks: 1 } }, "clicked before it was said to be shown: shown then");
assert.equal(withClick(list, seen, "data", T), seen, "a card with no badge: nothing");

// a new round: shown again, its days and clicks from nothing, the old round kept (it doesn't come back)
const again = [{ card: "shield", word: "new", round: "2026-12-20" }, list[1]];
assert.deepEqual(shownBadges(again, seen, T + 30 * DAY), { shield: "new", split: "updated" });
const seenB = withSeen(again, seen, ["shield"], T + 30 * DAY);
assert.deepEqual(seenB["shield@2026-12-20"], { at: T + 30 * DAY, clicks: 0 });
assert.deepEqual(seenB["shield@2026-11-24"], seen["shield@2026-11-24"]);
assert.deepEqual(shownBadges(list, seenB, T + 30 * DAY), { split: "updated" }, "back to the old round: not again");

// 60 days after its round's day: gone everywhere, on a device that never showed it too (a new install a year later)
const cutoff = Date.parse("2026-11-24T00:00:00Z") + BADGE_CUTOFF_DAYS * DAY;
assert.equal(cutoffOf(list[0]), cutoff);
assert.deepEqual(shownBadges(list, {}, cutoff - 1), { shield: "new", split: "updated" });
assert.deepEqual(shownBadges(list, {}, cutoff), {});
assert.deepEqual(shownBadges(list, {}, T + 365 * DAY), {}, "a year later");
assert.deepEqual(shownBadges(again, seen, T + 365 * DAY), {}, "a new round's cutoff, from its own day");
assert.deepEqual(shownBadges(again, {}, cutoffOf(again[0]) - 1), { shield: "new" }, "a new round: past the old one's cutoff, before its own");
for (const round of ["a", "2026-11", "24-11-2026", "2026-11-24T00:00Z", "2026-13-40"]) assert.deepEqual(shownBadges([{ ...list[0], round }], {}, T), {}, `not a day: ${round}`);

// taken out of the list: gone at once
assert.deepEqual(shownBadges([list[1]], {}, T), { split: "updated" });

// a clock set back since it was first shown: shown, and its two weeks start again when it's shown
const future = { "shield@2026-11-24": { at: T + 100 * DAY, clicks: 2 } };
assert.equal(shownBadges(list, future, T).shield, "new");
assert.deepEqual(withSeen(list, future, ["shield"], T)["shield@2026-11-24"], { at: T, clicks: 0 });

// the file: only well-formed rounds
assert.deepEqual(parseSeen(null), {});
assert.deepEqual(parseSeen("not json"), {});
assert.deepEqual(parseSeen("[1]"), {});
assert.deepEqual(
  parseSeen(JSON.stringify({ "shield@2026-11-24": { at: T, clicks: 3, extra: 1 }, "split@2026-11-24": { at: "soon", clicks: 0 }, x: { at: T, clicks: -1 }, y: 5, [`${"z".repeat(100)}@a`]: { at: T, clicks: 0 } })),
  { "shield@2026-11-24": { at: T, clicks: 3 } },
);

// the real list: each card once, a round each, a word drawn (app.js BADGE_WORDS, Home.kt CardBadge)
assert.equal(new Set(BADGES.map((b) => b.card)).size, BADGES.length, "one badge per card");
for (const b of BADGES) assert.ok(["new", "updated"].includes(b.word) && Number.isFinite(cutoffOf(b)), `${b.card}: a word, and its round a day`);

// kept between runs, in ~/.config/foxhole-vpn/badges.json
const file = join(home, ".config", "foxhole-vpn", "badges.json");
const card = BADGES[0].card;
assert.ok(card in badges(T), "shown before anything's kept");
badgesSeen([card, 7, null], T);
badgesSeen("not a list", T);
const round = `${card}@${BADGES[0].round}`;
assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { [round]: { at: T, clicks: 0 } });
for (let i = 0; i < BADGE_CLICKS; i++) badgeClicked(card, T + DAY);
badgeClicked(42, T + DAY);
assert.ok(!(card in badges(T + DAY)), "five clicks: gone");
assert.deepEqual(JSON.parse(readFileSync(file, "utf8"))[round], { at: T, clicks: BADGE_CLICKS });

// a file from before, read as the app starts
writeFileSync(file, JSON.stringify({ [round]: { at: T, clicks: 1 } }));
const fresh = await import(`../dist/badges.js?again`);
assert.ok(card in fresh.badges(T + DAY));
assert.ok(!(card in fresh.badges(T + BADGE_DAYS * DAY)));

console.log("badges ok");
