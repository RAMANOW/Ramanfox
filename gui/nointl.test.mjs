// The phone's Node (nodejs-mobile) is built without ICU: it has no Intl. The Controller's state comes all the same, in
// each sort and language, or the phone's screens never get one: on 2026-11-27 sortLocations' Intl.Collator threw in
// each state(), and the Android app stayed on its backdrop.
import assert from "node:assert";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// And its files load there at all: a regex that asks for Unicode's data (\p{L}, \p{P}…) isn't one in that Node, a
// syntax error as its file is read, so the file doesn't load, nor the core that imports it (markdown.ts had one as it
// was being written: the phone would have stayed on its backdrop). One made in a try, with something in its place
// (ui.ts MARK), is fine: `new RegExp(` is on its line.
const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const phones = [...readdirSync(here("./dist")).filter((f) => f.endsWith(".js")).map((f) => `./dist/${f}`), "./controller.js", "./updater.js", "./renderer/fa.js", "./renderer/ru.js", "../mobile/node/main.mjs"];
assert.ok(phones.includes("./dist/markdown.js") && phones.includes("./dist/news.js"), "the core's files are looked at");
for (const file of phones)
  readFileSync(here(file), "utf8").split("\n").forEach((line, i) => {
    const code = line.trim();
    if (/^(\/\/|\/?\*)/.test(code)) return; // a comment's words
    assert.ok(!/\\p\{/i.test(code) || code.includes("new RegExp("), `${file}:${i + 1} asks a regex for Unicode's data (\\p{…}): Android's Node can't load that`);
  });

process.env.HOME = mkdtempSync(join(tmpdir(), "foxhole-gui-nointl-")); // userHome()
delete globalThis.Intl;
const { Controller } = await import("./controller.js");
const c = new Controller({ copy: () => {}, updates: { state: () => ({}), on() {} } });
for (const lang of ["en", "fa", "ru"]) {
  await c.setLang(lang);
  for (const sort of ["free", "name", "speed"]) {
    await c.setSort(sort);
    const s = c.state();
    assert.ok(Array.isArray(s.countries), `${lang}, ${sort}: a state, its locations listed`);
  }
}
console.log("ok - no Intl (Android's Node): no file of the core asks a regex for Unicode's data, and the state comes, in each sort and language");
process.exit(0);
