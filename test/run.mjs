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
  for (const rel of [
    "lib.js",
    "settings.js",
    "insert.js",
    "links.js",
    "prompts.js",
    "command-utils.js",
    "commands/new-task.js",
    "commands/new-project.js",
    "commands/new-area.js",
    "commands/new-resource.js",
    "commands/new-issue.js",
    "commands/jump.js",
    "commands/archive-project.js",
    "commands/archive-task.js",
    "extensions/herdr/index.js",
    "extensions/herdr/launcher.js",
    "widgets/health.js",
  ]) {
    assert.ok(built.includes(JSON.stringify(rel) + ": function"), rel);
  }
});

const { buildTempNoteContent } = require("../src/commands/new-project.js");
test("new-project builds ik-widgets block", () => {
  const out = buildTempNoteContent({ tempNote: "tmp/new-project-1.md", defaultArea: "10-areas/work/work.md" });
  assert.equal(
    out,
    '```ik-widgets\nproject-wizard\ntempNote: "tmp/new-project-1.md"\ndefaultArea: "10-areas/work/work.md"\n```\n'
  );
});

const issueHelpers = require("../src/commands/new-issue.js")._helpers;
test("new-issue sanitizes filenames, folder segments, and # Where section", () => {
  assert.equal(issueHelpers.sanitizeFileName("  foo/bar:baz.md "), "foo-bar-baz");
  assert.equal(issueHelpers.sanitizeFileName(".."), "");
  assert.equal(issueHelpers.sanitizeFolderSegment(".."), "");
  assert.equal(issueHelpers.sanitizeFolderSegment("valid-sub"), "valid-sub");
  assert.equal(issueHelpers.resolveTargetFolder("81-issues", "81-issues/sub"), "81-issues/sub");
  assert.equal(issueHelpers.resolveTargetFolder("81-issues", "sub/nested"), "81-issues/sub/nested");
  assert.equal(issueHelpers.resolveTargetFolder("81-issues", "../escape"), "");
  assert.equal(
    issueHelpers.populateWhereSection("# Title\n\n# Where\n\n# Notes\n", "20-projects/p/p.md", "_/resources/img.png"),
    "# Title\n\n# Where\n[[20-projects/p/p]]\n![[_/resources/img.png]]\n\n# Notes\n"
  );
});

const archiveTaskHelpers = require("../src/commands/archive-task.js")._helpers;
test("archive-task extracts project slug from wikilink", () => {
  const roots = new Set(["20-projects", "projects"]);
  assert.equal(archiveTaskHelpers.extractProjectSlugFromLink("[[20-projects/alpha/alpha]]", roots), "alpha");
  assert.equal(archiveTaskHelpers.extractProjectSlugFromLink("[[10-areas/work/work]]", roots), "");
});

const herdrLauncher = require("../src/extensions/herdr/launcher.js");
test("herdr launcher substitutes argv and drops empty model flags", () => {
  assert.deepEqual(herdrLauncher.substituteArgv(["cli", "--model", "{model}", "-i", "{prompt}"], "hi", ""), [
    "cli",
    "-i",
    "hi",
  ]);
  assert.deepEqual(herdrLauncher.substituteArgv(["cli", "--model={model}", "-i", "{prompt}"], "hi", ""), [
    "cli",
    "-i",
    "hi",
  ]);
  assert.deepEqual(herdrLauncher.substituteArgv(["cli", "--model", "{model}", "-i", "{prompt}"], "hi", "m1"), [
    "cli",
    "--model",
    "m1",
    "-i",
    "hi",
  ]);
});

test("herdr launcher plans local, remote, and new spaces", () => {
  const spaces = [
    { id: "s1", name: "pkm", machine: "" },
    { id: "s2", name: "alpha", machine: "remote1", folder: "/home/u" },
  ];
  const p1 = herdrLauncher.planLaunch(spaces, "HOME.md", { projectRoots: ["20-projects"] });
  assert.equal(p1.action, "tab.new");
  assert.equal(p1.spaceName, "pkm");

  const p2 = herdrLauncher.planLaunch(spaces, "20-projects/alpha/alpha.md", {
    projectRoots: ["20-projects"],
    machines: { remote1: ["agent", "{prompt}"] },
  });
  assert.equal(p2.action, "tab.new");
  assert.equal(p2.machine, "remote1");

  const p3 = herdrLauncher.planLaunch(spaces, "20-projects/beta/beta.md", { projectRoots: ["20-projects"] });
  assert.equal(p3.action, "space.new");
  assert.equal(p3.spaceName, "beta");
});

test("herdr launcher builds prompt, tab name, and comment detection", () => {
  assert.equal(
    herdrLauncher.buildPrompt({ relPath: "a/b.md", mode: "comments", prefix: "/pkm" }),
    "/pkm a/b.md Read and address the open inline comments in this note following AGENTS.md."
  );
  assert.equal(herdrLauncher.buildTabName("20-projects/x/tasks/(T) Fix bug.md", "open"), "Fix bug");
  assert.equal(herdrLauncher.buildTabName("20-projects/x/tasks/(T) Fix bug.md", "comments"), "comments: Fix bug");
  assert.equal(herdrLauncher.hasOpenComments("hello %% ::user:: fix %%"), true);
  assert.equal(herdrLauncher.hasOpenComments("```\n%% ::user:: fix %%\n```"), false);
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log("ok   " + name); } catch (err) { failed += 1; console.log("FAIL " + name + "\n" + err.stack); }
}
console.log(`${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
