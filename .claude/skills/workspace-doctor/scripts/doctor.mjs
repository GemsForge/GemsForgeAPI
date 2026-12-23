#!/usr/bin/env node
/**
 * workspace-doctor facts: audits this computer against the 11-slot schema in GemsForge/platform
 * standards/ai-workspace.md and prints a table rated by slot (#201). Read-only: it never writes, moves or deletes a file.
 *
 * Usage: node doctor.mjs [--json] [--platform <platform checkout>] [--home <folder>]
 *
 * - Rates the slots it can measure (2, 3, 5, 6, 11) good, weak or empty, and marks the others "judge" for the agent.
 * - Reads the machine profile and the platform checkout from ~/.gemsforge/machine.json (written by workspace-sync).
 * - Reports names only: connector, hook and plugin names, never their settings, tokens or file contents.
 * - Counts plugins wherever each tool loads them (the Claude desktop app's plugin folders, Claude Code's settings and
 *   installed plugins, Codex's config), and the skills inside them, apart from loose user skills.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadedPlugins, pluginProvides, skillPlugin } from "./plugins.mjs";

export { CLAUDE_APP_DIRS, claudePlugins, codexPlugins, loadedPlugins, pluginProvides, skillPlugin } from "./plugins.mjs";

/** Skill folders each tool reads at user level; ~/.codex/skills is Codex's older location. */
export const SKILL_HOMES = { claude: ".claude/skills", codex: ".agents/skills", legacy: ".codex/skills" };

/** The 11 slots, used when no platform checkout is found to read them from. */
const FALLBACK_SLOTS = [
  "Purpose", "Standing rules", "Procedures", "Access", "Boundary", "Guardrails",
  "Roles and review", "Multi-stage work", "Unattended work", "Records and memory", "Sync and live copy",
].map((name, i) => ({ n: i + 1, name, check: "" }));

const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : null);
const json = (path) => {
  try {
    return JSON.parse(read(path) ?? "null");
  } catch {
    return null;
  }
};
const isDir = (p) => existsSync(p) && statSync(p).isDirectory();
const lines = (text) => (text == null ? 0 : text.trimEnd().split("\n").length);

/** Reads the slot table (number, name, check) from standards/ai-workspace.md, so the schema has one copy. */
export function readSlots(platform) {
  const text = platform ? read(join(platform, "standards/ai-workspace.md")) : null;
  const slots = [...(text ?? "").matchAll(/^\| \*\*(\d+)\. ([^*]+)\*\* \|[^|]*\|[^|]*\| ([^|]+) \|$/gm)].map((m) => ({
    n: Number(m[1]),
    name: m[2].trim(),
    check: m[3].trim(),
  }));
  return slots.length === 11 ? slots : FALLBACK_SLOTS;
}

/** Lists user-level skills in one folder: name → SKILL.md text. */
function skillsIn(dir) {
  if (!isDir(dir)) return new Map();
  return new Map(
    readdirSync(dir)
      .filter((n) => existsSync(join(dir, n, "SKILL.md")))
      .sort()
      .map((n) => [n, readFileSync(join(dir, n, "SKILL.md"), "utf8")]),
  );
}

/** Every file in a skill folder with its content, except Finder's .DS_Store: path → base64 text. */
function filesIn(dir, prefix = "") {
  return readdirSync(dir).sort().flatMap((n) => {
    const path = join(dir, n);
    if (n === ".DS_Store" || !existsSync(path)) return [];
    return isDir(path) ? filesIn(path, `${prefix}${n}/`) : [[`${prefix}${n}`, readFileSync(path, "base64")]];
  });
}

/** Whether two copies of a skill hold the same files with the same content, scripts included (#312). */
const sameSkill = (a, b) => JSON.stringify(filesIn(a)) === JSON.stringify(filesIn(b));

const hasDescription = (text) => /^description:[ \t]*\S/m.test(/^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "");
/**
 * Names under a TOML prefix, such as `[mcp_servers.notion]`, `[ mcp_servers."my server" ]` or a dotted key
 * `mcp_servers.notion.url = ...` → notion. Sub-tables count once.
 */
const tomlTables = (toml, prefix) => {
  const name = `("[^"]+"|[A-Za-z0-9_-]+)`;
  const header = new RegExp(`^\\s*\\[\\s*${prefix}\\s*\\.\\s*${name}`, "gm");
  const dotted = new RegExp(`^\\s*${prefix}\\s*\\.\\s*${name}\\s*\\.`, "gm");
  const all = [...(toml ?? "").matchAll(header), ...(toml ?? "").matchAll(dotted)].map((m) => m[1].replaceAll('"', ""));
  return [...new Set(all)];
};
/** A top-level TOML string value, without quotes or a trailing comment; only `allowed` values are returned, never free text. */
const tomlKey = (toml, key, allowed) => {
  const value = new RegExp(`^\\s*${key}\\s*=\\s*"?([A-Za-z0-9_-]+)`, "m").exec(toml ?? "")?.[1] ?? null;
  return value && allowed.includes(value) ? value : value ? "other" : null;
};
const CODEX_SANDBOX = ["read-only", "workspace-write", "danger-full-access"];
const CODEX_APPROVAL = ["untrusted", "on-failure", "on-request", "never"];
const CLAUDE_MODES = ["default", "acceptEdits", "plan", "auto", "dontAsk", "bypassPermissions"];
const hookEvents = (config) => Object.keys(config?.hooks ?? {}).filter((k) => (config.hooks[k] ?? []).length);
/** The must-nevers the guard hook enforces (#212), named in the slot 6 row. */
export const MUST_NEVERS = ["commits and pushes to staging, master or main", "AI attribution in commits and PRs", "committing secrets files", "wiping the home folder, Drive, tool folders or repositories"];
/** Where workspace-sync installs the guard hook, relative to the home folder. */
const GUARD_SCRIPT = ".gemsforge/hooks/guard.mjs";
/** True when a settings object runs the installed guard before shell calls. */
const hasGuard = (config) =>
  (Array.isArray(config?.hooks?.PreToolUse) ? config.hooks.PreToolUse : []).some((e) => (e?.hooks ?? []).some((h) => /\.gemsforge[\\/]hooks[\\/]guard\.mjs/.test(String(h?.command ?? ""))));

/** The boundary workspace-sync sets (#214). Kept in step with scripts/workspace-sync.mjs by a test. */
export const SECRET_ASK_RULES = ["//**/.env*", "~/.ssh/**", "~/.aws/**", "~/.codex/auth.json", "//**/*.pem", "//**/*.key"].flatMap((p) => [`Read(${p})`, `Edit(${p})`]);
const CODEX_PROFILE = "gemsforge";
const CODEX_RULES_FILE = ".codex/rules/gemsforge.rules";
/** True when Claude Code runs the guard on MCP send or share tools. */
const guardsTools = (config) =>
  (Array.isArray(config?.hooks?.PreToolUse) ? config.hooks.PreToolUse : []).some((e) => /^\^?mcp__/.test(String(e?.matcher ?? "")) && (e?.hooks ?? []).some((h) => /\.gemsforge[\\/]hooks[\\/]guard\.mjs/.test(String(h?.command ?? ""))));

/** Gathers every fact the doctor needs. Read-only. */
export async function gather({ home = homedir(), platform } = {}) {
  const machine = json(join(home, ".gemsforge/machine.json"));
  const root = platform ?? machine?.platform ?? null;
  const platformOk = Boolean(root && existsSync(join(root, "scripts/workspace-sync.mjs")));

  const claudeSettings = json(join(home, ".claude/settings.json")) ?? {};
  const codexToml = read(join(home, ".codex/config.toml"));
  const loaded = loadedPlugins(home);
  const plugins = { claude: loaded.claude, codex: loaded.codex };
  /** Skill name → the plugins that carry it, for one tool. */
  const fromPlugins = (list) => {
    const m = new Map();
    for (const p of list) for (const s of p.skills) m.set(s, [...(m.get(s) ?? []), p.name]);
    return m;
  };
  const pluginSkillsBy = { claude: fromPlugins(plugins.claude), codex: fromPlugins(plugins.codex) };

  const skills = Object.fromEntries(Object.entries(SKILL_HOMES).map(([k, d]) => [k, skillsIn(join(home, d))]));
  const names = [...new Set([...skills.claude.keys(), ...skills.codex.keys()])].sort();
  // The plugin skill each loose skill records as its other form (`metadata.plugin`), such as promo → gemsforge-promo/gemsforge-promo.
  // Any copy's record counts: a copy written before the record existed must not hide another copy's.
  // The source counts too: a copy installed before the record existed (such as promo → gemsforge-promo/gemsforge-promo)
  // is still matched when its source records it (#218). As in workspace-sync, local-skills wins over the platform.
  const localSource = (n) => join(home, ".gemsforge/local-skills", n, "SKILL.md");
  const platformSource = (n) => (platformOk ? join(root, "skills", n, "SKILL.md") : null);
  const sourceOf = (n) => [existsSync(localSource(n)) ? localSource(n) : platformSource(n)].filter(Boolean).map(read);
  const refs = new Map();
  const refOf = (n) => {
    if (!refs.has(n)) refs.set(n, [skills.claude.get(n), skills.codex.get(n), skills.legacy.get(n), ...sourceOf(n)].map(skillPlugin).find(Boolean) ?? null);
    return refs.get(n);
  };
  const viaRef = (tool, n) => pluginProvides(plugins[tool], refOf(n));
  const asRef = (n) => `plugin ${refOf(n).plugin} (as ${refOf(n).skill})`;
  // A loose skill is missing from the other tool only if that tool has it in no form: loose, older folder or plugin.
  const inCodex = (n) => skills.codex.has(n) || skills.legacy.has(n) || pluginSkillsBy.codex.has(n) || viaRef("codex", n);
  const inClaude = (n) => skills.claude.has(n) || pluginSkillsBy.claude.has(n) || viaRef("claude", n);
  const onlyClaude = names.filter((n) => skills.claude.has(n) && !inCodex(n));
  const onlyCodex = names.filter((n) => skills.codex.has(n) && !inClaude(n));
  // Only GemsForge skills count toward parity (#218): a loose skill counts when its source is the platform or
  // local-skills, or it records a GemsForge plugin skill. Without a platform checkout the doctor can't tell, so all count.
  const gemsforgeNames = new Set([...plugins.claude, ...plugins.codex].filter((p) => p.gemsforge).map((p) => p.name));
  const gemsforgeSourced = (n) => !platformOk || existsSync(localSource(n)) || existsSync(platformSource(n)) || gemsforgeNames.has(refOf(n)?.plugin) || /^gemsforge(-|$)/i.test(refOf(n)?.plugin ?? "");
  const otherOneTool = [...onlyClaude, ...onlyCodex].filter((n) => !gemsforgeSourced(n)).sort();
  const drift = names.filter((n) => skills.claude.has(n) && skills.codex.has(n) && !sameSkill(join(home, SKILL_HOMES.claude, n), join(home, SKILL_HOMES.codex, n)));
  const noDescription = names.filter((n) => !hasDescription(skills.claude.get(n) ?? skills.codex.get(n)));
  // Loose skills that a plugin of the same tool also carries, by name or by record.
  const duplicates = [...new Set([
    ...[...skills.claude.keys()].filter((n) => pluginSkillsBy.claude.has(n) || viaRef("claude", n)),
    ...[...skills.codex.keys()].filter((n) => pluginSkillsBy.codex.has(n) || viaRef("codex", n)),
  ])].sort();
  // The same skill loose and inside a plugin of the same tool: two copies, one wins.
  const alsoInPlugin = [
    ...[...skills.claude.keys()].filter((n) => pluginSkillsBy.claude.has(n)).map((n) => `${n} (Claude Code: ~/.claude/skills and plugin ${pluginSkillsBy.claude.get(n).join(", ")})`),
    ...[...skills.codex.keys()].filter((n) => pluginSkillsBy.codex.has(n)).map((n) => `${n} (Codex: ~/.agents/skills and plugin ${pluginSkillsBy.codex.get(n).join(", ")})`),
    // The same, where the plugin ships it under the name the skill records.
    ...[...skills.claude.keys()].filter((n) => !pluginSkillsBy.claude.has(n) && viaRef("claude", n)).map((n) => `${n} (Claude Code: ~/.claude/skills and ${asRef(n)})`),
    ...[...skills.codex.keys()].filter((n) => !pluginSkillsBy.codex.has(n) && viaRef("codex", n)).map((n) => `${n} (Codex: ~/.agents/skills and ${asRef(n)})`),
  ];
  // Where each skill comes from in each tool, for --json.
  const allNames = [...new Set([...names, ...skills.legacy.keys(), ...pluginSkillsBy.claude.keys(), ...pluginSkillsBy.codex.keys()])].sort();
  const sources = Object.fromEntries(
    allNames.map((n) => [
      n,
      {
        claude: [skills.claude.has(n) && "~/.claude/skills", ...(pluginSkillsBy.claude.get(n) ?? []).map((p) => `plugin ${p}`), !pluginSkillsBy.claude.has(n) && viaRef("claude", n) && asRef(n)].filter(Boolean),
        codex: [skills.codex.has(n) && "~/.agents/skills", skills.legacy.has(n) && "~/.codex/skills", ...(pluginSkillsBy.codex.get(n) ?? []).map((p) => `plugin ${p}`), !pluginSkillsBy.codex.has(n) && viaRef("codex", n) && asRef(n)].filter(Boolean),
      },
    ]),
  );
  // Plugin skills with no Codex form; a loose Codex skill that records itself as that plugin skill counts as one.
  const codexRefs = new Set([...skills.codex.keys(), ...skills.legacy.keys()].map(refOf).filter(Boolean).map((r) => `${r.plugin}/${r.skill}`));
  // Claude Code plugin skills with no Codex form. Only GemsForge's own plugins count toward parity; the rest
  // (Cloudflare, Notion and other third-party plugins) are listed for information (#218).
  const noCodexForm = (p) => p.skills.filter((s) => !inCodex(s) && !codexRefs.has(`${p.name}/${s}`));
  const gemsforgeOnlyClaude = [...new Set(plugins.claude.filter((p) => p.gemsforge).flatMap(noCodexForm))].sort();
  // A skill that a GemsForge plugin also carries is GemsForge's, never third-party.
  const thirdPartyOnlyClaude = [...new Set(plugins.claude.filter((p) => !p.gemsforge).flatMap(noCodexForm))].filter((s) => !gemsforgeOnlyClaude.includes(s)).sort();
  // Every Claude Code plugin skill with no Codex form, as before #218.
  const pluginOnlyClaude = [...new Set([...gemsforgeOnlyClaude, ...thirdPartyOnlyClaude])].sort();
  const codexHooks = json(join(home, ".codex/hooks.json"));
  const claudeUser = json(join(home, ".claude.json")) ?? {};

  let sync = null;
  // The Codex boundary as workspace-sync would write it; null when the platform checkout isn't here.
  let codexBoundary = null;
  let codexNote = null;
  // Every skill workspace-sync could install here, and the gemsforge-plugin skills it lists (#222).
  let sourceSkills = [];
  let pluginSkillLayers = {};
  // The plugin those skills ship in, as workspace-sync names it.
  let pluginName = "ai-workspace-kit";
  if (platformOk) {
    try {
      const mod = await import(pathToFileURL(join(root, "scripts/workspace-sync.mjs")).href);
      const merged = mod.mergeCodexConfig?.(codexToml ?? "");
      codexBoundary = merged?.status ?? null;
      codexNote = merged?.status === "left alone" ? merged.note : null;
      pluginSkillLayers = mod.PLUGIN_SKILLS?.skills ?? {};
      pluginName = mod.PLUGIN_SKILLS?.plugin ?? pluginName;
      sourceSkills = mod.listSkills?.(home, root) ?? [];
    } catch {
      codexBoundary = null;
    }
  }
  if (platformOk && machine?.profile) {
    try {
      const mod = await import(pathToFileURL(join(root, "scripts/workspace-sync.mjs")).href);
      const plan = mod.planSync({ home, profile: mod.readProfile(machine.profile, root), root });
      const count = (s) => plan.rows.reduce((n, r) => n + Object.values(r.copies).filter((v) => v === s).length, 0);
      // Count hand-made copies only for skills this profile wants; a folder for a left-out skill is just the owner's own.
      const wantedCount = (s) => plan.rows.filter((r) => r.wanted).reduce((n, r) => n + Object.values(r.copies).filter((v) => v === s).length, 0);
      sync = { missing: count("missing"), outdated: count("outdated"), yours: wantedCount("yours"), notInProfile: count("not in profile"), retired: count("retired"), linked: count("linked"),
        viaPlugin: count("via plugin"), duplicate: count("duplicate of plugin"), handDuplicate: count("yours, also in plugin"),
        // Hand-made copies of a platform skill: workspace-sync leaves them alone, so they can drift from the source.
        yoursNames: plan.rows.filter((r) => r.wanted && Object.values(r.copies).includes("yours")).map((r) => r.name),
        // Skills with a copy that --prune would remove because a plugin carries it, and hand-made ones it leaves alone.
        duplicateNames: plan.rows.filter((r) => Object.values(r.copies).includes("duplicate of plugin")).map((r) => r.name),
        handDuplicateNames: plan.rows.filter((r) => Object.values(r.copies).includes("yours, also in plugin")).map((r) => r.name),
        // The gemsforge-plugin checkout that gives Codex the GemsForge plugin skills (#222).
        layers: plan.profile.layers,
        pluginCheckout: plan.pluginCheckout ? { ...plan.pluginCheckout, root: plan.pluginCheckout.root.startsWith(home) ? `~${plan.pluginCheckout.root.slice(home.length)}` : plan.pluginCheckout.root } : null };
    } catch (error) {
      sync = { error: error.message };
    }
  }

  // Where workspace-sync would get each GemsForge plugin skill Codex lacks, with its layer; null when nowhere (#222).
  const codexSources = Object.fromEntries(
    gemsforgeOnlyClaude.map((s) => {
      const owners = plugins.claude.filter((p) => p.gemsforge && p.skills.includes(s)).map((p) => p.name);
      const hit = sourceSkills.find((k) => k.source !== "gemsforge-plugin" && (k.name === s || (k.plugin && owners.includes(k.plugin.plugin) && k.plugin.skill === s)));
      if (hit) return [s, { from: hit.source, layer: hit.layer }];
      if (owners.includes(pluginName) && pluginSkillLayers[s]) return [s, { from: "gemsforge-plugin", layer: pluginSkillLayers[s] }];
      return [s, null];
    }),
  );
  return {
    profile: machine?.profile ?? null,
    platform: platformOk ? root : null,
    slots: readSlots(platformOk ? root : null),
    rules: {
      claude: lines(read(join(home, ".claude/CLAUDE.md"))),
      codex: lines(read(join(home, ".codex/AGENTS.md"))),
    },
    skills: {
      claude: [...skills.claude.keys()],
      codex: [...skills.codex.keys()],
      legacy: [...skills.legacy.keys()],
      onlyClaude,
      onlyCodex,
      drift,
      noDescription,
      alsoInPlugin,
      plugin: { claude: pluginSkillsBy.claude.size, codex: pluginSkillsBy.codex.size },
      otherOneTool,
      duplicates,
      pluginOnlyClaude,
      gemsforgeOnlyClaude,
      codexSources,
      thirdPartyOnlyClaude,
      sources,
    },
    sync,
    hooks: { claude: hookEvents(claudeSettings), codex: hookEvents(codexHooks) },
    guard: { claude: hasGuard(claudeSettings), codex: hasGuard(codexHooks), script: existsSync(join(home, GUARD_SCRIPT)) },
    permissions: {
      claude: {
        allow: claudeSettings.permissions?.allow?.length ?? 0,
        deny: claudeSettings.permissions?.deny?.length ?? 0,
        ask: claudeSettings.permissions?.ask?.length ?? 0,
        defaultMode: CLAUDE_MODES.includes(claudeSettings.permissions?.defaultMode) ? claudeSettings.permissions.defaultMode : claudeSettings.permissions?.defaultMode ? "other" : null,
      },
      codex: {
        approvalPolicy: tomlKey(codexToml, "approval_policy", CODEX_APPROVAL),
        sandboxMode: tomlKey(codexToml, "sandbox_mode", CODEX_SANDBOX),
        rules: isDir(join(home, ".codex/rules")) ? readdirSync(join(home, ".codex/rules")).length : 0,
      },
    },
    boundary: {
      claudeSecrets: SECRET_ASK_RULES.every((r) => (claudeSettings.permissions?.ask ?? []).includes(r)),
      claudeTools: guardsTools(claudeSettings),
      // With the platform checkout: exactly what sync would leave. Without it: one managed table and the default set.
      codexProfile: codexBoundary
        ? codexBoundary === "current"
        : /^\s*default_permissions\s*=\s*"gemsforge"/m.test(codexToml ?? "") && ((codexToml ?? "").match(new RegExp(`^\\s*\\[permissions\\.${CODEX_PROFILE}\\]`, "gm")) ?? []).length === 1 && !/^\s*sandbox_mode\s*=/m.test(codexToml ?? ""),
      codexRules: existsSync(join(home, CODEX_RULES_FILE)),
      // Why sync leaves the Codex config alone, when it does: sync alone can't fix that.
      codexNote,
      selfEmails: Array.isArray(machine?.selfEmails) ? machine.selfEmails.length : 0,
    },
    connectors: {
      // User servers, plus servers scoped to one project (named once each).
      claude: [...new Set([...Object.keys(claudeUser.mcpServers ?? {}), ...Object.values(claudeUser.projects ?? {}).flatMap((p) => Object.keys(p?.mcpServers ?? {}))])].sort(),
      codex: tomlTables(codexToml, "mcp_servers").sort(),
    },
    plugins,
    unread: loaded.unread,
  };
}

const list = (a) => (a.length ? a.join(", ") : "none");
/** "desktop app 23, settings 1": how many plugins each source gives. */
const pluginSources = (plugins) => {
  const n = {};
  for (const p of plugins) for (const s of p.sources) n[s] = (n[s] ?? 0) + 1;
  return Object.entries(n).map(([s, c]) => `${s} ${c}`).join(", ") || "none";
};

/** Rates each slot from the facts: good, weak, empty, or judge (the agent rates it with the slot's check). */
export function rate(f) {
  const r = (rating, found, next = "") => ({ rating, found, next });
  const ratings = {};
  const { rules, skills, sync, hooks, permissions: p } = f;

  ratings[2] =
    !rules.claude && !rules.codex
      ? r("empty", "No user rules file for either tool", "Add short personal rules, the same for both tools")
      : !rules.claude || !rules.codex
        ? r("weak", `Only ${rules.claude ? "Claude Code" : "Codex"} has a user rules file`, "Give both tools the same short rules")
        : Math.max(rules.claude, rules.codex) > 60
          ? r("weak", `Rules files are ${rules.claude} and ${rules.codex} lines`, "Move procedures into skills")
          : r("good", `Both tools have short rules (${rules.claude} and ${rules.codex} lines)`);

  const both = skills.claude.filter((n) => skills.codex.includes(n));
  const count = `Claude Code: ${skills.claude.length} in ~/.claude/skills + ${skills.plugin.claude} from ${f.plugins.claude.length} plugins; Codex: ${skills.codex.length} in ~/.agents/skills + ${skills.plugin.codex} from ${f.plugins.codex.length} plugins`;
  // GemsForge plugin skills Codex lacks (#222): sync installs those with a gemsforge-plugin source on this profile;
  // the ones the profile leaves out are information; the rest have no repository source yet.
  const checkout = f.sync && !f.sync.error ? f.sync.pluginCheckout : null;
  const layers = f.sync && !f.sync.error ? f.sync.layers : null;
  const src = skills.codexSources ?? {};
  const leftOut = skills.gemsforgeOnlyClaude.filter((n) => src[n] && layers && src[n].from !== "local" && !layers.includes(src[n].layer));
  const codexGaps = skills.gemsforgeOnlyClaude.filter((n) => !leftOut.includes(n));
  const installable = codexGaps.filter((n) => src[n]);
  const noSource = codexGaps.filter((n) => !src[n]);
  const toClone = checkout && !checkout.found ? installable.filter((n) => src[n].from === "gemsforge-plugin") : [];
  // In a checkout that is there but lacks a skill, or refuses it for a link, sync can't install it: say why instead.
  const unusable = checkout?.found ? installable.filter((n) => src[n].from === "gemsforge-plugin" && [...(checkout.missing ?? []), ...(checkout.refused ?? [])].includes(n)) : [];
  const toSync = installable.filter((n) => !toClone.includes(n) && !unusable.includes(n));
  // Only GemsForge skills count toward parity (#218). Third-party plugin skills, and loose skills with no GemsForge
  // source, are information, never a gap.
  const other = new Set(skills.otherOneTool);
  const onlyClaude = skills.onlyClaude.filter((n) => !other.has(n));
  const onlyCodex = skills.onlyCodex.filter((n) => !other.has(n));
  const note = [
    skills.thirdPartyOnlyClaude.length && `${skills.thirdPartyOnlyClaude.length} third-party plugin skills are in Claude Code only, as expected (names in --json)`,
    other.size && `${other.size} loose skills with no GemsForge source are in one tool only: ${list(skills.otherOneTool)} (move one into local-skills to count it)`,
    leftOut.length && `the ${f.profile} profile keeps ${list(leftOut)} out of Codex`,
  ].filter(Boolean);
  const info = note.length ? `. For information: ${note.join("; ")}` : "";
  const skillGaps = [
    onlyClaude.length && `only in Claude Code: ${list(onlyClaude)}`,
    onlyCodex.length && `only in Codex: ${list(onlyCodex)}`,
    skills.drift.length && `different copies: ${list(skills.drift)}`,
    skills.noDescription.length && `no description: ${list(skills.noDescription)}`,
    skills.legacy.length && `in the older ~/.codex/skills: ${list(skills.legacy)}`,
    skills.alsoInPlugin.length && `also in a plugin: ${list(skills.alsoInPlugin)}`,
    codexGaps.length && `GemsForge plugin skills with no Codex form: ${list(codexGaps)}`,
  ].filter(Boolean);
  // The next step, built from the gaps found. Prune is offered only for copies workspace-sync's own plan would remove.
  const syncOk = f.sync && !f.sync.error;
  const prune = syncOk ? skills.duplicates.filter((n) => f.sync.duplicateNames.includes(n)) : [];
  // A hand-made copy beside a plugin stays after a prune, even when the skill's other copy goes.
  const byHand = skills.duplicates.filter((n) => !prune.includes(n) || f.sync.handDuplicateNames.includes(n));
  const steps = [
    prune.length && `Run workspace-sync --write --prune to remove the loose copies of ${list(prune)}; the plugin's copy stays`,
    byHand.length && (syncOk ? `Delete the loose copy of ${list(byHand)} by hand; the plugin's copy stays` : `Keep only the plugin's copy of ${list(byHand)}`),
    // With a platform checkout these are platform or local-skills skills: sync installs the missing copy.
    (onlyClaude.length || onlyCodex.length) && (f.platform ? `Run workspace-sync --write to install ${list([...onlyClaude, ...onlyCodex])} in the other tool` : "Move each loose skill into platform or local-skills and run workspace-sync"),
    (skills.drift.length || skills.noDescription.length || skills.legacy.length) && "Fix the different, undescribed or older-folder copies at their source and run workspace-sync",
    toSync.length && (layers ? `Run workspace-sync --write to install ${list(toSync)} in Codex` : `Run workspace-sync --profile personal or --profile work, with --write, to give Codex ${list(toSync)}`),
    unusable.length && `Pull GemsForge/gemsforge-plugin at ${checkout.root}: it lacks ${list(unusable)} or holds a link there; then run workspace-sync --write`,
    toClone.length && `Clone GemsForge/gemsforge-plugin to ${checkout.root} (or pass --plugin-root), then run workspace-sync --write to give Codex ${list(toClone)}`,
    noSource.length && (f.platform
      ? `No repository source for ${list(noSource)}: move each into platform or gemsforge-plugin, or remove the upload (owner's choice)`
      : `Run workspace-sync from a platform checkout to give Codex ${list(noSource)}`),
  ].filter(Boolean);
  const anySkills = skills.claude.length + skills.codex.length + skills.plugin.claude + skills.plugin.codex;
  ratings[3] = !anySkills
    ? r("empty", "No skills in either tool", "Run workspace-sync with --write")
    : skillGaps.length
      ? r("weak", `${count}. ${skillGaps.join("; ")}${info}`, steps.join("; "))
      : r("good", `${count}; ${both.length} loose skills the same in both tools${info}`);

  ratings[4] = r(
    "judge",
    `Connectors: Claude Code ${list(f.connectors.claude)}; Codex ${list(f.connectors.codex)}. Plugins: Claude Code ${f.plugins.claude.length} (${pluginSources(f.plugins.claude)}), Codex ${f.plugins.codex.length} (names in --json)${f.unread?.length ? `. Couldn't read: ${list(f.unread)}` : ""}`,
    "Remove any connector no skill or task uses",
  );

  // A mode that skips every prompt, or a sandbox that is off, is no boundary whatever rules sit beside it.
  const claudeOpen = ["bypassPermissions", "dontAsk"].includes(p.claude.defaultMode);
  const codexOpen = p.codex.sandboxMode === "danger-full-access" || p.codex.approvalPolicy === "never";
  const claudeLimits = !claudeOpen && p.claude.deny + p.claude.ask > 0;
  const codexLimits = !codexOpen && Boolean(p.codex.sandboxMode || p.codex.approvalPolicy || p.codex.rules);
  const open = [claudeOpen && `Claude Code mode ${p.claude.defaultMode}`, codexOpen && `Codex ${p.codex.sandboxMode === "danger-full-access" ? "sandbox off" : "approvals never"}`].filter(Boolean);
  const b = f.boundary ?? {};
  const missing = [
    !b.claudeSecrets && "Claude Code ask rules for secret files",
    !b.claudeTools && "the guard on email and Drive sharing in Claude Code",
    !b.codexProfile && "the Codex secret-files profile",
    !b.codexRules && "the Codex publishing rules",
  ].filter(Boolean);
  const boundary = [
    "Secret files ask first → Claude Code ask rules; Codex sandbox profile (a read needs approval to run outside the sandbox)",
    "publishing asks first → guard hook (Claude Code); Codex rules (every gh repo create or edit, and gist create)",
    `email to anyone but the owner asks → guard hook (Claude Code, ${b.selfEmails ?? 0} own address(es)); Codex can't read recipients, so its own approvals apply`,
    "deleting is the agent's call; wiping is blocked (slot 6)",
  ].join("; ");
  ratings[5] =
    !open.length && !missing.length
      ? r("good", boundary, b.selfEmails ? "" : "Run workspace-sync --write --self-email <your addresses> so email to you sends without asking")
      : missing.length < 4 && !open.length
        ? r("weak", `Boundary set in part; missing: ${missing.join(", ")}`, !b.codexProfile && b.codexNote ? `~/.codex/config.toml: ${b.codexNote}; then run workspace-sync --write` : "Run workspace-sync --write")
        : ratings5Legacy();
  function ratings5Legacy() {
    return claudeLimits && codexLimits
      ? r("weak", `Limits set, but not the written boundary. Claude Code: ${p.claude.deny} deny, ${p.claude.ask} ask; Codex: sandbox ${p.codex.sandboxMode ?? "default"}, approvals ${p.codex.approvalPolicy ?? "default"}, ${p.codex.rules} rules file(s)`, "Run workspace-sync --write")
      : claudeLimits || codexLimits || p.claude.allow || open.length
        ? r("weak", `Claude Code: ${p.claude.allow} allow, ${p.claude.deny} deny, ${p.claude.ask} ask; Codex: ${codexLimits ? "limits set" : "defaults only"}${open.length ? `; no boundary: ${open.join(", ")}` : ""}`, "Write the data boundary down and match both tools to it")
        : r("empty", "Both tools run on default permissions", "Write the data boundary down and set it in both tools");
  }

  const guard = f.guard ?? {};
  const enforced = MUST_NEVERS.map((m) => `${m} → guard hook`).join("; ");
  const others = `Hook events: Claude Code ${list(hooks.claude)}; Codex ${list(hooks.codex)}`;
  ratings[6] =
    guard.claude && guard.codex && guard.script
      ? r("good", `${enforced} (Claude Code and Codex). ${others}`)
      : guard.claude || guard.codex
        ? r("weak", `Guard hook ${!guard.script ? "set, but its script ~/.gemsforge/hooks/guard.mjs is missing" : `only in ${guard.claude ? "Claude Code" : "Codex"}`}. ${others}`, "Run workspace-sync --write")
        : hooks.claude.length || hooks.codex.length
          ? r("weak", `No guard hook for the must-nevers. ${others}`, "Run workspace-sync --write to install the guard hook in both tools")
          : r("empty", "No user-level hooks (repository hooks are checked per repository)", "Run workspace-sync --write to install the guard hook in both tools");

  if (!f.profile) ratings[11] = r("empty", "No machine profile", "Run workspace-sync with --profile personal or --profile work");
  else if (!f.platform) ratings[11] = r("weak", `Profile ${f.profile}, but no platform checkout found`, "Run workspace-sync --write from a platform checkout");
  else if (sync?.error) ratings[11] = r("weak", `Profile ${f.profile}; sync check failed: ${sync.error}`, "Pull platform and run workspace-sync");
  else {
    const gaps = sync.missing + sync.outdated + sync.notInProfile + sync.retired + sync.yours + sync.duplicate + sync.handDuplicate + skills.drift.length;
    const handDup = sync.handDuplicate ? `, ${sync.handDuplicate} hand-made beside a plugin (remove by hand)` : "";
    const via = sync.viaPlugin ? `; ${sync.viaPlugin} via plugin` : "";
    const yours = sync.yoursNames.length ? ` (hand-made copies: ${list(sync.yoursNames)})` : "";
    ratings[11] = gaps
      ? r("weak", `Profile ${f.profile}: ${sync.missing} missing, ${sync.outdated} outdated, ${sync.yours} hand-made${yours}, ${sync.duplicate} duplicate of plugin${handDup}, ${sync.notInProfile} not in profile, ${sync.retired} retired, ${skills.drift.length} drifted${via}`, gaps === sync.handDuplicate ? "Delete each hand-made copy beside a plugin by hand; the plugin's copy stays" : "Run workspace-sync --write (--force replaces hand-made copies, --prune removes copies outside the profile or duplicating a plugin)")
      : r("good", `Profile ${f.profile}: every skill current, no drift${via}`);
  }

  return f.slots.map((s) => ({ ...s, ...(ratings[s.n] ?? r("judge", "", s.check ? `Check: ${s.check}` : "Rate it with its check in standards/ai-workspace.md")) }));
}

/** The report: one row per slot. */
export function table(f, rows) {
  const out = [
    `**Computer:** profile ${f.profile ?? "not set"} · platform ${f.platform ? "found" : "not found"} · read-only, nothing changed`,
    "",
    "| Slot | Rating | What was found | Next step |",
    "|---|---|---|---|",
  ];
  const cell = (t) => String(t || "-").replaceAll("|", "/");
  for (const s of rows) out.push(`| ${s.n}. ${s.name} | ${s.rating} | ${cell(s.found)} | ${cell(s.next)} |`);
  return out.join("\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const valueOf = (flag) => {
    const i = args.indexOf(flag);
    return i === -1 ? undefined : args[i + 1];
  };
  const facts = await gather({ home: valueOf("--home") ?? homedir(), platform: valueOf("--platform") });
  const rows = rate(facts);
  console.log(args.includes("--json") ? JSON.stringify({ ...facts, ratings: rows }, null, 2) : table(facts, rows));
}
