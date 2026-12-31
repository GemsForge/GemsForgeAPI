import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { resolveService } from "../lib/actions.mjs";
import { startService } from "../lib/service.mjs";
import { changedSince, fingerprint } from "../lib/version.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

/** Runs the job's logic with a pretend process. */
function fake(port) {
  const child = Object.assign(new EventEmitter(), { killed: [], kill: (signal) => child.killed.push(signal) });
  const signals = new EventEmitter();
  const seen = { spawned: [], started: 0, log: [] };
  const code = startService({
    probe: async () => port,
    spawn: (...args) => { seen.spawned.push(args); return child; },
    service: resolveService("/home/x"),
    signals,
    env: { PATH: "/bin", GEMLIFE_ENVIRONMENT: "dev" },
    log: (text) => seen.log.push(text),
    onStarted: () => { seen.started += 1; },
  });
  return { child, signals, seen, code };
}
const tick = () => new Promise((resolve) => setImmediate(resolve));

test("the job starts nothing when the port answers", async () => {
  for (const port of ["healthy", "busy"]) {
    const { seen, code } = fake(port);
    assert.equal(await code, 0);
    assert.equal(seen.spawned.length, 0);
    assert.equal(seen.started, 0);
  }
});

test("the job starts the approved program, forwards a stop and passes on the exit code", async () => {
  const { child, signals, seen, code } = fake("free");
  await tick();
  const [[program, args, options]] = seen.spawned;
  assert.equal(program, "/home/x/GemsForgeAPI/.build/release/GemsForgeAPI");
  assert.deepEqual(args, ["serve", "--hostname", "127.0.0.1", "--port", "8180"]);
  assert.equal(options.env.GEMLIFE_ENVIRONMENT, "prod");
  assert.equal(options.shell, undefined);
  child.emit("spawn");
  assert.equal(seen.started, 1);
  signals.emit("SIGTERM");
  assert.deepEqual(child.killed, ["SIGTERM"]);
  child.emit("exit", 3);
  assert.equal(await code, 3);
});

test("the job reports a program that can't start", async () => {
  const { child, seen, code } = fake("free");
  await tick();
  child.emit("error", { code: "ENOENT" });
  assert.equal(await code, 1);
  assert.equal(seen.started, 0);
});

test("a change to the installed files is noticed", (t) => {
  const folder = mkdtempSync(join(tmpdir(), "action-mcp-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  cpSync(join(root, "lib"), join(folder, "lib"), { recursive: true });
  const started = fingerprint(folder);
  assert.equal(changedSince(folder, started), undefined);
  writeFileSync(join(folder, "lib/actions.mjs"), "// changed");
  assert.match(changedSince(folder, started), /Quit and reopen Claude/);
  rmSync(join(folder, "lib"), { recursive: true });
  assert.match(changedSince(folder, started), /Quit and reopen Claude/);
});
