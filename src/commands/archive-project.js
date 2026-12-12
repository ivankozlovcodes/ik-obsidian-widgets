"use strict";

const { notify, getPrompts, ensureFolder, isTFile } = require("../command-utils.js");

async function run(plugin, opts = {}) {
  const { app, obsidian, lib: W } = plugin;
  const { TFolder } = obsidian;
  const { variables } = opts;
  const prompts = getPrompts(plugin, opts);

  const projectRoots = new Set(W.kind("projects").folders());
  const archiveBase = W.map.folders("archive_folders")[0] || "";
  if (!archiveBase) {
    notify(plugin, `Archive Project: ${W.map.status().warning || 'Missing "archive folders" setting.'}`, 6000);
    return;
  }
  const archiveRoot = `${archiveBase}/projects`;
  const fmKeys = W.map.value("frontmatter_keys");
  const statuses = W.map.value("statuses");
  const terminalStatuses = new Set(
    [statuses[4], statuses[5]].filter(Boolean).map((s) => String(s).trim().toLowerCase())
  );

  const activeFile = app.workspace.getActiveFile();
  if (!activeFile) {
    notify(plugin, "Archive Project: No active note.", 5000);
    return;
  }

  const projectFolder = activeFile.parent;
  const rootPath = projectFolder?.parent?.path;
  if (!projectFolder || !projectRoots.has(rootPath)) {
    const rootsLabel = [...projectRoots].map((r) => `${r}/`).join(" or ") || "a projects folder";
    notify(
      plugin,
      `Archive Project: Open a note directly inside a project folder under ${rootsLabel} (current: "${projectFolder?.path ?? ""}").`,
      6000
    );
    return;
  }

  const tasksFolder = app.vault.getAbstractFileByPath(`${projectFolder.path}/tasks`);
  if (tasksFolder instanceof TFolder) {
    const blocking = [];
    for (const child of tasksFolder.children) {
      if (!isTFile(child, obsidian) || child.extension !== "md") continue;
      const rawStatus = fmKeys.status ? app.metadataCache.getFileCache(child)?.frontmatter?.[fmKeys.status] : "";
      const normalized = typeof rawStatus === "string" ? rawStatus.trim().toLowerCase() : "";
      if (!terminalStatuses.has(normalized)) {
        blocking.push(`- ${child.name} (${rawStatus ? String(rawStatus) : "missing status"})`);
      }
    }
    if (blocking.length > 0) {
      notify(
        plugin,
        `Cannot archive "${projectFolder.name}" — ${blocking.length} incomplete task(s):\n${blocking.join("\n")}`,
        8000
      );
      return;
    }
  }

  const destPath = `${archiveRoot}/${projectFolder.name}`;
  if (app.vault.getAbstractFileByPath(destPath)) {
    notify(plugin, `Archive Project: Destination already exists: ${destPath}`, 6000);
    return;
  }

  if (variables?.skipConfirm !== true) {
    let confirmed = false;
    try {
      confirmed = await prompts.yesNoPrompt(
        `Archive project "${projectFolder.name}"?`,
        `Set status to Archived and move "${projectFolder.path}" to "${destPath}".`
      );
    } catch {
      return;
    }
    if (!confirmed) return;
  }

  await ensureFolder(app, archiveRoot);
  if (app.vault.getAbstractFileByPath(destPath)) {
    notify(plugin, `Archive Project: Destination already exists: ${destPath}`, 6000);
    return;
  }

  const expectedCockpit = app.vault.getAbstractFileByPath(`${projectFolder.path}/${projectFolder.name}.md`);
  let cockpitFile = isTFile(expectedCockpit, obsidian) ? expectedCockpit : null;
  if (!cockpitFile) {
    const activeType = fmKeys.type ? app.metadataCache.getFileCache(activeFile)?.frontmatter?.[fmKeys.type] : "";
    if (typeof activeType === "string" && activeType.trim().toLowerCase() === "project") {
      cockpitFile = activeFile;
    }
  }

  if (cockpitFile && fmKeys.status) {
    await app.fileManager.processFrontMatter(cockpitFile, (fm) => {
      fm[fmKeys.status] = "Archived";
    });
  }

  await app.fileManager.renameFile(projectFolder, destPath);
  notify(plugin, `Archived "${projectFolder.name}" to ${destPath}`, 5000);
  return destPath;
}

module.exports = { id: "archive-project", name: "Archive project", run };
