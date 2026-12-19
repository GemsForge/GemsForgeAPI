#!/usr/bin/env node
/**
 * Save API tokens in the macOS login Keychain and apply them where they're used, without the value ever being
 * shown (#216).
 *
 * - **Names:** `<service>/<purpose>`, stored as Keychain service `gemsforge-<service>` and account `<purpose>`, like
 *   the notebook token (`notebooks/notebook MCP bridge`).
 * - **Values:** they come from the clipboard, stdin, a file or a hidden terminal prompt. They go to `security -i`,
 *   `gh`, `wrangler` or a git-ignored `.env` on stdin or in a file, and never into arguments, output, logs or
 *   `~/.gemsforge/tokens.json`. The index holds names, dates and where each token was applied.
 * - **Never:** prints a value. Child output is not passed on; child errors are passed on with the value redacted.
 *
 * Usage:
 *   token.mjs save NAME (--from-clipboard | --stdin | --from-file PATH [--key VAR])   (or a hidden prompt in a terminal)
 *   token.mjs rotate NAME (same sources) [--reapply]
 *   token.mjs apply NAME --to gh:<owner/repo>:<SECRET>[@<environment>]
 *   token.mjs apply NAME --to wrangler:<SECRET>[@<env>][:<folder>]
 *   token.mjs apply NAME --to env:<path>:<VAR>
 *   token.mjs apply NAME --to lookup
 *   token.mjs track NAME        (add an item already in the Keychain to the index, without reading it)
 *   token.mjs list
 */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const INDEX_FILE = ".gemsforge/tokens.json";
export const SERVICE_PREFIX = "gemsforge-";
/** `security` exits with 44 when no item matches. */
const NOT_FOUND = 44;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export class TokenError extends Error {}

/** Where `security`, `pbpaste` and `pbcopy` live. Tests point GEMSFORGE_TOKEN_BIN at fakes. */
const sysBin = (env, name) => join(env.GEMSFORGE_TOKEN_BIN || "/usr/bin", name);

/** "notebooks/notebook MCP bridge" → { name, service: "gemsforge-notebooks", account: "notebook MCP bridge" }. */
export function parseName(name) {
  const match = /^([a-z0-9][a-z0-9-]{0,39})\/(.+)$/.exec(String(name ?? ""));
  const purpose = match?.[2]?.trim();
  if (!match || !purpose || purpose.length > 80 || /[\u0000-\u001f\u007f/"\\]/.test(purpose)) {
    throw new TokenError(`Name tokens <service>/<purpose>, such as "cloudflare/workers deploy": service in lower case, purpose up to 80 characters, no slashes or quotes.`);
  }
  return { name: `${match[1]}/${purpose}`, service: `${SERVICE_PREFIX}${match[1]}`, account: purpose };
}

/** Checks a value can be stored and applied safely. Messages never include it. */
export const MAX_VALUE = 3000;
export function checkValue(value) {
  if (!value) throw new TokenError("The token is empty.");
  if (value.length > MAX_VALUE) throw new TokenError(`The token is longer than ${MAX_VALUE} characters.`);
  // security -i splits its line on spaces and quotes, and reads at most 4095 bytes: printable ASCII only, no space,
  // double quote or backslash, so a value can never end the command early or start a second one.
  if (!/^[\x21-\x7e]+$/.test(value)) throw new TokenError("The token has a space, line break or non-ASCII character; copy just the token, or store it with Keychain Access and run `track`.");
  if (/["\\]/.test(value)) throw new TokenError("The token has a double quote or backslash, which `security -i` can't take. Store it with Keychain Access, then run `track`.");
  return value;
}

/** Replaces the value wherever it appears, so a child's error can be shown. */
export const redact = (text, value) => (value ? String(text ?? "").split(value).join("[redacted]") : String(text ?? ""));

export const day = (date = new Date()) => `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;

const shellQuote = (s) => (/^[A-Za-z0-9_./:@=-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`);

// ---- index -------------------------------------------------------------------------------------------------------

export function readIndex(home) {
  const file = join(home, INDEX_FILE);
  if (!existsSync(file)) return { version: 1, tokens: {} };
  try {
    const data = JSON.parse(readFileSync(file, "utf8"));
    return { version: 1, tokens: data && typeof data.tokens === "object" && data.tokens ? data.tokens : {} };
  } catch {
    throw new TokenError(`~/${INDEX_FILE} isn't valid JSON; fix or move it first.`);
  }
}

export function writeIndex(home, index) {
  const file = join(home, INDEX_FILE);
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(index, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
  chmodSync(file, 0o600);
}

// ---- Keychain ----------------------------------------------------------------------------------------------------

/** True when the Keychain has the item. Reads attributes only, never the value. */
export function hasItem(t, env = process.env) {
  const r = spawnSync(sysBin(env, "security"), ["find-generic-password", "-s", t.service, "-a", t.account], { stdio: "ignore", env });
  if (r.error) throw new TokenError(`Couldn't run security: ${r.error.message}`);
  return r.status === 0;
}

/** Stores the value with `security -i`, which reads the command on stdin, so the value is never an argument. */
export function storeItem(t, value, env = process.env) {
  checkValue(value);
  const line = `add-generic-password -U -s "${t.service}" -a "${t.account}" -l "${t.service} (${t.account})" -w "${value}"\n`;
  if (Buffer.byteLength(line) >= 4000) throw new TokenError(`The token and its name are too long for \`security -i\`; use a shorter purpose.`);
  const r = spawnSync(sysBin(env, "security"), ["-i"], { input: line, stdio: ["pipe", "ignore", "pipe"], env, encoding: "utf8" });
  if (r.error) throw new TokenError(`Couldn't run security: ${r.error.message}`);
  const err = redact(r.stderr, value).trim();
  if (r.status !== 0 || err) throw new TokenError(`Keychain didn't store ${t.name}${err ? `: ${err}` : ""}.`);
  if (!hasItem(t, env)) throw new TokenError(`Keychain didn't store ${t.name}.`);
}

/** Reads the value into memory. Only apply calls this; the value goes straight to a child's stdin or a file. */
export function readItem(t, env = process.env) {
  const r = spawnSync(sysBin(env, "security"), ["find-generic-password", "-s", t.service, "-a", t.account, "-w"], { stdio: ["ignore", "pipe", "ignore"], env, encoding: "utf8", timeout: 60_000 });
  if (r.error) throw new TokenError(`Couldn't run security: ${r.error.message}`);
  if (r.status === NOT_FOUND) throw new TokenError(`No Keychain item for ${t.name} (service ${t.service}). Save it first.`);
  if (r.status !== 0) throw new TokenError(`Keychain didn't give ${t.name} (service ${t.service}); macOS may be asking you to allow it.`);
  return r.stdout.replace(/\r?\n$/, "");
}

// ---- sources -----------------------------------------------------------------------------------------------------

/** One value from a file: the whole file, trimmed, or the VAR= line of a .env-style file. */
export function valueFromFile(path, key) {
  if (!existsSync(path)) throw new TokenError(`No file at ${path}.`);
  const text = readFileSync(path, "utf8");
  if (key) {
    const line = text.split(/\r?\n/).find((l) => new RegExp(`^\\s*(export\\s+)?${key.replace(/[^A-Za-z0-9_]/g, "")}\\s*=`).test(l));
    if (!line) throw new TokenError(`${basename(path)} has no ${key}= line.`);
    let v = line.slice(line.indexOf("=") + 1).trim();
    if (/^(["']).*\1$/.test(v)) v = v.slice(1, -1);
    return v;
  }
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length !== 1) throw new TokenError(`${basename(path)} has ${lines.length} non-empty lines; pass --key VAR to pick one.`);
  return lines[0];
}

/** Reads a line from the terminal without showing it. */
function readHidden(prompt) {
  return new Promise((done, fail) => {
    const input = process.stdin;
    process.stderr.write(prompt);
    let value = "";
    input.setRawMode(true);
    input.resume();
    input.setEncoding("utf8");
    const finish = (err) => {
      input.setRawMode(false);
      input.pause();
      input.removeListener("data", onData);
      process.stderr.write("\n");
      err ? fail(err) : done(value.trim());
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") return finish();
        if (ch === "\u0003") return finish(new TokenError("Stopped."));
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    input.on("data", onData);
  });
}

function askYes(question) {
  return new Promise((done) => {
    process.stderr.write(question);
    process.stdin.resume();
    process.stdin.setEncoding("utf8");
    process.stdin.once("data", (d) => {
      process.stdin.pause();
      done(/^\s*y(es)?\s*$/i.test(String(d)));
    });
  });
}

async function readSource(opts, env, io) {
  const given = ["fromClipboard", "stdin", "fromFile"].filter((k) => opts[k]);
  if (given.length > 1) throw new TokenError("Give one source: --from-clipboard, --stdin or --from-file.");
  if (opts.fromClipboard) {
    const r = spawnSync(sysBin(env, "pbpaste"), [], { stdio: ["ignore", "pipe", "ignore"], encoding: "utf8", env });
    if (r.status !== 0) throw new TokenError("Couldn't read the clipboard.");
    return { value: r.stdout.trim(), from: "clipboard" };
  }
  if (opts.stdin) return { value: readFileSync(0, "utf8").trim(), from: "stdin" };
  if (opts.fromFile) return { value: valueFromFile(resolve(opts.fromFile), opts.key), from: "file", path: resolve(opts.fromFile) };
  if (!io.tty) throw new TokenError("No terminal to type into. Copy the token and use --from-clipboard, pipe it with --stdin, or use --from-file PATH.");
  return { value: await io.hidden("Paste the token (it won't show), then press Enter: "), from: "prompt" };
}

// ---- targets -----------------------------------------------------------------------------------------------------

/** Parses a --to value. Folder and path parts may hold colons; secret and variable names may not. */
export function parseTarget(to) {
  const s = String(to ?? "");
  if (s === "lookup") return { kind: "lookup" };
  let m = /^gh:([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+):([A-Za-z_][A-Za-z0-9_]*)(?:@([A-Za-z0-9_.-]+))?$/.exec(s);
  if (m) return { kind: "gh", repo: m[1], secret: m[2], environment: m[3] };
  m = /^wrangler:([A-Za-z_][A-Za-z0-9_]*)(?:@([A-Za-z0-9_-]+))?(?::(.+))?$/.exec(s);
  if (m) return { kind: "wrangler", secret: m[1], env: m[2], folder: m[3] ? resolve(m[3]) : null };
  m = /^env:(.+):([A-Za-z_][A-Za-z0-9_]*)$/.exec(s);
  if (m) return { kind: "env", path: resolve(m[1]), variable: m[2] };
  throw new TokenError("--to is one of gh:<owner/repo>:<SECRET>[@<environment>], wrangler:<SECRET>[@<env>][:<folder>], env:<path>:<VAR> or lookup.");
}

const targetText = (t) =>
  t.kind === "gh" ? `gh:${t.repo}:${t.secret}${t.environment ? `@${t.environment}` : ""}`
  : t.kind === "wrangler" ? `wrangler:${t.secret}${t.env ? `@${t.env}` : ""}${t.folder ? `:${t.folder}` : ""}`
  : t.kind === "env" ? `env:${t.path}:${t.variable}`
  : "lookup";

/** The command a tool runs to read the token at run time. It prints the value to that tool, never to us. */
export const lookupCommand = (t) => `security find-generic-password -s ${shellQuote(t.service)} -a ${shellQuote(t.account)} -w`;

/** Local secret files a token may go into: `.env`, `.env.<anything>` and Wrangler's `.dev.vars`. */
export const ENV_FILE = /^(\.env(\..+)?|\.dev\.vars(\..+)?)$/;

/**
 * Refuses a file git would commit: it must be ignored, or outside any repository. It must be an env file by name and
 * not a link, and its folder is checked where it really is. Returns the real path and why it's allowed.
 */
export function checkEnvFile(path) {
  if (!ENV_FILE.test(basename(path))) throw new TokenError(`${basename(path)} isn't an env file; use .env, .env.<name> or .dev.vars.`);
  if (!existsSync(dirname(path))) throw new TokenError(`No folder ${dirname(path)}.`);
  const dir = realpathSync(dirname(path));
  const real = join(dir, basename(path));
  if (isLink(real)) throw new TokenError(`${path} is a link; give the file itself.`);
  const git = (...args) => {
    const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    if (r.error) throw new TokenError("git isn't available, so whether the file is ignored can't be checked.");
    return r;
  };
  // git exits 128 outside a repository; any other failure (a broken git or a shim) can't vouch for the file.
  const inside = git("rev-parse", "--is-inside-work-tree");
  if (inside.status === 128) return { path: real, why: "outside a repository" };
  if (inside.status !== 0 || inside.stdout?.trim() !== "true") throw new TokenError("git didn't answer, so whether the file is ignored can't be checked.");
  if (git("ls-files", "--error-unmatch", "--", real).status === 0) throw new TokenError(`${path} is tracked by git; put the token in a git-ignored file.`);
  if (git("check-ignore", "-q", "--", real).status !== 0) throw new TokenError(`${path} isn't git-ignored; add it to .gitignore first.`);
  return { path: real, why: "git-ignored" };
}

function isLink(path) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Writes or replaces VAR= in the file, keeps the other lines, and leaves it readable by the owner only. */
export function writeEnvLine(path, variable, value) {
  // Single quotes are literal for dotenv, Wrangler and shells alike; checkValue rules out spaces and backslashes.
  if (value.includes("'")) throw new TokenError("The token has a single quote, which a .env line can't hold safely; use lookup instead.");
  const quoted = /^[A-Za-z0-9_\-.:/+=@~]+$/.test(value) ? value : `'${value}'`;
  const line = `${variable}=${quoted}`;
  const lines = existsSync(path) ? readFileSync(path, "utf8").split("\n") : [];
  if (lines.at(-1) === "") lines.pop();
  const at = lines.findIndex((l) => new RegExp(`^\\s*(export\\s+)?${variable}\\s*=`).test(l));
  if (at === -1) lines.push(line);
  else lines.splice(at, 1, line);
  for (let i = lines.length - 1; i > at && at !== -1; i--) if (new RegExp(`^\\s*(export\\s+)?${variable}\\s*=`).test(lines[i])) lines.splice(i, 1);
  // Through a new file renamed into place, so a link put there meanwhile is replaced, not followed.
  const tmp = join(dirname(path), `.${basename(path)}.tmp-${process.pid}`);
  writeFileSync(tmp, `${lines.join("\n")}\n`, { mode: 0o600, flag: "wx" });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
  return at === -1 ? "added" : "replaced";
}

/** Sends the value to a command on stdin. Its output is kept back; its errors are shown with the value redacted. */
function pipeTo(command, args, value, options) {
  const r = spawnSync(command, args, { input: value, stdio: ["pipe", "ignore", "pipe"], encoding: "utf8", ...options });
  if (r.error) throw new TokenError(`Couldn't run ${command}: ${r.error.message}`);
  if (r.status !== 0) throw new TokenError(`${basename(command)} failed${r.stderr ? `: ${redact(r.stderr, value).trim()}` : ""}.`);
}

function applyTo(t, target, env) {
  if (target.kind === "lookup") return { said: `Run at run time: ${lookupCommand(t)}`, record: false };
  const value = readItem(t, env);
  if (target.kind === "gh") {
    pipeTo("gh", ["secret", "set", target.secret, "--repo", target.repo, ...(target.environment ? ["--env", target.environment] : [])], value, { env });
    return { said: `Set GitHub secret ${target.secret} in ${target.repo}${target.environment ? ` (environment ${target.environment})` : ""}.` };
  }
  if (target.kind === "wrangler") {
    const cwd = target.folder ?? process.cwd();
    if (!existsSync(cwd)) throw new TokenError(`No folder ${cwd}.`);
    pipeTo("wrangler", ["secret", "put", target.secret, ...(target.env ? ["--env", target.env] : [])], value, { env, cwd });
    return { said: `Set Worker secret ${target.secret}${target.env ? ` (env ${target.env})` : ""} from ${cwd}.` };
  }
  const { path, why } = checkEnvFile(target.path);
  const how = writeEnvLine(path, target.variable, value);
  return { said: `${how === "added" ? "Added" : "Replaced"} ${target.variable} in ${path} (${why}, owner-only).` };
}

// ---- commands ----------------------------------------------------------------------------------------------------

function table(index, env) {
  const rows = Object.entries(index.tokens).sort(([a], [b]) => a.localeCompare(b));
  if (!rows.length) return "No tokens saved through this helper yet.";
  const out = ["| Token | Keychain service | Account | Saved | Rotated | In Keychain | Applied to |", "|---|---|---|---|---|---|---|"];
  for (const [name, e] of rows) {
    let present;
    try {
      present = hasItem({ name, service: e.service, account: e.account }, env) ? "yes" : "**missing**";
    } catch {
      present = "unknown";
    }
    out.push(`| ${name} | ${e.service} | ${e.account} | ${e.saved ?? "–"} | ${e.rotated ?? "–"} | ${present} | ${(e.applied ?? []).join("<br>") || "–"} |`);
  }
  return out.join("\n");
}

export async function run(argv, { env = process.env, home = env.HOME || homedir(), out = (s) => process.stdout.write(`${s}\n`), io } = {}) {
  io ??= { tty: Boolean(process.stdin.isTTY), hidden: readHidden, yes: askYes };
  const [command, name, ...rest] = argv;
  const opts = { to: [] };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--from-clipboard") opts.fromClipboard = true;
    else if (a === "--stdin") opts.stdin = true;
    else if (a === "--keep-clipboard") opts.keepClipboard = true;
    else if (a === "--reapply") opts.reapply = true;
    else if (a === "--from-file" || a === "--key" || a === "--to") {
      if (rest[i + 1] === undefined) throw new TokenError(`${a} needs a value.`);
      if (a === "--to") opts.to.push(rest[++i]);
      else opts[a === "--key" ? "key" : "fromFile"] = rest[++i];
    } else throw new TokenError(`Unknown option ${a}.`);
  }
  if (opts.to.length && command !== "apply") throw new TokenError("--to goes with apply; after save or rotate, run apply.");

  if (command === "list") {
    out(table(readIndex(home), env));
    return 0;
  }
  if (!["save", "rotate", "apply", "track"].includes(command)) {
    throw new TokenError("Commands: save, rotate, apply, track, list. See the header of token.mjs.");
  }
  const t = parseName(name);
  const index = readIndex(home);
  const entry = index.tokens[t.name];

  if (command === "track") {
    if (!hasItem(t, env)) throw new TokenError(`No Keychain item for ${t.name} (service ${t.service}, account ${t.account}).`);
    index.tokens[t.name] = { service: t.service, account: t.account, saved: entry?.saved ?? "before tracking", rotated: entry?.rotated ?? null, applied: entry?.applied ?? [] };
    writeIndex(home, index);
    out(`Tracking ${t.name}: already in the Keychain as ${t.service} / ${t.account}.`);
    return 0;
  }

  if (command === "apply") {
    if (!opts.to.length) throw new TokenError("apply needs --to.");
    const targets = opts.to.map(parseTarget);
    for (const target of targets) {
      const { said, record = true } = applyTo(t, target, env);
      out(said);
      if (record) {
        const e = (index.tokens[t.name] ??= { service: t.service, account: t.account, saved: "before tracking", rotated: null, applied: [] });
        e.applied = [...new Set([...(e.applied ?? []), targetText(target)])];
      }
    }
    if (index.tokens[t.name]) writeIndex(home, index);
    return 0;
  }

  // save or rotate
  const exists = Boolean(entry) || hasItem(t, env);
  if (command === "save" && exists) throw new TokenError(`${t.name} is already saved; use rotate to replace it.`);
  if (command === "rotate" && !exists) throw new TokenError(`${t.name} isn't saved yet; use save.`);
  const source = await readSource(opts, env, io);
  checkValue(source.value);
  storeItem(t, source.value, env);
  const today = day();
  index.tokens[t.name] = {
    service: t.service,
    account: t.account,
    saved: entry?.saved ?? today,
    rotated: command === "rotate" ? today : entry?.rotated ?? null,
    applied: entry?.applied ?? [],
  };
  writeIndex(home, index);
  out(`${command === "rotate" ? "Rotated" : "Saved"} ${t.name} in the Keychain (service ${t.service}, account ${t.account}). The value wasn't shown.`);

  if (source.from === "clipboard" && !opts.keepClipboard) {
    const cleared = spawnSync(sysBin(env, "pbcopy"), [], { input: "", stdio: ["pipe", "ignore", "ignore"], env });
    out(cleared.status === 0 ? "Cleared the clipboard." : "Couldn't clear the clipboard; copy something else over the token.");
  }
  if (source.from === "file") {
    if (isLink(source.path)) out(`Kept ${source.path}: it's a link, and the token is in the file it points to. Delete that file yourself if you no longer need it.`);
    else if (io.tty && (await io.yes(`Delete ${source.path} now that it's in the Keychain? [y/N] `))) {
      unlinkSync(source.path);
      out(`Deleted ${source.path}.`);
    } else out(`Kept ${source.path}. Delete it once you've checked \`list\`, if you no longer need it.`);
  }

  const applied = index.tokens[t.name].applied;
  if (command === "rotate" && applied.length) {
    if (opts.reapply) {
      const failed = [];
      for (const text of applied) {
        try {
          out(applyTo(t, parseTarget(text), env).said);
        } catch (error) {
          failed.push(text);
          out(`Couldn't update ${text}: ${error.message}`);
        }
      }
      if (failed.length) throw new TokenError(`Rotated, but these still have the old value: ${failed.join(", ")}. Fix them and apply again.`);
    } else out(`Applied before to: ${applied.join(", ")}. Run again with --reapply, or apply each, to update them.`);
  }
  return 0;
}

const isEntry = (() => {
  try {
    return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
})();
if (isEntry) {
  run(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`${err instanceof TokenError ? err.message : `Unexpected error: ${err?.message ?? err}`}\n`);
      process.exit(err instanceof TokenError ? 1 : 2);
    },
  );
}
