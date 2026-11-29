// Gets the Android app ready to build: Foxhole's core built (npm run build at the top) and copied into the app's files
// with the screens' words, and the native parts fetched (and checked) into native/: Node for the phone
// (nodejs-mobile), and the tunnel whole-system mode sends apps' connections through (hev-socks5-tunnel).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const mobile = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(mobile, "..");
const native = join(mobile, "native");
const assets = join(mobile, "android/app/src/main/assets");

const NODE = {
  url: "https://github.com/nodejs-mobile/nodejs-mobile/releases/download/v18.20.4/nodejs-mobile-v18.20.4-android.zip",
  sha256: "bd7321eaa1a7602fbe0bb87302df2d79d87835cf4363fbdd17c350dbb485c2af",
};
// 2.18.0: the last one whose libraries load on Android 9 (2.19's use ELF TLS, Android 10+)
const TUNNEL = {
  url: "https://github.com/heiher/hev-socks5-tunnel/releases/download/2.18.0/hev-socks5-tunnel.aar",
  sha256: "15ec8ed121663b562c99caa5bb602d1009f24e5b09e733438b81988f12feaaab",
};

/** Downloads `url` to `file` unless the file expected is there already, and checks it's that file. */
async function fetchChecked({ url, sha256 }, file) {
  const ok = () => existsSync(file) && createHash("sha256").update(readFileSync(file)).digest("hex") === sha256;
  if (ok()) return;
  console.log(`downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  if (!ok()) {
    rmSync(file);
    throw new Error(`${url} isn't the file expected: try again`);
  }
}

mkdirSync(native, { recursive: true });
await fetchChecked(TUNNEL, join(native, "hev-socks5-tunnel.aar"));
if (!existsSync(join(native, "nodejs-mobile/bin"))) {
  const zip = join(native, "nodejs-mobile.zip");
  await fetchChecked(NODE, zip);
  execFileSync("unzip", ["-q", "-o", zip, "bin/*", "-d", join(native, "nodejs-mobile")], { stdio: "inherit" });
  rmSync(zip);
}

// The core, as the desktop app has it (gui/: controller.js and updater.js over dist/)
execFileSync("npm", ["run", "build"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });

rmSync(assets, { recursive: true, force: true });
const project = join(assets, "nodejs-project");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
mkdirSync(project, { recursive: true });
writeFileSync(join(project, "package.json"), JSON.stringify({ name: "foxhole-core", version, type: "module" }, null, 2));
for (const f of ["controller.js", "updater.js"]) cpSync(join(root, "gui", f), join(project, f));
for (const f of ["fa.js", "ru.js", "ckb.js"]) cpSync(join(root, "gui/renderer", f), join(project, f)); // the notification's words (Raman Fox: ckb.js too)
cpSync(join(mobile, "node/main.mjs"), join(project, "main.mjs"));
cpSync(join(root, "gui/signinpage.js"), join(assets, "signinpage.js")); // Foxhole's part in Mozilla's sign-in page (ui/SignIn.kt Fxa.part): the desktop window's own
cpSync(join(root, "dist"), join(project, "dist"), { recursive: true, filter: (src) => !src.endsWith(".png") }); // the screenshots are the desktop window's

// The screens' words (ui/Words.kt): fa.js's and ru.js's, by their English, and their locations' names
for (const f of ["fa.js", "ru.js", "ckb.js"]) await import(pathToFileURL(join(root, "gui/renderer", f)).href);
const words = join(assets, "words");
mkdirSync(words, { recursive: true });
// Raman Fox: Kurdish Sorani too, Persian where it has no words
for (const [lang, table, countries] of [["fa", globalThis.FA, globalThis.FA_COUNTRIES], ["ckb", globalThis.foxholeTable("ckb"), { ...globalThis.FA_COUNTRIES, ...globalThis.CKB_COUNTRIES }], ["ru", globalThis.RU, globalThis.RU_COUNTRIES]])
  writeFileSync(join(words, `${lang}.json`), JSON.stringify({ words: table, countries }));
console.log(`ready: Raman Fox ${version} in ${assets}`);
