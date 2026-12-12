"use strict";

const { notify, getPrompts, ensureFolder, isInvalidName, requireTemplate, openAndJump } = require("../command-utils.js");

async function run(plugin, opts = {}) {
  const { app, lib: W } = plugin;
  const { variables } = opts;
  const prompts = getPrompts(plugin, opts);

  const areasKind = W.kind("areas");
  const areasRoot = areasKind.folder();
  if (!areasRoot) {
    notify(plugin, `New Area: ${areasKind.error || "Areas kind has no folder."}`, 6000);
    return;
  }

  const tpl = requireTemplate(plugin, "New Area", "area_template");
  if (!tpl) return;

  let rawName = variables?.areaName;
  if (rawName === undefined) {
    try {
      rawName = await prompts.inputPrompt("New Area", "Area folder & hub name (e.g. career)");
    } catch {
      return;
    }
  }
  const areaName = (typeof rawName === "string" ? rawName : "").trim().replace(/\.md$/i, "").trim();
  if (!areaName) return;

  if (isInvalidName(areaName)) {
    notify(plugin, `New Area: Invalid folder name "${areaName}".`, 6000);
    return;
  }

  const areaDirPath = `${areasRoot}/${areaName}`;
  if (app.vault.getAbstractFileByPath(areaDirPath)) {
    notify(plugin, `New Area: Folder already exists: ${areaDirPath}`, 6000);
    return;
  }

  const flatAreaPath = `${areasRoot}/${areaName}.md`;
  if (app.vault.getAbstractFileByPath(flatAreaPath)) {
    notify(plugin, `New Area: File already exists: ${flatAreaPath}`, 6000);
    return;
  }

  const areaFolder = await ensureFolder(app, areaDirPath);
  const createdFile = await tpl.templater.templater.create_new_note_from_template(
    tpl.templateFile,
    areaFolder,
    areaName,
    false
  );

  if (createdFile && variables?.openNote !== false) {
    await openAndJump(app, createdFile, tpl.templater);
  }

  notify(plugin, `Created area: ${areaDirPath}/${areaName}.md`, 4000);
  return createdFile;
}

module.exports = { id: "new-area", name: "New area", run };
