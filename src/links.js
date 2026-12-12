"use strict";

// Obsidian's [[ suggester lists every link target that has no note
// ({ file: null, path }), so dead links can outrank real notes. While the
// setting is on, those entries are dropped. A target that ends in a slash and
// names an existing folder can be kept (folder links).

function filterLinkSuggestions(items, cfg, folderExists) {
  if (!Array.isArray(items) || !cfg || !cfg.hideUnresolved) return items;
  return items.filter((item) => {
    if (!item || item.file) return true;
    const p = String(item.path || "");
    return Boolean(cfg.keepFolderLinks) && p.length > 1 && p.endsWith("/") && folderExists(p.slice(0, -1));
  });
}

// Wraps metadataCache.getLinkSuggestions and returns a function that puts
// the original back.
function installLinkSuggestionFilter(plugin) {
  const cache = plugin.app.metadataCache;
  const original = cache.getLinkSuggestions;
  if (typeof original !== "function") return () => {};
  const wasOwn = Object.prototype.hasOwnProperty.call(cache, "getLinkSuggestions");
  let current = plugin; // Dropped on unload so a wrapper kept by another plugin does not hold the plugin.
  const folderExists = (p) => {
    const f = current.app.vault.getAbstractFileByPath(p);
    return Boolean(f) && Array.isArray(f.children);
  };
  const patched = function (...args) {
    const items = original.apply(this, args);
    return current ? filterLinkSuggestions(items, current.settings && current.settings.links, folderExists) : items;
  };
  cache.getLinkSuggestions = patched;
  return () => {
    current = null;
    if (cache.getLinkSuggestions !== patched) return; // Someone wrapped it after us: stay as a pass-through.
    if (wasOwn) cache.getLinkSuggestions = original;
    else delete cache.getLinkSuggestions;
  };
}

module.exports = { filterLinkSuggestions, installLinkSuggestionFilter };
