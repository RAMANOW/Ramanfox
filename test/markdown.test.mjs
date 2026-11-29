// A post's Markdown (markdown.ts) as the blocks the screens draw: paragraphs, headings, lists in lists, code; bold,
// italic, struck out, code and links in a line; pictures and videos as blocks of their own; what isn't Markdown, or
// isn't an https link, left the text it is.
import assert from "node:assert";
import { httpsUrl, markdownBlocks, videoOf, videoPage } from "../dist/markdown.js";

const p = (spans, depth = 0) => ({ kind: "p", depth, spans });
const li = (mark, spans, depth = 1) => ({ kind: "li", depth, mark, spans });
const text = (md) => markdownBlocks(md).map((b) => b.spans.map((s) => s.text).join(""));

// paragraphs, headings, a line's end (a space; two spaces or a \ before it, a new line)
assert.deepEqual(markdownBlocks("# Hello **world** #\n\nOne\ntwo  \nthree\\\nfour\n\n\nNext."), [
  { kind: "h", depth: 0, spans: [{ text: "Hello " }, { text: "world", b: true }] },
  p([{ text: "One two\nthree\nfour" }]),
  p([{ text: "Next." }]),
]);
assert.deepEqual(markdownBlocks(""), []);
assert.deepEqual(markdownBlocks("  \n\n"), []);
assert.deepEqual(text("Windows\r\nline\r\n\r\nends"), ["Windows line", "ends"]);

// in a line
assert.deepEqual(markdownBlocks("A *first* and _second_, **bold** and __bold__, ~~gone~~, `co*de*` and ``a ` b``."), [
  p([{ text: "A " }, { text: "first", i: true }, { text: " and " }, { text: "second", i: true }, { text: ", " }, { text: "bold", b: true }, { text: " and " }, { text: "bold", b: true }, { text: ", " },
    { text: "gone", s: true }, { text: ", " }, { text: "co*de*", code: true }, { text: " and " }, { text: "a ` b", code: true }, { text: "." }]),
]);
assert.deepEqual(markdownBlocks("***both*** **a *b* c** *a **b** c*")[0].spans, [
  { text: "both", i: true, b: true }, { text: " " }, { text: "a ", b: true }, { text: "b", b: true, i: true }, { text: " c", b: true }, { text: " " },
  { text: "a ", i: true }, { text: "b", i: true, b: true }, { text: " c", i: true },
]);
// what only looks like it: a sum, a name with underscores, a mark with no partner, an escaped one
assert.deepEqual(text("2 * 3 * 4, snake_case_word, **open and ~5 GB, \\*not\\* and a_b_"), ["2 * 3 * 4, snake_case_word, **open and ~5 GB, *not* and a_b_"]);
// Persian reads the same
assert.deepEqual(markdownBlocks("این **متن** است، با [پیوند](https://t.me/FoxKnocks)."), [
  p([{ text: "این " }, { text: "متن", b: true }, { text: " است، با " }, { text: "پیوند", href: "https://t.me/FoxKnocks" }, { text: "." }]),
]);

// …with its own punctuation beside the marks, and Russian's
assert.deepEqual(markdownBlocks("**«متن»**، و _(این)_؟ **«Лиса»**, и _(это)_…")[0].spans, [
  { text: "«متن»", b: true }, { text: "، و " }, { text: "(این)", i: true }, { text: "؟ " }, { text: "«Лиса»", b: true }, { text: ", и " }, { text: "(это)", i: true }, { text: "…" },
]);
assert.deepEqual(text("نام_کاربری_من و имя_пользователя_тут"), ["نام_کاربری_من و имя_пользователя_тут"]);

// What's punctuation is listed in markdown.ts, not asked of Node: the phone's has no Unicode data, and a regex that
// asks for it (\p{P}) doesn't load there, the phone's core with it. An underscore beside one is a mark; beside a
// letter or a digit, the word's.
const marked = (c) => markdownBlocks(`x${c}_b_${c}x`)[0].spans.some((s) => s.i);
for (const c of "!\"#$%&'()*+,-./:;<=>?@[]^{|}~«»“”‘’„–—…·•→№™€₽©®°±×÷¿¡،؛؟٪٫٬۔﷼✓★「」。，！？") assert.ok(marked(c), `${c} is punctuation`);
for (const c of "aZ09éßªºµ¹²½яЁ٠١۱۲۳آیکگژـ文あ") assert.ok(!marked(c), `${c} is a letter or a digit`);
// By Unicode's own data, where this Node has it: nothing listed is a letter, a digit or a mark; and of what a post in
// English, Persian or Russian can have (Latin, Cyrillic, Arabic, general punctuation), the list is Unicode's exactly.
let unicode = null;
try {
  unicode = { marks: new RegExp("[\\p{P}\\p{S}]", "u"), words: new RegExp("[\\p{L}\\p{N}\\p{M}]", "u") };
} catch {
  /* a Node without it: the phone's */
}
for (let i = 0x21; unicode && i < 0x10000; i++) {
  const c = String.fromCharCode(i);
  if ((i >= 0xd800 && i < 0xe000) || /[\s\\_`]/.test(c)) continue; // half a character; a space, and what this test's own Markdown reads
  if (marked(c)) assert.ok(!unicode.words.test(c), `U+${i.toString(16)} is listed as punctuation, and is a letter, a digit or a mark`);
  if (i < 0x250 || (i >= 0x400 && i < 0x530) || (i >= 0x600 && i < 0x700) || (i >= 0x2000 && i < 0x2070)) assert.equal(marked(c), unicode.marks.test(c), `U+${i.toString(16)}`);
}

// CommonMark's rule of three: marks that could both open and close aren't a pair when their lengths add up to a multiple of 3
assert.deepEqual(markdownBlocks("**a*b*c** and *foo**bar**baz*")[0].spans, [
  { text: "a", b: true }, { text: "b", b: true, i: true }, { text: "c", b: true }, { text: " and " },
  { text: "foo", i: true }, { text: "bar", i: true, b: true }, { text: "baz", i: true },
]);
assert.deepEqual(markdownBlocks("*foo**bar*")[0].spans, [{ text: "foo**bar", i: true }]);
assert.deepEqual(markdownBlocks("***foo** bar*")[0].spans, [{ text: "foo", i: true, b: true }, { text: " bar", i: true }]);
assert.deepEqual(markdownBlocks("*foo**bar***")[0].spans, [{ text: "foo", i: true }, { text: "bar", i: true, b: true }]);
assert.deepEqual(markdownBlocks("foo***bar***baz")[0].spans, [{ text: "foo" }, { text: "bar", i: true, b: true }, { text: "baz" }]);

// links: https only, written out too, without the sentence's punctuation
assert.deepEqual(markdownBlocks("[A **b**](https://example.com/a_(1) \"title\") <https://example.com/x_y> see https://example.com/z. (https://example.com/q(1))")[0].spans, [
  { text: "A ", href: "https://example.com/a_(1)" }, { text: "b", href: "https://example.com/a_(1)", b: true }, { text: " " },
  { text: "https://example.com/x_y", href: "https://example.com/x_y" }, { text: " see " }, { text: "https://example.com/z", href: "https://example.com/z" }, { text: ". (" },
  { text: "https://example.com/q(1)", href: "https://example.com/q(1)" }, { text: ")" },
]);
// an https address is written as one: the screens that open it look for "https://" (a phone's, the terminal's)
for (const url of ["HTTPS://example.com/", "https:example.com", "https:/example.com", "Https://example.com", " https://example.com"]) assert.equal(httpsUrl(url), null, url);
assert.deepEqual(markdownBlocks("[x](HTTPS://example.com/)")[0].spans, [{ text: "x" }], "not a link: its words stay");
// a link's words go where the link goes, an address written out in them too (it isn't a link of its own, to somewhere else)
assert.deepEqual(markdownBlocks("[https://a.example/x](https://b.example/y), [see <https://a.example/z> **now**](https://b.example/y)")[0].spans, [
  { text: "https://a.example/x", href: "https://b.example/y" }, { text: ", " }, { text: "see https://a.example/z ", href: "https://b.example/y" }, { text: "now", href: "https://b.example/y", b: true },
]);
for (const md of ["[x](http://example.com)", "[x](javascript:alert(1))", "[x](//example.com)", "[x](tg://resolve?domain=a)", "[x](media/a.png)"])
  assert.deepEqual(markdownBlocks(md), [p([{ text: "x" }])], `${md}: not a link`);
assert.deepEqual(text("http://example.com and xhttps://example.com and [not a link] and <b>bold</b>"), ["http://example.com and xhttps://example.com and [not a link] and <b>bold</b>"]);
assert.equal(httpsUrl("https://example.com/a?b=c#d"), "https://example.com/a?b=c#d");
for (const u of ["http://example.com", "https://exa mple.com", "example.com", "", `https://example.com/${"a".repeat(2000)}`]) assert.equal(httpsUrl(u), null, u);

// lists: bullets and numbers, in one another, an item's own paragraphs and code, and the list's end
assert.deepEqual(markdownBlocks("- one\n- two\n  more\n  - in\n    1. deep\n  - back\n* three\n\n3. c\n4. d\n\nAfter"), [
  li("•", [{ text: "one" }]), li("•", [{ text: "two more" }]), li("•", [{ text: "in" }], 2), li("1.", [{ text: "deep" }], 3), li("•", [{ text: "back" }], 2), li("•", [{ text: "three" }]),
  li("3.", [{ text: "c" }]), li("4.", [{ text: "d" }]), p([{ text: "After" }]),
]);
assert.deepEqual(markdownBlocks("- item\n\n  its own\n\n  ```\n  code\n  ```\n\nout"), [
  li("•", [{ text: "item" }]), p([{ text: "its own" }], 1), { kind: "pre", depth: 1, spans: [{ text: "code" }] }, p([{ text: "out" }]),
]);
// numbered in Persian's digits, or Arabic's: a list all the same, numbered on in them
assert.deepEqual(markdownBlocks("\u06f1. \u0627\u0648\u0644\n\u06f2. \u062f\u0648\u0645\n   - in\n\n\u06f1\u06f0) ten"), [
  li("\u06f1.", [{ text: "\u0627\u0648\u0644" }]), li("\u06f2.", [{ text: "\u062f\u0648\u0645" }]), li("\u2022", [{ text: "in" }], 2), li("\u06f3.", [{ text: "ten" }]),
]);
assert.deepEqual(markdownBlocks("\u0669. nine\n\u0661\u0660. ten").map((b) => b.mark), ["\u0669.", "\u0661\u0660."]);
assert.deepEqual(text("1\u06f2. mixed digits aren't a number\n2026. a year, and what happened in it"), ["1\u06f2. mixed digits aren't a number", "a year, and what happened in it"]);
// code, a quote (read as its text), a rule (nothing to draw)
assert.deepEqual(markdownBlocks("```js\nconst a = `1`;\n  **b**\n```\n> quoted *text*\n\n---\n~~~\nx\n~~~"), [
  { kind: "pre", depth: 0, spans: [{ text: "const a = `1`;\n  **b**" }] }, p([{ text: "quoted " }, { text: "text", i: true }]), { kind: "pre", depth: 0, spans: [{ text: "x" }] },
]);

// code written in a line with three backticks isn't a fence that takes the rest of the post
assert.deepEqual(markdownBlocks("```inline``` at a line's start\n\nNext."), [p([{ text: "inline", code: true }, { text: " at a line's start" }]), p([{ text: "Next." }])]);
assert.deepEqual(markdownBlocks("```sh title\nrun\n```\nAfter"), [{ kind: "pre", depth: 0, spans: [{ text: "run" }] }, p([{ text: "After" }])]);

// pictures: a block each, the words around them their own; one that links somewhere
assert.deepEqual(markdownBlocks("![The **channel**](media/tg.png)\n\nBefore ![in](media/a.png \"t\") after\n\n[![b](media/b.png)](https://example.com/x)"), [
  { kind: "img", depth: 0, spans: [], src: "media/tg.png", alt: "The channel" },
  p([{ text: "Before" }]), { kind: "img", depth: 0, spans: [], src: "media/a.png", alt: "in" }, p([{ text: "after" }]),
  { kind: "img", depth: 0, spans: [], src: "media/b.png", alt: "b", href: "https://example.com/x" },
]);
assert.deepEqual(markdownBlocks("- ![](media/x.png) its caption"), [{ kind: "img", depth: 1, spans: [], src: "media/x.png" }, li("•", [{ text: "its caption" }])]);
assert.deepEqual(markdownBlocks("# A title ![x](media/x.png)"), [{ kind: "h", depth: 0, spans: [{ text: "A title" }] }], "a heading is words");

// videos: an address alone on its line, a picture that links to one (its poster), or written as a picture
const yt = { kind: "video", depth: 0, spans: [], site: "youtube", id: "aqz-KE-bpKQ", href: "https://www.youtube.com/watch?v=aqz-KE-bpKQ" };
const ap = { kind: "video", depth: 0, spans: [], site: "aparat", id: "jipxd7j", href: "https://www.aparat.com/v/jipxd7j" };
assert.deepEqual(markdownBlocks("https://youtu.be/aqz-KE-bpKQ\n\n<https://www.aparat.com/v/jipxd7j>\n\n[![Watch it](media/poster.jpg)](https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=9)\n\n![How](https://www.aparat.com/v/jipxd7j)"), [
  yt, ap, { ...yt, src: "media/poster.jpg", alt: "Watch it" }, { ...ap, alt: "How" },
]);
// right under a line of words too: the line it's alone on is its own
assert.deepEqual(markdownBlocks("Watch it:\nhttps://youtu.be/aqz-KE-bpKQ\nand then go on."), [p([{ text: "Watch it:" }]), yt, p([{ text: "and then go on." }])]);
assert.deepEqual(markdownBlocks("- Step one\n  <https://www.aparat.com/v/jipxd7j>\n- Step two"), [li("\u2022", [{ text: "Step one" }]), { ...ap, depth: 1 }, li("\u2022", [{ text: "Step two" }])]);
assert.deepEqual(text("See\nhttps://example.com/page\nfor more"), ["See https://example.com/page for more"], "another address is a link in its paragraph");
// in a sentence it's a link like any other
assert.deepEqual(markdownBlocks("Watch https://youtu.be/aqz-KE-bpKQ now"), [p([{ text: "Watch " }, { text: "https://youtu.be/aqz-KE-bpKQ", href: "https://youtu.be/aqz-KE-bpKQ" }, { text: " now" }])]);
for (const [url, v] of [
  ["https://youtu.be/aqz-KE-bpKQ", yt], ["https://www.youtube.com/watch?v=aqz-KE-bpKQ", yt], ["https://m.youtube.com/watch?t=1&v=aqz-KE-bpKQ", yt], ["https://www.youtube.com/shorts/aqz-KE-bpKQ", yt],
  ["https://www.youtube.com/embed/aqz-KE-bpKQ?rel=0", yt], ["https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ", yt], ["https://www.youtube.com/live/aqz-KE-bpKQ", yt],
  ["https://www.aparat.com/v/jipxd7j", ap], ["https://aparat.com/v/jipxd7j/its-title", ap], ["https://www.aparat.com/video/video/embed/videohash/jipxd7j/vt/frame", ap],
]) {
  assert.deepEqual(videoOf(url), { site: v.site, id: v.id }, url);
  assert.equal(videoPage(videoOf(url)), v.href);
}
for (const url of ["http://youtu.be/aqz-KE-bpKQ", "https://youtube.com.example.org/watch?v=aqz-KE-bpKQ", "https://www.youtube.com/watch?v=short", "https://www.youtube.com/@channel", "https://www.aparat.com/somebody", "https://vimeo.com/1", "not an address"])
  assert.equal(videoOf(url), null, url);
// brackets left open, and code marks of every length: read in a moment all the same (a post's 6000 characters at most)
const began = Date.now();
markdownBlocks("[".repeat(1200) + Array.from({ length: 96 }, (_, i) => "`".repeat(i + 1) + "x").join(" ").slice(0, 4800));
assert.ok(Date.now() - began < 1000, `${Date.now() - began} ms`);
console.log("ok - a post's Markdown: paragraphs, lists, code, emphasis, https links, pictures and videos as blocks");
