# ik/widgets

An Obsidian desktop plugin: widgets for tasks, projects and wiki notes that render from `ik-widgets` code blocks, with all configuration in the plugin's settings page.

## Install

The plugin is not in the community catalog. Install it with [BRAT](https://github.com/TfTHacker/obsidian42-brat):

1. Install and enable BRAT.
2. Run **BRAT: Plugins: Add a beta plugin for testing** and enter `ivankozlovcodes/ik-obsidian-widgets`.
3. Enable **ik/widgets** and open its settings to pick the bases, templates and folders of the vault.

BRAT keeps the plugin up to date from the releases of this repository.

## Use

````markdown
```ik-widgets
cockpit-header
```
````

The first line names a widget; `key: value` lines below it set options. **ik/widgets: Insert widget** lists the widgets.

Commands (command palette, prefix **ik/widgets**): New task, New project, New area, New resource, New issue, Jump to project or task, Move task, Archive project, Archive task. With the Herdr extension enabled: Open in Herdr, Address comments in Herdr.

Settings worth knowing:

- **Link suggestions**: hide links to missing notes from the `[[` suggestions, optionally keeping links to existing folders.
- **Calendar sessions**: off by default; when enabled, adds **Create session** to the menu shown after dragging a time range on a TaskNotes Bases calendar view with property-based events on. Picks an open task, asks for a title, and creates a session note in the configured folder using the calendar view's start/end properties and the plugin's property-name and Tasks kind settings.
- **TaskNotes boards**: off by default; when enabled, shows a per-lane sum next to each column count on TaskNotes Bases kanban views that set `laneSumProperty` (and optionally `laneSumAsHours: true`) in their `.base` view options.
- **Extensions**: the bundled Herdr extension (agent sessions) is off until enabled.

## Extensions

Every folder `extensions/<name>/` with an `index.js` inside the installed plugin folder is loaded next to the bundled ones. A private extension is installed by copying its folder there; plugin updates do not touch it. `index.js` exports `register(api)`; see `src/extensions/herdr/` for an example.

## Develop

- Source lives in `src/`. `node build.mjs` writes `main.js` (one file, no dependencies).
- `node test/run.mjs` runs the tests that need no Obsidian.
- `./release.sh` builds, tests and pushes the tag of the version in `manifest.json`; the release workflow publishes the assets. Bump `manifest.json` and `versions.json` first.
