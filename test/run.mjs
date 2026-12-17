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
    "bases-hook.js",
    "sessions.js",
    "kanban-sums.js",
    "prompts.js",
    "command-utils.js",
    "commands/new-task.js",
    "commands/new-project.js",
    "commands/new-area.js",
    "commands/new-resource.js",
    "commands/new-issue.js",
    "commands/jump.js",
    "commands/move-task.js",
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

const moveTaskCmd = require("../src/commands/move-task.js");
const moveTaskHelpers = moveTaskCmd._helpers;

test("move-task resolves destination preserving nested task subpaths and handling outside tasks", () => {
  const roots = new Set(["20-projects", "projects"]);
  const target = moveTaskHelpers.makeProjectInfo({ path: "20-projects/beta/beta.md", basename: "beta" });
  assert.equal(
    moveTaskHelpers.resolveDestination(
      { path: "20-projects/alpha/tasks/Fix bug.md", name: "Fix bug.md" },
      target,
      roots
    ),
    "20-projects/beta/tasks/Fix bug.md"
  );
  assert.equal(
    moveTaskHelpers.resolveDestination(
      { path: "20-projects/alpha/tasks/sub/Fix bug.md", name: "Fix bug.md" },
      target,
      roots
    ),
    "20-projects/beta/tasks/sub/Fix bug.md"
  );
  assert.equal(
    moveTaskHelpers.resolveDestination({ path: "00-inbox/Fix bug.md", name: "Fix bug.md" }, target, roots),
    "20-projects/beta/tasks/Fix bug.md"
  );
});

test("move-task updates project scalar, TaskNotes projects list, or hybrid without clobbering non-project links", () => {
  const roots = new Set(["20-projects"]);
  const alpha = moveTaskHelpers.makeProjectInfo({ path: "20-projects/alpha/alpha.md", basename: "alpha" });
  const beta = moveTaskHelpers.makeProjectInfo({ path: "20-projects/beta/beta.md", basename: "beta" });
  const { isProjectLink } = moveTaskHelpers.buildProjectLinkMatchers([alpha, beta], roots, null, "");

  // Standard scalar project field only.
  const fmScalar = { project: "[[20-projects/alpha/alpha|alpha]]" };
  moveTaskHelpers.updateProjectFrontmatter(fmScalar, {
    projectKey: "project",
    projectsListKey: "projects",
    targetLink: beta.link,
    isProjectLink,
  });
  assert.deepEqual(fmScalar, { project: "[[20-projects/beta/beta]]" });

  // TaskNotes projects list only (with non-project parent task preserved).
  const fmList = {
    projects: ["[[20-projects/alpha/tasks/Parent task]]", "[[20-projects/alpha/alpha]]"],
  };
  moveTaskHelpers.updateProjectFrontmatter(fmList, {
    projectKey: "project",
    projectsListKey: "projects",
    targetLink: beta.link,
    isProjectLink,
  });
  assert.deepEqual(fmList, {
    projects: ["[[20-projects/alpha/tasks/Parent task]]", "[[20-projects/beta/beta]]"],
  });

  // TaskNotes empty projects list inserts target.
  const fmEmptyList = { projects: [] };
  moveTaskHelpers.updateProjectFrontmatter(fmEmptyList, {
    projectKey: "project",
    projectsListKey: "projects",
    targetLink: beta.link,
    isProjectLink,
  });
  assert.deepEqual(fmEmptyList, { projects: ["[[20-projects/beta/beta]]"] });

  // Hybrid: project scalar + projects list holding only a parent task link -> projects untouched.
  const fmHybridParent = {
    project: "[[20-projects/alpha/alpha]]",
    projects: ["[[20-projects/general/tasks/Parent]]"],
  };
  moveTaskHelpers.updateProjectFrontmatter(fmHybridParent, {
    projectKey: "project",
    projectsListKey: "projects",
    targetLink: beta.link,
    isProjectLink,
  });
  assert.deepEqual(fmHybridParent, {
    project: "[[20-projects/beta/beta]]",
    projects: ["[[20-projects/general/tasks/Parent]]"],
  });

  // Hybrid: project scalar + projects list holding old project -> both updated.
  const fmHybridBoth = {
    project: "[[20-projects/alpha/alpha]]",
    projects: ["[[20-projects/alpha/alpha]]"],
  };
  moveTaskHelpers.updateProjectFrontmatter(fmHybridBoth, {
    projectKey: "project",
    projectsListKey: "projects",
    targetLink: beta.link,
    isProjectLink,
  });
  assert.deepEqual(fmHybridBoth, {
    project: "[[20-projects/beta/beta]]",
    projects: ["[[20-projects/beta/beta]]"],
  });

  // Neither field present -> sets project scalar.
  const fmNeither = { type: "task" };
  moveTaskHelpers.updateProjectFrontmatter(fmNeither, {
    projectKey: "project",
    projectsListKey: "projects",
    targetLink: beta.link,
    isProjectLink,
  });
  assert.deepEqual(fmNeither, { type: "task", project: "[[20-projects/beta/beta]]" });
});

test("move-task run moves open task in one prompt, renames before frontmatter, and handles collisions and TaskNotes", async () => {
  function makeMockEnv({ files, fmByPath, activePath }) {
    const fileMap = new Map();
    const folders = new Set();
    const ops = [];
    for (const f of files) {
      fileMap.set(f.path, f);
      const parts = f.path.split("/").slice(0, -1);
      let cur = "";
      for (const seg of parts) {
        cur = cur ? `${cur}/${seg}` : seg;
        folders.add(cur);
      }
    }
    const notices = [];
    class FakeNotice {
      constructor(msg) { notices.push(msg); }
    }
    const app = {
      workspace: {
        getActiveFile: () => (activePath ? fileMap.get(activePath) || null : null),
      },
      vault: {
        getAbstractFileByPath: (p) => fileMap.get(p) || (folders.has(p) ? { path: p, children: [] } : null),
        createFolder: async (p) => {
          ops.push(["createFolder", p]);
          folders.add(p);
        },
      },
      metadataCache: {
        getFileCache: (f) => (fmByPath[f.path] ? { frontmatter: fmByPath[f.path] } : null),
      },
      fileManager: {
        renameFile: async (file, dest) => {
          ops.push(["renameFile", file.path, dest]);
          const oldPath = file.path;
          fileMap.delete(oldPath);
          fmByPath[dest] = fmByPath[oldPath];
          delete fmByPath[oldPath];
          file.path = dest;
          fileMap.set(dest, file);
        },
        processFrontMatter: async (file, fn) => {
          ops.push(["processFrontMatter", file.path]);
          const fm = fmByPath[file.path] || (fmByPath[file.path] = {});
          fn(fm);
        },
      },
      plugins: { plugins: { tasknotes: { settings: { fieldMapping: { projects: "projects" } } } } },
    };
    const projectFiles = files.filter((f) => /^20-projects\/[^/]+\/[^/]+\.md$/.test(f.path));
    const taskFiles = files.filter((f) => /\/tasks\/.*\.md$/.test(f.path));
    const plugin = {
      app,
      obsidian: { Notice: FakeNotice },
      lib: {
        kind: (name) =>
          name === "projects"
            ? { ok: true, folder: () => "20-projects", folders: () => ["20-projects"], files: () => projectFiles }
            : { ok: true, folder: () => "20-projects", folders: () => ["20-projects"], files: () => taskFiles },
        map: {
          folders: (k) => (k === "archive_folders" ? ["90-archives"] : []),
          value: (k) => {
            if (k === "frontmatter_keys") return { status: "status", project: "project", type: "type" };
            if (k === "fm_project") return "project";
            if (k === "fm_status") return "status";
            if (k === "statuses") return [];
            return null;
          },
        },
      },
    };
    return { plugin, fmByPath, ops, notices };
  }

  // 1. Open task -> single prompt (target project only), excludes current project, renames then updates fm.
  const task1 = { path: "20-projects/alpha/tasks/Move me.md", name: "Move me.md", basename: "Move me", extension: "md" };
  const projA = { path: "20-projects/alpha/alpha.md", name: "alpha.md", basename: "alpha", extension: "md" };
  const projB = { path: "20-projects/beta/beta.md", name: "beta.md", basename: "beta", extension: "md" };
  const env1 = makeMockEnv({
    files: [projA, projB, task1],
    fmByPath: {
      [projA.path]: { type: "project", status: "Active" },
      [projB.path]: { type: "project", status: "Active" },
      [task1.path]: { type: "task", status: "Todo", project: "[[20-projects/alpha/alpha]]" },
    },
    activePath: task1.path,
  });
  const promptCalls = [];
  const res1 = await moveTaskCmd.run(env1.plugin, {
    prompts: {
      suggester: async (labels, values) => {
        promptCalls.push(labels);
        return values[0];
      },
    },
  });
  assert.deepEqual(promptCalls, [["beta"]]);
  assert.equal(res1.path, "20-projects/beta/tasks/Move me.md");
  assert.equal(env1.fmByPath["20-projects/beta/tasks/Move me.md"].project, "[[20-projects/beta/beta]]");
  assert.deepEqual(env1.ops, [
    ["createFolder", "20-projects/beta/tasks"],
    ["renameFile", "20-projects/alpha/tasks/Move me.md", "20-projects/beta/tasks/Move me.md"],
    ["processFrontMatter", "20-projects/beta/tasks/Move me.md"],
  ]);

  // 2. Mismatched task (folder alpha, frontmatter beta) -> offers beta and fixes folder + normalizes link.
  const task2 = { path: "20-projects/alpha/tasks/Mismatched.md", name: "Mismatched.md", basename: "Mismatched", extension: "md" };
  const env2 = makeMockEnv({
    files: [projA, projB, task2],
    fmByPath: {
      [projA.path]: { type: "project", status: "Active" },
      [projB.path]: { type: "project", status: "Active" },
      [task2.path]: { type: "task", status: "Backlog", project: "[[20-projects/beta/beta|beta]]" },
    },
    activePath: task2.path,
  });
  const promptLabels2 = [];
  await moveTaskCmd.run(env2.plugin, {
    prompts: {
      suggester: async (labels, values) => {
        promptLabels2.push(labels);
        return values.find((v) => v.slug === "beta");
      },
    },
  });
  assert.deepEqual(promptLabels2, [["alpha", "beta"]]);
  assert.equal(task2.path, "20-projects/beta/tasks/Mismatched.md");
  assert.equal(env2.fmByPath[task2.path].project, "[[20-projects/beta/beta]]");

  // 3. Collision at destination -> refuses without moving or mutating frontmatter.
  const task3 = { path: "20-projects/alpha/tasks/Dup.md", name: "Dup.md", basename: "Dup", extension: "md" };
  const dupDest = { path: "20-projects/beta/tasks/Dup.md", name: "Dup.md", basename: "Dup", extension: "md" };
  const env3 = makeMockEnv({
    files: [projA, projB, task3, dupDest],
    fmByPath: {
      [projA.path]: { type: "project", status: "Active" },
      [projB.path]: { type: "project", status: "Active" },
      [task3.path]: { type: "task", status: "Todo", project: "[[20-projects/alpha/alpha]]" },
      [dupDest.path]: { type: "task", status: "Todo", project: "[[20-projects/beta/beta]]" },
    },
    activePath: task3.path,
  });
  const res3 = await moveTaskCmd.run(env3.plugin, { variables: { projectPath: "beta" } });
  assert.equal(res3, undefined);
  assert.equal(env3.ops.length, 0);
  assert.equal(task3.path, "20-projects/alpha/tasks/Dup.md");
  assert.ok(env3.notices.some((n) => n.includes("already exists")));

  // 4. TaskNotes projects list only + non-task active note -> prompts for task then project.
  const task4 = { path: "20-projects/alpha/tasks/TN task.md", name: "TN task.md", basename: "TN task", extension: "md" };
  const env4 = makeMockEnv({
    files: [projA, projB, task4],
    fmByPath: {
      [projA.path]: { type: "project", status: "Active" },
      [projB.path]: { type: "project", status: "Active" },
      [task4.path]: { type: "task", status: "Todo", projects: ["[[20-projects/alpha/alpha]]"] },
    },
    activePath: projA.path,
  });
  let step = 0;
  await moveTaskCmd.run(env4.plugin, {
    prompts: {
      suggester: async (_labels, values) => values[step++ === 0 ? 0 : 0],
    },
  });
  assert.equal(step, 2);
  assert.equal(task4.path, "20-projects/beta/tasks/TN task.md");
  assert.deepEqual(env4.fmByPath[task4.path], {
    type: "task",
    status: "Todo",
    projects: ["[[20-projects/beta/beta]]"],
  });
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
    "/pkm a/b.md Read and address the open review comments on this note (including its .review.yaml sidecar if present) following AGENTS.md."
  );
  assert.equal(herdrLauncher.buildTabName("20-projects/x/tasks/(T) Fix bug.md", "open"), "Fix bug");
  assert.equal(herdrLauncher.buildTabName("20-projects/x/tasks/(T) Fix bug.md", "comments"), "comments: Fix bug");
  assert.equal(herdrLauncher.hasOpenComments("hello %% ::user:: fix %%"), true);
  assert.equal(herdrLauncher.hasOpenComments("```\n%% ::user:: fix %%\n```"), false);
  const openSidecar = [
    'mrsf_version: "1.0"',
    "document: a/b.md",
    "comments:",
    "  - id: c1",
    "    author: alice",
    '    timestamp: "2026-12-16T10:00:00Z"',
    "    text: Please clarify this.",
    "    resolved: false",
  ].join("\n");
  const resolvedSidecar = openSidecar.replace("resolved: false", "resolved: true");
  assert.equal(herdrLauncher.hasOpenComments("plain prose", openSidecar), true);
  assert.equal(herdrLauncher.hasOpenComments("plain prose", resolvedSidecar), false);
});

test("openSidemarkThreads parses open threads, reply chains, block scalars, and resolved roots", () => {
  const { openSidemarkThreads } = require("../src/lib.js");
  const yaml = [
    'mrsf_version: "1.0"',
    "document: notes/example.md",
    "comments:",
    "  - id: r1",
    "    author: alice",
    '    timestamp: "2026-12-16T10:00:00Z"',
    "    text: |",
    "      First line",
    "      Second line",
    "    resolved: false",
    "    line: 12",
    "  - id: r1-a",
    "    reply_to: r1",
    "    author: a1b2c3d4",
    '    timestamp: "2026-12-16T10:05:00Z"',
    '    text: "Handled with [[notes/ref]]"',
    "  - id: r2",
    "    author: alice",
    '    timestamp: "2026-12-16T11:00:00Z"',
    "    text: Done item",
    "    resolved: true",
    "  - id: r3",
    "    author: alice",
    '    timestamp: "2026-12-16T12:00:00Z"',
    "    text: Unanswered question",
    "    resolved: false",
  ].join("\n");
  const threads = openSidemarkThreads(yaml);
  assert.equal(threads.length, 2);
  assert.equal(threads[0].id, "r1");
  assert.equal(threads[0].line, 12);
  assert.equal(threads[0].messages.length, 2);
  assert.equal(threads[0].messages[0].text, "First line\nSecond line");
  assert.equal(threads[0].messages[0].isAgent, false);
  assert.equal(threads[0].messages[1].isAgent, true);
  assert.equal(threads[0].needsReply, false);
  assert.equal(threads[1].id, "r3");
  assert.equal(threads[1].needsReply, true);
});

const sessions = require("../src/sessions.js");
const settingsMod = require("../src/settings.js");

test("sessions propName extracts property after last dot", () => {
  assert.equal(sessions.propName("note.started"), "started");
  assert.equal(sessions.propName("note.ended"), "ended");
  assert.equal(sessions.propName("started"), "started");
  assert.equal(sessions.propName("  note.custom_start  "), "custom_start");
  assert.equal(sessions.propName(""), null);
  assert.equal(sessions.propName(null), null);
  assert.equal(sessions.propName("note."), null);
});

test("sessions buildSessionBaseName omits date by default, adds when enabled, strips illegal chars", () => {
  const start = new Date(2026, 11, 15, 9, 5);
  assert.equal(sessions.buildSessionBaseName("Review: PR #42 / [fix]", start), "Review PR 42 fix");
  assert.equal(sessions.buildSessionBaseName("Review: PR #42", start, { datePrefix: false }), "Review PR 42");
  assert.equal(sessions.buildSessionBaseName("Review: PR #42", start, { datePrefix: true }), "2026-12-15 Review PR 42");
  assert.equal(sessions.buildSessionBaseName("///:::", start), "session");
  assert.equal(sessions.buildSessionBaseName("..", start), "session");
  assert.equal(sessions.buildSessionBaseName("", start, { datePrefix: true }), "2026-12-15 session");
});

test("sessions resolveSessionPath appends numeric suffix on collision", () => {
  const taken = new Set(["sessions/Deep work.md", "sessions/Deep work 2.md"]);
  const exists = (p) => taken.has(p);
  assert.equal(sessions.resolveSessionPath("sessions", "Fresh", exists), "sessions/Fresh.md");
  assert.equal(sessions.resolveSessionPath("sessions/", "Deep work", exists), "sessions/Deep work 3.md");
  assert.equal(sessions.resolveSessionPath("", "Root note", () => false), "Root note.md");
});

test("sessions buildSessionFrontmatter formats YAML with default and custom properties", () => {
  const start = new Date(2026, 11, 15, 9, 0);
  const end = new Date(2026, 11, 15, 10, 30);
  const now = new Date(2026, 11, 15, 12, 0);

  const defaultOut = sessions.buildSessionFrontmatter({
    start,
    end,
    startProp: "started",
    endProp: "ended",
    taskPath: "projects/alpha/tasks/(T) Fix bug.md",
    project: "[[projects/alpha/alpha]]",
    sessionType: "session",
    now,
  });
  assert.equal(
    defaultOut,
    [
      "---",
      "type: session",
      "started: 2026-12-15T09:00",
      "ended: 2026-12-15T10:30",
      'task: "[[projects/alpha/tasks/(T) Fix bug]]"',
      'project: "[[projects/alpha/alpha]]"',
      "created: 2026-12-15",
      "creator: human",
      'description: ""',
      "---",
      "",
    ].join("\n")
  );

  const customOut = sessions.buildSessionFrontmatter({
    start,
    end,
    startProp: "begin",
    endProp: null,
    taskPath: "tasks/One.md",
    project: "",
    sessionType: "work-block",
    properties: { type: "kind", project: "proj", created: "date", description: "summary" },
    now,
  });
  assert.ok(customOut.includes("kind: work-block\n"));
  assert.ok(customOut.includes("begin: 2026-12-15T09:00\n"));
  assert.ok(customOut.includes("ended: 2026-12-15T10:30\n"));
  assert.ok(customOut.includes('proj: ""\n'));
  assert.ok(customOut.includes("date: 2026-12-15\n"));
  assert.ok(customOut.includes('summary: ""\n'));
});

test("sessions filterOpenTasks filters by type, closed statuses, and sorts by mtime", () => {
  const files = [
    { path: "a.md", stat: { mtime: 100 } },
    { path: "b.md", stat: { mtime: 300 } },
    { path: "c.md", stat: { mtime: 200 } },
    { path: "d.md", stat: { mtime: 400 } },
    { path: "e.md", stat: { mtime: 500 } },
  ];
  const fmMap = {
    "a.md": { type: "task", status: "Todo" },
    "b.md": { type: "task", status: "In Progress" },
    "c.md": { type: "task", status: "done" },
    "d.md": { type: "task", status: ["Cancelled"] },
    "e.md": { type: "note", status: "Todo" },
  };
  const getFm = (f) => fmMap[f.path];

  const withType = sessions.filterOpenTasks(files, getFm, {
    requireType: true,
    typeProp: "type",
    taskType: "task",
    statusProp: "status",
    closedStatuses: ["Done", "Cancelled"],
  });
  assert.deepEqual(withType.map((f) => f.path), ["b.md", "a.md"]);

  const fromKind = sessions.filterOpenTasks(files.slice(0, 4), getFm, {
    requireType: false,
    statusProp: "status",
    closedStatuses: ["Done", "Cancelled"],
  });
  assert.deepEqual(fromKind.map((f) => f.path), ["b.md", "a.md"]);
});

test("sessions getOpenTasks reuses tasks kind when ok and falls back to taskType otherwise", () => {
  const f1 = { path: "t1.md", basename: "(T) One", stat: { mtime: 20 } };
  const f2 = { path: "t2.md", basename: "(T) Two", stat: { mtime: 10 } };
  const f3 = { path: "note.md", basename: "Note", stat: { mtime: 30 } };
  const fmMap = {
    "t1.md": { status: "In Progress" },
    "t2.md": { type: "task", status: "Todo" },
    "note.md": { type: "note", status: "Todo" },
  };
  const makePlugin = (kindOk) => ({
    app: {
      vault: { getMarkdownFiles: () => [f1, f2, f3] },
      metadataCache: { getFileCache: (f) => ({ frontmatter: fmMap[f.path] }) },
    },
    lib: {
      kind: () => (kindOk ? { ok: true, files: () => [f1, f2] } : { ok: false, files: () => [] }),
    },
    settings: {
      properties: { type: "type", status: "status" },
      sessions: { taskType: "task", closedStatuses: ["Done", "Cancelled"] },
    },
  });

  // With kind ok, f1 is included even without type: task.
  assert.deepEqual(sessions.getOpenTasks(makePlugin(true)).map((f) => f.path), ["t1.md", "t2.md"]);
  // Without kind ok, falls back to type === "task".
  assert.deepEqual(sessions.getOpenTasks(makePlugin(false)).map((f) => f.path), ["t2.md"]);
});

test("sessions hook lifecycle installs on enable, adds menu item, and restores on disable", () => {
  class FakeMenu {
    constructor() { this.items = []; }
    addItem(fn) {
      const item = {
        titleEl: { textContent: "" },
        setTitle(t) { this.titleEl.textContent = t; return this; },
        setIcon() { return this; },
        onClick(cb) { this.cb = cb; return this; },
      };
      fn(item);
      this.items.push(item);
    }
    showAtMouseEvent() { return "shown"; }
  }
  const origMenuShow = FakeMenu.prototype.showAtMouseEvent;

  class FakeCalendarView {
    constructor(viewOptions) { this.viewOptions = viewOptions; }
    handleDateSelect() {
      const m = new FakeMenu();
      m.addItem((it) => it.setTitle("Create task"));
      return m.showAtMouseEvent({});
    }
  }
  const origSelect = FakeCalendarView.prototype.handleDateSelect;
  const origFactory = (opts) => new FakeCalendarView(opts);
  const registration = { factory: origFactory };

  let rebuilt = 0;
  const plugin = {
    obsidian: { Menu: FakeMenu },
    app: {
      internalPlugins: {
        getPluginById: (id) => (id === "bases" ? { instance: { registrations: { tasknotesCalendar: registration } } } : null),
      },
      workspace: {
        onLayoutReady: (fn) => fn(),
        iterateAllLeaves: (fn) =>
          fn({
            view: { containerEl: { querySelector: (s) => (s === ".advanced-calendar-view" ? {} : null) } },
            rebuildView: () => { rebuilt += 1; },
          }),
      },
    },
    settings: { sessions: { enabled: false } },
  };

  // Off by default: factory untouched.
  const ctrl = sessions.installCalendarSessions(plugin, { maxAttempts: 0 });
  assert.equal(registration.factory, origFactory);
  assert.equal(rebuilt, 0);

  // Enable: hooks factory and rebuilds open calendar leaf.
  plugin.settings.sessions.enabled = true;
  ctrl.sync();
  assert.notEqual(registration.factory, origFactory);
  assert.equal(rebuilt, 1);

  const view = registration.factory({
    showPropertyBasedEvents: true,
    startDateProperty: "note.started",
    endDateProperty: "note.ended",
  });
  assert.notEqual(FakeCalendarView.prototype.handleDateSelect, origSelect);

  // Time-range selection injects "Create session" and restores Menu.prototype.showAtMouseEvent.
  view.handleDateSelect({
    allDay: false,
    start: new Date(2026, 11, 15, 9, 0),
    end: new Date(2026, 11, 15, 10, 0),
  });
  assert.deepEqual(ctrl.getState().lastMenuTitles, ["Create task", "Create session"]);
  assert.equal(FakeMenu.prototype.showAtMouseEvent, origMenuShow);

  // All-day selection does not inject item.
  ctrl.getState().lastMenuTitles = null;
  view.handleDateSelect({
    allDay: true,
    start: new Date(2026, 11, 15, 0, 0),
    end: new Date(2026, 11, 16, 0, 0),
  });
  assert.equal(ctrl.getState().lastMenuTitles, null);

  // Disable restores original factory, prototype method, and menu method.
  plugin.settings.sessions.enabled = false;
  ctrl.sync();
  assert.equal(registration.factory, origFactory);
  assert.equal(FakeCalendarView.prototype.handleDateSelect, origSelect);
  assert.equal(FakeMenu.prototype.showAtMouseEvent, origMenuShow);
});

test("sessions degrades silently when TaskNotes is absent with at most one debug log", () => {
  const debugLogs = [];
  const origDebug = console.debug;
  console.debug = (...args) => debugLogs.push(args.join(" "));
  try {
    const plugin = {
      obsidian: {},
      app: {
        internalPlugins: { getPluginById: () => null },
        workspace: { onLayoutReady: (fn) => fn() },
      },
      settings: { sessions: { enabled: true } },
    };
    const ctrl = sessions.installCalendarSessions(plugin, { maxAttempts: 0 });
    ctrl.hookFactory(0);
    assert.equal(debugLogs.length, 1);
    ctrl.unload();
  } finally {
    console.debug = origDebug;
  }
});

test("settings normalizes sessions and rewrites sessions.folder on rename", () => {
  const norm = settingsMod.normalizeSettings({
    sessions: {
      enabled: true,
      folder: "/my-sessions/",
      sessionType: " work ",
      taskType: " todo ",
      closedStatuses: ["Done", "  Archived  ", ""],
      datePrefix: true,
    },
  });
  assert.deepEqual(norm.sessions, {
    enabled: true,
    folder: "my-sessions",
    sessionType: "work",
    taskType: "todo",
    closedStatuses: ["Done", "Archived"],
    datePrefix: true,
  });
  const changed = settingsMod.applyRenameToSettings(norm, "my-sessions", "archive/sessions");
  assert.equal(changed, true);
  assert.equal(norm.sessions.folder, "archive/sessions");
});

const kanbanSums = require("../src/kanban-sums.js");

test("kanban-sums sums lane paths skipping missing, empty, boolean, and non-numeric values", () => {
  const fm = {
    "a.md": { est: 30 },
    "b.md": { est: "45" },
    "c.md": { est: "bad" },
    "d.md": { est: null },
    "e.md": { est: "" },
    "f.md": { est: true },
    "g.md": { est: 15.5 },
    "h.md": {},
  };
  const paths = ["a.md", "b.md", "c.md", "d.md", "e.md", "f.md", "g.md", "h.md", "missing.md"];
  assert.equal(kanbanSums.sumLaneProperty(paths, "est", (p) => fm[p]), 90.5);
  assert.equal(kanbanSums.sumLaneProperty([], "est", (p) => fm[p]), 0);
});

test("kanban-sums formats raw and hours sums", () => {
  assert.equal(kanbanSums.formatLaneSum(0, false), "\u03A3 0");
  assert.equal(kanbanSums.formatLaneSum(90, false), "\u03A3 90");
  assert.equal(kanbanSums.formatLaneSum(90, true), "\u03A3 1.5h");
  assert.equal(kanbanSums.formatLaneSum(45, true), "\u03A3 0.8h");
  assert.equal(kanbanSums.formatLaneSum(120, true), "\u03A3 2h");
});

test("kanban-sums collects lane paths with and without swimlanes", () => {
  const scopes = new Map([
    ["Now", ["a.md", "b.md"]],
    ["Next", ["c.md"]],
  ]);
  const plainView = {
    swimLanePropertyId: null,
    sortScopeTaskPaths: scopes,
    getVisibleSortScopePaths: (key) => scopes.get(key) || [],
  };
  assert.deepEqual([...kanbanSums.collectLanePaths(plainView, "Now")], ["a.md", "b.md"]);
  assert.deepEqual([...kanbanSums.collectLanePaths(plainView, "Done")], []);

  const swimView = {
    swimLanePropertyId: "note.priority",
    sortScopeTaskPaths: new Map([
      ["High::Now", ["a.md", "b.md"]],
      ["Low::Now", ["b.md", "c.md"]],
      ["High::Next", ["d.md"]],
    ]),
  };
  assert.deepEqual([...kanbanSums.collectLanePaths(swimView, "Now")], ["a.md", "b.md", "c.md"]);
  assert.deepEqual([...kanbanSums.collectLanePaths(swimView, "Next")], ["d.md"]);
});

test("kanban-sums readSumConfig opts in only when laneSumProperty is set", () => {
  const makeView = (opts) => ({ config: { get: (k) => opts[k] } });
  assert.equal(kanbanSums.readSumConfig(makeView({})), null);
  assert.equal(kanbanSums.readSumConfig(makeView({ laneSumAsHours: true })), null);
  assert.equal(kanbanSums.readSumConfig(makeView({ laneSumProperty: "note." })), null);
  assert.deepEqual(kanbanSums.readSumConfig(makeView({ laneSumProperty: "note.est" })), {
    prop: "est",
    asHours: false,
  });
  assert.deepEqual(
    kanbanSums.readSumConfig(makeView({ laneSumProperty: "note.est", laneSumAsHours: true })),
    { prop: "est", asHours: true }
  );
  assert.deepEqual(
    kanbanSums.readSumConfig(makeView({ laneSumProperty: "est", laneSumAsHours: "true" })),
    { prop: "est", asHours: false }
  );
});

test("kanban-sums lifecycle installs on enable, renders/updates sums, and restores on disable", () => {
  const createdSpans = [];
  const makeSpan = () => {
    const el = {
      dataset: {},
      attrs: {},
      textContent: "",
      isConnected: true,
      removed: false,
      setText(t) { this.textContent = t; },
      setAttribute(k, v) { this.attrs[k] = v; },
      remove() { this.isConnected = false; this.removed = true; },
    };
    createdSpans.push(el);
    return el;
  };
  const makeHeader = () => {
    const insertedAfter = [];
    const countEl = {
      insertAdjacentElement(pos, el) { insertedAfter.push([pos, el]); },
    };
    return {
      insertedAfter,
      querySelector: (sel) => (sel === ".kanban-view__column-count" ? countEl : null),
      createSpan: (className) => {
        assert.equal(className, kanbanSums.SUM_CLASS);
        return makeSpan();
      },
    };
  };

  class FakeKanbanView {
    constructor(opts, scopes) {
      this.config = { get: (k) => opts[k] };
      this.sortScopeTaskPaths = scopes;
      this.swimLanePropertyId = null;
      this.boardEl = {
        querySelectorAll: (sel) => (sel === `.${kanbanSums.SUM_CLASS}` ? createdSpans.filter((s) => s.isConnected) : []),
      };
    }
    getVisibleSortScopePaths(key) { return this.sortScopeTaskPaths.get(key) || []; }
    renderColumnCount() { return "rendered"; }
    updateColumnCountDisplay() { return "updated"; }
  }
  const origRender = FakeKanbanView.prototype.renderColumnCount;
  const origUpdate = FakeKanbanView.prototype.updateColumnCountDisplay;
  const origFactory = (opts, scopes) => new FakeKanbanView(opts, scopes);
  const registration = { factory: origFactory };

  const fm = {
    "a.md": { est: 30 },
    "b.md": { est: 60 },
    "c.md": { est: 30 },
  };
  const fakeDoc = {
    querySelectorAll: (sel) => (sel === `.${kanbanSums.SUM_CLASS}` ? createdSpans.filter((s) => s.isConnected) : []),
  };
  const queuedTimers = [];
  let nextTimerId = 1;
  let rebuilt = 0;
  const plugin = {
    app: {
      internalPlugins: {
        getPluginById: (id) => (id === "bases" ? { instance: { registrations: { tasknotesKanban: registration } } } : null),
      },
      metadataCache: { getCache: (p) => (fm[p] ? { frontmatter: fm[p] } : null) },
      workspace: {
        onLayoutReady: (fn) => fn(),
        iterateAllLeaves: (fn) =>
          fn({
            view: { containerEl: { querySelector: (s) => (s.includes(".kanban-view__column") ? {} : null) } },
            rebuildView: () => { rebuilt += 1; },
          }),
      },
    },
    settings: { kanban: { laneSums: false } },
  };

  // Off by default: factory untouched.
  const ctrl = kanbanSums.installKanbanLaneSums(plugin, {
    maxAttempts: 0,
    document: fakeDoc,
    setTimeout: (fn) => { const id = nextTimerId++; queuedTimers.push({ id, fn }); return id; },
    clearTimeout: (id) => {
      const idx = queuedTimers.findIndex((t) => t.id === id);
      if (idx >= 0) queuedTimers.splice(idx, 1);
    },
  });
  assert.equal(registration.factory, origFactory);
  assert.equal(rebuilt, 0);

  // Enable: wraps factory and rebuilds open kanban leaf.
  plugin.settings.kanban.laneSums = true;
  ctrl.sync();
  assert.notEqual(registration.factory, origFactory);
  assert.equal(rebuilt, 1);

  // View without laneSumProperty does not add a span.
  const optOutView = registration.factory({}, new Map([["Now", ["a.md"]]]));
  assert.notEqual(FakeKanbanView.prototype.renderColumnCount, origRender);
  assert.notEqual(FakeKanbanView.prototype.updateColumnCountDisplay, origUpdate);
  const optOutHeader = makeHeader();
  optOutView.renderColumnCount(optOutHeader, "Now", 1);
  assert.equal(createdSpans.length, 0);

  // View with laneSumProperty renders span after count, updates on deferred tick and updateColumnCountDisplay.
  const scopes = new Map([["Now", []]]);
  const optInView = registration.factory({ laneSumProperty: "note.est", laneSumAsHours: true }, scopes);
  const header = makeHeader();
  optInView.renderColumnCount(header, "Now", 2);
  assert.equal(createdSpans.length, 1);
  assert.equal(header.insertedAfter.length, 1);
  assert.equal(header.insertedAfter[0][0], "afterend");
  assert.equal(createdSpans[0].textContent, "\u03A3 0h");
  assert.equal(createdSpans[0].attrs["aria-label"], "Sum of est");

  // Simulate lane contents registered after header draw, then fire deferred timer.
  scopes.set("Now", ["a.md", "b.md"]);
  assert.equal(queuedTimers.length, 1);
  queuedTimers.shift().fn();
  assert.equal(createdSpans[0].textContent, "\u03A3 1.5h");

  // Simulate card added and updateColumnCountDisplay called.
  scopes.set("Now", ["a.md", "b.md", "c.md"]);
  optInView.updateColumnCountDisplay("Now");
  assert.equal(createdSpans[0].textContent, "\u03A3 2h");

  // Disable restores factory, both prototype methods, and removes spans.
  plugin.settings.kanban.laneSums = false;
  ctrl.sync();
  assert.equal(registration.factory, origFactory);
  assert.equal(FakeKanbanView.prototype.renderColumnCount, origRender);
  assert.equal(FakeKanbanView.prototype.updateColumnCountDisplay, origUpdate);
  assert.equal(createdSpans[0].removed, true);
  assert.equal(createdSpans[0].isConnected, false);
});

test("kanban-sums degrades silently when TaskNotes is absent or internals changed with at most one debug log", () => {
  const debugLogs = [];
  const origDebug = console.debug;
  console.debug = (...args) => debugLogs.push(args.join(" "));
  try {
    const missingPlugin = {
      app: {
        internalPlugins: { getPluginById: () => null },
        workspace: { onLayoutReady: (fn) => fn() },
      },
      settings: { kanban: { laneSums: true } },
    };
    const ctrl1 = kanbanSums.installKanbanLaneSums(missingPlugin, { maxAttempts: 0 });
    ctrl1.hookFactory(0);
    assert.equal(debugLogs.length, 1);
    ctrl1.unload();

    debugLogs.length = 0;
    const reg = { factory: () => ({}) };
    const changedPlugin = {
      app: {
        internalPlugins: {
          getPluginById: (id) => (id === "bases" ? { instance: { registrations: { tasknotesKanban: reg } } } : null),
        },
        workspace: { onLayoutReady: (fn) => fn() },
      },
      settings: { kanban: { laneSums: true } },
    };
    const ctrl2 = kanbanSums.installKanbanLaneSums(changedPlugin, { maxAttempts: 0 });
    reg.factory();
    reg.factory();
    assert.equal(debugLogs.length, 1);
    ctrl2.unload();
  } finally {
    console.debug = origDebug;
  }
});

test("settings normalizes kanban.laneSums with false default", () => {
  assert.deepEqual(settingsMod.normalizeSettings({}).kanban, { laneSums: false });
  assert.deepEqual(settingsMod.normalizeSettings({ kanban: { laneSums: true } }).kanban, { laneSums: true });
  assert.deepEqual(settingsMod.normalizeSettings({ kanban: { laneSums: "yes" } }).kanban, { laneSums: false });
});

let failed = 0;
for (const [name, fn] of tests) {
  try { await fn(); console.log("ok   " + name); } catch (err) { failed += 1; console.log("FAIL " + name + "\n" + err.stack); }
}
console.log(`${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
