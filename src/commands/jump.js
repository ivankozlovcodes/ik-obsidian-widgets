"use strict";

const { notify, getPrompts } = require("../command-utils.js");

function clip(text, maxLen = 48) {
  const s = String(text || "").trim();
  return s.length > maxLen ? `${s.slice(0, maxLen - 3)}...` : s;
}

function getProjectCockpits(app, W) {
  const projectsKind = W.kind("projects");
  const primaryRoot = projectsKind.folder();
  const fmKeys = W.map.value("frontmatter_keys");
  const statuses = W.map.value("statuses") || [];
  const doneKey = (statuses[4] || "").toLowerCase();
  const cancelKey = (statuses[5] || "").toLowerCase();

  const entries = [];
  for (const f of projectsKind.files()) {
    const fm = app.metadataCache.getFileCache(f)?.frontmatter ?? {};
    const rawStatus = Array.isArray(fm[fmKeys.status]) ? fm[fmKeys.status][0] : fm[fmKeys.status];
    const status = String(rawStatus ?? "").trim();
    const statusLower = status.toLowerCase();
    if ((doneKey && statusLower === doneKey) || (cancelKey && statusLower === cancelKey)) continue;
    const root = f.path.split("/")[0] || "";
    const isLegacy = Boolean(primaryRoot && root && root !== primaryRoot);
    const metaParts = [];
    if (status) metaParts.push(status);
    if (isLegacy) metaParts.push(root);
    const meta = metaParts.length ? ` [${metaParts.join(" | ")}]` : "";
    entries.push({
      kind: "project",
      file: f,
      path: f.path,
      slug: f.basename,
      status,
      isLegacy,
      display: `Project: ${f.basename}${meta}`,
    });
  }

  entries.sort((a, b) => {
    if (a.isLegacy !== b.isLegacy) return a.isLegacy ? 1 : -1;
    return a.slug.localeCompare(b.slug);
  });
  return entries;
}

async function buildJumpList(plugin, opts = {}) {
  const { app, lib: W } = plugin;
  const projects = getProjectCockpits(app, W);

  const scope = await W.openTasks(opts);
  const statuses = W.map.value("statuses") || [];
  const backlogKey = (statuses[0] || "").toLowerCase();
  const todoKey = (statuses[1] || "").toLowerCase();
  const inProgressKey = (statuses[2] || "").toLowerCase();
  const blockedKey = (statuses[3] || "").toLowerCase();

  const statusRank = (key) => {
    if (blockedKey && key === blockedKey) return 0;
    if (inProgressKey && key === inProgressKey) return 1;
    if (todoKey && key === todoKey) return 2;
    if (backlogKey && key === backlogKey) return 3;
    return 9;
  };

  const openTasks = scope.ok ? [...scope.tasks] : [];
  openTasks.sort((a, b) => {
    const ra = statusRank(a.statusKey);
    const rb = statusRank(b.statusKey);
    if (ra !== rb) return ra - rb;
    if (a.priorityRank !== b.priorityRank) return b.priorityRank - a.priorityRank;
    return a.title.localeCompare(b.title);
  });

  const tasks = openTasks.map((t) => {
    const isBlocked = Boolean((blockedKey && t.statusKey === blockedKey) || t.blocker);
    const statusLabel = t.status || t.rawStatus || "Open";
    let statusPart = statusLabel;
    if (isBlocked) {
      const waitTarget = t.waitsOn.people.length
        ? t.waitsOn.people.join(", ")
        : t.blocker
        ? clip(t.blocker, 40)
        : t.waitsOn.who;
      if (waitTarget) statusPart = `${statusLabel}: waiting on ${waitTarget}`;
    }
    const metaParts = [statusPart];
    if (t.project) metaParts.push(t.project);
    return {
      kind: "task",
      file: t.file,
      path: t.path,
      title: t.title,
      status: statusLabel,
      project: t.project,
      isBlocked,
      waitsOn: t.waitsOn.who,
      display: `Task: ${t.title} [${metaParts.join(" | ")}]`,
    };
  });

  const items = [...projects, ...tasks];
  return {
    ok: scope.ok,
    error: scope.error,
    projectsCount: projects.length,
    tasksCount: tasks.length,
    items,
    displayItems: items.map((item) => item.display),
    actualItems: items,
  };
}

async function run(plugin, opts = {}) {
  const { app } = plugin;
  const { variables } = opts;
  const prompts = getPrompts(plugin, opts);

  const list = await buildJumpList(plugin, variables?.base ? { base: variables.base } : {});
  if (!list.ok) {
    notify(plugin, `Jump to project or task: ${list.error}`, 6000);
  }
  if (variables?.dryRun) return list;

  if (list.items.length === 0) {
    notify(plugin, "Jump to project or task: No projects or open tasks found.", 4000);
    return null;
  }

  let chosen;
  try {
    chosen = await prompts.suggester(list.displayItems, list.actualItems, "Jump to project or task...");
  } catch {
    return null;
  }
  if (!chosen || !chosen.file) return null;

  await app.workspace.openLinkText(chosen.file.path, "", false);
  return chosen;
}

module.exports = { id: "jump", name: "Jump to project or task", run, buildJumpList };
