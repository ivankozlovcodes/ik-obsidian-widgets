"use strict";

const { createPrompts } = require("./prompts.js");

function notify(plugin, msg, ms = 5000) {
  const Notice = plugin?.obsidian?.Notice || globalThis.Notice;
  if (Notice) new Notice(msg, ms);
}

function getPrompts(plugin, opts) {
  if (opts && opts.prompts) return opts.prompts;
  return createPrompts(plugin.app, plugin.obsidian);
}

async function ensureFolder(app, folderPath) {
  let current = "";
  for (const part of String(folderPath || "").split("/").filter(Boolean)) {
    current = current ? `${current}/${part}` : part;
    if (!app.vault.getAbstractFileByPath(current)) {
      await app.vault.createFolder(current);
    }
  }
  return app.vault.getAbstractFileByPath(folderPath);
}

function isInvalidName(name) {
  return /[\\/:*?"<>|]/.test(name) || name === "." || name === "..";
}

function normalizeStatusStr(raw) {
  if (typeof raw === "string") return raw.trim();
  if (Array.isArray(raw) && raw.length === 1 && typeof raw[0] === "string") return raw[0].trim();
  return "";
}

function isTFile(file, obsidian) {
  if (obsidian?.TFile) return file instanceof obsidian.TFile;
  return Boolean(file && typeof file.extension === "string" && !Array.isArray(file.children));
}

function requireTemplate(plugin, label, mapKey, overridePath) {
  const { app, obsidian, lib: W } = plugin;
  const templatePath = overridePath || W.map.note(mapKey);
  if (!templatePath) {
    const settingLabel = mapKey.replace(/_/g, " ");
    notify(plugin, `${label}: ${W.map.status().warning || `Missing "${settingLabel}" setting.`}`, 6000);
    return null;
  }
  const templateFile = app.vault.getAbstractFileByPath(templatePath);
  if (!isTFile(templateFile, obsidian)) {
    notify(plugin, `${label}: Template not found at ${templatePath}`, 6000);
    return null;
  }
  const templater = app.plugins.plugins["templater-obsidian"];
  if (!templater?.templater?.create_new_note_from_template) {
    notify(plugin, `${label}: Templater plugin is not enabled.`, 6000);
    return null;
  }
  return { templateFile, templater };
}

async function openAndJump(app, file, templater) {
  const leaf = app.workspace.getLeaf(false);
  if (!leaf) return;
  await leaf.openFile(file, { state: { mode: "source" } });
  await templater?.editor_handler?.jump_to_next_cursor_location?.(file, true);
}

module.exports = {
  notify,
  getPrompts,
  ensureFolder,
  isInvalidName,
  normalizeStatusStr,
  isTFile,
  requireTemplate,
  openAndJump,
};
