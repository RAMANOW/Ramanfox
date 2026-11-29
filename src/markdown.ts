// Markdown, as much of it as a post of Foxhole's news needs (news.ts), read into the blocks the screens draw (update.ts
// Block): headings, paragraphs, lists (in lists too), code, pictures and videos; in a line, bold, italic, struck out,
// code and links. What it doesn't know stays the text it is: HTML, tables, footnotes. Only an https link is a link.
// A video is a YouTube or Aparat address on a line of its own, or a picture that links to one (its poster), as a
// README has one. Nothing here fetches or opens anything.
import type { Block, Span } from "./update.js";

/** A video on a site whose player the window may show: which, and the video's id there. */
export interface Video {
  site: "youtube" | "aparat";
  id: string;
}

/** The video `url` is, if it's a YouTube or Aparat video's page, short link or player; else null. Pure. */
export function videoOf(url: string): Video | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, "");
  const part = u.pathname.split("/").filter(Boolean);
  const youtube = (id: string | null | undefined): Video | null => (id && /^[\w-]{11}$/.test(id) ? { site: "youtube", id } : null);
  const aparat = (id: string | undefined): Video | null => (id && /^[A-Za-z0-9]{3,20}$/.test(id) ? { site: "aparat", id } : null);
  if (host === "youtu.be") return youtube(part[0]);
  if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (part[0] === "watch") return youtube(u.searchParams.get("v"));
    return ["embed", "shorts", "live", "v"].includes(part[0]) ? youtube(part[1]) : null;
  }
  if (host === "aparat.com") {
    if (part[0] === "v") return aparat(part[1]);
    const at = part.indexOf("videohash"); // its player's address: /video/video/embed/videohash/<id>/vt/frame
    return at >= 0 ? aparat(part[at + 1]) : null;
  }
  return null;
}

/** A video's page: what a browser, or the site's own app, opens. Pure. */
export const videoPage = (v: Video): string => (v.site === "youtube" ? `https://www.youtube.com/watch?v=${v.id}` : `https://www.aparat.com/v/${v.id}`);

/**
 * `url` if it's an https address a link may go to, else null: written as one too ("https://", in small letters), which
 * is what every screen that opens it looks for, so none opens what another wouldn't. Pure.
 */
export function httpsUrl(url: string): string | null {
  try {
    return url.length <= 2000 && url.startsWith("https://") && new URL(url).protocol === "https:" && !/\s/.test(url) ? url : null;
  } catch {
    return null;
  }
}

// A line's parts, on the way to spans: text, code, a link's or an emphasis's own parts, a picture, and a run of * _ or ~
// that may open or close an emphasis (CommonMark's delimiter runs)
type Run = { t: "run"; ch: string; n: number; was: number; open: boolean; close: boolean }; // n: how many are left of the `was` written
type Tok =
  | { t: "text"; text: string }
  | { t: "code"; text: string }
  | { t: "link"; href: string | null; kids: Tok[] }
  | { t: "set"; how: "b" | "i" | "s"; kids: Tok[] }
  | { t: "img"; src: string; alt: string }
  | Run;
/** What a line comes to: its runs of text, and the pictures among them (`href`: the link one is in). */
type Piece = Span | { img: string; alt: string; href?: string };

const SPACE = /\s/;
// Punctuation and symbols (what CommonMark's rules for * and _ go by: Unicode's P and S), as far as a post in English,
// Persian or Russian meets them, listed here: the phone's Node (nodejs-mobile) has no Unicode data, so a regex that
// asks it for them isn't a regex there, and the file it's in, the phone's whole core with it, doesn't load. Listed,
// a post also reads the same on every device.
const PUNCT =
  /[!-/:-@[-`{-~¡-©«¬®-±´¶-¸»¿×÷;·҂؆-؏؛؝-؟٪-٭۔۞۩۽۾‐-‧‰-⁞₠-⃀№™←-⏿─-❵➔-⯿⸀-⸮⸰-⹏、-〃〈-〠〰・﴾﴿﷼﷽！-／：-＠［-｀｛-･]/;
const runOf = (src: string, i: number): number => {
  let n = 1;
  while (src[i + n] === src[i]) n++;
  return n;
};
/** Where the `n` backticks that close a code span begin, from `from`; -1 if none do. */
function ticks(src: string, from: number, n: number): number {
  for (let j = from; j < src.length; j++) {
    if (src[j] !== "`") continue;
    const m = runOf(src, j);
    if (m === n) return j;
    j += m - 1;
  }
  return -1;
}

/**
 * A link's text and address at `src[i]`, its "[": `[text](address "title")`, the text's own brackets in pairs; null if
 * it isn't one. `closes`: where each run of backticks met so far is closed (-1: nowhere), looked for once in a line
 * however many brackets are tried before it.
 */
function linkAt(src: string, i: number, closes: Map<number, number>): { text: string; url: string; end: number } | null {
  let depth = 0;
  let j = i;
  const stop = Math.min(src.length, i + 1000); // a link's words are a line or two: brackets left open don't each read on to the end
  for (; j < stop; j++) {
    const c = src[j];
    if (c === "\\") j++;
    else if (c === "`") {
      const n = runOf(src, j);
      let end = closes.get(j);
      if (end === undefined) closes.set(j, (end = ticks(src, j + n, n)));
      j = (end < 0 ? j : end) + n - 1;
    } else if (c === "[") depth++;
    else if (c === "]" && --depth === 0) break;
  }
  if (j >= stop || src[j + 1] !== "(") return null;
  let k = j + 2;
  while (SPACE.test(src[k] ?? "")) k++;
  let url: string;
  if (src[k] === "<") {
    const end = src.indexOf(">", k);
    if (end < 0) return null;
    url = src.slice(k + 1, end);
    k = end + 1;
  } else {
    const from = k;
    for (let open = 0; k < src.length; k++) {
      const c = src[k];
      if (c === "\\") k++;
      else if (SPACE.test(c)) break;
      else if (c === "(") open++;
      else if (c === ")" && open-- === 0) break;
    }
    url = src.slice(from, k).replace(/\\(.)/g, "$1");
  }
  const rest = /^\s*(?:"[^"]*"|'[^']*'|\([^)]*\))?\s*\)/.exec(src.slice(k));
  return rest ? { text: src.slice(i + 1, j), url, end: k + rest[0].length } : null;
}

/** An address written out in a line, without the punctuation that ends its sentence (a bracket that closes one of its own stays). */
function bareUrl(url: string): string {
  const count = (c: string) => url.split(c).length - 1;
  for (;;) {
    const last = url.at(-1) ?? "";
    if (/[.,;:!?'"»*_~\]،؛؟]/.test(last) || (last === ")" && count(")") > count("("))) url = url.slice(0, -1);
    else return url;
  }
}

function tokens(src: string): Tok[] {
  const out: Tok[] = [];
  let text = "";
  const put = () => {
    if (text) out.push({ t: "text", text });
    text = "";
  };
  let link: ReturnType<typeof linkAt>;
  const closes = new Map<number, number>();
  for (let i = 0; i < src.length; ) {
    const c = src[i];
    if (c === "\\" && /[!-/:-@[-`{-~]/.test(src[i + 1] ?? "")) {
      text += src[i + 1];
      i += 2;
    } else if (c === "`") {
      const n = runOf(src, i);
      const end = ticks(src, i + n, n);
      if (end < 0) text += src.slice(i, i + n);
      else {
        put();
        let code = src.slice(i + n, end).replace(/\n/g, " ");
        if (code.startsWith(" ") && code.endsWith(" ") && code.trim()) code = code.slice(1, -1);
        out.push({ t: "code", text: code });
      }
      i = (end < 0 ? i : end) + n;
    } else if ((c === "!" && src[i + 1] === "[" && (link = linkAt(src, i + 1, closes))) || (c === "[" && (link = linkAt(src, i, closes)))) {
      put();
      if (c === "!") out.push({ t: "img", src: link.url, alt: plain(link.text) });
      else out.push({ t: "link", href: httpsUrl(link.url), kids: emphasized(tokens(link.text)) });
      i = link.end;
    } else if (c === "<" && /^<https:\/\/[^\s<>]+>/.test(src.slice(i, i + 2010))) {
      const url = src.slice(i + 1, src.indexOf(">", i));
      put();
      out.push({ t: "link", href: httpsUrl(url), kids: [{ t: "text", text: url }] });
      i += url.length + 2;
    } else if (c === "h" && src.startsWith("https://", i) && !/[\w/]/.test(src[i - 1] ?? " ") && httpsUrl(bareUrl(/^[^\s<>]+/.exec(src.slice(i, i + 2010))![0]))) {
      const url = bareUrl(/^[^\s<>]+/.exec(src.slice(i, i + 2010))![0]);
      put();
      out.push({ t: "link", href: url, kids: [{ t: "text", text: url }] });
      i += url.length;
    } else if (c === "*" || c === "_" || c === "~") {
      const n = runOf(src, i);
      const before = src[i - 1] ?? " ";
      const after = src[i + n] ?? " ";
      const left = !SPACE.test(after) && (!PUNCT.test(after) || SPACE.test(before) || PUNCT.test(before));
      const right = !SPACE.test(before) && (!PUNCT.test(before) || SPACE.test(after) || PUNCT.test(after));
      put();
      // an underscore inside a word (snake_case) is the word's
      out.push({ t: "run", ch: c, n, was: n, open: c === "_" ? left && (!right || PUNCT.test(before)) : left, close: c === "_" ? right && (!left || PUNCT.test(after)) : right });
      i += n;
    } else {
      text += c;
      i++;
    }
  }
  put();
  return out;
}

/**
 * The runs paired off, as CommonMark pairs them: each that can close takes the nearest before it that can open; two of
 * each are bold (two ~ struck out), one italic. Its rule of three too: where one of the two could both open and close,
 * they aren't a pair if their lengths as written add up to a multiple of 3 (unless each is one), which is what reads
 * **a*b*c** as bold with an italic in it.
 */
function emphasized(toks: Tok[]): Tok[] {
  for (let c = 0; c < toks.length; c++) {
    const closer = toks[c];
    if (closer.t !== "run" || !closer.close) continue;
    const need = closer.ch === "~" ? 2 : 1;
    if (closer.n < need) continue;
    let o = c - 1;
    for (; o >= 0; o--) {
      const x = toks[o];
      if (x.t !== "run" || x.ch !== closer.ch || !x.open || x.n < need) continue;
      const three = closer.ch !== "~" && (x.close || closer.open) && (x.was + closer.was) % 3 === 0 && !(x.was % 3 === 0 && closer.was % 3 === 0);
      if (!three) break;
    }
    if (o < 0) continue;
    const opener = toks[o] as Run;
    const use = closer.ch === "~" || (opener.n >= 2 && closer.n >= 2) ? 2 : 1;
    const kids = toks.splice(o + 1, c - o - 1);
    toks.splice(o + 1, 0, { t: "set", how: closer.ch === "~" ? "s" : use === 2 ? "b" : "i", kids });
    opener.n -= use;
    closer.n -= use;
    c = o + 1; // the closer is the one after it: looked at again while some of it is left, as it may close another
    if (!closer.n) toks.splice(o + 2, 1);
    if (!opener.n) toks.splice(o, 1), c--;
  }
  return toks;
}

function flat(toks: Tok[], style: Omit<Span, "text">, out: Piece[]): void {
  const same = (a: Piece | undefined): a is Span => !!a && !("img" in a) && JSON.stringify({ ...a, text: "" }) === JSON.stringify({ text: "", ...style });
  for (const x of toks) {
    if (x.t === "text" || x.t === "run") {
      const text = x.t === "run" ? x.ch.repeat(x.n) : x.text; // a run left over is the text it was
      const last = out.at(-1);
      if (same(last)) last.text += text;
      else if (text) out.push({ text, ...style });
    } else if (x.t === "code") out.push({ text: x.text, ...style, code: true });
    else if (x.t === "link") flat(x.kids, x.href && !style.href ? { ...style, href: x.href } : style, out); // inside a link, an address written out is its words: they go where the link goes
    else if (x.t === "set") flat(x.kids, { ...style, [x.how]: true }, out);
    else out.push({ img: x.src, alt: x.alt, ...(style.href && { href: style.href }) });
  }
}

const pieces = (text: string): Piece[] => {
  const out: Piece[] = [];
  flat(emphasized(tokens(text)), {}, out);
  return out;
};
/** A line's words alone, as for a picture's `alt`. */
const plain = (text: string): string => pieces(text).map((p) => ("img" in p ? p.alt : p.text)).join("").replace(/\s+/g, " ").trim();

// A list's item: a bullet, or a number (in Latin's digits, Persian's or Arabic's: a post in Persian is numbered ۱. ۲. ۳.) and its . or )
const ITEM = /^([-*+]|(?:[0-9]{1,9}|[\u06f0-\u06f9]{1,9}|[\u0660-\u0669]{1,9})[.)])(?: +|$)(.*)$/;
const ZEROS = [0x06f0, 0x0660]; // Persian's zero, Arabic's (else Latin's)

/** `md` as blocks. A picture's `src` is as written (news.ts knows which there are); a video's `src`, its poster's. Pure. */
export function markdownBlocks(md: string): Block[] {
  const out: Block[] = [];
  const lists: { indent: number; content: number; ol: boolean; zero: number; n: number }[] = [];
  let cur: { kind: "p" | "li"; depth: number; mark?: string; lines: string[] } | null = null; // the paragraph or item being read
  let blank = false; // an empty line came since

  /** A paragraph's, item's or heading's text as blocks: its words, and each picture or video in it a block of its own. */
  const add = (kind: "h" | "p" | "li", depth: number, text: string, mark?: string): void => {
    const alone = /^<?(https:\/\/[^\s<>]+)>?$/.exec(text.trim());
    const only = alone && kind !== "h" ? videoOf(alone[1]) : null;
    if (only) return void out.push({ kind: "video", depth, spans: [], site: only.site, id: only.id, href: videoPage(only) });
    const made: Block[] = [];
    let words: Block | null = null;
    for (const p of pieces(text)) {
      if (!("img" in p)) {
        if (!words && !p.text.trim()) continue;
        if (!words) made.push((words = { kind: made.some((b) => b.spans.length) ? "p" : kind, depth, ...(mark && !made.some((b) => b.spans.length) && { mark }), spans: [] }));
        words.spans.push(p);
        continue;
      }
      words = null;
      if (kind === "h") continue; // a heading is words
      const own = videoOf(p.img); // written as a picture
      const v = own ?? (p.href ? videoOf(p.href) : null);
      if (v) made.push({ kind: "video", depth, spans: [], site: v.site, id: v.id, href: videoPage(v), ...(!own && { src: p.img }), ...(p.alt && { alt: p.alt }) });
      else made.push({ kind: "img", depth, spans: [], src: p.img, ...(p.alt && { alt: p.alt }), ...(p.href && { href: p.href }) });
    }
    for (const b of made) {
      if (b.spans.length) {
        b.spans[0].text = b.spans[0].text.trimStart();
        b.spans[b.spans.length - 1].text = b.spans[b.spans.length - 1].text.trimEnd();
        b.spans = b.spans.filter((s) => s.text);
      }
      if (b.spans.length || b.kind === "img" || b.kind === "video") out.push(b);
    }
  };
  const flush = (): void => {
    if (!cur) return;
    // a line's end is a space; two spaces or a \ before it, a new line
    const text = cur.lines.map((l, i) => (i === cur!.lines.length - 1 ? l.trimEnd() : /( {2,}|\\)$/.test(l) ? l.replace(/( +|\\)$/, "") + "\n" : l.trimEnd() + " ")).join("");
    add(cur.kind, cur.depth, text, cur.mark);
    cur = null;
  };

  const lines = md.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const indent = /^ */.exec(lines[i])![0].length;
    const text = lines[i].slice(indent).replace(/^(> ?)+/, ""); // a quote reads as its text
    if (!text.trim()) {
      flush();
      blank = true;
      continue;
    }
    const fence = /^(`{3,})[^`]*$|^(~{3,})/.exec(text); // (code in a line, written with three: not a fence)
    if (fence) {
      flush();
      while (lists.length && indent < lists[lists.length - 1].content) lists.pop();
      const code: string[] = [];
      const marks = fence[1] ?? fence[2];
      for (i++; i < lines.length && !new RegExp(`^ *${marks[0]}{${marks.length},} *$`).test(lines[i]); i++) code.push(lines[i].slice(Math.min(indent, /^ */.exec(lines[i])![0].length)));
      out.push({ kind: "pre", depth: lists.length, spans: [{ text: code.join("\n") }] });
      blank = false;
      continue;
    }
    if (/^([-*_])( *\1){2,} *$/.test(text)) {
      flush(); // a rule: nothing to draw, but what's before it ends
      blank = true;
      continue;
    }
    const head = /^#{1,6}(?: +|$)(.*?)(?: +#+)? *$/.exec(text);
    if (head) {
      flush();
      lists.length = 0;
      add("h", 0, head[1]);
      blank = false;
      continue;
    }
    const item = ITEM.exec(text);
    if (item) {
      flush();
      while (lists.length && indent < lists[lists.length - 1].indent) lists.pop();
      const ol = item[1].length > 1;
      const zero = ZEROS.find((z) => item[1].charCodeAt(0) >= z && item[1].charCodeAt(0) < z + 10) ?? 48; // the digits it's numbered in
      const list = () => ({ indent, content: indent + item[1].length + 1, ol, zero, n: ol ? Number([...item[1].slice(0, -1)].map((d) => d.charCodeAt(0) - zero).join("")) : 0 });
      let top = lists[lists.length - 1];
      if (!top || indent >= top.content) lists.push((top = list()));
      else if (top.ol !== ol) lists[lists.length - 1] = top = list(); // another list begins where one ended
      cur = { kind: "li", depth: lists.length, mark: ol ? `${[...String(top.n++)].map((d) => String.fromCharCode(top!.zero + Number(d))).join("")}.` : "•", lines: [item[2]] };
      blank = false;
      continue;
    }
    // (e) a video's address on a line of its own is the video, right under a line of words too
    const video = /^<?(https:\/\/[^\s<>]+)>?$/.exec(text.trim());
    const alone = !!video && !!videoOf(video[1]);
    if (cur && !blank && !alone) {
      cur.lines.push(text); // the paragraph or item goes on
      continue;
    }
    // after an empty line: under an item's text it's the item's next paragraph; further out, that list is over
    while (lists.length && indent < lists[lists.length - 1].content) lists.pop();
    flush();
    cur = { kind: "p", depth: lists.length, lines: [text] };
    blank = false;
    if (alone) flush(); // and the words after it are a paragraph of their own
  }
  flush();
  return out;
}
