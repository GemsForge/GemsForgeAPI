/**
 * Plugin discovery for workspace-doctor and workspace-sync (#201, #210). Read-only, names only.
 *
 * Finds the plugins each tool loads (the Claude desktop app's signed-in account, Claude Code's settings and installed
 * plugins, Codex's config) and the skills inside them, and reads the plugin skill a SKILL.md records as its other form.
 * Lives apart from doctor.mjs so workspace-sync can import it without importing the doctor.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const read = (path) => (existsSync(path) ? readFileSync(path, "utf8") : null);
const json = (path) => {
  try {
    return JSON.parse(read(path) ?? "null");
  } catch {
    return null;
  }
};
const isDir = (p) => existsSync(p) && statSync(p).isDirectory();
const subdirs = (dir) => (isDir(dir) ? readdirSync(dir).filter((n) => isDir(join(dir, n))).sort() : []);

/** Where the Claude desktop app keeps its data under a home folder: macOS, Windows, Linux. */
export const CLAUDE_APP_DIRS = ["Library/Application Support/Claude", "AppData/Roaming/Claude", ".config/Claude"];

/** Skill names in `<dir>/skills/<name>/SKILL.md`, or in the newest version folder below `dir` that has them. */
function pluginSkills(dir) {
  const direct = subdirs(join(dir, "skills")).filter((n) => existsSync(join(dir, "skills", n, "SKILL.md")));
  if (direct.length || !isDir(dir)) return direct;
  const versions = subdirs(dir).filter((v) => isDir(join(dir, v, "skills")));
  const newest = versions.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
  return newest ? pluginSkills(join(dir, newest)) : [];
}

const GEMSFORGE_NAME = /^gemsforge(-|$)/i;

/**
 * True for GemsForge's own plugins. Only their skills count toward parity between the tools (#218). A plugin is
 * GemsForge's when any of these holds:
 * - its name or marketplace is `gemsforge` or `gemsforge-*`;
 * - its manifest's author is GemsForge (or GemsForge LLC), or its repository or homepage is on github.com/GemsForge;
 * - the desktop app lists it as the owner's own upload (`isOwnUpload`, or marketplace kind `account_uploads`).
 * `listing` is the desktop app's manifest entry, or { marketplaceName } for a `name@market` key.
 */
export function isGemsForgePlugin(name, manifest, listing) {
  if (GEMSFORGE_NAME.test(String(name ?? "")) || GEMSFORGE_NAME.test(String(listing?.marketplaceName ?? ""))) return true;
  if (listing?.isOwnUpload === true || listing?.marketplaceKind === "account_uploads") return true;
  const author = typeof manifest?.author === "string" ? manifest.author : manifest?.author?.name;
  const repo = typeof manifest?.repository === "string" ? manifest.repository : manifest?.repository?.url;
  const urls = [repo, manifest?.homepage, listing?.upstreamRepoUrl].filter((u) => typeof u === "string");
  return /^\s*gemsforge(\s+llc)?\s*$/i.test(String(author ?? "")) || urls.some((u) => /github\.com[/:]gemsforge\//i.test(u));
}

/** A plugin's manifest from its folder, or from the newest version folder below it. Codex and Claude Code layouts. */
function pluginManifest(dir) {
  const here = ["plugin.json", ".codex-plugin/plugin.json", ".claude-plugin/plugin.json"].map((f) => json(join(dir, f))).find((m) => m && typeof m === "object");
  if (here || !isDir(dir)) return here ?? null;
  const newest = subdirs(dir).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1);
  return newest ? pluginManifest(join(dir, newest)) : null;
}

/** Adds one plugin to a name → { sources, skills, gemsforge } map. */
function addPlugin(map, name, source, skills, manifest, listing) {
  if (!name) return;
  const entry = map.get(name) ?? { name, sources: new Set(), skills: new Set(), gemsforge: false };
  entry.gemsforge ||= isGemsForgePlugin(name, manifest, listing);
  entry.sources.add(source);
  for (const s of skills) entry.skills.add(s);
  map.set(name, entry);
}

const pluginList = (map) =>
  [...map.values()]
    .map((p) => ({ name: p.name, sources: [...p.sources].sort(), skills: [...p.skills].sort(), gemsforge: p.gemsforge }))
    .sort((a, b) => a.name.localeCompare(b.name));

/** Runs one plugin source; a source that can't be read is noted by name instead of stopping the report. */
function tryRead(unread, label, fn) {
  try {
    fn();
  } catch {
    unread.push(label);
  }
}

/**
 * Claude Code plugins, from every place they load: the desktop app's installed plugins and built-in Anthropic skills for
 * the account it loads (the one whose manifest changed last; other account folders are stale), plugins enabled in
 * ~/.claude/settings.json, and installed plugins in ~/.claude/plugins that settings don't turn off.
 * Returns { plugins, unread }: `unread` names sources that couldn't be read.
 */
export function claudePlugins(home, settings = {}) {
  const map = new Map();
  const unread = [];
  for (const app of CLAUDE_APP_DIRS) {
    const sessions = join(home, app, "local-agent-mode-sessions");
    tryRead(unread, "Claude desktop app plugins", () => {
      const accounts = [];
      for (const account of subdirs(sessions).filter((n) => n !== "skills-plugin")) {
        for (const org of subdirs(join(sessions, account))) {
          const rpm = join(sessions, account, org, "rpm");
          if (!isDir(rpm)) continue;
          const manifest = json(join(rpm, "manifest.json"));
          const entries = Array.isArray(manifest?.plugins) ? manifest.plugins.filter((p) => typeof p?.id === "string") : null;
          accounts.push({ account, org, rpm, entries, updated: Number(manifest?.lastUpdated) || 0 });
        }
      }
      // The app loads one account: take the most recently updated manifest.
      const current = accounts.sort((a, b) => b.updated - a.updated)[0];
      if (!current) return;
      const listed = current.entries ? new Map(current.entries.map((p) => [p.id, p])) : null;
      for (const id of subdirs(current.rpm).filter((n) => n.startsWith("plugin_"))) {
        if (listed && !listed.has(id)) continue; // a leftover folder the app no longer lists
        const manifest = json(join(current.rpm, id, ".claude-plugin/plugin.json"));
        const name = manifest?.name || listed?.get(id)?.displayName;
        addPlugin(map, typeof name === "string" ? name : null, "desktop app", pluginSkills(join(current.rpm, id)), manifest, listed?.get(id));
      }
      // Built-in skills sit under skills-plugin/<org>/<account>.
      const builtIn = join(sessions, "skills-plugin", current.org, current.account);
      if (isDir(builtIn)) addPlugin(map, json(join(builtIn, ".claude-plugin/plugin.json"))?.name, "desktop app", pluginSkills(builtIn));
    });
  }
  tryRead(unread, "~/.claude/plugins", () => {
    const plugins = join(home, ".claude/plugins");
    const installedRaw = json(join(plugins, "installed_plugins.json"))?.plugins;
    const installed = installedRaw && typeof installedRaw === "object" ? installedRaw : {};
    const flags = settings.enabledPlugins && typeof settings.enabledPlugins === "object" ? settings.enabledPlugins : {};
    const enabled = Object.keys(flags).filter((k) => flags[k] === true);
    const keys = [...enabled.map((k) => [k, "settings"]), ...Object.keys(installed).filter((k) => flags[k] !== false).map((k) => [k, "installed"])];
    for (const [key, source] of keys) {
      const [name, market] = key.split("@");
      const paths = [].concat(installed[key] ?? []).map((i) => i?.installPath).filter((p) => typeof p === "string");
      const cache = join(plugins, "cache", market ?? "", name);
      const skills = paths.length ? paths.flatMap(pluginSkills) : pluginSkills(cache);
      addPlugin(map, name, source, skills, pluginManifest(paths[0] ?? cache), { marketplaceName: market });
    }
  });
  return { plugins: pluginList(map), unread };
}

/** Codex plugins turned on in ~/.codex/config.toml (`[plugins."name@market"]`, not `enabled = false`), with their skills. */
export function codexPlugins(home, toml) {
  const map = new Map();
  const text = toml ?? "";
  const header = /^\s*\[\s*plugins\s*\.\s*("[^"]+"|[A-Za-z0-9_@.-]+?)\s*\][^\n]*\n?/gm;
  const heads = [...text.matchAll(header)];
  heads.forEach((m, i) => {
    const body = text.slice(m.index + m[0].length, heads[i + 1]?.index ?? text.length).split(/^\s*\[/m)[0];
    if (/^\s*enabled\s*=\s*false/m.test(body)) return;
    const [name, market] = m[1].replaceAll('"', "").split("@");
    const cache = join(home, ".codex/plugins/cache", market ?? "", name);
    addPlugin(map, name, "config", pluginSkills(cache), pluginManifest(cache), { marketplaceName: market });
  });
  // Inline form: [plugins] then "name@market" = { enabled = true }
  const table = /^\s*\[\s*plugins\s*\][^\n]*\n((?:(?!\s*\[).*\n?)*)/m.exec(text)?.[1] ?? "";
  for (const m of table.matchAll(/^\s*("[^"]+"|[A-Za-z0-9_@.-]+)\s*=\s*\{([^}]*)\}/gm)) {
    if (/enabled\s*=\s*false/.test(m[2])) continue;
    const [name, market] = m[1].replaceAll('"', "").split("@");
    const cache = join(home, ".codex/plugins/cache", market ?? "", name);
    addPlugin(map, name, "config", pluginSkills(cache), pluginManifest(cache), { marketplaceName: market });
  }
  return pluginList(map);
}

/**
 * The plugin skill a SKILL.md says it also ships as, from its front matter (`metadata:` then `plugin: gemsforge/email`):
 * { plugin, skill }, or null. A recorded match, so a platform skill and a renamed plugin copy are never matched by name.
 */
export function skillPlugin(text) {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text ?? "")?.[1] ?? "";
  // The metadata block: indented lines and blank lines, up to the next top-level key.
  const meta = (/^metadata:\s*\r?\n((?:(?:[ \t]+.*|[ \t]*)(?:\r?\n|$))*)/m.exec(fm)?.[1] ?? "").split(/\r?\n/).filter((l) => l.trim());
  const indent = /^[ \t]+/.exec(meta[0] ?? "")?.[0] ?? "";
  const line = indent && meta.find((l) => l.startsWith(`${indent}plugin:`));
  const m = line && /^plugin:\s*(["']?)([A-Za-z0-9][\w.-]*)\/([A-Za-z0-9][\w.-]*)\1\s*(#.*)?$/.exec(line.slice(indent.length));
  return m ? { plugin: m[2], skill: m[3] } : null;
}

/** True when one tool's loaded plugins include plugin `ref.plugin` carrying skill `ref.skill`. */
export const pluginProvides = (plugins, ref) => Boolean(ref && plugins.some((p) => p.name === ref.plugin && p.skills.includes(ref.skill)));

/** The plugins each tool loads on this computer: { claude, codex, unread }. Read-only; workspace-sync uses it too. */
export function loadedPlugins(home = homedir()) {
  const found = claudePlugins(home, json(join(home, ".claude/settings.json")) ?? {});
  return { claude: found.plugins, codex: codexPlugins(home, read(join(home, ".codex/config.toml"))), unread: found.unread };
}
