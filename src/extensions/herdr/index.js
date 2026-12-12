"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

const HC_BIN = path.join(os.homedir(), ".local", "bin", "hc");
const HERDR_BINS = [
  path.join(os.homedir(), "Applications", "Herdr.app", "Contents", "MacOS", "Herdr"),
  "/Applications/Herdr.app/Contents/MacOS/Herdr",
];
const BLOCKED_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function findBin(candidates) {
  for (const c of candidates) {
    try {
      fs.accessSync(c, fs.constants.X_OK);
      return c;
    } catch {
      // Try next.
    }
  }
  return null;
}

function runCmd(bin, args, timeout = 5000) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || stdout || err.message || "command failed").trim();
        resolve({ ok: false, reason: msg, stdout: "" });
        return;
      }
      resolve({ ok: true, reason: "", stdout: stdout || "" });
    });
  });
}

function createEmptyAgentsSettings() {
  return {
    enabled: false,
    agentName: "",
    agentLabel: "",
    promptPrefix: "",
    model: "",
    models: [],
    agentCommand: [],
    agentBinaries: [],
    machines: {},
  };
}

function normalizeStringList(arr) {
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((x) => typeof x === "string")
    .map((x) => x.trim())
    .filter(Boolean);
}

function normalizeMachines(rawMachines) {
  const out = {};
  if (!rawMachines || typeof rawMachines !== "object" || Array.isArray(rawMachines)) return out;
  for (const [k, v] of Object.entries(rawMachines)) {
    const name = String(k || "").trim();
    if (!name || BLOCKED_KEYS.has(name)) continue;
    const argv = normalizeStringList(v);
    if (argv.length > 0) out[name] = argv;
  }
  return out;
}

function formatMachinesText(machines) {
  if (!machines || typeof machines !== "object") return "";
  return Object.entries(machines)
    .map(([name, argv]) => `${name}: ${JSON.stringify(argv)}`)
    .join("\n");
}

function parseMachinesText(text) {
  const out = {};
  const lines = String(text || "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) {
      return { ok: false, error: `Line ${i + 1}: expected "name: [\"arg\", ...]"` };
    }
    const name = line.slice(0, colon).trim();
    const rhs = line.slice(colon + 1).trim();
    if (!name || BLOCKED_KEYS.has(name)) {
      return { ok: false, error: `Line ${i + 1}: invalid machine name.` };
    }
    let parsed;
    try {
      parsed = JSON.parse(rhs);
    } catch {
      return { ok: false, error: `Line ${i + 1}: invalid JSON array for "${name}".` };
    }
    if (!Array.isArray(parsed) || parsed.length === 0 || !parsed.every((x) => typeof x === "string")) {
      return { ok: false, error: `Line ${i + 1}: "${name}" must map to a non-empty JSON array of strings.` };
    }
    out[name] = parsed;
  }
  return { ok: true, machines: out, error: "" };
}

function register(api) {
  const { plugin, obsidian, W } = api;
  const { Setting } = obsidian;
  const { launchHerdr } = api.loadFile("launcher.js");

  const agentsEnabled = () => Boolean(plugin.settings?.agents?.enabled);

  // 1. Agent sessions & launcher provider (W.agents)
  api.registerAgentsProvider({
    available: () => agentsEnabled(),
    label: "Herdr",
    emptyMessage: () => {
      const label = String(plugin.settings?.agents?.agentLabel || "").trim();
      return label ? `No ${label} agents working or waiting on you.` : "No agents working or waiting on you.";
    },
    isLiveAgent: (t) => {
      if (!t || typeof t !== "object") return false;
      const agent = String(t.agent || "").trim();
      if (!agent) return false;
      const wanted = String(plugin.settings?.agents?.agentName || "").trim();
      if (!wanted) return true;
      return agent.toLowerCase() === wanted.toLowerCase();
    },

    async sessions(opts = {}) {
      if (!agentsEnabled()) {
        return {
          ok: false,
          reason: "Agent sessions are off (Settings -> ik/widgets -> Agent sessions)",
          terminals: [],
          machines: [],
        };
      }
      if (!findBin([HC_BIN])) {
        return { ok: false, reason: "hc binary not found", terminals: [], machines: [] };
      }
      const res = await runCmd(HC_BIN, ["ls", "--json"], opts.timeout ?? 5000);
      if (!res.ok) return { ok: false, reason: res.reason, terminals: [], machines: [] };
      try {
        const parsed = JSON.parse(res.stdout);
        return {
          ok: true,
          reason: "",
          terminals: Array.isArray(parsed.terminals) ? parsed.terminals : [],
          machines: Array.isArray(parsed.machines) ? parsed.machines : [],
          hiddenFinished: parsed.hidden_finished ?? 0,
        };
      } catch (e) {
        return { ok: false, reason: `Invalid hc output: ${e.message}`, terminals: [], machines: [] };
      }
    },

    async get(address, opts = {}) {
      if (!agentsEnabled()) {
        return {
          ok: false,
          reason: "Agent sessions are off (Settings -> ik/widgets -> Agent sessions)",
          terminal: null,
        };
      }
      const addr = String(address || "").trim();
      if (!addr) return { ok: false, reason: "No terminal address provided", terminal: null };
      if (!findBin([HC_BIN])) {
        return { ok: false, reason: "hc binary not found", terminal: null };
      }
      const res = await runCmd(HC_BIN, ["get", "--json", "--", addr], opts.timeout ?? 2500);
      if (!res.ok) return { ok: false, reason: res.reason, terminal: null };
      try {
        const parsed = JSON.parse(res.stdout || "{}");
        return { ok: true, reason: "", terminal: parsed && typeof parsed === "object" ? parsed : null };
      } catch (e) {
        return { ok: false, reason: `Invalid hc output: ${e.message}`, terminal: null };
      }
    },

    async focus(address) {
      if (!agentsEnabled()) {
        return { ok: false, reason: "Agent sessions are off (Settings -> ik/widgets -> Agent sessions)" };
      }
      if (!address) return { ok: false, reason: "No terminal address provided" };
      const bin = findBin(HERDR_BINS);
      if (!bin) return { ok: false, reason: "Herdr.app not found" };
      let res = await runCmd(bin, ["do", "pane.focus", JSON.stringify({ terminal: String(address) })], 5000);
      if (!res.ok) {
        res = await runCmd(bin, ["do", "agent.focus", JSON.stringify({ terminal: String(address) })], 5000);
      }
      if (!res.ok) return { ok: false, reason: res.reason };
      const bundle = path.resolve(bin, "..", "..", "..");
      execFile("/usr/bin/open", ["-a", bundle], { timeout: 5000 }, () => {});
      return { ok: true, reason: "" };
    },

    async launch(vars = {}, opts = {}) {
      if (!agentsEnabled()) {
        return { ok: false, error: "Agent sessions are off (Settings -> ik/widgets -> Agent sessions)" };
      }
      try {
        return await launchHerdr(plugin, vars, opts);
      } catch (e) {
        return { ok: false, error: e?.message || String(e) };
      }
    },
  });

  // 2. Commands (gated on Agent sessions enabled)
  const runHerdrOpen = (p, opts = {}) => {
    if (!agentsEnabled()) return { ok: false, error: "Agent sessions are off (Settings -> ik/widgets -> Agent sessions)" };
    return launchHerdr(p, { ...(opts.variables || {}), mode: opts.variables?.mode || "open" }, opts);
  };
  const runHerdrComments = (p, opts = {}) => {
    if (!agentsEnabled()) return { ok: false, error: "Agent sessions are off (Settings -> ik/widgets -> Agent sessions)" };
    return launchHerdr(p, { ...(opts.variables || {}), mode: "comments" }, opts);
  };

  api.registerCommand({
    id: "herdr-open",
    name: "Open in Herdr",
    run: runHerdrOpen,
    checkCallback: (checking) => {
      if (!agentsEnabled()) return false;
      if (!checking) Promise.resolve().then(() => runHerdrOpen(plugin)).catch((err) => new api.obsidian.Notice(`Open in Herdr: ${err?.message || err}`, 6000));
      return true;
    },
  });
  api.registerCommand({
    id: "herdr-address-comments",
    name: "Address comments in Herdr",
    run: runHerdrComments,
    checkCallback: (checking) => {
      if (!agentsEnabled()) return false;
      if (!checking) Promise.resolve().then(() => runHerdrComments(plugin)).catch((err) => new api.obsidian.Notice(`Address comments in Herdr: ${err?.message || err}`, 6000));
      return true;
    },
  });

  // 3. Agent sessions settings section (with one-time migration from legacy workTools)
  api.registerSettingsSection({
    id: "agent-sessions",
    title: "Agent sessions",
    desc: "Show live agent sessions and open notes in Herdr.",
    isEnabled: (s) => Boolean(s.agents?.enabled),
    setEnabled: (s, val) => {
      if (!s.agents) s.agents = createEmptyAgentsSettings();
      s.agents.enabled = Boolean(val);
    },
    status: (s) => {
      if (!s.agents?.enabled) return { tone: "muted", label: "Off" };
      const hasCmd = Array.isArray(s.agents.agentCommand) && s.agents.agentCommand.length > 0;
      return hasCmd ? { tone: "ok", label: "On" } : { tone: "warn", label: "Needs setup" };
    },
    searchItems: [
      { id: "agents.agentName", label: "Agent name", desc: "Name of the agent to track in Herdr. Leave blank to show every active agent." },
      { id: "agents.agentLabel", label: "Agent label", desc: 'Word shown in empty-state messages, such as "No <word> agents working".' },
      { id: "agents.promptPrefix", label: "Prompt prefix", desc: "Text placed before the note path when starting an agent, such as a slash command." },
      { id: "agents.model", label: "Default model", desc: "Optional model passed to {model} in command templates. Leave blank to use the agent's default." },
      { id: "agents.models", label: "Model choices", desc: "Optional models for the launch override picker, one per line (id or id | label)." },
      { id: "agents.agentCommand", label: "Agent command", desc: "Command and arguments to start an agent locally, one per line. Put {prompt} where the prompt goes (and optionally {model})." },
      { id: "agents.agentBinaries", label: "Agent binaries", desc: "Optional full paths to try for the first command word, one per line. The first executable found is used." },
      { id: "agents.machines", label: "Machines", desc: 'Remote machine commands, one per line as machine: ["command", "{prompt}"]. Optional {model} placeholder.' },
    ],

    normalize(raw, settings) {
      const hasAgents = Boolean(raw && raw.agents && typeof raw.agents === "object" && !Array.isArray(raw.agents));
      if (hasAgents) {
        const ag = raw.agents;
        settings.agents = {
          enabled: Boolean(ag.enabled),
          agentName: typeof ag.agentName === "string" ? ag.agentName.trim() : "",
          agentLabel: typeof ag.agentLabel === "string" ? ag.agentLabel.trim() : "",
          promptPrefix: typeof ag.promptPrefix === "string" ? ag.promptPrefix.trim() : "",
          model: typeof ag.model === "string" ? ag.model.trim() : "",
          models: normalizeStringList(ag.models),
          agentCommand: normalizeStringList(ag.agentCommand),
          agentBinaries: normalizeStringList(ag.agentBinaries),
          machines: normalizeMachines(ag.machines),
        };
      } else if (raw && raw.workTools && typeof raw.workTools === "object") {
        settings.agents = {
          ...createEmptyAgentsSettings(),
          enabled: Boolean(raw.workTools.enabled),
        };
      } else {
        settings.agents = createEmptyAgentsSettings();
      }
    },

    countChanged(before, after, cmp) {
      for (const k of ["enabled", "agentName", "agentLabel", "promptPrefix", "model", "models", "agentCommand", "agentBinaries", "machines"]) {
        cmp(before.agents?.[k], after.agents?.[k]);
      }
    },

    render(drawerEl, tab) {
      const s = plugin.settings;
      if (!s.agents) s.agents = createEmptyAgentsSettings();

      const textFields = [
        ["agentName", "Agent name", "Name of the agent to track in Herdr. Leave blank to show every active agent.", "Any agent"],
        ["agentLabel", "Agent label", 'Word shown in empty-state messages, such as "No <word> agents working".', "agent"],
        ["promptPrefix", "Prompt prefix", "Text placed before the note path when starting an agent, such as a slash command.", ""],
        ["model", "Default model", "Optional model passed to {model} in command templates. Leave blank to use the agent's default.", ""],
      ];
      for (const [key, label, desc, placeholder] of textFields) {
        tab.renderTextRow(
          drawerEl,
          label,
          desc,
          () => s.agents[key] || "",
          (val) => { s.agents[key] = val; },
          { anchorId: `agents.${key}`, placeholder }
        );
      }

      const listAreas = [
        ["models", "Model choices", "Optional models for the launch override picker, one per line (id or id | label).", "model-fast | Fast\nmodel-smart | Smart", 4],
        ["agentCommand", "Agent command", "Command and arguments to start an agent locally, one per line. Put {prompt} where the prompt goes (and optionally {model}).", "agent-cli\n-i\n{prompt}", 4],
        ["agentBinaries", "Agent binaries", "Optional full paths to try for the first command word, one per line. The first executable found is used.", "/usr/local/bin/agent-cli\n~/.local/bin/agent-cli", 3],
      ];
      for (const [key, label, desc, placeholder, rows] of listAreas) {
        const row = new Setting(drawerEl).setName(label).setDesc(desc);
        row.settingEl.dataset.ikwAnchor = `agents.${key}`;
        row.addTextArea((ta) => {
          ta.setPlaceholder(placeholder).setValue((s.agents[key] || []).join("\n"));
          ta.inputEl.rows = rows;
          ta.onChange((val) => {
            s.agents[key] = val.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
            plugin.saveSettingsDebounced();
          });
        });
      }

      const machinesRow = new Setting(drawerEl)
        .setName("Machines")
        .setDesc('Remote machine commands, one per line as machine: ["command", "{prompt}"]. Optional {model} placeholder.');
      machinesRow.settingEl.dataset.ikwAnchor = "agents.machines";
      const machinesWarn = tab.createWarningEl(drawerEl);
      machinesRow.addTextArea((ta) => {
        ta.setPlaceholder('remote: ["/bin/bash", "-lc", "agent-cli \"$0\"", "{prompt}"]').setValue(
          formatMachinesText(s.agents.machines)
        );
        ta.inputEl.rows = 3;
        ta.onChange((val) => {
          const parsed = parseMachinesText(val);
          if (!parsed.ok) {
            tab.setRowWarning(machinesWarn, parsed.error);
            return;
          }
          tab.setRowWarning(machinesWarn, "");
          s.agents.machines = parsed.machines;
          plugin.saveSettingsDebounced();
        });
      });
    },
  });

  // 4. Widgets (notification-center)
  api.loadWidgetsDir("widgets");
}

module.exports = { id: "herdr", register };
