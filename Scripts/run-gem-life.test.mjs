// Checks that stopping Gem Life stops everything it started (#724). Each case runs the real GemLife launcher and
// Scripts/run-gem-life.sh in a temporary folder, with stub API, Console and host processes in place of the real ones.
//
// Run: node --test Scripts/run-gem-life.test.mjs (builds the GemLife product first). To check another build, set
// GEM_LIFE_LAUNCHER to a GemLife binary and GEM_LIFE_RUN_SCRIPT to a launcher script.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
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
  for (const root of roots) {
    for (const pid of recordedPids(root)) stop(pid);
    rmSync(root, { recursive: true, force: true });
  }
});

/** Stub API: answers /health on --port, and on SIGTERM exits after FAKE_API_STOP_MS. */
const fakeApi = `
import http from "node:http";
import { writeFileSync } from "node:fs";
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
writeFileSync(process.env.FAKE_PIDS + "/api.pid", String(process.pid));
http.createServer((request, response) => response.end("ok")).listen(port, "127.0.0.1");
process.on("SIGTERM", () => setTimeout(() => process.exit(0), Number(process.env.FAKE_API_STOP_MS ?? 0)));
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

/** A temporary repository root holding the launcher script, a stub `swift` and the stub processes. */
function makeRoot() {
  const root = mkdtempSync(join(tmpdir(), "gem-life-stop-"));
  roots.push(root);
  for (const folder of ["pids", "tmp", "stubs"]) mkdirSync(join(root, folder));
  const script = process.env.GEM_LIFE_RUN_SCRIPT ?? join(repositoryRoot, "Scripts/run-gem-life.sh");
  executable(join(root, "Scripts/run-gem-life.sh"), readFileSync(script, "utf8"));
  copyFileSync(join(repositoryRoot, "Scripts/select-api-port.mjs"), join(root, "Scripts/select-api-port.mjs"));
  writeFileSync(join(root, "stubs/api.mjs"), fakeApi);
  writeFileSync(join(root, "stubs/host.mjs"), fakeHost);
  writeFileSync(join(root, "stubs/vite.mjs"), fakeVite);

  const release = join(root, "release-bin");
  executable(join(release, "GemsForgeAPI"), `#!/bin/sh\nexec node "${root}/stubs/api.mjs" "$@"\n`);
  executable(join(release, "GemLifeHost"), `#!/bin/sh\nexec node "${root}/stubs/host.mjs"\n`);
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
async function startGemLife({ production, env = {} }) {
  const root = makeRoot();
  const apiPort = await freePort();
  const child = spawn(launcherBinary, [], {
    cwd: root,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      PATH: `${join(root, "bin")}:${process.env.PATH}`,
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
