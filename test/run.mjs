// Unit tests for the parts that run without Obsidian: node test/run.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import fs from "node:fs";
const require = createRequire(import.meta.url);
const tests = [];
const test = (name, fn) => tests.push([name, fn]);

const { filterLinkSuggestions, installLinkSuggestionFilter } = require("../src/links.js");
const items = () => [
  { file: { path: "wiki/meetings/a.md" }, path: "wiki/meetings/a.md" },
  { file: null, path: "meetings/dead" },
  { file: null, path: "wiki/meetings/" },
  { file: null, path: "gone/" },
  { file: { path: "b.md" }, path: "b.md", alias: "bee" },
];
const folders = (p) => p === "wiki/meetings";

test("filter off returns the same array", () => {
  const list = items();
  assert.equal(filterLinkSuggestions(list, { hideUnresolved: false, keepFolderLinks: true }, folders), list);
  assert.equal(filterLinkSuggestions(list, undefined, folders), list);
});
test("filter on drops missing notes and keeps existing folders", () => {
  const out = filterLinkSuggestions(items(), { hideUnresolved: true, keepFolderLinks: true }, folders);
  assert.deepEqual(out.map((i) => i.path), ["wiki/meetings/a.md", "wiki/meetings/", "b.md"]);
});
test("filter on without folder links drops every missing target", () => {
  const out = filterLinkSuggestions(items(), { hideUnresolved: true, keepFolderLinks: false }, folders);
  assert.deepEqual(out.map((i) => i.path), ["wiki/meetings/a.md", "b.md"]);
});
test("install wraps a prototype method and uninstall removes the wrapper", () => {
  class Cache { getLinkSuggestions() { return items(); } }
  const cache = new Cache();
  const plugin = {
    app: { metadataCache: cache, vault: { getAbstractFileByPath: (p) => (p === "wiki/meetings" ? { children: [] } : null) } },
    settings: { links: { hideUnresolved: true, keepFolderLinks: true } },
  };
  const undo = installLinkSuggestionFilter(plugin);
  assert.equal(cache.getLinkSuggestions().length, 3);
  plugin.settings.links.hideUnresolved = false;
  assert.equal(cache.getLinkSuggestions().length, 5);
  plugin.settings.links.hideUnresolved = true;
  undo();
  assert.equal(Object.prototype.hasOwnProperty.call(cache, "getLinkSuggestions"), false);
  assert.equal(cache.getLinkSuggestions().length, 5);
});
test("uninstall leaves a later wrapper in place as a pass-through", () => {
  const cache = { getLinkSuggestions: () => items() };
  const plugin = { app: { metadataCache: cache, vault: { getAbstractFileByPath: () => null } }, settings: { links: { hideUnresolved: true } } };
  const undo = installLinkSuggestionFilter(plugin);
  const ours = cache.getLinkSuggestions;
  cache.getLinkSuggestions = function () { return ours.call(this); };
  undo();
  assert.equal(cache.getLinkSuggestions().length, 5);
});
test("bundle contains every source module", () => {
  const built = fs.readFileSync(new URL("../main.js", import.meta.url), "utf8");
  for (const rel of ["lib.js", "settings.js", "insert.js", "links.js", "extensions/herdr/index.js", "widgets/health.js"]) {
    assert.ok(built.includes(JSON.stringify(rel) + ": function"), rel);
  }
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log("ok   " + name); } catch (err) { failed += 1; console.log("FAIL " + name + "\n" + err.stack); }
}
console.log(`${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
