"use strict";

const { notify, getPrompts, ensureFolder, normalizeStatusStr, isTFile } = require("../command-utils.js");

function isUnderFolder(filePath, folderPath) {
  if (!folderPath) return false;
  return filePath === folderPath || filePath.startsWith(`${folderPath}/`);
}

function stripWikilinkTarget(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const match = trimmed.match(/^\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]$/);
  const inner = match ? match[1] : trimmed;
  return inner.trim().replace(/^\/+|\/+$/g, "").replace(/\.md$/i, "");
}

function makeProjectInfo(file) {
  const filePath = String(file.path || "");
  const lastSlash = filePath.lastIndexOf("/");
  const dirPath = file.parent?.path ?? (lastSlash >= 0 ? filePath.slice(0, lastSlash) : "");
  const root = filePath.split("/")[0] || "";
  const slug = file.parent?.name || dirPath.split("/").pop() || file.basename || "";
  const linkTarget = filePath.replace(/\.md$/i, "");
  return {
    root,
    slug,
    dirPath,
    cockpitPath: filePath,
    linkTarget,
    link: `[[${linkTarget}]]`,
  };
}

function getTaskNotesProjectsKey(app) {
  const mapped = app?.plugins?.plugins?.tasknotes?.settings?.fieldMapping?.projects;
  return typeof mapped === "string" && mapped.trim() ? mapped.trim() : "projects";
}

function isTaskFile(file, app, projectRoots, archiveBase, taskPathSet, fmKeys, obsidian) {
  if (!isTFile(file, obsidian) || file.extension !== "md") return false;
  if (isUnderFolder(file.path, archiveBase)) return false;
  if (taskPathSet.has(file.path)) return true;
  const typeKey = fmKeys?.type || "type";
  const fm = app.metadataCache.getFileCache(file)?.frontmatter;
  if (normalizeStatusStr(fm?.[typeKey]).toLowerCase() === "task") return true;
  const parts = file.path.split("/");
  if (parts.length >= 4 && projectRoots.has(parts[0]) && parts[2] === "tasks") return true;
  return file.name.startsWith("(T)");
}

function detectActiveProjectSlug(app, projectRoots) {
  const active = app.workspace.getActiveFile();
  if (!active) return "";
  const parts = active.path.split("/");
  return parts.length >= 3 && projectRoots.has(parts[0]) ? parts[1] : "";
}

function getProjects(app, W, archiveBase) {
  const projectsKind = W.kind("projects");
  const primaryRoot = projectsKind.folder();
  const fmStatusKey = W.map.value("fm_status") || W.map.value("frontmatter_keys")?.status || "status";
  const statuses = W.map.value("statuses") || [];
  const inactive = new Set(
    [statuses[4], statuses[5], "done", "cancelled", "archived"]
      .filter(Boolean)
      .map((s) => String(s).trim().toLowerCase())
  );

  const nonArchivedFiles = projectsKind.files().filter((f) => !isUnderFolder(f.path, archiveBase));
  const all = nonArchivedFiles.map(makeProjectInfo);
  const active = nonArchivedFiles
    .filter((f) => {
      const rawStatus = fmStatusKey ? app.metadataCache.getFileCache(f)?.frontmatter?.[fmStatusKey] : "";
      return !inactive.has(normalizeStatusStr(rawStatus).toLowerCase());
    })
    .map(makeProjectInfo)
    .sort((a, b) => {
      if (a.root !== b.root) return a.root === primaryRoot ? -1 : 1;
      return a.slug.localeCompare(b.slug);
    });

  return { all, active, primaryRoot };
}

function resolveDestination(file, targetProject, projectRoots) {
  const parts = String(file.path || "").split("/");
  if (parts.length >= 4 && projectRoots.has(parts[0]) && parts[2] === "tasks") {
    return `${targetProject.dirPath}/tasks/${parts.slice(3).join("/")}`;
  }
  return `${targetProject.dirPath}/tasks/${file.name}`;
}

function buildProjectLinkMatchers(allProjects, projectRoots, app, sourcePath) {
  const cockpitPaths = new Set(allProjects.map((p) => p.cockpitPath));
  const linkTargets = new Set(allProjects.map((p) => p.linkTarget));
  const dirPaths = new Set(allProjects.map((p) => p.dirPath));
  const slugs = new Set(allProjects.map((p) => p.slug));

  function linkMatches(raw, project) {
    const target = stripWikilinkTarget(raw);
    if (!target || !project) return false;
    if (target === project.linkTarget || target === project.dirPath) return true;
    if (app?.metadataCache?.getFirstLinkpathDest) {
      const resolved = app.metadataCache.getFirstLinkpathDest(target, sourcePath);
      if (resolved) return resolved.path === project.cockpitPath;
    }
    return !target.includes("/") && target === project.slug;
  }

  function isProjectLink(raw) {
    const target = stripWikilinkTarget(raw);
    if (!target) return false;
    if (linkTargets.has(target) || dirPaths.has(target)) return true;
    const parts = target.split("/");
    if (parts.length === 2 && projectRoots.has(parts[0])) return true;
    if (parts.length === 3 && projectRoots.has(parts[0]) && parts[1] === parts[2]) return true;
    if (app?.metadataCache?.getFirstLinkpathDest) {
      const resolved = app.metadataCache.getFirstLinkpathDest(target, sourcePath);
      if (resolved) return cockpitPaths.has(resolved.path);
    }
    return !target.includes("/") && slugs.has(target);
  }

  return { linkMatches, isProjectLink };
}

function frontmatterMatchesProject(fm, { projectKey, projectsListKey, targetProject, linkMatches, isProjectLink }) {
  if (!fm || typeof fm !== "object") return false;
  const hasProjectKey = Boolean(projectKey) && Object.prototype.hasOwnProperty.call(fm, projectKey);
  const hasProjectsListKey =
    Boolean(projectsListKey) &&
    projectsListKey !== projectKey &&
    Object.prototype.hasOwnProperty.call(fm, projectsListKey);

  const listMatches = (raw, requirePresent) => {
    if (Array.isArray(raw)) {
      const projectEntries = raw.filter(isProjectLink);
      if (projectEntries.length === 0) return !requirePresent;
      return projectEntries.every((e) => linkMatches(e, targetProject));
    }
    if (typeof raw === "string") {
      if (!isProjectLink(raw)) return !requirePresent;
      return linkMatches(raw, targetProject);
    }
    return !requirePresent;
  };

  if (hasProjectsListKey && !hasProjectKey) {
    return listMatches(fm[projectsListKey], true);
  }
  if (hasProjectKey) {
    const val = fm[projectKey];
    const mainOk = Array.isArray(val) ? listMatches(val, true) : linkMatches(val, targetProject);
    if (!mainOk) return false;
    return hasProjectsListKey ? listMatches(fm[projectsListKey], false) : true;
  }
  return false;
}

function updateProjectFrontmatter(fm, { projectKey, projectsListKey, targetLink, isProjectLink }) {
  const hasProjectKey = Boolean(projectKey) && Object.prototype.hasOwnProperty.call(fm, projectKey);
  const hasProjectsListKey =
    Boolean(projectsListKey) &&
    projectsListKey !== projectKey &&
    Object.prototype.hasOwnProperty.call(fm, projectsListKey);

  const updateList = (raw, insertIfMissing) => {
    if (Array.isArray(raw)) {
      const next = [];
      let replaced = false;
      for (const entry of raw) {
        if (isProjectLink(entry)) {
          if (!replaced) {
            next.push(targetLink);
            replaced = true;
          }
        } else if (entry !== targetLink) {
          next.push(entry);
        }
      }
      if (!replaced && insertIfMissing && !next.includes(targetLink)) {
        next.push(targetLink);
      }
      return { value: next, changed: replaced || insertIfMissing };
    }
    if (typeof raw === "string") {
      if (insertIfMissing || isProjectLink(raw)) {
        return { value: targetLink, changed: true };
      }
      return { value: raw, changed: false };
    }
    if (insertIfMissing) {
      return { value: [targetLink], changed: true };
    }
    return { value: raw, changed: false };
  };

  if (hasProjectsListKey && !hasProjectKey) {
    fm[projectsListKey] = updateList(fm[projectsListKey], true).value;
    return fm;
  }

  if (hasProjectKey) {
    if (Array.isArray(fm[projectKey])) {
      fm[projectKey] = updateList(fm[projectKey], true).value;
    } else {
      fm[projectKey] = targetLink;
    }
    if (hasProjectsListKey) {
      const res = updateList(fm[projectsListKey], false);
      if (res.changed) fm[projectsListKey] = res.value;
    }
    return fm;
  }

  if (projectKey) {
    fm[projectKey] = targetLink;
  } else if (projectsListKey) {
    fm[projectsListKey] = [targetLink];
  }
  return fm;
}

function findProjectBySpec(rawSpec, projects) {
  if (typeof rawSpec !== "string") return null;
  const cleaned = stripWikilinkTarget(rawSpec);
  if (!cleaned) return null;
  const exact = projects.find(
    (p) => p.dirPath === cleaned || p.linkTarget === cleaned || p.cockpitPath === rawSpec.trim()
  );
  if (exact) return exact;
  if (!cleaned.includes("/")) {
    const bySlug = projects.filter((p) => p.slug === cleaned);
    if (bySlug.length === 1) return bySlug[0];
  }
  return null;
}

async function run(plugin, opts = {}) {
  const { app, obsidian, lib: W } = plugin;
  const { variables } = opts;
  const prompts = getPrompts(plugin, opts);

  const projectsKind = W.kind("projects");
  if (!projectsKind.ok) {
    notify(plugin, `Move Task: ${projectsKind.error || "Projects kind is not configured."}`, 6000);
    return;
  }

  const projectRoots = new Set(projectsKind.folders());
  const archiveBase = W.map.folders("archive_folders")[0] || "";
  const fmKeys = W.map.value("frontmatter_keys") || {};
  const projectKey = W.map.value("fm_project") || fmKeys.project || "project";
  const projectsListKey = getTaskNotesProjectsKey(app);

  const activeTaskFiles = W.kind("tasks")
    .files()
    .filter((f) => !isUnderFolder(f.path, archiveBase));
  const taskPathSet = new Set(activeTaskFiles.map((f) => f.path));

  let taskFile = null;
  if (typeof variables?.taskPath === "string" && variables.taskPath.trim()) {
    const candidate = app.vault.getAbstractFileByPath(variables.taskPath.trim());
    if (!isTFile(candidate, obsidian) || candidate.extension !== "md") {
      notify(plugin, `Move Task: Task not found: ${variables.taskPath}`, 6000);
      return;
    }
    if (isUnderFolder(candidate.path, archiveBase)) {
      notify(plugin, `Move Task: Task is archived: ${candidate.path}`, 5000);
      return;
    }
    taskFile = candidate;
  } else {
    const activeFile = app.workspace.getActiveFile();
    if (activeFile && isTaskFile(activeFile, app, projectRoots, archiveBase, taskPathSet, fmKeys, obsidian)) {
      taskFile = activeFile;
    } else {
      if (activeTaskFiles.length === 0) {
        notify(plugin, "Move Task: No active tasks found.", 5000);
        return;
      }
      const activeSlug = detectActiveProjectSlug(app, projectRoots);
      const scored = activeTaskFiles
        .map((f) => {
          const fm = app.metadataCache.getFileCache(f)?.frontmatter;
          const statusStr = normalizeStatusStr(fmKeys.status ? fm?.[fmKeys.status] : "");
          const parts = f.path.split("/");
          const slug = parts.length >= 3 && projectRoots.has(parts[0]) ? parts[1] : "";
          return {
            file: f,
            slug,
            statusLabel: statusStr || "no status",
            sameProject: Boolean(activeSlug && slug === activeSlug),
          };
        })
        .sort((a, b) => {
          if (a.sameProject !== b.sameProject) return a.sameProject ? -1 : 1;
          return a.file.path.localeCompare(b.file.path);
        });

      const labels = scored.map(
        (item) => `[${item.statusLabel}] ${item.slug ? `${item.slug} / ` : ""}${item.file.basename}`
      );
      try {
        const picked = await prompts.suggester(labels, scored, "Pick a task to move...");
        if (!picked) return;
        taskFile = picked.file;
      } catch {
        return;
      }
    }
  }

  const { all: allProjects, active: activeProjects, primaryRoot } = getProjects(app, W, archiveBase);
  const cacheFm = app.metadataCache.getFileCache(taskFile)?.frontmatter || {};
  const { linkMatches, isProjectLink } = buildProjectLinkMatchers(allProjects, projectRoots, app, taskFile.path);

  const isAlreadyInProject = (project) => {
    const dest = resolveDestination(taskFile, project, projectRoots);
    if (dest !== taskFile.path) return false;
    return frontmatterMatchesProject(cacheFm, {
      projectKey,
      projectsListKey,
      targetProject: project,
      linkMatches,
      isProjectLink,
    });
  };

  let targetProject = null;
  if (typeof variables?.projectPath === "string" && variables.projectPath.trim()) {
    targetProject = findProjectBySpec(variables.projectPath, allProjects);
    if (!targetProject) {
      notify(plugin, `Move Task: Project not found: ${variables.projectPath}`, 6000);
      return;
    }
  } else {
    const candidates = activeProjects.filter((p) => !isAlreadyInProject(p));
    if (candidates.length === 0) {
      notify(plugin, "Move Task: No other active projects found.", 5000);
      return;
    }
    const labels = candidates.map((p) =>
      primaryRoot && p.root !== primaryRoot ? `${p.slug} (${p.root}/)` : p.slug
    );
    try {
      targetProject = await prompts.suggester(labels, candidates, `Move "${taskFile.basename}" to project...`);
    } catch {
      return;
    }
    if (!targetProject) return;
  }

  const destPath = resolveDestination(taskFile, targetProject, projectRoots);
  const needsMove = destPath !== taskFile.path;

  if (!needsMove && isAlreadyInProject(targetProject)) {
    notify(plugin, `Move Task: "${taskFile.basename}" is already in ${targetProject.slug}.`, 4000);
    return { path: taskFile.path, project: targetProject.link, moved: false };
  }

  if (needsMove) {
    if (app.vault.getAbstractFileByPath(destPath)) {
      notify(plugin, `Move Task: Destination already exists: ${destPath}`, 6000);
      return;
    }
    const destFolder = destPath.slice(0, destPath.lastIndexOf("/"));
    await ensureFolder(app, destFolder);
    if (app.vault.getAbstractFileByPath(destPath)) {
      notify(plugin, `Move Task: Destination already exists: ${destPath}`, 6000);
      return;
    }
    await app.fileManager.renameFile(taskFile, destPath);
  }

  const postMatchers = buildProjectLinkMatchers(allProjects, projectRoots, app, taskFile.path);
  await app.fileManager.processFrontMatter(taskFile, (fm) => {
    updateProjectFrontmatter(fm, {
      projectKey,
      projectsListKey,
      targetLink: targetProject.link,
      isProjectLink: postMatchers.isProjectLink,
    });
  });

  if (needsMove) {
    notify(plugin, `Moved "${taskFile.basename}" to ${targetProject.slug}`, 5000);
  } else {
    notify(plugin, `Updated "${taskFile.basename}" project to ${targetProject.slug}`, 5000);
  }
  return { path: taskFile.path, project: targetProject.link, moved: needsMove };
}

module.exports = {
  id: "move-task",
  name: "Move task",
  run,
  _helpers: {
    stripWikilinkTarget,
    makeProjectInfo,
    resolveDestination,
    buildProjectLinkMatchers,
    frontmatterMatchesProject,
    updateProjectFrontmatter,
    findProjectBySpec,
    isTaskFile,
  },
};
