"use strict";

const { notify, getPrompts, ensureFolder, isInvalidName, requireTemplate, openAndJump } = require("../command-utils.js");

async function run(plugin, opts = {}) {
  const { app, obsidian, lib: W } = plugin;
  const { TFolder } = obsidian;
  const { variables } = opts;
  const prompts = getPrompts(plugin, opts);

  const resourcesKind = W.kind("resources");
  const resourcesRoot = resourcesKind.folder();
  if (!resourcesRoot) {
    notify(plugin, `New Resource: ${resourcesKind.error || "Resources kind has no folder."}`, 6000);
    return;
  }

  const tpl = requireTemplate(plugin, "New Resource", "resource_template");
  if (!tpl) return;

  let rawName = variables?.resourceName;
  if (rawName === undefined) {
    try {
      rawName = await prompts.inputPrompt("New Resource", "Resource note title (e.g. databases)");
    } catch {
      return;
    }
  }
  const resourceName = (typeof rawName === "string" ? rawName : "").trim().replace(/\.md$/i, "").trim();
  if (!resourceName) return;

  if (isInvalidName(resourceName)) {
    notify(plugin, `New Resource: Invalid note title "${resourceName}".`, 6000);
    return;
  }

  let targetFolderPath = variables?.folderPath;
  if (targetFolderPath !== undefined) {
    targetFolderPath = typeof targetFolderPath === "string" ? targetFolderPath.trim().replace(/\/+$/, "") : "";
    if (!targetFolderPath) return;
  } else {
    const subfolders = app.vault
      .getAllLoadedFiles()
      .filter((f) => {
        if (!(f instanceof TFolder)) return false;
        if (!f.path.startsWith(`${resourcesRoot}/`)) return false;
        return !f.path.split("/").some((seg) => seg.startsWith("."));
      })
      .map((f) => f.path)
      .sort((a, b) => a.localeCompare(b));

    const activeFolder = app.workspace.getActiveFile()?.parent?.path;
    let orderedFolders = [resourcesRoot, ...subfolders];
    if (activeFolder && orderedFolders.includes(activeFolder)) {
      orderedFolders = [activeFolder, ...orderedFolders.filter((p) => p !== activeFolder)];
    }

    const labels = orderedFolders.map((p) => {
      if (p === resourcesRoot) {
        return activeFolder === resourcesRoot ? `${resourcesRoot}/ (root, current)` : `${resourcesRoot}/ (root)`;
      }
      const rel = p.slice(resourcesRoot.length + 1);
      return activeFolder === p ? `${rel} (current)` : rel;
    });

    try {
      targetFolderPath = await prompts.suggester(labels, orderedFolders);
    } catch {
      return;
    }
    if (targetFolderPath === undefined) return;
  }

  const targetFilePath = `${targetFolderPath}/${resourceName}.md`;
  if (app.vault.getAbstractFileByPath(targetFilePath)) {
    notify(plugin, `New Resource: File already exists: ${targetFilePath}`, 6000);
    return;
  }

  const targetFolder = await ensureFolder(app, targetFolderPath);
  const createdFile = await tpl.templater.templater.create_new_note_from_template(
    tpl.templateFile,
    targetFolder,
    resourceName,
    false
  );

  if (createdFile && variables?.openNote !== false) {
    await openAndJump(app, createdFile, tpl.templater);
  }

  notify(plugin, `Created resource: ${targetFilePath}`, 4000);
  return createdFile;
}

module.exports = { id: "new-resource", name: "New resource", run };
