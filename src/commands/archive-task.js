"use strict";

const { notify, getPrompts, ensureFolder, normalizeStatusStr, isTFile, isInvalidName } = require("../command-utils.js");

function todayISO(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function extractProjectSlugFromLink(rawProject, projectRoots) {
  if (typeof rawProject !== "string") return "";
  const match = rawProject.match(/\[\[([^\]|#]+)/);
  const target = (match ? match[1] : rawProject).trim().replace(/^\/+|\/+$/g, "");
  const parts = target.split("/");
  const slug = parts.length >= 2 && projectRoots.has(parts[0]) ? parts[1] : "";
  return slug === "." || slug === ".." || isInvalidName(slug) ? "" : slug;
}

function isUnderFolder(filePath, folderPath) {
  return filePath === folderPath || filePath.startsWith(`${folderPath}/`);
}

function isTaskFile(file, projectRoots, archiveBase, taskPathSet, obsidian) {
  if (!isTFile(file, obsidian) || file.extension !== "md") return false;
  if (isUnderFolder(file.path, archiveBase)) return false;
  if (taskPathSet.has(file.path)) return true;
  const parts = file.path.split("/");
  if (parts.length >= 4 && projectRoots.has(parts[0]) && parts[2] === "tasks") return true;
  return file.name.startsWith("(T)");
}

function resolveDestination(app, file, projectRoots, archiveBase, fmKeys) {
  const parts = file.path.split("/");
  if (parts.length >= 4 && projectRoots.has(parts[0]) && parts[2] === "tasks") {
    return `${archiveBase}/projects/${parts[1]}/tasks/${parts.slice(3).join("/")}`;
  }
  const fm = app.metadataCache.getFileCache(file)?.frontmatter;
  const slug = extractProjectSlugFromLink(fmKeys?.project ? fm?.[fmKeys.project] : "", projectRoots);
  return slug ? `${archiveBase}/projects/${slug}/tasks/${file.name}` : `${archiveBase}/tasks/${file.name}`;
}

function detectActiveProjectSlug(app, projectRoots) {
  const active = app.workspace.getActiveFile();
  if (!active) return "";
  const parts = active.path.split("/");
  return parts.length >= 3 && projectRoots.has(parts[0]) ? parts[1] : "";
}

async function run(plugin, opts = {}) {
  const { app, obsidian, lib: W } = plugin;
  const { variables } = opts;
  const prompts = getPrompts(plugin, opts);

  const projectRoots = new Set(W.kind("projects").folders());
  const archiveBase = W.map.folders("archive_folders")[0] || "";
  if (!archiveBase) {
    notify(plugin, `Archive Task: ${W.map.status().warning || 'Missing "archive folders" setting.'}`, 6000);
    return;
  }

  const fmKeys = W.map.value("frontmatter_keys") || {};
  const statuses = W.map.value("statuses") || [];
  const doneStatus = statuses[4] || "Done";
  const cancelledStatus = statuses[5] || "Cancelled";
  const doneLower = String(doneStatus).trim().toLowerCase();
  const cancelledLower = String(cancelledStatus).trim().toLowerCase();
  const terminalLower = new Set([doneLower, cancelledLower]);

  const activeTaskFiles = W.kind("tasks")
    .files()
    .filter((f) => !isUnderFolder(f.path, archiveBase));
  const taskPathSet = new Set(activeTaskFiles.map((f) => f.path));

  let taskFile = null;
  if (typeof variables?.taskPath === "string" && variables.taskPath.trim()) {
    const candidate = app.vault.getAbstractFileByPath(variables.taskPath.trim());
    if (!isTFile(candidate, obsidian)) {
      notify(plugin, `Archive Task: Task not found: ${variables.taskPath}`, 6000);
      return;
    }
    if (isUnderFolder(candidate.path, archiveBase)) {
      notify(plugin, `Archive Task: Already archived: ${candidate.path}`, 5000);
      return;
    }
    taskFile = candidate;
  } else {
    const activeFile = app.workspace.getActiveFile();
    if (activeFile && isTaskFile(activeFile, projectRoots, archiveBase, taskPathSet, obsidian)) {
      taskFile = activeFile;
    } else {
      if (activeTaskFiles.length === 0) {
        notify(plugin, "Archive Task: No active tasks found.", 5000);
        return;
      }
      const activeSlug = detectActiveProjectSlug(app, projectRoots);
      const scored = activeTaskFiles
        .map((f) => {
          const fm = app.metadataCache.getFileCache(f)?.frontmatter;
          const statusStr = normalizeStatusStr(fmKeys.status ? fm?.[fmKeys.status] : "");
          const statusLower = statusStr.toLowerCase();
          const parts = f.path.split("/");
          const slug = parts.length >= 3 && projectRoots.has(parts[0]) ? parts[1] : "";
          return {
            file: f,
            slug,
            statusLabel: statusStr || "no status",
            sameProject: Boolean(activeSlug && slug === activeSlug),
            isTerminal: terminalLower.has(statusLower) || statusLower === "completed",
          };
        })
        .sort((a, b) => {
          if (a.sameProject !== b.sameProject) return a.sameProject ? -1 : 1;
          if (a.isTerminal !== b.isTerminal) return a.isTerminal ? -1 : 1;
          return a.file.path.localeCompare(b.file.path);
        });

      const labels = scored.map((item) => `[${item.statusLabel}] ${item.slug ? `${item.slug} / ` : ""}${item.file.basename}`);
      try {
        const picked = await prompts.suggester(labels, scored);
        if (!picked) return;
        taskFile = picked.file;
      } catch {
        return;
      }
    }
  }

  const destPath = resolveDestination(app, taskFile, projectRoots, archiveBase, fmKeys);
  if (app.vault.getAbstractFileByPath(destPath)) {
    notify(plugin, `Archive Task: Destination already exists: ${destPath}`, 6000);
    return;
  }

  const cacheFm = app.metadataCache.getFileCache(taskFile)?.frontmatter || {};
  const rawStatus = fmKeys.status ? cacheFm[fmKeys.status] : "";
  const currentStatus = normalizeStatusStr(rawStatus);
  const currentLower = currentStatus.toLowerCase();
  const isAlreadyCanonicalTerminal = typeof rawStatus === "string" && terminalLower.has(currentLower);

  let targetStatus = null;
  if (typeof variables?.status === "string" && variables.status.trim()) {
    targetStatus = variables.status.trim();
  } else if (isAlreadyCanonicalTerminal) {
    if (variables?.skipConfirm !== true) {
      let confirmed = false;
      try {
        confirmed = await prompts.yesNoPrompt(
          `Archive task "${taskFile.basename}"?`,
          `Status is ${currentStatus}. Move "${taskFile.path}" to "${destPath}".`
        );
      } catch {
        return;
      }
      if (!confirmed) return;
    }
  } else if (variables?.skipConfirm !== true) {
    const isLegacyCompleted = currentLower === "completed";
    const statusDisplay = currentStatus || "unset";
    const options = [
      {
        label: isLegacyCompleted
          ? `Set status to ${doneStatus} (from ${statusDisplay}) and archive`
          : `Mark as ${doneStatus} and archive`,
        status: doneStatus,
      },
      { label: `Mark as ${cancelledStatus} and archive`, status: cancelledStatus },
      { label: `Keep status (${statusDisplay}) and archive`, status: null },
    ];
    let choice = null;
    try {
      choice = await prompts.suggester(
        options.map((o) => o.label),
        options
      );
    } catch {
      return;
    }
    if (!choice) return;
    targetStatus = choice.status;
  }

  const finalStatus = targetStatus ?? currentStatus;
  const finalLower = finalStatus.toLowerCase();
  const shouldStampCompletedAt = finalLower === doneLower && Boolean(fmKeys.completedAt);
  const shouldClearBlocker = terminalLower.has(finalLower) && Boolean(fmKeys.blocker);

  const destFolder = destPath.slice(0, destPath.lastIndexOf("/"));
  await ensureFolder(app, destFolder);
  if (app.vault.getAbstractFileByPath(destPath)) {
    notify(plugin, `Archive Task: Destination already exists: ${destPath}`, 6000);
    return;
  }

  if (targetStatus !== null || shouldStampCompletedAt || shouldClearBlocker) {
    await app.fileManager.processFrontMatter(taskFile, (fm) => {
      if (targetStatus !== null && fmKeys.status) fm[fmKeys.status] = targetStatus;
      if (shouldStampCompletedAt && !fm[fmKeys.completedAt]) fm[fmKeys.completedAt] = todayISO();
      if (shouldClearBlocker && fm[fmKeys.blocker]) fm[fmKeys.blocker] = "";
    });
  }

  await app.fileManager.renameFile(taskFile, destPath);
  notify(plugin, `Archived "${taskFile.basename}" to ${destPath}`, 5000);
  return destPath;
}

module.exports = { id: "archive-task", name: "Archive task", run, _helpers: { extractProjectSlugFromLink, resolveDestination } };
