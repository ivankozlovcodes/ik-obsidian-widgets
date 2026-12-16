"use strict";

const { normRel } = require("./lib.js");
const { notify, getPrompts, ensureFolder, normalizeStatusStr } = require("./command-utils.js");
const { propName, createBasesViewHook } = require("./bases-hook.js");

const VIEW_TYPE = "tasknotesCalendar";
const MENU_TITLE = "Create session";
const LEAF_SELECTOR = ".advanced-calendar-view";

const pad = (n) => String(n).padStart(2, "0");

function formatDay(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatStamp(date) {
  return `${formatDay(date)}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function cleanTitle(raw) {
  return String(raw ?? "")
    .replace(/[\\/:*?"<>|#^[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildSessionBaseName(title, start, opts = {}) {
  const cleaned = cleanTitle(title);
  const base = cleaned && cleaned !== "." && cleaned !== ".." ? cleaned : "session";
  if (opts.datePrefix && start instanceof Date && !Number.isNaN(start.getTime())) {
    return `${formatDay(start)} ${base}`;
  }
  return base;
}

function resolveSessionPath(folder, baseName, exists) {
  const cleanFolder = normRel(folder);
  const prefix = cleanFolder ? `${cleanFolder}/` : "";
  let candidate = `${prefix}${baseName}.md`;
  for (let n = 2; exists(candidate); n++) {
    candidate = `${prefix}${baseName} ${n}.md`;
  }
  return candidate;
}

function buildSessionFrontmatter({
  start,
  end,
  startProp,
  endProp,
  taskPath,
  project = "",
  sessionType = "session",
  properties = {},
  now = new Date(),
}) {
  const typeKey = String(properties.type || "type").trim() || "type";
  const projectKey = String(properties.project || "project").trim() || "project";
  const createdKey = String(properties.created || "created").trim() || "created";
  const descriptionKey = String(properties.description || "description").trim() || "description";
  const startKey = String(startProp || "started").trim() || "started";
  const endKey = String(endProp || "ended").trim() || "ended";
  const typeVal = String(sessionType || "session").trim() || "session";
  const linkTarget = String(taskPath || "").replace(/\.md$/i, "");
  const projectVal = typeof project === "string" ? project : "";

  return [
    "---",
    `${typeKey}: ${typeVal}`,
    `${startKey}: ${formatStamp(start)}`,
    `${endKey}: ${formatStamp(end)}`,
    `task: ${JSON.stringify(`[[${linkTarget}]]`)}`,
    `${projectKey}: ${JSON.stringify(projectVal)}`,
    `${createdKey}: ${formatDay(now)}`,
    "creator: human",
    `${descriptionKey}: ""`,
    "---",
    "",
  ].join("\n");
}

function filterOpenTasks(files, getFrontmatter, opts = {}) {
  const {
    requireType = false,
    typeProp = "type",
    taskType = "task",
    statusProp = "status",
    closedStatuses = ["Done", "Cancelled"],
  } = opts;

  const closed = new Set(
    (Array.isArray(closedStatuses) ? closedStatuses : [])
      .map((s) => String(s || "").trim().toLowerCase())
      .filter(Boolean)
  );
  const wantedType = String(taskType || "").trim();

  return (Array.isArray(files) ? files : [])
    .filter((file) => {
      const fm = getFrontmatter(file);
      if (requireType) {
        if (!fm || String(fm[typeProp] ?? "").trim() !== wantedType) return false;
      }
      const status = normalizeStatusStr(fm ? fm[statusProp] : "").toLowerCase();
      if (status && closed.has(status)) return false;
      return true;
    })
    .sort((a, b) => (b?.stat?.mtime || 0) - (a?.stat?.mtime || 0));
}

function getOpenTasks(plugin) {
  const { app, lib: W } = plugin;
  const cfg = plugin.settings?.sessions || {};
  const props = plugin.settings?.properties || {};
  const typeProp = props.type || "type";
  const statusProp = props.status || "status";
  const taskType = cfg.taskType || "task";
  const closedStatuses = Array.isArray(cfg.closedStatuses) ? cfg.closedStatuses : ["Done", "Cancelled"];

  const tasksKind = W && typeof W.kind === "function" ? W.kind("tasks") : null;
  const useKind = Boolean(tasksKind && tasksKind.ok);
  const candidates = useKind ? tasksKind.files() : app.vault.getMarkdownFiles();

  return filterOpenTasks(candidates, (file) => app.metadataCache.getFileCache(file)?.frontmatter, {
    requireType: !useKind,
    typeProp,
    taskType,
    statusProp,
    closedStatuses,
  });
}

function installCalendarSessions(plugin, hookOpts = {}) {
  const state = {
    proto: null,
    origSelect: null,
    wrappedSelect: null,
    activeMenuPatch: null,
    lastMenuTitles: null,
  };

  const restoreMenuShow = () => {
    if (!state.activeMenuPatch) return;
    const { menuProto, origShow, wrappedShow } = state.activeMenuPatch;
    state.activeMenuPatch = null;
    if (menuProto.showAtMouseEvent === wrappedShow) {
      menuProto.showAtMouseEvent = origShow;
    }
  };

  let hook;

  const createSession = async ({ start, end, startProp, endProp, task, title, now = new Date() }) => {
    const { app } = plugin;
    const cfg = plugin.settings?.sessions || {};
    const props = plugin.settings?.properties || {};
    const folder = normRel(cfg.folder || "");
    const baseName = buildSessionBaseName(title, start, { datePrefix: Boolean(cfg.datePrefix) });

    if (folder) {
      await ensureFolder(app, folder);
    }
    const filePath = resolveSessionPath(folder, baseName, (p) => Boolean(app.vault.getAbstractFileByPath(p)));
    const taskFm = app.metadataCache.getFileCache(task)?.frontmatter || {};
    const projectKey = String(props.project || "project").trim() || "project";
    const project = typeof taskFm[projectKey] === "string" ? taskFm[projectKey] : "";

    const content = buildSessionFrontmatter({
      start,
      end,
      startProp,
      endProp,
      taskPath: task.path,
      project,
      sessionType: cfg.sessionType || "session",
      properties: props,
      now,
    });
    return app.vault.create(filePath, content);
  };

  const askAndCreate = async (start, end, startProp, endProp, opts = {}) => {
    const prompts = getPrompts(plugin, opts);
    const tasks = getOpenTasks(plugin);
    if (tasks.length === 0) {
      notify(plugin, "Create session: No open tasks found.", 4000);
      return null;
    }
    const displayItems = tasks.map((file) => String(file.basename || "").replace(/^\(T\)\s*/, ""));
    let task;
    try {
      task = await prompts.suggester(displayItems, tasks, "Task this session belongs to");
    } catch {
      return null;
    }
    if (!task) return null;

    const suggested = String(task.basename || "").replace(/^\(T\)\s*/, "");
    let title;
    try {
      title = await prompts.inputPrompt("Session title", "", suggested);
    } catch {
      return null;
    }
    if (title === null || title === undefined) return null;

    try {
      const file = await createSession({ start, end, startProp, endProp, task, title });
      notify(plugin, `Session created: ${file.basename}`);
      return file;
    } catch (error) {
      console.error("[ik/widgets] calendar sessions:", error);
      notify(plugin, `Session not created: ${error?.message || error}`, 6000);
      return null;
    }
  };

  const patchPrototype = (proto) => {
    if (!hook.active()) return;
    if (!proto || typeof proto !== "object") {
      hook.logDebugOnce("tasknotesCalendar view prototype unavailable");
      return;
    }
    if (state.proto) return;
    if (typeof proto.handleDateSelect !== "function") {
      hook.logDebugOnce("tasknotesCalendar view has no handleDateSelect method");
      return;
    }

    const origSelect = proto.handleDateSelect;
    const wrappedSelect = function (selection) {
      if (!hook.active()) {
        return origSelect.call(this, selection);
      }
      const options = this?.viewOptions || {};
      const startProp = propName(options.startDateProperty);
      const endProp = propName(options.endDateProperty);
      if (!options.showPropertyBasedEvents || !startProp || !selection || selection.allDay) {
        return origSelect.call(this, selection);
      }
      const start = new Date(+selection.start);
      const end = new Date(+selection.end);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        return origSelect.call(this, selection);
      }

      const menuProto = plugin.obsidian?.Menu?.prototype;
      const origShow = menuProto?.showAtMouseEvent;
      if (!menuProto || typeof origShow !== "function") {
        hook.logDebugOnce("Menu.prototype.showAtMouseEvent unavailable");
        return origSelect.call(this, selection);
      }

      // TaskNotes builds and shows its menu synchronously inside origSelect;
      // append the item just before the menu is shown.
      const wrappedShow = function (event) {
        restoreMenuShow();
        if (typeof this?.addItem === "function") {
          this.addItem((item) =>
            item
              .setTitle(MENU_TITLE)
              .setIcon("timer")
              .onClick(() => {
                askAndCreate(start, end, startProp, endProp);
              })
          );
        }
        state.lastMenuTitles = (this?.items || []).map((item) =>
          item?.titleEl ? item.titleEl.textContent : null
        );
        return origShow.call(this, event);
      };

      state.activeMenuPatch = { menuProto, origShow, wrappedShow };
      menuProto.showAtMouseEvent = wrappedShow;
      try {
        return origSelect.call(this, selection);
      } finally {
        restoreMenuShow();
      }
    };

    state.proto = proto;
    state.origSelect = origSelect;
    state.wrappedSelect = wrappedSelect;
    proto.handleDateSelect = wrappedSelect;
  };

  hook = createBasesViewHook({
    plugin,
    viewType: VIEW_TYPE,
    label: "calendar sessions",
    leafSelector: LEAF_SELECTOR,
    isEnabled: () => Boolean(plugin.settings?.sessions?.enabled),
    onView: (_view, proto) => patchPrototype(proto),
    onDisable: () => {
      restoreMenuShow();
      if (state.proto && state.origSelect) {
        if (state.proto.handleDateSelect === state.wrappedSelect) {
          state.proto.handleDateSelect = state.origSelect;
        }
        state.proto = null;
        state.origSelect = null;
        state.wrappedSelect = null;
      }
    },
    hookOpts,
    state,
  });

  hook.sync();

  return {
    sync: hook.sync,
    enable: hook.enable,
    disable: hook.disable,
    unload: hook.unload,
    hookFactory: hook.hookFactory,
    patchPrototype,
    askAndCreate,
    createSession,
    getState: () => state,
  };
}

module.exports = {
  VIEW_TYPE,
  MENU_TITLE,
  formatDay,
  formatStamp,
  propName,
  cleanTitle,
  buildSessionBaseName,
  resolveSessionPath,
  buildSessionFrontmatter,
  filterOpenTasks,
  getOpenTasks,
  installCalendarSessions,
};
