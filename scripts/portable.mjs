// Vite's HTTP build stays untouched. Also deliver a single local file for offline PC playtests.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

const base = new URL("../packages/client/dist/", import.meta.url);
const read = (name) => readFileSync(new URL(name, base), "utf8");
const embed = (name, mime) =>
  "data:" + mime + ";base64," + readFileSync(new URL(name, base)).toString("base64");
const entry = read("index.html");
const js = entry.match(/<script[^>]* src="(\.\/assets\/[\w-]+\.js)"[^>]*><\/script>/);
const style = entry.match(/<link rel="stylesheet"[^>]* href="(\.\/assets\/[\w-]+\.css)"[^>]*>/);
if (!js || !style) throw Error("Expected a single Vite entry module and stylesheet.");
const code = read(js[1]);
const css = read(style[1]).replace(
  /url\(["']?\.\.\/(art\/[\w-]+\.webp)["']?\)/g,
  (_, asset) => 'url("' + embed(asset, "image/webp") + '")',
);
if (/<\/script/i.test(code) || /url\((?!["']?data:)/i.test(css))
  throw Error("Check inline resources before packaging.");
const require = createRequire(new URL("../packages/client/package.json", import.meta.url));
const license = readFileSync(resolve(dirname(require.resolve("three")), "../LICENSE"), "utf8");
const html = entry
  .replaceAll("./mark.svg", embed("mark.svg", "image/svg+xml"))
  .replace(style[0], () => "<style>" + css + "</style>")
  .replace(js[0], () => "<!-- Three.js\n" + license + '\n-->\n<script type="module">' + code + "</script>");
const output = new URL("../dist/SlowArmada.html", import.meta.url);
mkdirSync(new URL("./", output), { recursive: true });
writeFileSync(output, html);
console.log("Offline playtest: " + fileURLToPath(output));
