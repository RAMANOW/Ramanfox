// Builds the website's live window (docs/app/, shown in docs/index.html's "See it"): the desktop window's own files
// (renderer/), as they are, with a stand-in core in place of Electron's (docs/app/site-core.js) and a pointer that shows
// it in use (docs/tour.js, written by hand). The states are the stand-in core's (mobile/standin), so they stay the shape
// the window expects. Nothing a visitor does reaches it: docs/index.html makes it inert, and its core does nothing.
//
// Run it again after the window changes: node gui/site-demo.mjs
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const out = path.join(root, "docs", "app");

// The stand-in core, on a free port (7787 may be taken by an emulator's adb forward); its .js isn't marked a module
const port = await new Promise((resolve) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => {
    const { port } = s.address();
    s.close(() => resolve(port));
  });
});
const src = fs.readFileSync(path.join(root, "mobile/standin/assets/nodejs-project/controller.js"), "utf8");
if (!src.includes("const PORT = 7787;")) throw new Error("the stand-in core's PORT line has changed: update gui/site-demo.mjs");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "foxhole-site-"));
fs.writeFileSync(path.join(tmp, "controller.mjs"), src.replace("const PORT = 7787;", `const PORT = ${port};`));
const { Controller } = await import(pathToFileURL(path.join(tmp, "controller.mjs")).href);
const core = new Controller();

/** The stand-in's state after `line` (its states' names, then JSON laid over them), as switch.mjs sets it. */
async function stateOf(line) {
  const reply = await new Promise((resolve, reject) => {
    const sock = net.connect(port, "127.0.0.1", () => sock.write(`${line}\n`));
    let buf = "";
    sock.setEncoding("utf8");
    sock.on("data", (d) => {
      buf += d;
      if (buf.includes("\n")) sock.end(), resolve(buf.trim());
    });
    sock.on("error", reject);
  });
  if (!reply.startsWith("now:")) throw new Error(`stand-in: ${reply}`);
  return core.state();
}

// What the tour goes through: Fastest here, off, connects in whole-system mode, goes to Proxy only, disconnects, and
// back to whole system. The Locations as one evening in Iran had them (the stand-in's "here": four answer).
const version = JSON.parse(fs.readFileSync(path.join(here, "package.json"), "utf8")).version;
// no motion: the website's window follows the visitor's own reduced motion (app.js renderMotion), as nothing there looks at the device
const common = { version, platform: "linux", badges: {}, news: null, posts: null, update: null, motion: undefined };
// Each with the mode picked, the one shown while off (wantGlobal): the desktop core's (gui/controller.js), not the
// stand-in's, as Android has only the whole system
const STATES = {
  off: ["fastest", true],
  connecting: ['fastest {"busy":true,"connecting":"NL"}', true],
  global: ['fastestconnected {"global":"NL","globalOn":true}', true],
  proxy: ["fastestconnected", false],
  disconnecting: ['fastestconnected {"busy":true}', false],
  offProxy: ["fastest", false],
};
const states = {};
for (const [name, [line, wantGlobal]] of Object.entries(STATES)) states[name] = { ...(await stateOf(line)), ...common, wantGlobal };

// The window's files, as they are
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync(path.join(here, "renderer"), out, { recursive: true });
fs.writeFileSync(
  path.join(out, "site-core.js"),
  `// Made by gui/site-demo.mjs: don't edit, run it again. The window's core, for the website: the stand-in core's states,
// which docs/tour.js goes through (siteCore.show); every action does nothing.
(() => {
  const STATES = ${JSON.stringify(states)};
  let listener = null, current = "off", version = null;
  /** A state as the window gets it: its Locations looked at 4 minutes ago, the release's version where the page knows it. */
  const fresh = (name) => {
    const s = structuredClone(STATES[name]);
    if (s.servers?.at) s.servers.at = Date.now() - 4 * 60_000;
    if (version) s.version = version;
    return s;
  };
  window.foxhole = {
    platform: "linux",
    act: async (name) => (name === "state" ? fresh(current) : null),
    open: async () => null,
    onState: (cb) => (listener = cb),
    onLog: () => {},
  };
  window.siteCore = {
    show(name) {
      current = name;
      listener?.(fresh(name));
    },
    setVersion(v) {
      version = v;
      listener?.(fresh(current));
    },
  };
})();
`,
);
// The page: its core first, the tour after the window's scripts; not for search engines
let html = fs.readFileSync(path.join(out, "index.html"), "utf8");
const first = html.indexOf("<script src=");
const fox = html.indexOf('<script src="fox3d.js" defer></script>');
if (first < 0 || fox < 0) throw new Error("the window's <script> tags have changed: update gui/site-demo.mjs");
html =
  html.slice(0, first) +
  '<meta name="robots" content="noindex">\n<script src="site-core.js"></script>\n' +
  html.slice(first, fox) +
  '<script src="fox3d.js" defer></script>\n<script src="../tour.js" defer></script>' +
  html.slice(fox + '<script src="fox3d.js" defer></script>'.length);
fs.writeFileSync(path.join(out, "index.html"), html);
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`docs/app: the window ${version}, ${Object.keys(states).length} states`);
process.exit(0); // the stand-in's port listens on
