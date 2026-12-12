"use strict";

const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { notify, getPrompts, ensureFolder, requireTemplate, openAndJump } = require("../command-utils.js");

function sanitizeFileName(raw) {
  const cleaned = String(raw || "")
    .replace(/[\x00-\x1f\x7f]+/g, " ")
    .trim()
    .replace(/\.md$/i, "")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[.\-\s]+/, "")
    .replace(/[.\s]+$/, "")
    .trim();
  return !cleaned || cleaned === "." || cleaned === ".." ? "" : cleaned;
}

function sanitizeFolderSegment(raw) {
  const s = String(raw || "").trim();
  if (!s || s === "." || s === ".." || /^[.-]/.test(s) || /\.$/.test(s) || /[\x00-\x1f\x7f\\/:*?"<>|]/.test(s)) {
    return "";
  }
  return s;
}

function normalizeVaultFolder(raw, vaultBase) {
  const parts = String(raw || "").trim().replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  if (!parts.length) return "";
  const safe = [];
  for (const part of parts) {
    const seg = sanitizeFolderSegment(part);
    if (!seg) return "";
    safe.push(seg);
  }
  const norm = safe.join("/");
  if (vaultBase) {
    const parent = path.resolve(vaultBase);
    const target = path.resolve(path.join(vaultBase, norm));
    if (target !== parent && !target.startsWith(parent + path.sep)) return "";
  }
  return norm;
}

function resolveTargetFolder(issuesRoot, rawFolder) {
  const trimmed = String(rawFolder || "").trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed || trimmed === issuesRoot) return issuesRoot;
  const rel = trimmed.startsWith(`${issuesRoot}/`) ? trimmed.slice(issuesRoot.length + 1) : trimmed;
  const parts = rel.split("/").filter(Boolean);
  if (!parts.length) return issuesRoot;
  const safe = [];
  for (const part of parts) {
    const seg = sanitizeFolderSegment(part);
    if (!seg) return "";
    safe.push(seg);
  }
  return `${issuesRoot}/${safe.join("/")}`;
}

function detectProjectFromPath(app, W, filePath) {
  if (!filePath) return "";
  const projectsKind = W.kind("projects");
  const parts = filePath.split("/");
  if (parts.length < 3 || !projectsKind.folders().includes(parts[0])) return "";
  const cockpitPath = `${parts[0]}/${parts[1]}/${parts[1]}.md`;
  if (projectsKind.has(cockpitPath) || app.vault.getAbstractFileByPath(cockpitPath)) {
    return `${parts[0]}/${parts[1]}/${parts[1]}`;
  }
  return "";
}

function resolveAttachmentFolder(app, variables) {
  const vaultBase = app.vault.adapter.basePath;
  if (variables?.attachmentFolder !== undefined) {
    return normalizeVaultFolder(variables.attachmentFolder, vaultBase);
  }
  const configured = typeof app.vault.getConfig === "function" ? app.vault.getConfig("attachmentFolderPath") : "";
  if (typeof configured === "string") {
    const safe = normalizeVaultFolder(configured, vaultBase);
    if (safe) return safe;
  }
  return "_/resources";
}

function formatImageTimestamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

function nextImagePaths(app, attachmentFolder, date = new Date()) {
  const baseName = `Pasted image ${formatImageTimestamp(date)}`;
  const vaultBase = app.vault.adapter.basePath;
  let candidate = `${attachmentFolder}/${baseName}.png`;
  let seq = 1;
  while (app.vault.getAbstractFileByPath(candidate) || fs.existsSync(path.join(vaultBase, candidate))) {
    candidate = `${attachmentFolder}/${baseName} ${seq++}.png`;
  }
  return { vaultPath: candidate, absPath: path.join(vaultBase, candidate) };
}

function safeUnlink(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // Ignore cleanup errors.
  }
}

async function captureAreaScreenshot(absPath, captureFn) {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  let failed = false;
  if (typeof captureFn === "function") {
    try {
      await captureFn(absPath);
    } catch {
      failed = true;
    }
  } else {
    failed = await new Promise((resolve) => {
      execFile("/usr/sbin/screencapture", ["-i", absPath], { windowsHide: true }, (err) => resolve(Boolean(err)));
    });
  }
  try {
    if (failed || !fs.existsSync(absPath) || fs.statSync(absPath).size <= 0) {
      safeUnlink(absPath);
      return false;
    }
    return true;
  } catch {
    safeUnlink(absPath);
    return false;
  }
}

function saveClipboardScreenshot(absPath, clipboardReadImage) {
  let img = null;
  try {
    img = typeof clipboardReadImage === "function" ? clipboardReadImage() : require("electron").clipboard.readImage();
  } catch {
    return false;
  }
  if (!img || typeof img.isEmpty !== "function" || img.isEmpty()) return false;
  const pngBuffer = img.toPNG();
  if (!pngBuffer || pngBuffer.length === 0) return false;
  try {
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, pngBuffer);
    if (fs.statSync(absPath).size <= 0) {
      safeUnlink(absPath);
      return false;
    }
    return true;
  } catch {
    safeUnlink(absPath);
    return false;
  }
}

function populateWhereSection(content, sourcePath, screenshotVaultPath) {
  const lines = [];
  if (sourcePath) lines.push(`[[${sourcePath.replace(/\.md$/i, "")}]]`);
  if (screenshotVaultPath) lines.push(`![[${screenshotVaultPath}]]`);
  if (!lines.length) return content;

  const block = `${lines.join("\n")}\n`;
  if (/^# Where[ \t]*\r?\n/m.test(content)) {
    return content.replace(/^(# Where[ \t]*\r?\n)/m, (_, heading) => `${heading}${block}`);
  }
  const sep = content.endsWith("\n") ? "\n" : "\n\n";
  return `${content}${sep}# Where\n${block}`;
}

async function run(plugin, opts = {}) {
  const { app, lib: W } = plugin;
  const { variables } = opts;
  const prompts = getPrompts(plugin, opts);

  // Remember the active note path before any prompt opens.
  const rememberedSourcePath =
    variables?.sourcePath !== undefined ? String(variables.sourcePath || "").trim() : app.workspace.getActiveFile()?.path || "";

  const vaultBase = app.vault.adapter.basePath;
  let issuesRoot = W.kind("issues").folder();
  if (variables?.targetRoot !== undefined) {
    issuesRoot = normalizeVaultFolder(variables.targetRoot, vaultBase);
    if (!issuesRoot) {
      notify(plugin, `New Issue: Invalid target root "${variables.targetRoot}".`, 6000);
      return null;
    }
  }
  if (!issuesRoot) {
    notify(plugin, `New Issue: ${W.kind("issues").error || "Issues kind has no folder."}`, 6000);
    return null;
  }

  const attachmentFolder = resolveAttachmentFolder(app, variables);
  if (!attachmentFolder) {
    notify(plugin, `New Issue: Invalid attachment folder "${variables?.attachmentFolder}".`, 6000);
    return null;
  }

  const tpl = requireTemplate(plugin, "New Issue", "issue_template", variables?.templatePath);
  if (!tpl) return null;

  let rawTitle = variables?.title !== undefined ? variables.title : variables?.issueTitle;
  if (rawTitle === undefined) {
    try {
      rawTitle = await prompts.inputPrompt("New Issue", "One-line issue title");
    } catch {
      return null;
    }
  }
  const fileName = sanitizeFileName(rawTitle);
  if (!fileName) return null;

  let targetFolderPath = "";
  if (variables?.folder !== undefined) {
    targetFolderPath = resolveTargetFolder(issuesRoot, variables.folder);
    if (!targetFolderPath) {
      notify(plugin, `New Issue: Invalid folder "${variables.folder}".`, 6000);
      return null;
    }
  } else {
    const rootFolder = app.vault.getAbstractFileByPath(issuesRoot);
    const subfolders =
      rootFolder && Array.isArray(rootFolder.children)
        ? rootFolder.children.filter((c) => Array.isArray(c.children)).sort((a, b) => a.name.localeCompare(b.name))
        : [];
    const labels = [`${issuesRoot} (root)`, ...subfolders.map((f) => f.name), "New folder..."];
    const values = [
      { kind: "existing", path: issuesRoot },
      ...subfolders.map((f) => ({ kind: "existing", path: f.path })),
      { kind: "new" },
    ];
    let picked;
    try {
      picked = await prompts.suggester(labels, values);
    } catch {
      return null;
    }
    if (!picked) return null;

    if (picked.kind === "new") {
      let rawNewFolder;
      try {
        rawNewFolder = await prompts.inputPrompt("New Issue Folder", `Folder name inside ${issuesRoot}`);
      } catch {
        return null;
      }
      const safeFolder = sanitizeFolderSegment(rawNewFolder);
      if (!safeFolder) {
        if (rawNewFolder) notify(plugin, `New Issue: Invalid folder name "${rawNewFolder}".`, 6000);
        return null;
      }
      targetFolderPath = `${issuesRoot}/${safeFolder}`;
    } else {
      targetFolderPath = picked.path;
    }
  }

  const issueFilePath = `${targetFolderPath}/${fileName}.md`;
  if (app.vault.getAbstractFileByPath(issueFilePath) || fs.existsSync(path.join(vaultBase, issueFilePath))) {
    notify(plugin, `New Issue: File already exists: ${issueFilePath}`, 6000);
    return null;
  }

  let screenshotMode = variables?.screenshotMode;
  if (screenshotMode === undefined) {
    try {
      screenshotMode = await prompts.suggester(
        ["No screenshot", "Capture area now", "Use clipboard image"],
        ["none", "capture", "clipboard"]
      );
    } catch {
      return null;
    }
    if (!screenshotMode) return null;
  }

  let screenshotVaultPath = "";
  let screenshotAbsPath = "";
  if (screenshotMode === "capture") {
    const { vaultPath, absPath } = nextImagePaths(app, attachmentFolder);
    if (await captureAreaScreenshot(absPath, variables?._captureFn)) {
      screenshotVaultPath = vaultPath;
      screenshotAbsPath = absPath;
    }
  } else if (screenshotMode === "clipboard") {
    const { vaultPath, absPath } = nextImagePaths(app, attachmentFolder);
    if (saveClipboardScreenshot(absPath, variables?._clipboardReadImage)) {
      screenshotVaultPath = vaultPath;
      screenshotAbsPath = absPath;
    } else {
      notify(plugin, "New Issue: Clipboard has no image; continuing without screenshot.", 4000);
    }
  }

  let createdFile = null;
  try {
    const targetFolder = await ensureFolder(app, targetFolderPath);
    createdFile = await tpl.templater.templater.create_new_note_from_template(tpl.templateFile, targetFolder, fileName, false);
  } catch (err) {
    safeUnlink(screenshotAbsPath);
    throw err;
  }
  if (!createdFile) {
    safeUnlink(screenshotAbsPath);
    return null;
  }

  const fmProjectKey = W.map.value("fm_project");
  const fmSourceKey = W.map.value("fm_source");
  const projectTarget =
    typeof variables?.projectPath === "string" && variables.projectPath.trim()
      ? variables.projectPath.trim().replace(/\.md$/i, "")
      : detectProjectFromPath(app, W, rememberedSourcePath);

  if ((rememberedSourcePath && fmSourceKey) || (projectTarget && fmProjectKey)) {
    await app.fileManager.processFrontMatter(createdFile, (fm) => {
      if (rememberedSourcePath && fmSourceKey) fm[fmSourceKey] = `[[${rememberedSourcePath.replace(/\.md$/i, "")}]]`;
      if (projectTarget && fmProjectKey) fm[fmProjectKey] = `[[${projectTarget}]]`;
    });
  }

  if (rememberedSourcePath || screenshotVaultPath) {
    await app.vault.process(createdFile, (content) =>
      populateWhereSection(content, rememberedSourcePath, screenshotVaultPath)
    );
  }

  if (variables?.openNote !== false) {
    await openAndJump(app, createdFile, tpl.templater);
  }

  notify(plugin, `Created issue: ${createdFile.path}`, 4000);
  return createdFile;
}

module.exports = {
  id: "new-issue",
  name: "New issue",
  run,
  _helpers: {
    sanitizeFileName,
    sanitizeFolderSegment,
    normalizeVaultFolder,
    resolveTargetFolder,
    populateWhereSection,
  },
};
