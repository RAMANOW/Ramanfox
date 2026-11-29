#!/usr/bin/env node
// Builds and signs news/feed.json, Foxhole's news (src/news.ts): every post in news/ (a .json file each; news/README.md
// says what one holds), with the SHA-256 of each picture they show. Write or change a post, then run
//   npm run build && node sign-news.mjs
// It checks the posts (and says what's wrong with one, signing nothing), sets the feed's "issued" to now (a Foxhole takes
// only a feed issued after the one it has), signs it as sign-hot.mjs signs hot.json, with the same key
// (~/.foxhole-release/hot-ed25519.pem, or $FOXHOLE_HOT_KEY) but as the news (src/news.ts SIGNED_AS: a Foxhole doesn't
// take one for the other), and writes it: commit and push news/, the pictures too.
// jsDelivr can keep the old feed up to 12 hours: https://purge.jsdelivr.net/gh/Diercohen/foxhole-vpn@main/news/feed.json
// clears it.
//
//   node sign-news.mjs --check     only checks the posts and says how each reads (needs no key); with --drafts, those
//                                  in news/drafts/ too, which are otherwise left alone
//   FOXHOLE_NEWS="$PWD/news" npm start   (in gui/)   the app with this folder's signed feed in place of GitHub's, its
//                                  newest post coming up on each start: a look at a post before it's pushed
import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
if (!existsSync(here("./dist/news.js"))) throw new Error("the core isn't built: npm run build first");
const { LIMITS, PLATFORMS, SIGNED_AS, feedOf, viewOf } = await import("./dist/news.js");
const { httpsUrl, markdownBlocks } = await import("./dist/markdown.js");

const LANGS = ["en", "fa", "ru"];
const KEYS = ["id", "date", "title", "description", "submitText", "submitUrl", "closeText", "platforms", "expires", "popup"];
const isDay = (d) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(`${d}T00:00:00Z`));

/** A picture's kind and size in pixels, read from its first bytes: PNG, JPEG, GIF or WebP; null for anything else. */
export function pictureOf(b) {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a) return { type: "png", w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.length > 10 && /^GIF8[79]a$/.test(b.toString("latin1", 0, 6))) return { type: "gif", w: b.readUInt16LE(6), h: b.readUInt16LE(8) };
  if (b.length >= 30 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
    const kind = b.toString("latin1", 12, 16);
    if (kind === "VP8 ") return { type: "webp", w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (kind === "VP8L") return { type: "webp", w: 1 + (b[21] | ((b[22] & 0x3f) << 8)), h: 1 + ((b[22] >> 6) | (b[23] << 2) | ((b[24] & 0x0f) << 10)) };
    if (kind === "VP8X") return { type: "webp", w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
    return null;
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    // its parts in turn, to the one that begins the picture itself (a start of frame), which has its size
    for (let i = 2; i + 9 < b.length; ) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1];
      if (m === 0xff) i++; // padding
      else if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { type: "jpeg", w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      else i += 2 + (m === 0x01 || (m >= 0xd0 && m <= 0xd7) ? 0 : b.readUInt16BE(i + 2));
    }
  }
  return null;
}

/**
 * How a JPEG's EXIF data says to turn it, 2 to 8 (a camera's photo, held upright); 1: as it is, or it doesn't say.
 * A browser turns the picture so; Android's decoder doesn't, and its width and height here are the unturned ones.
 */
export function exifTurn(b) {
  if (!(b.length > 4 && b[0] === 0xff && b[1] === 0xd8)) return 1;
  for (let i = 2; i + 4 < b.length; ) {
    if (b[i] !== 0xff) return 1;
    const m = b[i + 1];
    if (m === 0xff) {
      i++; // padding
      continue;
    }
    if (m === 0xda || m === 0xd9) return 1; // the picture itself: its parts are over
    if (m === 0xe1 && b.toString("latin1", i + 4, i + 10) === "Exif\0\0") {
      const t = i + 10; // the TIFF part: which end its numbers begin with, then where its entries are
      const little = b.toString("latin1", t, t + 2) === "II";
      const u16 = (o) => (little ? b.readUInt16LE(o) : b.readUInt16BE(o));
      try {
        const entries = t + (little ? b.readUInt32LE(t + 4) : b.readUInt32BE(t + 4));
        for (let n = u16(entries), e = entries + 2; n > 0; n--, e += 12) if (u16(e) === 0x0112) return u16(e + 8) >= 2 && u16(e + 8) <= 8 ? u16(e + 8) : 1;
      } catch {
        /* cut short: it says nothing */
      }
      return 1;
    }
    i += 2 + (m === 0x01 || (m >= 0xd0 && m <= 0xd7) ? 0 : b.readUInt16BE(i + 2));
  }
  return 1;
}

/**
 * The feed's posts and pictures from folder `dir` (the repo's news/): each .json there but feed.json (`drafts`: those
 * in its drafts/ too), newest first, and the pictures their descriptions show. `problems`: what must be put right before
 * it's signed, each with its file; `notes`: what's worth a look.
 */
export function buildFeed(dir, { drafts = false } = {}) {
  dir = resolve(dir);
  const problems = [];
  const notes = [];
  const posts = [];
  const images = {};
  const from = new Map(); // an id's file: two posts can't have one
  const files = readdirSync(dir).filter((f) => f.endsWith(".json") && f !== "feed.json").map((f) => join(dir, f));
  if (drafts && existsSync(join(dir, "drafts"))) files.push(...readdirSync(join(dir, "drafts")).filter((f) => f.endsWith(".json")).map((f) => join(dir, "drafts", f)));
  for (const file of files) {
    const name = file.slice(dir.length + 1);
    const bad = (what) => problems.push(`${name}: ${what}`);
    const note = (what) => notes.push(`${name}: ${what}`);
    let raw;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch (e) {
      bad(`isn't JSON (${e.message})`);
      continue;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      bad("isn't a JSON object");
      continue;
    }
    for (const k of Object.keys(raw)) if (!KEYS.includes(k)) bad(`"${k}" isn't something a post has (${KEYS.join(", ")})`);

    /** A text as the feed has it, by language: written plain (everyone's, kept as the English), or for each language; a description may be its lines. */
    const texts = (k, max, lines = false) => {
      const v = raw[k];
      if (v === undefined) return null;
      const one = (x) => (typeof x === "string" ? x : lines && Array.isArray(x) && x.every((l) => typeof l === "string") ? x.join("\n") : null);
      const by = one(v) !== null ? { en: v } : v && typeof v === "object" && !Array.isArray(v) ? v : null;
      if (!by) return void bad(`"${k}" must be a text${lines ? ", its lines," : ""} or one for each language: { "en": …, "fa": …, "ru": … }`);
      const out = {};
      for (const [lang, x] of Object.entries(by)) {
        const text = one(x)?.trim();
        if (!LANGS.includes(lang)) bad(`"${k}" has "${lang}", which isn't a language Foxhole is in (${LANGS.join(", ")})`);
        else if (!text) bad(`"${k}" in ${lang} must be a text${lines ? ", or its lines" : ""}`);
        else if (text.length > max) bad(`"${k}" in ${lang} is ${text.length} characters: ${max} at most`);
        else out[lang] = text;
      }
      return Object.keys(out).length ? Object.fromEntries(LANGS.filter((l) => out[l]).map((l) => [l, out[l]])) : null;
    };
    const id = raw.id ?? basename(file, ".json");
    if (typeof id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(id)) bad(`its id "${id}" (the file's name, unless it has an "id") must be small letters, digits, . _ or -`);
    if (from.has(id)) bad(`${from.get(id)} has the id "${id}" too`);
    else from.set(id, name);
    if (!isDay(raw.date)) bad(`"date" must be its day, as "2026-11-28"`);
    const title = texts("title", LIMITS.title);
    // the description: in the file, or beside it as Markdown (name.md the English, name.fa.md, name.ru.md)
    const beside = {};
    for (const [lang, f] of LANGS.map((l) => [l, file.replace(/\.json$/, l === "en" ? ".md" : `.${l}.md`)])) if (existsSync(f)) beside[lang] = readFileSync(f, "utf8");
    if (raw.description !== undefined && Object.keys(beside).length) bad(`has a "description" and a .md file beside it: one or the other`);
    if (raw.description === undefined && Object.keys(beside).length) raw.description = beside;
    const description = texts("description", LIMITS.description, true);
    if (!title) bad(`needs a "title"`);
    if (!description) bad(`needs a "description" (or a ${basename(file, ".json")}.md beside it)`);
    if (title && description && LANGS.some((l) => !title[l] !== !description[l])) bad(`its title is in ${Object.keys(title).join(", ")} and its description in ${Object.keys(description).join(", ")}: both in the same languages`);
    const submitText = texts("submitText", LIMITS.button);
    const closeText = texts("closeText", LIMITS.button);
    if ((raw.submitText === undefined) !== (raw.submitUrl === undefined)) bad(`"submitText" and "submitUrl" go together: the button's words, and the address it opens`);
    if (raw.submitUrl !== undefined && (typeof raw.submitUrl !== "string" || !httpsUrl(raw.submitUrl))) bad(`"submitUrl" must be an https address`);
    for (const [k, t] of [["submitText", submitText], ["closeText", closeText]])
      for (const l of Object.keys(title ?? {})) if (t && !t[l] && !t.en) note(`"${k}" has no ${l}: that reader's button is in ${Object.keys(t)[0]}`);
    if (raw.platforms !== undefined && !(Array.isArray(raw.platforms) && raw.platforms.length && raw.platforms.every((p) => PLATFORMS.includes(p)))) bad(`"platforms" must be a list of ${PLATFORMS.join(", ")}`);
    if (raw.expires !== undefined && !isDay(raw.expires)) bad(`"expires" must be a day, as "2027-01-31"`);
    if (isDay(raw.expires) && Date.parse(`${raw.expires}T00:00:00Z`) <= Date.now()) note(`expired on ${raw.expires}: it's in the list, and comes up for no one`);
    if (raw.popup !== undefined && typeof raw.popup !== "boolean") bad(`"popup" must be true or false`);

    // what the description shows: each picture a file under news/media/, a kind Foxhole draws, not too big
    for (const [lang, md] of Object.entries(description ?? {})) {
      for (const b of markdownBlocks(md)) {
        if ((b.kind !== "img" && b.kind !== "video") || b.src === undefined) continue;
        if (!/^media\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.(png|jpe?g|gif|webp)$/.test(b.src)) {
          bad(`the picture "${b.src}" (${lang}) must be a file in news/media/, as media/name.png: a .png, .jpg, .gif or .webp, its name of letters, digits, . _ and -`);
          continue;
        }
        if (images[b.src]) continue;
        if (!existsSync(join(dir, b.src))) {
          bad(`the picture news/${b.src} (${lang}) isn't there`);
          continue;
        }
        const bytes = readFileSync(join(dir, b.src));
        const pic = pictureOf(bytes);
        const ext = b.src.split(".").pop().toLowerCase().replace("jpg", "jpeg");
        if (!pic) bad(`news/${b.src} isn't a PNG, JPEG, GIF or WebP picture`);
        else if (pic.type !== ext) bad(`news/${b.src} is a ${pic.type.toUpperCase()} picture: name it .${pic.type === "jpeg" ? "jpg" : pic.type}`);
        else if (bytes.length > LIMITS.picture) bad(`news/${b.src} is ${Math.ceil(bytes.length / 1000)} KB: ${LIMITS.picture / 1000} KB at most (every reader downloads it, many through the VPN's data)`);
        else if (pic.w > LIMITS.side || pic.h > LIMITS.side) bad(`news/${b.src} is ${pic.w}×${pic.h}: ${LIMITS.side} pixels a side at most`);
        else if (exifTurn(bytes) > 1) bad(`news/${b.src} is turned by its EXIF data (a camera's photo): the phone app would show it on its side. Save it turned for real (an editor's export does)`);
        else images[b.src] = { sha256: createHash("sha256").update(bytes).digest("hex"), type: pic.type, size: bytes.length, w: pic.w, h: pic.h };
      }
      // what reads as text though it may have been meant otherwise
      if (/<\/?[a-z][^>\n]*>/i.test(md.replace(/```[\s\S]*?```|`[^`\n]*`|<https:[^>\s]*>/g, ""))) note(`its description (${lang}) has HTML, which shows as the text it is: Markdown only`);
      for (const [, url] of md.matchAll(/\]\(\s*<?([^)\s>]+)/g)) if (!httpsUrl(url) && !/^media\//.test(url)) note(`"${url}" (${lang}) isn't a link in the apps: only https addresses are`);
    }
    const post = {
      id, date: raw.date, title, description,
      ...(submitText && raw.submitUrl && { submitText, submitUrl: raw.submitUrl }),
      ...(closeText && { closeText }),
      ...(raw.platforms && { platforms: raw.platforms }),
      ...(raw.expires && { expires: raw.expires }),
      ...(raw.popup === false && { popup: false }),
    };
    posts.push(post);
  }
  if (posts.length > LIMITS.posts) problems.push(`${posts.length} posts: ${LIMITS.posts} at most (take the oldest out)`);
  posts.sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(a.id).localeCompare(String(b.id)));
  // a picture no post shows, nor a draft: left behind
  const used = new Set(Object.keys(drafts ? images : buildFeed(dir, { drafts: true }).images));
  if (existsSync(join(dir, "media"))) for (const f of readdirSync(join(dir, "media"))) if (!used.has(`media/${f}`)) notes.push(`media/${f}: no post shows it`);
  const sorted = Object.fromEntries(Object.entries(images).sort(([a], [b]) => a.localeCompare(b)));
  // the apps take what the feed's checker lets through: a post that isn't all of what was written here would be read otherwise there
  if (!problems.length) {
    const taken = feedOf({ issued: new Date(0).toISOString(), posts, images: sorted });
    if (JSON.stringify(taken?.posts) !== JSON.stringify(posts) || JSON.stringify(taken?.images) !== JSON.stringify(sorted)) problems.push("the apps would read these posts otherwise than written here (src/news.ts feedOf and this script disagree)");
  }
  return { posts, images: sorted, problems, notes };
}

/** How a post reads in each of its languages: its title, what its description comes to, its buttons. */
function say(feed, post) {
  const lines = [`${post.id} · ${post.date}${post.platforms ? ` · for ${post.platforms.join(", ")}` : ""}${post.expires ? ` · comes up till ${post.expires}` : ""}${post.popup === false ? " · only in the list" : ""}`];
  for (const lang of Object.keys(post.description)) {
    const v = viewOf(feed, post, lang, true);
    const count = (kind) => v.blocks.filter((b) => b.kind === kind).length;
    const has = [count("img") && `${count("img")} picture${count("img") > 1 ? "s" : ""}`, count("video") && `${count("video")} video${count("video") > 1 ? "s" : ""}`].filter(Boolean).join(", ");
    lines.push(`  ${lang}  ${v.title}`, `      ${v.blocks.filter((b) => b.spans.length).length} paragraphs${has ? `, ${has}` : ""} · [${v.close ?? "Close"}]${v.submit ? ` [${v.submit} → ${v.url}]` : ""}`);
  }
  return lines.join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = here("./news");
  const check = process.argv.includes("--check");
  const { posts, images, problems, notes } = buildFeed(dir, { drafts: check && process.argv.includes("--drafts") });
  const data = { issued: new Date().toISOString(), posts, images };
  for (const p of posts) console.log(say(data, p));
  for (const n of notes) console.log(`note: ${n}`);
  if (problems.length) {
    for (const p of problems) console.error(`wrong: ${p}`);
    console.error("Nothing signed: put these right first.");
    process.exit(1);
  }
  if (check) {
    console.log(`${posts.length} post${posts.length === 1 ? "" : "s"}, ${Object.keys(images).length} picture${Object.keys(images).length === 1 ? "" : "s"}: all as they should be (nothing signed)`);
    process.exit(0);
  }
  const keyFile = process.env.FOXHOLE_HOT_KEY ?? `${homedir()}/.foxhole-release/hot-ed25519.pem`;
  if (!existsSync(keyFile)) {
    console.error(`The posts are as they should be, but the key that signs them isn't on this computer (${keyFile}; $FOXHOLE_HOT_KEY says where else it is). Nothing signed.`);
    process.exit(1);
  }
  const key = createPrivateKey(readFileSync(keyFile));
  const pub = createPublicKey(key).export({ type: "spki", format: "der" }).toString("base64");
  if (!readFileSync(here("./src/hot.ts"), "utf8").includes(pub)) throw new Error("this isn't the key src/hot.ts trusts");
  const sig = sign(null, Buffer.from(SIGNED_AS + JSON.stringify(data)), key).toString("base64");
  const text = JSON.stringify({ data, sig }, null, 2) + "\n";
  if (Buffer.byteLength(text) > LIMITS.feed) {
    console.error(`The feed would be ${Math.ceil(Buffer.byteLength(text) / 1000)} KB: ${LIMITS.feed / 1000} KB at most, or no Foxhole takes it. Take the oldest posts out. Nothing signed.`);
    process.exit(1);
  }
  writeFileSync(join(dir, "feed.json"), text);
  console.log(`signed news/feed.json, issued ${data.issued}: ${posts.length} post${posts.length === 1 ? "" : "s"}, ${Object.keys(images).length} picture${Object.keys(images).length === 1 ? "" : "s"}`);
}
