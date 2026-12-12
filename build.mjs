// Builds one main.js from src/ so the plugin installs from three release
// assets (main.js, manifest.json, styles.css). No dependencies.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(root, "src");

function jsFiles(dir, rel = "") {
  const out = [];
  for (const d of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const r = rel ? `${rel}/${d.name}` : d.name;
    if (d.isDirectory()) out.push(...jsFiles(path.join(dir, d.name), r));
    else if (d.name.endsWith(".js") && r !== "main.js") out.push(r);
  }
  return out;
}

const files = jsFiles(src);
const defaults = JSON.parse(fs.readFileSync(path.join(src, "defaults.json"), "utf8"));
const version = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8")).version;

const parts = [];
parts.push(`/* ik/widgets ${version}: built by build.mjs from src/, do not edit. */`);
parts.push(`"use strict";`);
parts.push(`const __IKW_BUNDLE__ = (() => {`);
parts.push(`const modules = {`);
for (const rel of files) {
  const code = fs.readFileSync(path.join(src, rel), "utf8");
  parts.push(`${JSON.stringify(rel)}: function (module, exports, require) {\n${code}\n},`);
}
parts.push(`};`);
parts.push(`const cache = Object.create(null);`);
parts.push(`const has = (rel) => Object.prototype.hasOwnProperty.call(modules, rel);`);
parts.push(`const join = (from, id) => {
  const segs = from.split("/").slice(0, -1);
  for (const s of id.split("/")) {
    if (s === "." || s === "") continue;
    if (s === "..") segs.pop();
    else segs.push(s);
  }
  return segs.join("/");
};`);
parts.push(`const load = (asked) => {
  const rel = [asked, asked + ".js", asked + "/index.js"].find(has);
  if (!rel) throw new Error("ik/widgets: no bundled module " + asked);
  if (cache[rel]) return cache[rel].exports;
  const module = (cache[rel] = { exports: {} });
  const localRequire = (id) => (id.startsWith(".") ? load(join(rel, id)) : require(id));
  try {
    modules[rel].call(module.exports, module, module.exports, localRequire);
  } catch (err) {
    delete cache[rel];
    throw err;
  }
  return module.exports;
};`);
parts.push(`return { modules, has, load, defaults: ${JSON.stringify(defaults)}, version: ${JSON.stringify(version)} };`);
parts.push(`})();`);
parts.push(fs.readFileSync(path.join(src, "main.js"), "utf8").replace(/^"use strict";\s*/, ""));

fs.writeFileSync(path.join(root, "main.js"), parts.join("\n"));
console.log(`main.js: ${files.length} modules, ${fs.statSync(path.join(root, "main.js")).size} bytes`);
