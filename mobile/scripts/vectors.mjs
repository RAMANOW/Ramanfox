// The native screens' pictures as Android vector drawables (res/drawable): the window's icons and fox (index.html's
// sprite, <symbol>s) as ic_<name>.xml and fox.xml, and its flags (gui/renderer/flags/*.svg) as flag_<code>.xml. Run it
// again after changing them: node scripts/vectors.mjs
//
// The SVG here is simple, and so is this: shapes (path, rect, circle, ellipse, line, polygon, polyline) become paths;
// groups and nested <svg>s become <group>s (a nested one clipped to its view box); fills and strokes are inherited as
// SVG has them; the fox's gradients (in its shapes' own box, as SVG's default) are mapped onto the drawing.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const mobile = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(mobile, "..");
const out = join(mobile, "android/app/src/main/res/drawable");
const HEAD = (from) => `<?xml version="1.0" encoding="utf-8"?>\n<!-- Made by mobile/scripts/vectors.mjs from ${from}: change it there, then run the script again. -->\n`;

/** The elements of an SVG text, as a tree: { tag, attrs, kids }. Enough for the window's SVG (no text, no CDATA). */
function parse(svg) {
  const top = { tag: "#root", attrs: {}, kids: [] };
  const stack = [top];
  for (const m of svg.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<(\/?)([\w:-]+)((?:\s+[\w:-]+\s*=\s*"[^"]*")*)\s*(\/?)>/g)) {
    const [, close, tag, attrText, self] = m;
    if (close) {
      if (stack.pop().tag !== tag) throw new Error(`</${tag}> doesn't close what's open`);
      continue;
    }
    const attrs = Object.fromEntries([...attrText.matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)].map((a) => [a[1], a[2]]));
    const el = { tag, attrs, kids: [] };
    stack.at(-1).kids.push(el);
    if (!self) stack.push(el);
  }
  return top;
}

const num = (v, d = 0) => (v === undefined ? d : parseFloat(v));
const fmt = (n) => String(Math.round(n * 1000) / 1000);

/** A shape's outline as path data. */
function pathOf({ tag, attrs: a }) {
  switch (tag) {
    case "path":
      return a.d;
    case "rect": {
      const [x, y, w, h] = [num(a.x), num(a.y), num(a.width), num(a.height)];
      let rx = a.rx ?? a.ry, ry = a.ry ?? a.rx;
      rx = Math.min(num(rx), w / 2);
      ry = Math.min(num(ry), h / 2);
      if (!rx || !ry) return `M${fmt(x)},${fmt(y)}h${fmt(w)}v${fmt(h)}h${fmt(-w)}Z`;
      const arc = (dx, dy) => `a${fmt(rx)},${fmt(ry)} 0 0 1 ${fmt(dx)},${fmt(dy)}`;
      return `M${fmt(x + rx)},${fmt(y)}h${fmt(w - 2 * rx)}${arc(rx, ry)}v${fmt(h - 2 * ry)}${arc(-rx, ry)}h${fmt(-(w - 2 * rx))}${arc(-rx, -ry)}v${fmt(-(h - 2 * ry))}${arc(rx, -ry)}Z`;
    }
    case "circle":
    case "ellipse": {
      const [cx, cy] = [num(a.cx), num(a.cy)];
      const [rx, ry] = tag === "circle" ? [num(a.r), num(a.r)] : [num(a.rx), num(a.ry)];
      return `M${fmt(cx - rx)},${fmt(cy)}a${fmt(rx)},${fmt(ry)} 0 1 0 ${fmt(2 * rx)},0a${fmt(rx)},${fmt(ry)} 0 1 0 ${fmt(-2 * rx)},0Z`;
    }
    case "line":
      return `M${fmt(num(a.x1))},${fmt(num(a.y1))}L${fmt(num(a.x2))},${fmt(num(a.y2))}`;
    case "polygon":
    case "polyline": {
      const p = a.points.trim().split(/[\s,]+/).map(Number);
      const pairs = [];
      for (let i = 0; i + 1 < p.length; i += 2) pairs.push(`${fmt(p[i])},${fmt(p[i + 1])}`);
      return `M${pairs.join("L")}${tag === "polygon" ? "Z" : ""}`;
    }
  }
  return null;
}

/** An arc's ellipse, from SVG's arc between two points: [cx, cy, rx, ry] (the radii grown as SVG grows them); null for none. */
function arcEllipse(x1, y1, rx, ry, phi, large, sweep, x2, y2) {
  const c = Math.cos((phi * Math.PI) / 180), s = Math.sin((phi * Math.PI) / 180);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  if ((!dx && !dy) || !rx || !ry) return null;
  const px = c * dx + s * dy, py = -s * dx + c * dy;
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  const l = (px * px) / (rx * rx) + (py * py) / (ry * ry);
  if (l > 1) [rx, ry] = [rx * Math.sqrt(l), ry * Math.sqrt(l)];
  const k = (large !== sweep ? 1 : -1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - rx * rx * py * py - ry * ry * px * px) / (rx * rx * py * py + ry * ry * px * px)));
  const qx = (k * rx * py) / ry, qy = (-k * ry * px) / rx;
  return [c * qx - s * qy + (x1 + x2) / 2, s * qx + c * qy + (y1 + y2) / 2, rx, ry];
}

/**
 * The box a path's points (its ends and control points: a little wide around curves; an arc's whole ellipse: right for
 * a circle, wide for a part of one) fall in: [x, y, w, h].
 */
function box(d) {
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g);
  const xs = [], ys = [];
  let x = 0, y = 0, sx = 0, sy = 0, cmd = "M", i = 0;
  const n = () => parseFloat(tokens[i++]);
  const at = (nx, ny) => (xs.push(nx), ys.push(ny));
  const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
    const up = cmd.toUpperCase(), rel = cmd !== up;
    if (up === "Z") {
      [x, y] = [sx, sy];
      continue;
    }
    const v = Array.from({ length: ARGS[up] }, n);
    const ox = rel ? x : 0, oy = rel ? y : 0;
    if (up === "H") x = ox + v[0];
    else if (up === "V") y = oy + v[0];
    else if (up === "A") {
      const e = arcEllipse(x, y, v[0], v[1], v[2], v[3], v[4], ox + v[5], oy + v[6]);
      const [ex, ey] = !e ? [0, 0] : v[2] ? [Math.max(e[2], e[3]), Math.max(e[2], e[3])] : [e[2], e[3]]; // turned: its circle's
      if (e) at(e[0] - ex, e[1] - ey), at(e[0] + ex, e[1] + ey);
      [x, y] = [ox + v[5], oy + v[6]];
    }
    else {
      for (let k = 0; k + 1 < v.length; k += 2) at(ox + v[k], oy + v[k + 1]);
      [x, y] = [ox + v.at(-2), oy + v.at(-1)];
    }
    at(x, y);
    if (up === "M") {
      [sx, sy] = [x, y];
      cmd = rel ? "l" : "L"; // pairs after a move are lines
    }
  }
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  return [x0, y0, Math.max(...xs) - x0, Math.max(...ys) - y0];
}

/** "#abc", "#aabbcc", a name: Android's #AARRGGBB, or null for none. */
function color(c) {
  if (!c || c === "none" || c === "transparent") return null;
  if (c === "currentColor" || c === "white") return "#FFFFFFFF";
  if (c === "black") return "#FF000000";
  const h = c.replace("#", "");
  const full = h.length === 3 ? [...h].map((d) => d + d).join("") : h;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) throw new Error(`a color this doesn't know: ${c}`);
  return `#FF${full.toUpperCase()}`;
}

/** An SVG transform as a vector drawable group's attributes. */
function groupTransform(t) {
  if (!t) return "";
  const m = /^\s*(rotate|translate|scale)\(([^)]*)\)\s*$/.exec(t);
  if (!m) throw new Error(`a transform this doesn't know: ${t}`);
  const v = m[2].trim().split(/[\s,]+/).map(Number);
  if (m[1] === "rotate") return ` android:rotation="${fmt(v[0])}" android:pivotX="${fmt(v[1] ?? 0)}" android:pivotY="${fmt(v[2] ?? 0)}"`;
  if (m[1] === "translate") return ` android:translateX="${fmt(v[0])}" android:translateY="${fmt(v[1] ?? 0)}"`;
  return ` android:scaleX="${fmt(v[0])}" android:scaleY="${fmt(v[1] ?? v[0])}"`;
}

const INHERITED = ["fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "fill-opacity", "stroke-opacity"];

/** An element and what's in it as vector drawable XML, with the style it inherits. */
function draw(el, style, gradients, pad) {
  const own = { ...style };
  for (const k of INHERITED) if (el.attrs[k] !== undefined) own[k] = el.attrs[k];
  const inner = () => el.kids.map((k) => draw(k, own, gradients, pad + "  ")).join("");
  if (el.tag === "g") return `${pad}<group${groupTransform(el.attrs.transform)}>\n${inner()}${pad}</group>\n`;
  if (el.tag === "svg") {
    // a nested view: its view box fitted to its place (same scale both ways, as these are), clipped to it
    const [vx, vy, vw, vh] = el.attrs.viewBox.split(/[\s,]+/).map(Number);
    const s = num(el.attrs.width) / vw;
    const tx = num(el.attrs.x) - vx * s, ty = num(el.attrs.y) - vy * s;
    return `${pad}<group android:scaleX="${fmt(s)}" android:scaleY="${fmt(s)}" android:translateX="${fmt(tx)}" android:translateY="${fmt(ty)}">\n` +
      `${pad}  <clip-path android:pathData="M${fmt(vx)},${fmt(vy)}h${fmt(vw)}v${fmt(vh)}h${fmt(-vw)}Z" />\n${inner()}${pad}</group>\n`;
  }
  if (["defs", "linearGradient", "stop", "title"].includes(el.tag)) return "";
  const d = pathOf(el);
  if (d === null) throw new Error(`an element this doesn't know: <${el.tag}>`);
  const opacity = num(el.attrs.opacity, 1);
  let attrs = ` android:pathData="${d.replace(/\s+/g, " ").trim()}"`;
  let fillXml = "";
  const fill = own.fill ?? "#000";
  const grad = /^url\(#([\w-]+)\)$/.exec(fill)?.[1];
  if (grad) {
    const g = gradients[grad];
    if (!g) throw new Error(`no gradient #${grad}`);
    const [bx, by, bw, bh] = box(d);
    const at = (k, d0, base, size) => fmt(base + num(g.attrs[k], d0) * size);
    const stops = g.kids.filter((k) => k.tag === "stop").map((s) => `${pad}      <item android:offset="${fmt(num(s.attrs.offset))}" android:color="${color(s.attrs["stop-color"])}" />\n`).join("");
    fillXml = `${pad}  <aapt:attr name="android:fillColor">\n${pad}    <gradient android:type="linear" android:startX="${at("x1", 0, bx, bw)}" android:startY="${at("y1", 0, by, bh)}" android:endX="${at("x2", 1, bx, bw)}" android:endY="${at("y2", 0, by, bh)}">\n${stops}${pad}    </gradient>\n${pad}  </aapt:attr>\n`;
  } else if (color(fill)) attrs += ` android:fillColor="${color(fill)}"`;
  if (fill !== "none") {
    const a = opacity * num(own["fill-opacity"], 1);
    if (a !== 1) attrs += ` android:fillAlpha="${fmt(a)}"`;
  }
  const stroke = color(own.stroke);
  if (stroke) {
    attrs += ` android:strokeColor="${stroke}" android:strokeWidth="${fmt(num(own["stroke-width"], 1))}"`;
    if (own["stroke-linecap"]) attrs += ` android:strokeLineCap="${own["stroke-linecap"]}"`;
    if (own["stroke-linejoin"]) attrs += ` android:strokeLineJoin="${own["stroke-linejoin"]}"`;
    const a = opacity * num(own["stroke-opacity"], 1);
    if (a !== 1) attrs += ` android:strokeAlpha="${fmt(a)}"`;
  }
  return fillXml ? `${pad}<path${attrs}>\n${fillXml}${pad}</path>\n` : `${pad}<path${attrs} />\n`;
}

/** A drawing (its <svg> or <symbol>) as a vector drawable, `size` dp square. */
function vector(el, style, gradients, size, from) {
  const [, , vw, vh] = el.attrs.viewBox.split(/[\s,]+/).map(Number);
  const body = el.kids.map((k) => draw(k, style, gradients, "  ")).join("");
  const aapt = body.includes("aapt:attr") ? ' xmlns:aapt="http://schemas.android.com/aapt"' : "";
  return `${HEAD(from)}<vector xmlns:android="http://schemas.android.com/apk/res/android"${aapt}\n    android:width="${size}dp" android:height="${size}dp"\n    android:viewportWidth="${fmt(vw)}" android:viewportHeight="${fmt(vh)}">\n${body}</vector>\n`;
}

const all = (el, tag) => [...(el.tag === tag ? [el] : []), ...el.kids.flatMap((k) => all(k, tag))];

// index.html's sprite: the icons (the window's .i: a 1.8 stroke in the text's color, round ends) and the fox
const html = readFileSync(join(root, "gui/renderer/index.html"), "utf8");
const sprite = parse(html.slice(html.indexOf('<svg class="sprite"'), html.indexOf("</svg>", html.indexOf('<svg class="sprite"')) + 6));
const gradients = Object.fromEntries(all(sprite, "linearGradient").map((g) => [g.attrs.id, g]));
const ICON = { fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round" };
let icons = 0;
for (const s of all(sprite, "symbol")) {
  const id = s.attrs.id;
  const name = id === "fox" ? "fox" : `ic_${id.replace(/^i-/, "").replace(/-/g, "_")}`;
  writeFileSync(join(out, `${name}.xml`), vector(s, id === "fox" ? {} : ICON, gradients, id === "fox" ? 64 : 24, "gui/renderer/index.html"));
  icons++;
}

// the flags
const flags = readdirSync(join(root, "gui/renderer/flags")).filter((f) => f.endsWith(".svg"));
for (const f of flags) {
  const svg = parse(readFileSync(join(root, "gui/renderer/flags", f), "utf8")).kids[0];
  writeFileSync(join(out, `flag_${f.slice(0, -4)}.xml`), vector(svg, {}, {}, 60, `gui/renderer/flags/${f}`));
}
// the flags by their location's code, for the screens (ui/Flags.kt)
const kt = join(mobile, "android/app/src/main/java/io/github/diercohen/foxhole/ui/Flags.kt");
const codes = flags.map((f) => f.slice(0, -4));
writeFileSync(
  kt,
  `// Made by mobile/scripts/vectors.mjs from gui/renderer/flags/: change them there, then run the script again.
package io.github.diercohen.foxhole.ui

import io.github.diercohen.foxhole.R

/** The locations with a flag (res/drawable/flag_<code>.xml), by their code; the rest show their code. */
val FLAGS: Map<String, Int> = mapOf(
${codes.map((c) => `  "${c.toUpperCase()}" to R.drawable.flag_${c},`).join("\n")}
)
`,
);
console.log(`${icons} icons and ${flags.length} flags in ${out}, and ${kt}`);
