"use strict";

const {
  notify,
  getPrompts,
  ensureFolder,
  isInvalidName,
  normalizeStatusStr,
  requireTemplate,
  openAndJump,
} = require("../command-utils.js");

function makeProjectInfo(root, slug) {
  const dirPath = `${root}/${slug}`;
  return { root, slug, dirPath, cockpitPath: `${dirPath}/${slug}.md` };
}

function detectActiveProject(app, W) {
  const active = app.workspace.getActiveFile();
  if (!active) return null;
  const projectsKind = W.kind("projects");
  const parts = active.path.split("/");
  if (parts.length >= 3 && projectsKind.folders().includes(parts[0])) {
    const info = makeProjectInfo(parts[0], parts[1]);
    if (projectsKind.has(info.cockpitPath) || app.vault.getAbstractFileByPath(info.cockpitPath)) {
      return info;
    }
  }
  return null;
}

function getActiveProjects(app, W) {
  const projectsKind = W.kind("projects");
  const primaryRoot = projectsKind.folder();
  const fmStatusKey = W.map.value("fm_status");
  const statuses = W.map.value("statuses");
  const inactive = new Set(
    [statuses[4], statuses[5], "archived"].filter(Boolean).map((s) => String(s).trim().toLowerCase())
  );
  return projectsKind
    .files()
    .filter((f) => {
      const rawStatus = fmStatusKey ? app.metadataCache.getFileCache(f)?.frontmatter?.[fmStatusKey] : "";
      return !inactive.has(normalizeStatusStr(rawStatus).toLowerCase());
    })
    .map((f) => makeProjectInfo(f.path.split("/")[0], f.basename))
    .sort((a, b) => {
      if (a.root !== b.root) return a.root === primaryRoot ? -1 : 1;
      return a.slug.localeCompare(b.slug);
    });
}

function parseProjectPath(rawProjectPath, W) {
  if (typeof rawProjectPath !== "string") return null;
  const trimmed = rawProjectPath.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  const parts = trimmed.split("/");
  if (parts.length < 2 || !W.kind("projects").folders().includes(parts[0])) return null;
  const slug = parts[1];
  if (!slug || isInvalidName(slug)) return null;
  if (parts.length === 2 && slug.endsWith(".md")) return null;
  return makeProjectInfo(parts[0], slug);
}

async function run(plugin, opts = {}) {
  const { app, lib: W } = plugin;
  const { variables } = opts;
  const prompts = getPrompts(plugin, opts);
  const primaryRoot = W.kind("projects").folder();

  const tpl = requireTemplate(plugin, "New Task", "task_template");
  if (!tpl) return;

  let project = null;
  if (variables?.projectPath !== undefined) {
    project = parseProjectPath(variables.projectPath, W);
    if (!project) return;
  } else {
    project = detectActiveProject(app, W);
    if (!project) {
      const projects = getActiveProjects(app, W);
      if (projects.length === 0) {
        notify(plugin, "New Task: No active projects found.", 6000);
        return;
      }
      const labels = projects.map((p) => (primaryRoot && p.root !== primaryRoot ? `${p.slug} (${p.root}/)` : p.slug));
      try {
        project = await prompts.suggester(labels, projects);
      } catch {
        return;
      }
      if (!project) return;
    }
  }

  let rawTitle = variables?.taskTitle;
  if (rawTitle === undefined) {
    try {
      rawTitle = await prompts.inputPrompt(`New Task (${project.slug})`, "Task title (without (T) prefix)");
    } catch {
      return;
    }
  }

  const cleanTitle = (typeof rawTitle === "string" ? rawTitle : "")
    .trim()
    .replace(/^\(T\)\s*/i, "")
    .replace(/\.md$/i, "")
    .trim();
  if (!cleanTitle) return;

  if (isInvalidName(cleanTitle)) {
    notify(plugin, `New Task: Invalid task title "${cleanTitle}".`, 6000);
    return;
  }

  const taskFileName = `(T) ${cleanTitle}`;
  const taskFilePath = `${project.dirPath}/tasks/${taskFileName}.md`;
  if (app.vault.getAbstractFileByPath(taskFilePath)) {
    notify(plugin, `New Task: File already exists: ${taskFilePath}`, 6000);
    return;
  }

  const tasksFolder = await ensureFolder(app, `${project.dirPath}/tasks`);
  const createdFile = await tpl.templater.templater.create_new_note_from_template(
    tpl.templateFile,
    tasksFolder,
    taskFileName,
    false
  );

  const fmProjectKey = W.map.value("fm_project");
  if (createdFile && fmProjectKey) {
    const projectLink = `[[${project.cockpitPath.replace(/\.md$/, "")}]]`;
    await app.fileManager.processFrontMatter(createdFile, (fm) => {
      fm[fmProjectKey] = projectLink;
    });
  }

  if (createdFile && variables?.openNote !== false) {
    await openAndJump(app, createdFile, tpl.templater);
  }

  notify(plugin, `Created task: ${taskFilePath}`, 4000);
  return createdFile;
}

module.exports = { id: "new-task", name: "New task", run };
