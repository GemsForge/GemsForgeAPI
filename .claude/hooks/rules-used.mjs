#!/usr/bin/env node
// Managed by GemsForge/platform (scripts/hooks/rules-used.mjs). Edit it there, not here.
/**
 * Records which GemsForge rules an agent used in a session, and prints the "Rules used:" line for its report.
 *
 * Usage:
 *   node rules-used.mjs record          Claude Code PostToolUse hook (Skill and Read). Reads the hook's JSON on stdin.
 *   node rules-used.mjs record --agent Codex
 *                                       Codex PostToolUse hook (Bash): finds rule files named in the shell command.
 *   node rules-used.mjs report [session] Prints the line for the given session, or for the session that runs it (Codex and
 *                                       Claude Code name theirs in the environment). A session with no log gets an
 *                                       empty line, never another session's. Run by hand, outside both, it uses the
 *                                       newest log in this checkout.
 *   node rules-used.mjs report --agent "Claude Code"
 *                                       Names the tool, for Claude Code started by Codex (see currentSession).
 *
 * `record` logs role files (`*.agent.md`), skills (the Skill tool, or a `skills/<name>/SKILL.md` read) and
 * standards (`standards/<name>.md`) to `<git dir>/gemsforge/rules-used/<session>.json`. That folder is inside `.git`,
 * so it is never committed and needs no .gitignore entry. Outside a Git checkout it uses the system temp folder.
 * It never blocks or fails a tool call: any bad input or write error exits 0 and writes nothing.
 *
 * `report` prints, for example:
 *   Rules used: block v0.17.0 · role builder · skills refine-story, verify-ui · standards testing · agent Claude Code
 *
 * Installed by GemsForge/platform `scripts/install.mjs` into `.claude/hooks/rules-used.mjs`, and wired into both
 * `.claude/settings.json` and `.codex/hooks.json` (Codex since 15 Dec 2026, #138; source:
 * `scripts/hooks/rules-used.mjs` in GemsForge/platform; edit it there). Owner decision, 13 Dec 2026, `decisions/0010`.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Finds the Git directory for a working folder (a `.git` folder, or the `gitdir:` a worktree's `.git` file names). */
export function gitDir(start) {
  let dir = resolve(start);
  for (;;) {
    const dot = join(dir, ".git");
    if (existsSync(dot)) {
      if (statSync(dot).isDirectory()) return dot;
      const target = /^gitdir:\s*(.+)$/m.exec(readFileSync(dot, "utf8"))?.[1]?.trim();
      return target ? resolve(dir, target) : null;
    }
    const up = dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/** The folder that holds this checkout's session logs. */
export function logDir(cwd) {
  const git = gitDir(cwd);
  return git ? join(git, "gemsforge", "rules-used") : join(tmpdir(), "gemsforge-rules-used");
}

/**
 * Classifies one tool call. Returns `{ kind: "roles" | "skills" | "standards", name }`, or null when the call
 * isn't a GemsForge rule. Skill names lose any plugin prefix ("anthropic-skills:verify-ui" → "verify-ui").
 */
export function classify(toolName, toolInput = {}) {
  if (toolName === "Skill" && typeof toolInput.skill === "string" && toolInput.skill.trim()) {
    return { kind: "skills", name: toolInput.skill.trim().split(":").pop() };
  }
  if (toolName !== "Read" || typeof toolInput.file_path !== "string") return null;
  const path = toolInput.file_path.replaceAll("\\", "/");
  let m = /\/([^/]+)\.agent\.md$/.exec(path);
  if (m) return { kind: "roles", name: m[1] };
  m = /(?:^|\/)skills\/([^/]+)\/SKILL\.md$/.exec(path);
  if (m) return { kind: "skills", name: m[1] };
  m = /(?:^|\/)standards\/([^/]+)\.md$/.exec(path);
  if (m) return { kind: "standards", name: m[1] };
  return null;
}

/** Tool names that mean "a shell command" (Codex reports shell and unified exec calls as `Bash`). */
const SHELL_TOOLS = new Set(["Bash", "shell", "exec_command"]);

/**
 * Classifies one tool call into every rule file it touched. A `Read` or `Skill` call gives at most one; a shell
 * command (how Codex opens files, for example `sed -n 1,80p .github/agents/builder.agent.md`) can name several.
 */
export function classifyAll(toolName, toolInput = {}) {
  if (!SHELL_TOOLS.has(toolName)) {
    const hit = classify(toolName, toolInput);
    return hit ? [hit] : [];
  }
  const command = Array.isArray(toolInput?.command) ? toolInput.command.join(" ") : String(toolInput?.command ?? "");
  const hits = [];
  const add = (kind, name) => {
    if (!hits.some((h) => h.kind === kind && h.name === name)) hits.push({ kind, name });
  };
  for (const m of command.matchAll(/([\w.-]+)\.agent\.md(?![\w.-])/g)) add("roles", m[1]);
  for (const m of command.matchAll(/(?:^|[\s"'/=])skills\/([\w.-]+)\/SKILL\.md(?![\w.-])/g)) add("skills", m[1]);
  for (const m of command.matchAll(/(?:^|[\s"'/=])standards\/([\w.-]+)\.md(?![\w.-])/g)) add("standards", m[1]);
  return hits;
}

/** Reads a session log, or returns null when it is missing or unreadable (a damaged log is treated as empty). */
function readLog(path) {
  try {
    const log = JSON.parse(readFileSync(path, "utf8"));
    return ["roles", "skills", "standards"].every((k) => Array.isArray(log?.[k])) ? log : null;
  } catch {
    return null;
  }
}

/**
 * Adds one hook event to its session log. `agent` names the tool that ran it ("Codex" from the Codex hook; Claude Code
 * when omitted). Returns the log path, or null when nothing was recorded.
 */
export function record(event, agent) {
  const hits = classifyAll(event?.tool_name, event?.tool_input);
  const session = String(event?.session_id ?? "").replace(/[^\w.-]/g, "");
  if (!hits.length || !session) return null;
  const dir = logDir(event.cwd || process.cwd());
  const path = join(dir, `${session}.json`);
  const log = (existsSync(path) && readLog(path)) || { session, started: new Date().toISOString(), roles: [], skills: [], standards: [] };
  for (const hit of hits) if (!log[hit.kind].includes(hit.name)) log[hit.kind].push(hit.name);
  if (agent) log.agent = agent;
  log.updated = new Date().toISOString();
  mkdirSync(dir, { recursive: true });
  writeFileSync(path, `${JSON.stringify(log, null, 2)}\n`);
  return path;
}

/** Reads the shared block version from AGENTS.md in or above `cwd` (platform: agents/AGENTS-block.md). */
export function blockVersion(cwd) {
  let dir = resolve(cwd);
  for (;;) {
    for (const file of ["agents/AGENTS-block.md", "AGENTS.md"]) {
      const path = join(dir, file);
      if (existsSync(path)) {
        const v = /agents-block:start (v[0-9.]+)/.exec(readFileSync(path, "utf8"))?.[1];
        if (v) return v;
      }
    }
    const up = dirname(dir);
    if (up === dir) return "none";
    dir = up;
  }
}

/** Formats the report line from a session log (or null) and the block version. */
export function formatLine(log, version, agent = "Claude Code") {
  const list = (items) => (items?.length ? items.join(", ") : "none");
  const parts = [`block ${version}`, `role ${list(log?.roles)}`, `skills ${list(log?.skills)}`];
  if (log?.standards?.length) parts.push(`standards ${list(log.standards)}`);
  parts.push(`agent ${agent}`);
  return `Rules used: ${parts.join(" · ")}`;
}

/**
 * The session that is running this script, from the environment: `{ session, agent }`, or `{}` outside both tools. Both ids
 * equal the `session_id` in that tool's hook events. When one tool starts the other, the inner one inherits both ids and
 * nothing in them says which is inner. Codex wins then, because Claude Code starting Codex is the usual case here; Claude
 * Code started by Codex passes `agent` ("Claude Code") to choose its own.
 */
export function currentSession(env = process.env, agent) {
  const sessions = [
    { session: env.CODEX_THREAD_ID, agent: "Codex" },
    { session: env.CLAUDE_CODE_SESSION_ID, agent: "Claude Code" },
  ];
  return sessions.find((s) => s.session && (!agent || s.agent === agent)) ?? {};
}

/**
 * Returns the report line for a session id, or for the newest log in this checkout when none is given. `agent` is the
 * name to print when the log doesn't hold one.
 */
export function report(cwd, session, agent) {
  const dir = logDir(cwd);
  let path = session ? join(dir, `${String(session).replace(/[^\w.-]/g, "")}.json`) : null;
  if (!path && existsSync(dir)) {
    const newest = readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => join(dir, f))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
    path = newest ?? null;
  }
  const log = path && existsSync(path) ? readLog(path) : null;
  return formatLine(log, blockVersion(cwd), log?.agent || agent);
}

/** True when this file is the script Node was started with. Compares real paths, because macOS temp and home paths can be symlinks (/var → /private/var), which made the hook silently do nothing there. */
function isMain() {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  const [command, ...rest] = process.argv.slice(2);
  const flag = rest.indexOf("--agent");
  const agent = flag >= 0 ? rest.splice(flag, 2)[1] : undefined;
  if (command === "record") {
    let input = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (input += chunk));
    process.stdin.on("end", () => {
      try {
        record(JSON.parse(input), agent);
      } catch {
        // A hook must never break the agent's tool call.
      }
      process.exit(0);
    });
  } else if (command === "report") {
    const current = currentSession(process.env, agent);
    const session = rest[0] ?? current.session;
    // A named tool with no session id of its own gets an empty line, not the newest log.
    const line = report(process.cwd(), session ?? (agent ? "none" : undefined), session === current.session ? (current.agent ?? agent) : agent);
    console.log(line);
  } else {
    console.error("Usage: node rules-used.mjs record [--agent <name>] | report [session-id] [--agent <name>]");
    process.exit(2);
  }
}
