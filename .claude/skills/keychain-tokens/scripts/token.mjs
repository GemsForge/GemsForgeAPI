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
 * - **Run with (#269):** `exec` passes tokens to a command as environment variables and redacts them in its output.
 * - **Create and delete (#269):** `create` makes a new key at Resend or Cloudflare with an admin token already in the
 *   Keychain and stores it without showing it; `delete` removes a token, and `--revoke` revokes a created key first.
 *   Both ask in a terminal, or need `--yes`, which an agent passes only after the owner said yes in chat.
 * - **One step (#289):** `save` and `create` take `--to` and apply right after storing. `new` opens GitHub's pre-filled
 *   token page, waits for the owner to copy the token, then saves and applies it; GitHub has no API to create tokens.
 *
 * Usage:
 *   token.mjs save NAME (--from-clipboard | --stdin | --from-file PATH [--key VAR]) [--to TARGET ...]
 *                                       (or a hidden prompt in a terminal)
 *   token.mjs rotate NAME (same sources) [--reapply]
 *   token.mjs apply NAME --to gh:<owner/repo>:<SECRET>[@<environment>]
 *   token.mjs apply NAME --to wrangler:<SECRET>[@<env>][:<folder>]
 *   token.mjs apply NAME --to env:<path>:<VAR>
 *   token.mjs apply NAME --to lookup
 *   token.mjs track NAME        (add an item already in the Keychain to the index, without reading it)
 *   token.mjs list
 *   token.mjs exec --env VAR=NAME [--env VAR=NAME ...] -- COMMAND [ARGS...]
 *   token.mjs create resend/PURPOSE --using ADMIN_NAME [--permission full_access|sending_access] [--domain ID] [--yes]
 *                                       [--to TARGET ...]
 *   token.mjs create cloudflare/PURPOSE --using ADMIN_NAME --account ID --permission "GROUP NAME" [...] [--zone ID]
 *                                       [--expires YYYY-MM-DD] [--yes] [--to TARGET ...]
 *   token.mjs new github/PURPOSE [--to TARGET ...] [--permission contents=read ...] [--owner USER_OR_ORG]
 *                                       [--repo NAME ...] [--expires DAYS|YYYY-MM-DD|none] [--description TEXT]
 *                                       [--wait MINUTES] [--no-open]
 *   --repo names a repository the fine-grained token must reach (#295), which is often not the one storing the secret.
 *   token.mjs new github/PURPOSE --classic --scope repo [--scope project ...] [--to TARGET ...] [--description TEXT]
 *                                       [--wait MINUTES] [--no-open]
 *   TARGET gh:<owner>/*:<SECRET> means every repository of that owner that already has the secret (looked up by name).
 *   token.mjs delete NAME [--revoke] [--yes]
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { constants, homedir } from "node:os";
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

/** Redacts every value in the list, longest first, so one value inside another can't leave a piece behind. */
export const redactAll = (text, values) => [...values].filter(Boolean).sort((a, b) => b.length - a.length).reduce((s, v) => redact(s, v), String(text ?? ""));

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

/** Removes the item. `security delete-generic-password` never reads or prints the value. False when there was none. */
export function deleteItem(t, env = process.env) {
  const r = spawnSync(sysBin(env, "security"), ["delete-generic-password", "-s", t.service, "-a", t.account], { stdio: "ignore", env });
  if (r.error) throw new TokenError(`Couldn't run security: ${r.error.message}`);
  if (r.status === NOT_FOUND) return false;
  if (r.status !== 0) throw new TokenError(`Keychain didn't delete ${t.name} (service ${t.service}); macOS may be asking you to allow it.`);
  return true;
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
  m = /^gh:([A-Za-z0-9][A-Za-z0-9-]{0,38})\/\*:([A-Za-z_][A-Za-z0-9_]*)$/.exec(s);
  if (m) return { kind: "gh-all", owner: m[1], secret: m[2] };
  m = /^wrangler:([A-Za-z_][A-Za-z0-9_]*)(?:@([A-Za-z0-9_-]+))?(?::(.+))?$/.exec(s);
  if (m) return { kind: "wrangler", secret: m[1], env: m[2], folder: m[3] ? resolve(m[3]) : null };
  m = /^env:(.+):([A-Za-z_][A-Za-z0-9_]*)$/.exec(s);
  if (m) return { kind: "env", path: resolve(m[1]), variable: m[2] };
  throw new TokenError("--to is one of gh:<owner/repo>:<SECRET>[@<environment>], gh:<owner>/*:<SECRET>, wrangler:<SECRET>[@<env>][:<folder>], env:<path>:<VAR> or lookup.");
}

/**
 * Checks what can be checked locally before a token is stored, created or generated (#301): an env: file's name,
 * folder, link and git status, and a wrangler: folder. applyTo checks again when it writes.
 */
export function checkTargetsFirst(targets) {
  for (const target of targets) {
    if (target.kind === "env") checkEnvFile(target.path);
    else if (target.kind === "wrangler" && target.folder && !existsSync(target.folder)) throw new TokenError(`No folder ${target.folder}.`);
  }
}

/** Runs gh for names only (repositories, secret names), never a value. Null when it fails. */
function ghJson(args, env) {
  const r = spawnSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env });
  if (r.error || r.status !== 0) return null;
  try {
    return JSON.parse(r.stdout);
  } catch {
    return null;
  }
}

/**
 * Expands gh:<owner>/*:<SECRET> to one gh: target per repository of that owner (archived ones left out) that already
 * has the secret, so a token shared by many repositories is set everywhere in one run and `rotate --reapply` finds
 * them all. It reads repository and secret names only.
 */
export function expandTargets(targets, env = process.env, out = () => {}) {
  const expanded = [];
  for (const target of targets) {
    if (target.kind !== "gh-all") {
      expanded.push(target);
      continue;
    }
    const repos = ghJson(["repo", "list", target.owner, "--no-archived", "--limit", "1000", "--json", "nameWithOwner"], env);
    if (!Array.isArray(repos)) throw new TokenError(`gh couldn't list ${target.owner}'s repositories; check gh auth status.`);
    const found = [];
    const unreadable = [];
    for (const { nameWithOwner: repo } of repos) {
      const secrets = ghJson(["secret", "list", "--repo", repo, "--json", "name"], env);
      if (!Array.isArray(secrets)) unreadable.push(repo);
      else if (secrets.some((x) => x?.name === target.secret)) found.push(repo);
    }
    if (!found.length) throw new TokenError(`No repository of ${target.owner} has a ${target.secret} secret yet; name each one with gh:<owner/repo>:${target.secret}.`);
    out(`gh:${target.owner}/*:${target.secret} is ${found.length} repositor${found.length === 1 ? "y" : "ies"}: ${found.join(", ")}.`);
    if (unreadable.length) out(`Couldn't read the secrets of ${unreadable.join(", ")}; add them with gh:<owner/repo>:${target.secret} if they need it.`);
    for (const repo of found) expanded.push({ kind: "gh", repo, secret: target.secret, environment: undefined });
  }
  return expanded;
}

const targetText = (t) =>
  t.kind === "gh" ? `gh:${t.repo}:${t.secret}${t.environment ? `@${t.environment}` : ""}`
  : t.kind === "wrangler" ? `wrangler:${t.secret}${t.env ? `@${t.env}` : ""}${t.folder ? `:${t.folder}` : ""}`
  : t.kind === "env" ? `env:${t.path}:${t.variable}`
  : "lookup";

/** Adds a target to a token's record. A Worker recorded before with no folder (#312) gives way to one with its folder. */
const withTarget = (applied, target) => {
  const old = target.kind === "wrangler" ? targetText({ ...target, folder: null }) : null;
  return [...new Set([...(applied ?? []).filter((x) => x !== old), targetText(target)])];
};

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
    const r = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, LC_ALL: "C" } });
    if (r.error) throw new TokenError("git isn't available, so whether the file is ignored can't be checked.");
    return r;
  };
  // git exits 128 outside a repository, but also when it refuses one (another owner, say), so its message decides
  // (#312). Any other failure (a broken git or a shim) can't vouch for the file.
  const inside = git("rev-parse", "--is-inside-work-tree");
  if (inside.status === 128 && /not a git repository \(or any/.test(inside.stderr)) return { path: real, why: "outside a repository" };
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

/** Whether a .env line opens a quoted value that ends on a later line. */
function opensMultiLine(line) {
  const value = line.slice(line.indexOf("=") + 1).trim();
  const quote = /^["'`]/.exec(value)?.[0];
  if (!quote) return false;
  const rest = value.slice(1);
  return !(quote === '"' ? rest.replace(/\\./g, "") : rest).includes(quote);
}

/**
 * Writes or replaces VAR= in the file, keeps the other lines, and leaves it readable by the owner only. It refuses to
 * replace a value that spans lines, since replacing its first line would leave the rest of the old secret (#312).
 */
export function writeEnvLine(path, variable, value) {
  // Single quotes are literal for dotenv, Wrangler and shells alike; checkValue rules out spaces and backslashes.
  if (value.includes("'")) throw new TokenError("The token has a single quote, which a .env line can't hold safely; use lookup instead.");
  const quoted = /^[A-Za-z0-9_\-.:/+=@~]+$/.test(value) ? value : `'${value}'`;
  const line = `${variable}=${quoted}`;
  const lines = existsSync(path) ? readFileSync(path, "utf8").split("\n") : [];
  if (lines.at(-1) === "") lines.pop();
  if (lines.some((l) => new RegExp(`^\\s*(export\\s+)?${variable}\\s*=`).test(l) && opensMultiLine(l))) {
    throw new TokenError(`${variable} in ${path} has a value over several lines; remove it from the file yourself, then apply again.`);
  }
  const at = lines.findIndex((l) => new RegExp(`^\\s*(export\\s+)?${variable}\\s*=`).test(l));
  if (at === -1) lines.push(line);
  else lines.splice(at, 1, /^\s*export\s/.test(lines[at]) ? `export ${line}` : line); // An exported line stays exported (#314).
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
    // The Worker's own Wrangler first, as npx would, then the one on PATH (#312).
    const local = join(cwd, "node_modules/.bin/wrangler");
    pipeTo(existsSync(local) ? local : "wrangler", ["secret", "put", target.secret, ...(target.env ? ["--env", target.env] : [])], value, { env, cwd });
    return { said: `Set Worker secret ${target.secret}${target.env ? ` (env ${target.env})` : ""} from ${cwd}.`, target: { ...target, folder: cwd } };
  }
  const { path, why } = checkEnvFile(target.path);
  const how = writeEnvLine(path, target.variable, value);
  return { said: `${how === "added" ? "Added" : "Replaced"} ${target.variable} in ${path} (${why}, owner-only).` };
}

// ---- run with tokens (#269) --------------------------------------------------------------------------------------

/** "--env CF_API_TOKEN=cloudflare/workers deploy" → { variable, name }. */
export function parseEnvPair(pair) {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.+)$/.exec(String(pair ?? ""));
  if (!m) throw new TokenError("--env is VAR=<service>/<purpose>, such as CF_API_TOKEN=cloudflare/workers deploy.");
  return { variable: m[1], token: parseName(m[2]) };
}

/**
 * Copies a stream with every value redacted, as it arrives, so a prompt with no line break still shows. Only a tail
 * that could be the start of a value is held back until the next chunk shows whether it is one.
 */
export function redactedPipe(from, to, values) {
  let rest = "";
  const held = (text) => {
    for (let k = Math.min(text.length, Math.max(0, ...values.map((v) => v.length - 1))); k > 0; k--) {
      const tail = text.slice(-k);
      if (values.some((v) => v.length > k && v.startsWith(tail))) return k;
    }
    return 0;
  };
  from.setEncoding("utf8");
  from.on("data", (chunk) => {
    const text = redactAll(rest + chunk, values);
    const k = held(text);
    rest = k ? text.slice(-k) : "";
    const ready = k ? text.slice(0, -k) : text;
    if (ready) to.write(ready);
  });
  return new Promise((done) => from.on("end", () => (rest && to.write(redactAll(rest, values)), done())));
}

/** Runs the command with the tokens in its environment and returns its exit code. Its output is redacted. */
export async function execWith(pairs, command, env = process.env, streams = { stdout: process.stdout, stderr: process.stderr }) {
  if (!pairs.length) throw new TokenError("exec needs at least one --env VAR=<service>/<purpose>.");
  if (!command.length) throw new TokenError("exec needs the command after --, such as: exec --env CF_API_TOKEN=cloudflare/deploy -- wrangler deploy");
  const values = [];
  const childEnv = { ...env };
  for (const { variable, token } of pairs) {
    const value = readItem(token, env);
    values.push(value);
    childEnv[variable] = value;
  }
  const child = spawn(command[0], command.slice(1), { env: childEnv, stdio: ["inherit", "pipe", "pipe"] });
  const piped = [redactedPipe(child.stdout, streams.stdout, values), redactedPipe(child.stderr, streams.stderr, values)];
  const code = await new Promise((done, fail) => {
    child.on("error", (e) => fail(new TokenError(`Couldn't run ${command[0]}: ${redactAll(e.message, values)}`)));
    child.on("close", (status, signal) => done(status ?? 128 + (constants.signals[signal] ?? 0)));
  });
  await Promise.all(piped);
  return code;
}

// ---- create at the provider (#269) -------------------------------------------------------------------------------

/** Calls a provider's API with the admin token in the Authorization header only. Errors never hold a value. */
async function callApi(fetchFn, method, url, admin, body, secrets) {
  const host = new URL(url).host;
  let res;
  try {
    res = await fetchFn(url, {
      method,
      headers: { Authorization: `Bearer ${admin}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    throw new TokenError(`Couldn't reach ${host}: ${redactAll(error?.message, secrets)}`);
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = null;
  }
  if (!res.ok || data?.success === false || data === null) {
    const said = data?.errors?.map((e) => e?.message).filter(Boolean).join("; ") || data?.message || text.slice(0, 300) || "no details";
    throw new TokenError(`${host} refused ${method} (HTTP ${res.status}): ${redactAll(said, secrets)}`);
  }
  return data;
}

const CF_ACCOUNT = "com.cloudflare.api.account";
const CF_ZONE = "com.cloudflare.api.account.zone";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Providers `create` can make keys at. Each: `options` it takes, `describe` for the confirmation, `create` returning
 * `{ id, value, record }` (record holds what revoke needs, never a value) and `revoke`. GitHub personal access tokens
 * have no API, so GitHub is not here; neither are providers not added yet.
 */
export const PROVIDERS = {
  resend: {
    url: (env) => (env.GEMSFORGE_TOKEN_RESEND_API || "https://api.resend.com").replace(/\/$/, ""),
    options: ["permission", "domain"],
    check(opts) {
      const permission = opts.permission.length ? opts.permission : ["sending_access"];
      if (permission.length !== 1 || !["full_access", "sending_access"].includes(permission[0])) throw new TokenError("Resend --permission is full_access or sending_access (the default).");
      if (opts.domain && permission[0] !== "sending_access") throw new TokenError("Resend limits a key to one domain only with sending_access.");
      if (opts.domain && !ID.test(opts.domain)) throw new TokenError("--domain is a Resend domain ID.");
      return { permission: permission[0], domain: opts.domain };
    },
    describe: (c) => `${c.permission}${c.domain ? ` for domain ${c.domain}` : ""}`,
    async create({ t, c, admin, env, fetch }) {
      const body = { name: t.name.slice(0, 50), permission: c.permission, ...(c.domain ? { domain_id: c.domain } : {}) };
      const data = await callApi(fetch, "POST", `${this.url(env)}/api-keys`, admin, body, [admin]);
      return { id: data?.id, value: data?.token, record: {} };
    },
    async revoke({ created, admin, env, fetch }) {
      await callApi(fetch, "DELETE", `${this.url(env)}/api-keys/${encodeURIComponent(created.id)}`, admin, null, [admin]);
    },
  },
  cloudflare: {
    url: (env) => (env.GEMSFORGE_TOKEN_CLOUDFLARE_API || "https://api.cloudflare.com/client/v4").replace(/\/$/, ""),
    options: ["permission", "account", "zone", "expires"],
    check(opts) {
      if (!opts.account || !ID.test(opts.account)) throw new TokenError("Cloudflare needs --account <account ID>; the token belongs to that account.");
      if (!opts.permission.length) throw new TokenError('Cloudflare needs at least one --permission "<permission group name>", such as "Workers Scripts Write".');
      if (opts.zone && !ID.test(opts.zone)) throw new TokenError("--zone is a Cloudflare zone ID.");
      let expires;
      if (opts.expires) {
        const when = new Date(opts.expires);
        if (Number.isNaN(when.getTime()) || when <= new Date()) throw new TokenError("--expires is a future date, such as 2027-06-30.");
        expires = when.toISOString().replace(/\.\d{3}Z$/, "Z");
      }
      return { account: opts.account, permissions: [...new Set(opts.permission)], zone: opts.zone, expires };
    },
    describe: (c) => `${c.permissions.join(", ")} on account ${c.account}${c.zone ? `, zone ${c.zone}` : ""}${c.expires ? `, expiring ${c.expires}` : ""}`,
    async create({ t, c, admin, env, fetch }) {
      const base = `${this.url(env)}/accounts/${encodeURIComponent(c.account)}/tokens`;
      const accountGroups = [];
      const zoneGroups = [];
      for (const wanted of c.permissions) {
        const found = await callApi(fetch, "GET", `${base}/permission_groups?name=${encodeURIComponent(wanted)}`, admin, null, [admin]);
        const matches = (found?.result ?? []).filter((g) => String(g?.name).toLowerCase() === wanted.toLowerCase() && g?.is_selectable !== false);
        if (matches.length !== 1) throw new TokenError(`Cloudflare has ${matches.length ? "more than one" : "no"} permission group you can pick named "${wanted}". Use the name as the dashboard shows it, such as "Workers Scripts Write".`);
        const [group] = matches;
        if (group.scopes?.includes(CF_ACCOUNT)) accountGroups.push({ id: group.id });
        else if (group.scopes?.includes(CF_ZONE)) zoneGroups.push({ id: group.id });
        else throw new TokenError(`"${wanted}" applies to ${group.scopes?.join(", ") || "an unknown scope"}; create that token in the dashboard and save it from the clipboard.`);
      }
      if (c.zone && !zoneGroups.length) throw new TokenError("--zone applies to zone permissions only, and none of these is one.");
      const policies = [];
      if (accountGroups.length) policies.push({ effect: "allow", resources: { [`${CF_ACCOUNT}.${c.account}`]: "*" }, permission_groups: accountGroups });
      if (zoneGroups.length) {
        const resources = c.zone ? { [`${CF_ZONE}.${c.zone}`]: "*" } : { [`${CF_ACCOUNT}.${c.account}`]: { [`${CF_ZONE}.*`]: "*" } };
        policies.push({ effect: "allow", resources, permission_groups: zoneGroups });
      }
      const data = await callApi(fetch, "POST", base, admin, { name: t.name.slice(0, 120), policies, ...(c.expires ? { expires_on: c.expires } : {}) }, [admin]);
      return { id: data?.result?.id, value: data?.result?.value, record: { account: c.account } };
    },
    async revoke({ created, admin, env, fetch }) {
      await callApi(fetch, "DELETE", `${this.url(env)}/accounts/${encodeURIComponent(created.account)}/tokens/${encodeURIComponent(created.id)}`, admin, null, [admin]);
    },
  },
};

/** What to say for a service `create` can't make keys for. */
const BY_HAND = {
  github: 'GitHub has no API to create personal access tokens. Run new "github/<purpose>" --to gh:<owner/repo>:<SECRET> to open its pre-filled token page and save and apply the token once you copy it, or make one at github.com/settings/personal-access-tokens, copy it, then run save --from-clipboard.',
};

// ---- new: GitHub's guided path (#289) ----------------------------------------------------------------------------

/** GitHub's new fine-grained token page. It takes the URL parameters below; repository access can't be pre-filled. */
export const GITHUB_NEW_TOKEN = "https://github.com/settings/personal-access-tokens/new";
/** A fine-grained (`github_pat_`) or classic (`ghp_`) personal access token, and nothing else: not gh's OAuth token. */
export const GITHUB_TOKEN = /^(github_pat_[A-Za-z0-9_]{20,255}|ghp_[A-Za-z0-9]{30,255})$/;
/** URL parameters of the page itself, which a permission must not replace. */
const GITHUB_URL_KEYS = new Set(["name", "description", "target_name", "expires_in"]);
const DAY_MS = 86_400_000;

/** GitHub owners are case-insensitive: GemsForge-LLC and gemsforge-llc are the same account. */
const sameOwner = (a, b) => a !== undefined && b !== undefined && a.toLowerCase() === b.toLowerCase();

/**
 * Checks `new`'s options and returns what goes in the URL: name (40 characters), description, target_name (default:
 * the owner of the first `owner/name` --repo, else of the first gh: target), expires_in (1–366 days or none) and one
 * `<permission>=read|write|admin` each. Also returns `repos`, the repositories the token must reach (#295): each
 * --repo, as `name` or `owner/name` under the token's owner.
 */
export function githubOptions(t, opts, targets, now = new Date()) {
  if (opts.scope.length) throw new TokenError("--scope goes with --classic; fine-grained tokens take --permission, such as contents=read.");
  const given = (opts.repo ?? []).map((r) => {
    const m = /^(?:([A-Za-z0-9][A-Za-z0-9-]{0,38})\/)?([A-Za-z0-9._-]{1,100})$/.exec(r);
    if (!m || m[2] === "." || m[2] === "..") throw new TokenError("--repo is a repository the token must reach, such as apps-script or GemsForge-LLC/apps-script.");
    return { owner: m[1], name: m[2] };
  });
  const owner = opts.owner ?? given.find((r) => r.owner)?.owner ?? targets.find((x) => x.kind === "gh")?.repo.split("/")[0];
  if (owner !== undefined && !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(owner)) throw new TokenError("--owner is a GitHub user or organization name.");
  for (const r of given) {
    if (r.owner && !sameOwner(r.owner, owner)) throw new TokenError(`--repo ${r.owner}/${r.name} isn't under ${owner}, the token's owner; a fine-grained token reaches one owner's repositories. Pass --owner ${r.owner}, or make one token per owner.`);
  }
  const repos = given.map((r) => r.name).filter((n, i, all) => all.findIndex((m) => m.toLowerCase() === n.toLowerCase()) === i);
  const permissions = new Map();
  for (const p of opts.permission) {
    const m = /^([a-z][a-z_]{1,49})=(read|write|admin)$/.exec(p);
    if (!m || GITHUB_URL_KEYS.has(m[1])) throw new TokenError("GitHub --permission is <permission>=read, write or admin, such as contents=read or secrets=write.");
    if (permissions.has(m[1]) && permissions.get(m[1]) !== m[2]) throw new TokenError(`--permission gives ${m[1]} twice.`);
    permissions.set(m[1], m[2]);
  }
  let expires;
  if (opts.expires) {
    if (opts.expires === "none") expires = "none";
    else if (/^\d{1,3}$/.test(opts.expires)) expires = Number(opts.expires);
    else if (/^\d{4}-\d{2}-\d{2}$/.test(opts.expires)) {
      // A local calendar date, so the count of days is the same in every time zone; 2027-02-30 is refused, not rolled over.
      const [y, mo, d] = opts.expires.split("-").map(Number);
      const when = new Date(y, mo - 1, d);
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      if (when.getFullYear() === y && when.getMonth() === mo - 1 && when.getDate() === d) expires = Math.round((when - today) / DAY_MS);
    }
    if (expires !== "none" && !(Number.isInteger(expires) && expires >= 1 && expires <= 366)) throw new TokenError("GitHub --expires is 1 to 366 days, a date within that, or none.");
  }
  const description = opts.description ?? `Saved in the Keychain as ${t.name}`;
  if (description.length > 1024 || /[\u0000-\u001f\u007f]/.test(description)) throw new TokenError("--description is one line of up to 1024 characters.");
  const wait = opts.wait === undefined ? 10 : Number(opts.wait);
  if (!(wait > 0 && wait <= 60)) throw new TokenError("--wait is the minutes to wait for the token, up to 60.");
  return { name: t.name.slice(0, 40), description, owner, expires, permissions: [...permissions], repos, wait };
}

/** The pre-filled page. Only names, the owner, the expiry and permissions go in it; never a value. */
export function githubTokenUrl(g) {
  const q = new URLSearchParams({ name: g.name, description: g.description });
  if (g.owner) q.set("target_name", g.owner);
  if (g.expires !== undefined) q.set("expires_in", String(g.expires));
  for (const [permission, level] of g.permissions) q.set(permission, level);
  return `${GITHUB_NEW_TOKEN}?${q}`;
}

/** GitHub's new classic token page. It takes `scopes` and `description`; the expiry is picked in the page. */
export const GITHUB_NEW_CLASSIC = "https://github.com/settings/tokens/new";

/** Checks a classic token's options: one --scope each (such as repo, project or admin:org), no fine-grained options. */
export function classicOptions(t, opts) {
  if (opts.owner !== undefined) throw new TokenError("--owner goes with fine-grained tokens; a classic token covers every repository you can reach.");
  if (opts.repo?.length) throw new TokenError("--repo goes with fine-grained tokens; a classic token covers every repository you can reach.");
  if (opts.expires !== undefined) throw new TokenError("--expires goes with fine-grained tokens; for --classic pick the expiry in the page.");
  if (opts.permission.length) throw new TokenError("--permission goes with fine-grained tokens; --classic takes --scope, such as --scope repo.");
  if (!opts.scope.length) throw new TokenError("--classic needs at least one --scope, such as --scope repo --scope project.");
  for (const x of opts.scope) if (!/^[a-z][a-z0-9_]{0,30}(:[a-z_]{1,30})?$/.test(x)) throw new TokenError("--scope is a classic token scope, such as repo, project or admin:org.");
  const description = opts.description ?? t.name;
  if (description.length > 255 || /[\u0000-\u001f\u007f]/.test(description)) throw new TokenError("--description is one line of up to 255 characters.");
  const wait = opts.wait === undefined ? 10 : Number(opts.wait);
  if (!(wait > 0 && wait <= 60)) throw new TokenError("--wait is the minutes to wait for the token, up to 60.");
  return { classic: true, description, scopes: [...new Set(opts.scope)], permissions: [], wait };
}

/** The pre-filled classic page: scopes and the note only. */
export function classicTokenUrl(g) {
  return `${GITHUB_NEW_CLASSIC}?${new URLSearchParams({ scopes: g.scopes.join(","), description: g.description })}`;
}

/** Reads the clipboard into memory, never to output. Empty when it can't. */
function paste(env) {
  const r = spawnSync(sysBin(env, "pbpaste"), [], { stdio: ["ignore", "pipe", "ignore"], encoding: "utf8", env });
  return r.status === 0 ? r.stdout.trim() : "";
}

/**
 * Waits for a GitHub token that wasn't on the clipboard when it started: only a hash of the starting clipboard is
 * kept, and anything that isn't a GitHub token is passed over. Returns the value; it is never shown.
 */
export async function waitForGithubToken(env, minutes, sleep = (ms) => new Promise((done) => setTimeout(done, ms))) {
  const hash = (s) => createHash("sha256").update(s).digest("hex");
  const start = hash(paste(env));
  const every = Number(env.GEMSFORGE_TOKEN_POLL_MS) || 1000;
  const until = Date.now() + minutes * 60_000;
  while (Date.now() < until) {
    await sleep(every);
    const value = paste(env);
    if (GITHUB_TOKEN.test(value) && hash(value) !== start) return value;
  }
  throw new TokenError(`No new GitHub token reached the clipboard in ${minutes} minute${minutes === 1 ? "" : "s"}; nothing was saved. Run new again, or copy the token and run save --from-clipboard.`);
}

async function confirm(io, opts, question, refusal) {
  if (opts.yes) return;
  if (!io.tty) throw new TokenError(refusal);
  if (!(await io.yes(question))) throw new TokenError("Stopped; nothing changed.");
}

// ---- commands ----------------------------------------------------------------------------------------------------

/**
 * Applies a token that was just stored to each target, recording the ones that worked. One that fails doesn't stop the
 * rest; the token stays stored and the error names what's left to apply.
 */
function applyStored(t, targets, index, home, env, out, stored) {
  const failed = [];
  for (const target of targets) {
    try {
      const { said, record = true, target: used = target } = applyTo(t, target, env);
      out(said);
      if (record) index.tokens[t.name].applied = withTarget(index.tokens[t.name].applied, used);
    } catch (error) {
      failed.push(targetText(target));
      out(`Couldn't apply to ${targetText(target)}: ${error.message}`);
    }
  }
  writeIndex(home, index);
  if (failed.length) throw new TokenError(`${stored}, but these didn't get it: ${failed.join(", ")}. Fix them, then run apply "${t.name}" --to for each.`);
}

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

/** Options that take a value; the ones that may repeat collect into a list. */
const VALUE_OPTIONS = { "--from-file": "fromFile", "--key": "key", "--using": "using", "--domain": "domain", "--account": "account", "--zone": "zone", "--expires": "expires", "--owner": "owner", "--description": "description", "--wait": "wait" };
const LIST_OPTIONS = { "--to": "to", "--env": "env", "--permission": "permission", "--scope": "scope", "--repo": "repo" };
const FLAGS = { "--from-clipboard": "fromClipboard", "--stdin": "stdin", "--keep-clipboard": "keepClipboard", "--reapply": "reapply", "--yes": "yes", "--revoke": "revoke", "--no-open": "noOpen", "--classic": "classic" };

export async function run(argv, { env = process.env, home = env.HOME || homedir(), out = (s) => process.stdout.write(`${s}\n`), io, fetch = globalThis.fetch, streams } = {}) {
  io ??= { tty: Boolean(process.stdin.isTTY), hidden: readHidden, yes: askYes };
  const [command, ...after] = argv;
  const name = command === "exec" ? undefined : after.shift();
  const split = after.indexOf("--");
  const rest = split === -1 ? after : after.slice(0, split);
  const tail = split === -1 ? [] : after.slice(split + 1);
  const opts = { to: [], env: [], permission: [], scope: [], repo: [] };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (FLAGS[a]) opts[FLAGS[a]] = true;
    else if (VALUE_OPTIONS[a] || LIST_OPTIONS[a]) {
      if (rest[i + 1] === undefined) throw new TokenError(`${a} needs a value.`);
      if (LIST_OPTIONS[a]) opts[LIST_OPTIONS[a]].push(rest[++i]);
      else opts[VALUE_OPTIONS[a]] = rest[++i];
    } else throw new TokenError(`Unknown option ${a}.`);
  }
  if (opts.to.length && !["apply", "save", "create", "new"].includes(command)) throw new TokenError("--to goes with apply, save, create or new; after rotate, use --reapply or apply.");
  if ((opts.env.length || split !== -1) && command !== "exec") throw new TokenError("--env and -- go with exec.");
  if (opts.yes && !["create", "delete"].includes(command)) throw new TokenError("--yes goes with create or delete.");
  if (opts.revoke && command !== "delete") throw new TokenError("--revoke goes with delete.");
  const createOnly = ["using", "domain", "account", "zone"].filter((k) => opts[k]);
  if (createOnly.length && command !== "create") throw new TokenError(`--${createOnly[0]} goes with create.`);
  const createOrNew = ["expires"].filter((k) => opts[k]).concat(opts.permission.length ? ["permission"] : []);
  if (createOrNew.length && !["create", "new"].includes(command)) throw new TokenError(`--${createOrNew[0]} goes with create or new.`);
  const newOnly = { owner: "--owner", repo: "--repo", description: "--description", wait: "--wait", noOpen: "--no-open", classic: "--classic", scope: "--scope" };
  const newGiven = Object.keys(newOnly).find((k) => (Array.isArray(opts[k]) ? opts[k].length : opts[k] !== undefined));
  if (newGiven && command !== "new") throw new TokenError(`${newOnly[newGiven]} goes with new.`);
  // Checked before anything is stored, so a mistyped target never leaves a half-done save.
  const parsedTargets = opts.to.map(parseTarget);
  checkTargetsFirst(parsedTargets);

  if (command === "list") {
    out(table(readIndex(home), env));
    return 0;
  }
  if (command === "exec") return execWith(opts.env.map(parseEnvPair), tail, env, streams);
  if (!["save", "rotate", "apply", "track", "create", "delete", "new"].includes(command)) {
    throw new TokenError("Commands: save, rotate, apply, track, list, exec, create, new, delete. See the header of token.mjs.");
  }
  const t = parseName(name);
  const index = readIndex(home);
  const entry = index.tokens[t.name];
  // gh:<owner>/*:<SECRET> is looked up only once the command can go ahead: after the cheap refusals, and for create
  // after the owner's yes.
  let targets = parsedTargets;
  const expand = () => (targets = expandTargets(parsedTargets, env, out));

  if (command === "create") {
    const service = t.service.slice(SERVICE_PREFIX.length);
    const provider = Object.hasOwn(PROVIDERS, service) ? PROVIDERS[service] : null;
    if (!provider) {
      throw new TokenError((Object.hasOwn(BY_HAND, service) && BY_HAND[service]) || `create can make keys at ${Object.keys(PROVIDERS).join(" and ")} only. Make the ${service} key in its dashboard, copy it, then run save --from-clipboard.`);
    }
    const providerName = service;
    for (const k of ["domain", "account", "zone", "expires"]) if (opts[k] && !provider.options.includes(k)) throw new TokenError(`--${k} doesn't apply to ${providerName}.`);
    if (!opts.using) throw new TokenError(`create needs --using <name of a ${providerName} admin token already saved here>, which makes the new key.`);
    const adminName = parseName(opts.using);
    if (adminName.name === t.name) throw new TokenError("--using names the admin token that makes the key, not the new key.");
    if (entry || hasItem(t, env)) throw new TokenError(`${t.name} is already saved; pick another purpose, or rotate it.`);
    const c = provider.check(opts);
    const what = `a ${providerName} key "${t.name}" (${provider.describe(c)}) with ${adminName.name}`;
    await confirm(io, opts, `Create ${what}? [y/N] `, `create makes a real key at ${providerName}: ${what}. Ask the owner, then run again with --yes.`);
    expand();
    const admin = readItem(adminName, env);
    const made = await provider.create({ t, c, admin, env, fetch });
    if (!made?.id || !made?.value) throw new TokenError(`${providerName} answered without a key; check its dashboard for a key named ${t.name}.`);
    try {
      checkValue(made.value);
      storeItem(t, made.value, env);
    } catch (error) {
      let undone = "";
      try {
        await provider.revoke({ created: { id: made.id, ...made.record }, admin, env, fetch });
        undone = " The new key was revoked, so nothing is left behind.";
      } catch {
        undone = ` Revoke key ${made.id} in the ${providerName} dashboard.`;
      }
      throw new TokenError(`${redactAll(error.message, [made.value, admin])}${undone}`);
    }
    index.tokens[t.name] = { service: t.service, account: t.account, saved: day(), rotated: null, applied: [], created: { provider: providerName, id: made.id, using: adminName.name, ...made.record } };
    writeIndex(home, index);
    out(`Created ${t.name} at ${providerName} (key ID ${made.id}) and saved it in the Keychain (service ${t.service}, account ${t.account}). The value wasn't shown.`);
    if (targets.length) applyStored(t, targets, index, home, env, out, `Created and saved ${t.name}`);
    return 0;
  }

  if (command === "delete") {
    const present = hasItem(t, env);
    if (!entry && !present) throw new TokenError(`No token ${t.name} in the Keychain or the list.`);
    const created = entry?.created;
    const revoke = opts.revoke && !created?.revoked;
    if (opts.revoke && !created) throw new TokenError(`${t.name} wasn't made by create, so its provider key ID isn't known; revoke it in the provider's dashboard, then delete without --revoke.`);
    const what = `${t.name} from the Keychain${revoke ? ` and revoke key ${created.id} at ${created.provider}` : ""}`;
    await confirm(io, opts, `Delete ${what}? This can't be undone. [y/N] `, `delete removes ${what}, which can't be undone. Ask the owner, then run again with --yes.`);
    if (revoke) {
      const provider = Object.hasOwn(PROVIDERS, created.provider) ? PROVIDERS[created.provider] : null;
      if (!provider) throw new TokenError(`This helper can't revoke ${created.provider} keys; revoke key ${created.id} in its dashboard.`);
      const admin = readItem(parseName(created.using), env);
      await provider.revoke({ created, admin, env, fetch });
      // Recorded before the Keychain delete, so a delete macOS refuses doesn't lead to a second revoke.
      created.revoked = day();
      writeIndex(home, index);
      out(`Revoked key ${created.id} at ${created.provider}.`);
    }
    if (present) deleteItem(t, env);
    delete index.tokens[t.name];
    writeIndex(home, index);
    out(`Deleted ${t.name} from the Keychain${present ? "" : " list (it was already gone from the Keychain)"}.`);
    const applied = entry?.applied ?? [];
    if (applied.length) out(`These still hold it: ${applied.join(", ")}. Remove or replace it there.`);
    if (created && !created.revoked) out(`Key ${created.id} is still active at ${created.provider}; revoke it in its dashboard if no one needs it.`);
    return 0;
  }

  if (command === "track") {
    if (!hasItem(t, env)) throw new TokenError(`No Keychain item for ${t.name} (service ${t.service}, account ${t.account}).`);
    index.tokens[t.name] = { service: t.service, account: t.account, saved: entry?.saved ?? "before tracking", rotated: entry?.rotated ?? null, applied: entry?.applied ?? [] };
    writeIndex(home, index);
    out(`Tracking ${t.name}: already in the Keychain as ${t.service} / ${t.account}.`);
    return 0;
  }

  if (command === "apply") {
    if (!opts.to.length) throw new TokenError("apply needs --to.");
    expand();
    for (const target of targets) {
      const { said, record = true, target: used = target } = applyTo(t, target, env);
      out(said);
      if (record) {
        const e = (index.tokens[t.name] ??= { service: t.service, account: t.account, saved: "before tracking", rotated: null, applied: [] });
        e.applied = withTarget(e.applied, used);
        writeIndex(home, index); // After each one, so a later failure can't lose it (#312).
      }
    }
    return 0;
  }

  // save, rotate or new
  const exists = Boolean(entry) || hasItem(t, env);
  if (command !== "rotate" && exists) throw new TokenError(`${t.name} is already saved; use rotate to replace it.`);
  if (command === "rotate" && !exists) throw new TokenError(`${t.name} isn't saved yet; use save.`);
  let source;
  if (command === "new") {
    if (t.service !== `${SERVICE_PREFIX}github`) {
      throw new TokenError("new is for GitHub, which has no API to create tokens. For resend or cloudflare use create --to; for other services make the key in its dashboard, copy it, then run save --from-clipboard --to.");
    }
    if (["fromClipboard", "stdin", "fromFile"].some((k) => opts[k])) throw new TokenError("new reads the token from the clipboard itself; for a token you already have, use save.");
    expand();
    const g = opts.classic ? classicOptions(t, opts) : githubOptions(t, opts, targets);
    const url = opts.classic ? classicTokenUrl(g) : githubTokenUrl(g);
    const opened = !opts.noOpen && spawnSync(sysBin(env, "open"), [url], { stdio: "ignore", env }).status === 0;
    // The repositories to pick are the ones the token must reach (#295): each --repo, or else a gh: target's repository
    // only when it's under the token's owner. A secret is often stored in a repository the token never touches.
    const repos = g.classic ? [] : g.repos.length ? g.repos : [...new Set(targets.filter((x) => x.kind === "gh" && sameOwner(x.repo.split("/")[0], g.owner)).map((x) => x.repo.split("/")[1]))];
    const owners = [...new Set(targets.filter((x) => x.kind === "gh").map((x) => x.repo.split("/")[0]))];
    if (!g.classic && owners.length > 1) out(`A fine-grained token reaches one owner's repositories (${g.owner}); the secrets still go to every target. Use --classic or one token per owner if it must reach ${owners.filter((o) => !sameOwner(o, g.owner)).join(", ")} too.`);
    out(`${opened ? "Opened" : "Open"} GitHub's new ${g.classic ? "classic " : ""}token page, pre-filled for ${t.name}: ${url}`);
    if (g.classic) out(`In the page: check the scopes (${g.scopes.join(", ")}), pick the expiry, click Generate token, then Copy.`);
    else out(`In the page: under Repository access pick Only select repositories and choose ${repos.length ? `${repos.join(", ")}${g.owner ? ` (under ${g.owner})` : ""}` : "the repositories the token must reach"}; ${g.permissions.length ? "check the permissions" : "add the permissions it needs"}, click Generate token (and again in the summary dialog), then Copy token.`);
    out(`Waiting up to ${g.wait} minute${g.wait === 1 ? "" : "s"} for the token on the clipboard. It won't be shown.`);
    source = { value: await waitForGithubToken(env, g.wait), from: "clipboard" };
  } else {
    expand();
    source = await readSource(opts, env, io);
  }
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
  if (entry?.created) out(`Key ${entry.created.id} that create made at ${entry.created.provider} is still active; revoke it in its dashboard if no one needs it.`);

  if (source.from === "clipboard" && !opts.keepClipboard) {
    const cleared = spawnSync(sysBin(env, "pbcopy"), [], { input: "", stdio: ["pipe", "ignore", "ignore"], env });
    out(cleared.status === 0 ? "Cleared the clipboard." : "Couldn't clear the clipboard; copy something else over the token.");
  }
  if (source.from === "file") {
    if (isLink(source.path)) out(`Kept ${source.path}: it's a link, and the token is in the file it points to. Delete that file yourself if you no longer need it.`);
    else if (opts.key) out(`Kept ${source.path}: only ${opts.key} was saved, and the file may hold other settings.`); // #314
    else if (io.tty && (await io.yes(`Delete ${source.path} now that it's in the Keychain? [y/N] `))) {
      unlinkSync(source.path);
      out(`Deleted ${source.path}.`);
    } else out(`Kept ${source.path}. Delete it once you've checked \`list\`, if you no longer need it.`);
  }
  if (targets.length) applyStored(t, targets, index, home, env, out, `Saved ${t.name}`);

  const applied = index.tokens[t.name].applied;
  if (command === "rotate" && applied.length) {
    if (opts.reapply) {
      const failed = [];
      for (const text of applied) {
        try {
          const target = parseTarget(text);
          if (target.kind === "wrangler" && !target.folder) throw new TokenError(`its folder wasn't recorded; run apply "${t.name}" --to ${text}:<folder>.`);
          out(applyTo(t, target, env).said);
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
    // Exit once stdout and stderr are flushed: on macOS a pipe is written asynchronously, and exec's output is piped.
    (code) => process.stdout.write("", () => process.stderr.write("", () => process.exit(code))),
    (err) => {
      const code = err instanceof TokenError ? 1 : 2;
      process.stderr.write(`${err instanceof TokenError ? err.message : `Unexpected error: ${err?.message ?? err}`}\n`, () => process.stdout.write("", () => process.exit(code)));
    },
  );
}
