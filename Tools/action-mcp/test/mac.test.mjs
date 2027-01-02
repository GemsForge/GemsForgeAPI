import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { installPlan, applyPlan } from "../install.mjs";
import { ACTIONS, resolveService, startCommand } from "../lib/actions.mjs";
import { probe } from "../lib/health.mjs";
import { confirmOnMac, createJob } from "../lib/mac.mjs";
import { createRunLog } from "../lib/runlog.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const temp = (t) => { const dir = mkdtempSync(join(tmpdir(), "action-mcp-")); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };

test("the shown command matches what runs", () => {
  const { cwd, program, args, env } = resolveService("/home/x");
  assert.equal(startCommand(), 'cd ~/GemsForgeAPI && GEMLIFE_ENVIRONMENT=prod DATABASE_PATH_PROD="$HOME/DBeaver/GemLife_DB_prod.sqlite" LIVE_DATABASE_BACKUP_DIRECTORY_PROD="$HOME/DBeaver/database-backups/prod" GEM_LIFE_ASSETS_DIRECTORY="$HOME/GemsForgeAPI/.build/release/GemsForgeAPI_GemLifeHost.bundle/Contents/Resources/Console" .build/release/GemsForgeAPI serve --hostname 127.0.0.1 --port 8180');
  assert.equal(cwd, "/home/x/GemsForgeAPI");
  assert.equal(program, "/home/x/GemsForgeAPI/.build/release/GemsForgeAPI");
  assert.deepEqual(args, ["serve", "--hostname", "127.0.0.1", "--port", "8180"]);
  assert.deepEqual(env, { GEMLIFE_ENVIRONMENT: "prod", DATABASE_PATH_PROD: "/home/x/DBeaver/GemLife_DB_prod.sqlite", LIVE_DATABASE_BACKUP_DIRECTORY_PROD: "/home/x/DBeaver/database-backups/prod", GEM_LIFE_ASSETS_DIRECTORY: "/home/x/GemsForgeAPI/.build/release/GemsForgeAPI_GemLifeHost.bundle/Contents/Resources/Console" });
});

test("only a click on Run is a yes, and the command is passed as data", async () => {
  const action = ACTIONS["start-gemsforge-api"];
  let seen;
  const answers = (ok, stdout) => async (program, args) => { seen = { program, args }; return { ok, stdout }; };
  assert.equal(await confirmOnMac(action, answers(true, "Run\n")), true);
  assert.equal(seen.program, "/usr/bin/osascript");
  assert.ok(seen.args.at(-1).includes(action.command));
  assert.ok(!seen.args.slice(0, -1).some((arg) => arg.includes("GEMLIFE")));
  for (const [ok, out] of [[true, "Cancel\n"], [true, ""], [false, ""], [false, "Run\n"]]) assert.equal(await confirmOnMac(action, answers(ok, out)), false);
});

test("the launchd job: state, reload before start, stop by label only", async () => {
  const calls = [];
  let listed = { ok: true, code: 0, stdout: '{ "Label" = "com.gemsforge.api"; "PID" = 12; }' };
  const exec = async (program, args) => {
    calls.push([program, ...args].join(" "));
    if (args[0] === "list") return listed;
    return { ok: true, stdout: "" };
  };
  const job = createJob({ plist: "/x/api.plist", uid: 501, exec, wait: async () => {} });
  assert.deepEqual(await job.state(), { loaded: true, running: true });
  assert.equal(await job.start(), true);
  assert.ok(calls.every((call) => call.startsWith("/bin/launchctl list")), "a running job is never reloaded");
  listed = { ok: true, code: 0, stdout: '{ "LastExitStatus" = 0; }' };
  calls.length = 0;
  assert.equal(await job.start(), true);
  assert.equal(await job.stop(), true);
  assert.deepEqual(calls.slice(1), ["/bin/launchctl bootout gui/501/com.gemsforge.api", "/bin/launchctl bootstrap gui/501 /x/api.plist", "/bin/launchctl kill SIGTERM gui/501/com.gemsforge.api"]);
  listed = { ok: false, code: 113, stdout: "" };
  assert.deepEqual(await job.state(), { loaded: false, running: false });
  listed = { ok: false, code: null, stdout: "" };
  assert.deepEqual(await job.state(), { loaded: false, running: undefined });
  assert.equal(await job.start(), false);
});

test("probe tells healthy, busy and free apart", async (t) => {
  let status = 200;
  const server = http.createServer((_, response) => { response.statusCode = status; response.end(); });
  await once(server.listen(0, "127.0.0.1"), "listening");
  const { port } = server.address();
  assert.equal(await probe({ port }), "healthy");
  status = 404;
  assert.equal(await probe({ port }), "busy");
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  assert.equal(await probe({ port }), "free");
  const silent = net.createServer((socket) => socket.on("error", () => {}));
  await once(silent.listen(0, "127.0.0.1"), "listening");
  t.after(() => silent.close());
  silent.on("connection", (socket) => setTimeout(() => socket.destroy(), 400).unref());
  assert.equal(await probe({ port: silent.address().port, timeout: 200 }), "busy");
});

test("the run log keeps time, action and result, newest first", (t) => {
  const path = join(temp(t), "logs/actions.log");
  const log = createRunLog(path, () => new Date("2026-01-02T03:04:05Z"));
  assert.deepEqual(log.recent(), []);
  log.add("a", "running");
  log.add("b", "stopped");
  assert.deepEqual(log.recent(1), [{ at: "2026-01-02T03:04:05.000Z", action: "b", result: "stopped" }]);
  assert.equal(log.recent().length, 2);
  log.add("a", "confirmed");
  log.add("a", "running");
  log.add("b", "confirmed");
  assert.deepEqual(log.recent().map((row) => row.result), ["confirmed", "running", "stopped", "running"]);
});

test("install previews by default, and login start is opt-in and reversible", (t) => {
  const home = temp(t);
  const node = "/opt/homebrew/bin/node";
  assert.equal(installPlan({ args: [], home, node }).apply, false);
  assert.throws(() => installPlan({ args: ["--force"], home, node }));
  assert.throws(() => installPlan({ args: ["--login", "--no-login"], home, node }));
  const plan = installPlan({ args: ["--apply"], home, node });
  applyPlan(plan, root, "abc1234");
  assert.ok(existsSync(join(plan.installed, "lib/bridge.mjs")));
  assert.equal(readFileSync(join(plan.installed, "INSTALLED_FROM"), "utf8"), "abc1234\n");
  assert.equal(existsSync(plan.loginPlist), false);
  applyPlan(installPlan({ args: ["--login"], home, node }), root, "x");
  const text = readFileSync(plan.loginPlist, "utf8");
  assert.match(text, /run-api\.mjs/);
  assert.doesNotMatch(text, /KeepAlive/);
  assert.match(text, /--login/);
  assert.doesNotMatch(readFileSync(join(plan.installed, "com.gemsforge.api.plist"), "utf8"), /--login/);
  assert.equal(installPlan({ args: [], home, node }).login, "on");
  applyPlan(installPlan({ args: ["--no-login"], home, node }), root, "x");
  assert.equal(existsSync(plan.loginPlist), false);
});

test("server.mjs answers over stdio", async () => {
  const child = spawn(process.execPath, [join(root, "server.mjs")], { stdio: ["pipe", "pipe", "ignore"] });
  let out = "";
  child.stdout.on("data", (chunk) => { out += chunk; });
  child.stdin.end('nope\n{"jsonrpc":"2.0","method":"notifications/initialized"}\n{"jsonrpc":"2.0","id":7,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}\n');
  await once(child, "close");
  const replies = out.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(replies.length, 2);
  assert.equal(replies[0].error.code, -32700);
  assert.equal(replies[1].result.serverInfo.name, "gemsforge-actions");
});
