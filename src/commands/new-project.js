"use strict";

const { notify, ensureFolder } = require("../command-utils.js");

function detectActiveArea(app, W) {
  const active = app.workspace.getActiveFile();
  if (!active || active.basename === "AGENTS" || active.basename === "HUMAN") return "";
  return W.kind("areas").has(active) ? active.path : "";
}

function buildTempNoteContent(opts) {
  const lines = Object.keys(opts).map((k) => `${k}: ${JSON.stringify(opts[k])}`);
  return ["```ik-widgets", "project-wizard", ...lines, "```"].join("\n") + "\n";
}

async function run(plugin, opts = {}) {
  const { app, lib: W } = plugin;
  const { variables } = opts;

  const skipFolders = W.map.value("skip_folders") || [];
  const tmpFolder = skipFolders.find((f) => String(f).toLowerCase() === "tmp") || "";
  if (!tmpFolder) {
    notify(plugin, `New Project: ${W.map.status().warning || 'Missing "tmp" in skip folders setting.'}`, 6000);
    return null;
  }

  const defaultArea = typeof variables?.areaPath === "string" ? variables.areaPath : detectActiveArea(app, W);

  const stamp = Date.now();
  let tempPath = `${tmpFolder}/new-project-${stamp}.md`;
  let seq = 1;
  while (app.vault.getAbstractFileByPath(tempPath)) {
    tempPath = `${tmpFolder}/new-project-${stamp}-${seq++}.md`;
  }

  const viewOpts = { tempNote: tempPath };
  if (defaultArea) viewOpts.defaultArea = defaultArea;
  if (variables?.targetRoot) viewOpts.targetRoot = variables.targetRoot;
  if (variables?.skipOpen) viewOpts.skipOpen = true;

  await ensureFolder(app, tmpFolder);
  const tempFile = await app.vault.create(tempPath, buildTempNoteContent(viewOpts));

  if (variables?.openNote !== false) {
    const leaf = app.workspace.getLeaf(false);
    if (leaf) {
      await leaf.openFile(tempFile, { state: { mode: "preview" } });
    }
  }

  return tempFile;
}

module.exports = { id: "new-project", name: "New project", run, buildTempNoteContent };
