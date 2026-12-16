"use strict";

const { propName, createBasesViewHook } = require("./bases-hook.js");

const VIEW_TYPE = "tasknotesKanban";
const SUM_CLASS = "ikw-lane-sum";
const LEAF_SELECTOR = ".kanban-view__column, .kanban-view__column-header-cell";

function readSumConfig(view) {
  const get = (name) => (view?.config && typeof view.config.get === "function" ? view.config.get(name) : undefined);
  const prop = propName(get("laneSumProperty"));
  if (!prop) return null;
  return { prop, asHours: get("laneSumAsHours") === true };
}

function collectLanePaths(view, key) {
  const paths = new Set();
  const scopes = view?.sortScopeTaskPaths;
  if (!(scopes instanceof Map)) return paths;
  if (!view.swimLanePropertyId && typeof view.getVisibleSortScopePaths === "function") {
    for (const p of view.getVisibleSortScopePaths(key) || []) paths.add(p);
    return paths;
  }
  const suffix = `::${key}`;
  for (const [scopeKey, list] of scopes) {
    if (String(scopeKey).endsWith(suffix) && list) {
      for (const p of list) paths.add(p);
    }
  }
  return paths;
}

function sumLaneProperty(paths, prop, getFrontmatter) {
  let total = 0;
  for (const p of paths || []) {
    const fm = getFrontmatter(p);
    const raw = fm ? fm[prop] : undefined;
    if (raw === null || raw === undefined || raw === "" || typeof raw === "boolean") continue;
    const value = Number(raw);
    if (Number.isFinite(value)) total += value;
  }
  return total;
}

function formatLaneSum(total, asHours = false) {
  const shown = asHours ? `${Math.round((total / 60) * 10) / 10}h` : String(total);
  return `\u03A3 ${shown}`;
}

function installKanbanLaneSums(plugin, hookOpts = {}) {
  const state = {
    proto: null,
    origRenderCount: null,
    wrappedRenderCount: null,
    origUpdateCount: null,
    wrappedUpdateCount: null,
  };

  const pendingFills = new Set();

  const clearPendingFills = (cancelFn) => {
    for (const id of pendingFills) cancelFn(id);
    pendingFills.clear();
  };

  const removeSpans = () => {
    const doc = hookOpts.document || (typeof document !== "undefined" ? document : null);
    if (doc && typeof doc.querySelectorAll === "function") {
      doc.querySelectorAll(`.${SUM_CLASS}`).forEach((el) => el.remove());
    }
  };

  let hook;

  const fill = (view, el, key) => {
    const cfg = readSumConfig(view);
    if (!cfg || !el || el.isConnected === false) return;
    const paths = collectLanePaths(view, key);
    const total = sumLaneProperty(paths, cfg.prop, (p) => plugin.app?.metadataCache?.getCache?.(p)?.frontmatter);
    const text = formatLaneSum(total, cfg.asHours);
    if (typeof el.setText === "function") el.setText(text);
    else el.textContent = text;
    if (typeof el.setAttribute === "function") el.setAttribute("aria-label", `Sum of ${cfg.prop}`);
  };

  const patchPrototype = (proto) => {
    if (!hook.active()) return;
    if (!proto || typeof proto !== "object") {
      hook.logDebugOnce("tasknotesKanban view prototype unavailable");
      return;
    }
    if (state.proto) return;
    if (typeof proto.renderColumnCount !== "function" || typeof proto.updateColumnCountDisplay !== "function") {
      hook.logDebugOnce("tasknotesKanban view has no renderColumnCount/updateColumnCountDisplay methods");
      return;
    }

    const origRenderCount = proto.renderColumnCount;
    const origUpdateCount = proto.updateColumnCountDisplay;

    const wrappedRenderCount = function (headerEl, key, count) {
      const result = origRenderCount.call(this, headerEl, key, count);
      if (!hook.active()) return result;
      try {
        if (readSumConfig(this) && headerEl) {
          const countEl = typeof headerEl.querySelector === "function"
            ? headerEl.querySelector(".kanban-view__column-count")
            : null;
          const sumEl = typeof headerEl.createSpan === "function"
            ? headerEl.createSpan(SUM_CLASS)
            : null;
          if (!sumEl) return result;
          sumEl.dataset.laneKey = String(key);
          if (countEl && typeof countEl.insertAdjacentElement === "function") {
            countEl.insertAdjacentElement("afterend", sumEl);
          }
          fill(this, sumEl, key);
          // Lane contents are registered after the header is drawn.
          const view = this;
          const timerId = hook.schedule(() => {
            pendingFills.delete(timerId);
            if (hook.active()) fill(view, sumEl, key);
          }, 0);
          pendingFills.add(timerId);
        }
      } catch (error) {
        hook.logDebugOnce(`renderColumnCount error: ${error?.message || error}`);
      }
      return result;
    };

    const wrappedUpdateCount = function (key) {
      const result = origUpdateCount.call(this, key);
      if (!hook.active()) return result;
      try {
        if (readSumConfig(this) && this.boardEl && typeof this.boardEl.querySelectorAll === "function") {
          this.boardEl.querySelectorAll(`.${SUM_CLASS}`).forEach((el) => {
            if (el.dataset?.laneKey === String(key)) fill(this, el, key);
          });
        }
      } catch (error) {
        hook.logDebugOnce(`updateColumnCountDisplay error: ${error?.message || error}`);
      }
      return result;
    };

    state.proto = proto;
    state.origRenderCount = origRenderCount;
    state.wrappedRenderCount = wrappedRenderCount;
    state.origUpdateCount = origUpdateCount;
    state.wrappedUpdateCount = wrappedUpdateCount;
    proto.renderColumnCount = wrappedRenderCount;
    proto.updateColumnCountDisplay = wrappedUpdateCount;
  };

  hook = createBasesViewHook({
    plugin,
    viewType: VIEW_TYPE,
    label: "kanban lane sums",
    leafSelector: LEAF_SELECTOR,
    isEnabled: () => Boolean(plugin.settings?.kanban?.laneSums),
    onView: (_view, proto) => patchPrototype(proto),
    onDisable: () => {
      clearPendingFills(hook.cancel);
      if (state.proto) {
        if (state.origRenderCount && state.proto.renderColumnCount === state.wrappedRenderCount) {
          state.proto.renderColumnCount = state.origRenderCount;
        }
        if (state.origUpdateCount && state.proto.updateColumnCountDisplay === state.wrappedUpdateCount) {
          state.proto.updateColumnCountDisplay = state.origUpdateCount;
        }
        state.proto = null;
        state.origRenderCount = null;
        state.wrappedRenderCount = null;
        state.origUpdateCount = null;
        state.wrappedUpdateCount = null;
      }
      removeSpans();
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
    fill,
    getState: () => state,
  };
}

module.exports = {
  VIEW_TYPE,
  SUM_CLASS,
  propName,
  readSumConfig,
  collectLanePaths,
  sumLaneProperty,
  formatLaneSum,
  installKanbanLaneSums,
};
