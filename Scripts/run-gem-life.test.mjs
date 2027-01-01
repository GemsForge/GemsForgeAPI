// Checks that stopping Gem Life stops everything it started (#724, #737). Each case runs the real GemLife launcher and
// Scripts/run-gem-life.sh in a temporary folder, with stub API, Console and host processes in place of the real ones.
//
// Run: node --test Scripts/run-gem-life.test.mjs (builds the GemLife product first). To check another build, set
// GEM_LIFE_LAUNCHER to a GemLife binary and GEM_LIFE_RUN_SCRIPT to a launcher script.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const consolePort = 4173;
let launcherBinary;
const roots = [];
const runs = [];

before(() => {
  launcherBinary = process.env.GEM_LIFE_LAUNCHER;
  if (launcherBinary) return;
  execFileSync("swift", ["build", "--product", "GemLife"], { cwd: repositoryRoot, stdio: "ignore" });
  const binPath = execFileSync("swift", ["build", "--show-bin-path"], { cwd: repositoryRoot, encoding: "utf8" }).trim();
  launcherBinary = join(binPath, "GemLife");
});

// A failed case can leave the launcher, the script or a stub running: stop those before removing the folders. A run
// already seen to stop is skipped, so a pid the system has since reused is never killed.
after(() => {
  for (const run of runs) if (!run.stopped) for (const pid of run.pids) stop(pid);
  const stoppedRoots = new Set(runs.filter((run) => run.stopped).map((run) => run.root));
  for (const root of roots) {
    if (!stoppedRoots.has(root)) for (const pid of recordedPids(root)) stop(pid);
    rmSync(root, { recursive: true, force: true });
  }
});

/** Stub API: answers /health on --port, and on SIGTERM exits after FAKE_API_STOP_MS, or never with FAKE_API_STUCK. */
const fakeApi = `
import http from "node:http";
import { writeFileSync } from "node:fs";
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
writeFileSync(process.env.FAKE_PIDS + "/api.pid", String(process.pid));
writeFileSync(process.env.FAKE_PIDS + "/../api-environment", process.env.GEMLIFE_ENVIRONMENT ?? "");
http.createServer((request, response) => response.end("ok")).listen(port, "127.0.0.1");
process.on("SIGTERM", () => {
  if (!process.env.FAKE_API_STUCK) setTimeout(() => process.exit(0), Number(process.env.FAKE_API_STOP_MS ?? 0));
});
`;

/** Stub host window: stays open until stopped, or closes by itself after FAKE_HOST_EXIT_MS. */
const fakeHost = `
import { writeFileSync } from "node:fs";
writeFileSync(process.env.FAKE_PIDS + "/host.pid", String(process.pid));
setInterval(() => {}, 1000);
if (process.env.FAKE_HOST_EXIT_MS) setTimeout(() => process.exit(0), Number(process.env.FAKE_HOST_EXIT_MS));
process.on("SIGTERM", () => setTimeout(() => process.exit(0), Number(process.env.FAKE_HOST_STOP_MS ?? 0)));
`;

/** Stub Vite Console on 4173, with the title the launcher waits for. */
const fakeVite = `
import http from "node:http";
import { writeFileSync } from "node:fs";
writeFileSync(process.env.FAKE_PIDS + "/console.pid", String(process.pid));
http.createServer((request, response) => response.end("<title>Gem Life Testing Console</title>")).listen(${consolePort}, "127.0.0.1");
`;

function executable(path, body) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
  chmodSync(path, 0o755);
}

/** A temporary repository root holding the launcher script (changed by `editScript`), a stub `swift` and the stubs. */
function makeRoot(editScript = (text) => text) {
  const root = mkdtempSync(join(tmpdir(), "gem-life-stop-"));
  roots.push(root);
  for (const folder of ["pids", "tmp", "stubs"]) mkdirSync(join(root, folder));
  const script = process.env.GEM_LIFE_RUN_SCRIPT ?? join(repositoryRoot, "Scripts/run-gem-life.sh");
  executable(join(root, "Scripts/run-gem-life.sh"), editScript(readFileSync(script, "utf8")));
  copyFileSync(join(repositoryRoot, "Scripts/select-api-port.mjs"), join(root, "Scripts/select-api-port.mjs"));
  writeFileSync(join(root, "stubs/api.mjs"), fakeApi);
  writeFileSync(join(root, "stubs/host.mjs"), fakeHost);
  writeFileSync(join(root, "stubs/vite.mjs"), fakeVite);

  const release = join(root, "release-bin");
  executable(join(release, "GemsForgeAPI"), `#!/bin/sh\nexec node "${root}/stubs/api.mjs" "$@"\n`);
  executable(join(root, ".build/app/Gem Life.app/Contents/MacOS/GemLifeHost"), `#!/bin/sh\nexec node "${root}/stubs/host.mjs"\n`);
  executable(join(release, "GemsForgeAPI_GemLifeHost.bundle/Contents/Resources/Console/index.html"), "<!doctype html>");
  executable(join(root, "Console/node_modules/.bin/vite"), `#!/bin/sh\nexec node "${root}/stubs/vite.mjs"\n`);
  executable(
    join(root, "bin/swift"),
    `#!/bin/sh
case "$1 $2" in
  "build -c") echo "${release}" ;;
  "run GemsForgeAPI") shift 2; exec node "${root}/stubs/api.mjs" "$@" ;;
  "run GemLifeHost") exec node "${root}/stubs/host.mjs" ;;
  *) echo "unexpected: swift $*" >&2; exit 2 ;;
esac
`,
  );
  return root;
}

function recordedPids(root) {
  const folder = join(root, "pids");
  if (!existsSync(folder)) return [];
  return readdirSync(folder).map((name) => Number(readFileSync(join(folder, name), "utf8")));
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function stop(pid) {
  try {
    process.kill(pid, "SIGKILL");
  } catch {}
}

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function portIsFree(port) {
  const server = net.createServer();
  return new Promise((resolve) => {
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolve(true)));
  });
}

async function waitFor(check, what, timeout = 30_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.fail(`Timed out waiting for ${what}`);
}

/**
 * Starts GemLife as a terminal would: in a process group of its own, so a Ctrl-C can go to the whole group.
 * Resolves once the host has started, with the process, its exit and the pids of everything it started.
 */
async function startGemLife({ production, env = {}, dotenv, editScript, command = [launcherBinary] }) {
  const root = makeRoot(editScript);
  if (dotenv) writeFileSync(join(root, ".env"), dotenv);
  const apiPort = await freePort();
  const child = spawn(command[0], command.slice(1), {
    cwd: root,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      PATH: `${join(root, "bin")}:${process.env.PATH}`,
      GEMLIFE_ENVIRONMENT: "dev",
      DATABASE_PATH: join(root, "synthetic.sqlite"),
      API_PORT: String(apiPort),
      TMPDIR: join(root, "tmp"),
      FAKE_PIDS: join(root, "pids"),
      GEM_LIFE_PRODUCTION: production ? "1" : "0",
      ...env,
    },
  });
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  const exited = new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
  await waitFor(() => existsSync(join(root, "pids/host.pid")), "the host to start");
  const run = { root, child, exited, apiPort, production, pids: [child.pid], output: () => output };
  runs.push(run);
  const script = execFileSync("pgrep", ["-P", String(child.pid)], { encoding: "utf8" }).trim().split("\n").map(Number);
  run.pids.push(...script, ...recordedPids(root));
  return run;
}

async function assertAllStopped(run) {
  await waitFor(() => run.pids.every((pid) => !isAlive(pid)), `every process to stop (${run.pids.join(", ")})`, 10_000);
  assert.equal(await portIsFree(run.apiPort), true, `port ${run.apiPort} is still in use`);
  if (!run.production) assert.equal(await portIsFree(consolePort), true, `Console port ${consolePort} is still in use`);
  run.stopped = true;
}

const consoleBusy = !(await portIsFree(consolePort));
const modes = [
  { mode: "production", production: true, skip: false },
  { mode: "dev", production: false, skip: consoleBusy && `port ${consolePort} is in use, so the dev Console stub can't start` },
];

for (const { mode, production, skip } of modes) {
  test(`${mode}: Ctrl-C stops the launcher, ${production ? "API and host" : "API, Console and host"}`, { skip }, async () => {
    const run = await startGemLife({ production });
    process.kill(-run.child.pid, "SIGINT");
    assert.deepEqual(await run.exited, { code: 130, signal: null }, run.output());
    assert.match(run.output(), /Stopping GemLifeHost/);
    await assertAllStopped(run);
  });

  test(`${mode}: SIGTERM on GemLife stops everything`, { skip }, async () => {
    const run = await startGemLife({ production });
    process.kill(run.child.pid, "SIGTERM");
    assert.deepEqual(await run.exited, { code: 143, signal: null }, run.output());
    await assertAllStopped(run);
  });

  test(`${mode}: closing the host window still stops everything else`, { skip }, async () => {
    const run = await startGemLife({ production, env: { FAKE_HOST_EXIT_MS: "1500" } });
    assert.deepEqual(await run.exited, { code: 0, signal: null }, run.output());
    await assertAllStopped(run);
  });
}

test("production: SIGHUP on GemLife stops everything", async () => {
  const run = await startGemLife({ production: true });
  process.kill(run.child.pid, "SIGHUP");
  assert.deepEqual(await run.exited, { code: 129, signal: null }, run.output());
  await assertAllStopped(run);
});

// A closed terminal tab, or a reader such as tee stopped by the same Ctrl-C, makes every write fail. The cleanup's
// status lines must not end it before everything is stopped.
test("production: Ctrl-C with the output already closed still stops everything", async () => {
  const run = await startGemLife({ production: true });
  run.child.stdout.destroy();
  run.child.stderr.destroy();
  await new Promise((resolve) => setTimeout(resolve, 100));
  process.kill(-run.child.pid, "SIGINT");
  assert.deepEqual(await run.exited, { code: 130, signal: null });
  await assertAllStopped(run);
  assert.equal(existsSync(join(run.root, ".build/gemlife-api-port")), false, "the port file was left behind");
});

test("production: a second Ctrl-C during cleanup still stops everything", async () => {
  const run = await startGemLife({ production: true, env: { FAKE_HOST_STOP_MS: "800" } });
  process.kill(-run.child.pid, "SIGINT");
  await new Promise((resolve) => setTimeout(resolve, 200));
  process.kill(-run.child.pid, "SIGINT");
  assert.deepEqual(await run.exited, { code: 130, signal: null }, run.output());
  await assertAllStopped(run);
});

test("production: one Ctrl-C ends an API that ignores the stop signal", async () => {
  const run = await startGemLife({ production: true, env: { FAKE_API_STUCK: "1", GEM_LIFE_STOP_TIMEOUT_SECONDS: "1" } });
  process.kill(-run.child.pid, "SIGINT");
  assert.deepEqual(await run.exited, { code: 130, signal: null }, run.output());
  assert.match(run.output(), /did not stop within 1s; forcing it/);
  await assertAllStopped(run);
});

// The signal is sent from inside the script, at the point between starting the host and saving its pid.
test("production: a stop signal before the host's pid is saved still stops the host", async () => {
  const run = await startGemLife({
    production: true,
    editScript: (text) => {
      const edited = text.replace("\nhost_pid=$!\n", () => "\nsleep 2\nkill -TERM $$\nhost_pid=$!\n");
      assert.notEqual(edited, text, "the host's pid line was not found in the script");
      return edited;
    },
  });
  assert.deepEqual(await run.exited, { code: 143, signal: null }, run.output());
  assert.match(run.output(), /Stopping leftover process/);
  await assertAllStopped(run);
});

test("production: a closed terminal doesn't stop a launcher started with nohup", async () => {
  const run = await startGemLife({ production: true, command: ["nohup", launcherBinary] });
  process.kill(run.child.pid, "SIGHUP");
  await new Promise((resolve) => setTimeout(resolve, 1000));
  assert.equal(run.pids.every(isAlive), true, run.output());
  process.kill(run.child.pid, "SIGTERM");
  assert.deepEqual(await run.exited, { code: 143, signal: null }, run.output());
  await assertAllStopped(run);
});

test("production database: starts with DATABASE_PATH_PROD and no DATABASE_PATH", async () => {
  const env = { GEMLIFE_ENVIRONMENT: "prod", DATABASE_PATH: "", DATABASE_PATH_PROD: "/synthetic/prod.sqlite" };
  const run = await startGemLife({ production: true, env });
  process.kill(run.child.pid, "SIGTERM");
  assert.deepEqual(await run.exited, { code: 143, signal: null }, run.output());
  await assertAllStopped(run);
});

test("production database: names the missing DATABASE_PATH_PROD", () => {
  const root = makeRoot();
  const env = { ...process.env, GEM_LIFE_PRODUCTION: "1", GEMLIFE_ENVIRONMENT: "prod", DATABASE_PATH: "/synthetic/dev.sqlite", DATABASE_PATH_PROD: "" };
  const result = spawnSync("bash", [join(root, "Scripts/run-gem-life.sh")], { cwd: root, env, encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DATABASE_PATH_PROD is required for the prod database/);
});

for (const database of ["fit", "prod"]) {
  test(`development: refuses the ${database} database before starting anything`, () => {
    const root = makeRoot();
    const env = { ...process.env, GEM_LIFE_PRODUCTION: "0", GEMLIFE_ENVIRONMENT: database, DATABASE_PATH: "/synthetic/dev.sqlite" };
    const result = spawnSync("bash", [join(root, "Scripts/run-gem-life.sh")], { cwd: root, env, encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(`use the dev database, not ${database}\\. Add GEM_LIFE_PRODUCTION=1`));
    assert.doesNotMatch(result.stdout, /Starting GemsForgeAPI/);
  });
}

const devPortBusy = !(await portIsFree(8181));
const skipDev = (consoleBusy || devPortBusy) && `port ${consoleBusy ? consolePort : 8181} is in use`;
test("development: opens dev on port 8181 even when .env names prod", { skip: skipDev }, async () => {
  const run = await startGemLife({
    production: false,
    env: { GEMLIFE_ENVIRONMENT: undefined, API_PORT: undefined },
    dotenv: "GEMLIFE_ENVIRONMENT=prod\nDATABASE_PATH_PROD=/synthetic/prod.sqlite\n",
  });
  assert.match(run.output(), /http:\/\/127\.0\.0\.1:8181 with the dev database/);
  assert.equal(readFileSync(join(run.root, ".build/gemlife-api-port"), "utf8").trim(), "8181");
  assert.equal(readFileSync(join(run.root, "api-environment"), "utf8"), "dev");
  process.kill(run.child.pid, "SIGTERM");
  await run.exited;
  await assertAllStopped(run);
});

test("production: opens the database .env names, and leaves no port for a development Console", async () => {
  const run = await startGemLife({
    production: true,
    env: { GEMLIFE_ENVIRONMENT: undefined },
    dotenv: "GEMLIFE_ENVIRONMENT=prod\nDATABASE_PATH_PROD=/synthetic/prod.sqlite\n",
  });
  assert.match(run.output(), /with the prod database/);
  assert.equal(existsSync(join(run.root, ".build/gemlife-api-port")), false);
  process.kill(run.child.pid, "SIGTERM");
  await run.exited;
  await assertAllStopped(run);
});
