"use strict";

const MAX_HOOK_ATTEMPTS = 20;
const HOOK_RETRY_MS = 1500;

// "note.started" -> "started", matching TaskNotes' own property identifiers.
function propName(id) {
  const s = String(id || "").trim();
  if (!s) return null;
  if (!s.includes(".")) return s;
  const last = s.split(".").pop();
  return last ? last.trim() || null : null;
}

function createBasesViewHook({
  plugin,
  viewType,
  label,
  leafSelector,
  isEnabled,
  onView,
  onDisable,
  hookOpts = {},
  state = {},
}) {
  const maxAttempts = Number.isInteger(hookOpts.maxAttempts) ? hookOpts.maxAttempts : MAX_HOOK_ATTEMPTS;
  const retryMs = Number.isInteger(hookOpts.retryMs) ? hookOpts.retryMs : HOOK_RETRY_MS;
  const rawSchedule = typeof hookOpts.setTimeout === "function" ? hookOpts.setTimeout : (fn, ms) => setTimeout(fn, ms);
  const rawCancel = typeof hookOpts.clearTimeout === "function" ? hookOpts.clearTimeout : (id) => clearTimeout(id);
  const schedule = (fn, ms) => rawSchedule(fn, ms);
  const cancel = (id) => rawCancel(id);

  state.unloaded = false;
  state.retryTimer = null;
  state.registration = null;
  state.origFactory = null;
  state.wrappedFactory = null;
  state.loggedDebug = false;
  state.lastView = null;

  const active = () => !state.unloaded && Boolean(isEnabled());

  const logDebugOnce = (msg) => {
    if (state.loggedDebug) return;
    state.loggedDebug = true;
    if (typeof console !== "undefined" && typeof console.debug === "function") {
      console.debug(`[ik/widgets] ${label}: ${msg}`);
    }
  };

  const cancelRetry = () => {
    if (state.retryTimer !== null) {
      cancel(state.retryTimer);
      state.retryTimer = null;
    }
  };

  const rebuildLeaves = () => {
    if (!leafSelector) return;
    try {
      plugin.app?.workspace?.iterateAllLeaves?.((leaf) => {
        const el = leaf?.view?.containerEl;
        if (el && typeof el.querySelector === "function" && el.querySelector(leafSelector) && typeof leaf.rebuildView === "function") {
          leaf.rebuildView();
        }
      });
    } catch (err) {
      logDebugOnce(`leaf rebuild skipped: ${err?.message || err}`);
    }
  };

  const hookFactory = (attempt = 0) => {
    state.retryTimer = null;
    if (!active()) return;

    const bases = plugin.app?.internalPlugins?.getPluginById?.("bases");
    const registration = bases?.instance?.registrations?.[viewType];
    if (!registration || typeof registration.factory !== "function") {
      if (attempt < maxAttempts) {
        state.retryTimer = schedule(() => hookFactory(attempt + 1), retryMs);
      } else {
        logDebugOnce(`${viewType} registration not found`);
      }
      return;
    }

    if (state.registration === registration && registration.factory === state.wrappedFactory) {
      return;
    }

    const origFactory = registration.factory;
    const wrappedFactory = function (...args) {
      const view = origFactory.apply(this, args);
      try {
        if (view && typeof view === "object") {
          state.lastView = view;
          onView(view, Object.getPrototypeOf(view));
        }
      } catch (err) {
        logDebugOnce(`failed to patch ${viewType} view: ${err?.message || err}`);
      }
      return view;
    };

    state.registration = registration;
    state.origFactory = origFactory;
    state.wrappedFactory = wrappedFactory;
    registration.factory = wrappedFactory;
    rebuildLeaves();
  };

  const disable = () => {
    cancelRetry();
    if (state.registration && state.origFactory) {
      if (state.registration.factory === state.wrappedFactory) {
        state.registration.factory = state.origFactory;
      }
      state.registration = null;
      state.origFactory = null;
      state.wrappedFactory = null;
    }
    if (typeof onDisable === "function") onDisable();
  };

  const enable = () => {
    if (!active()) return;
    if (state.registration || state.retryTimer !== null) return;
    state.loggedDebug = false;
    if (typeof plugin.app?.workspace?.onLayoutReady === "function") {
      plugin.app.workspace.onLayoutReady(() => {
        if (active() && !state.registration && state.retryTimer === null) {
          hookFactory(0);
        }
      });
    } else {
      hookFactory(0);
    }
  };

  const sync = () => {
    if (active()) enable();
    else disable();
  };

  const unload = () => {
    state.unloaded = true;
    disable();
  };

  return {
    state,
    active,
    logDebugOnce,
    hookFactory,
    enable,
    disable,
    sync,
    unload,
    schedule,
    cancel,
  };
}

module.exports = {
  MAX_HOOK_ATTEMPTS,
  HOOK_RETRY_MS,
  propName,
  createBasesViewHook,
};
