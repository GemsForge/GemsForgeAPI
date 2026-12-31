import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeMac } from "./helpers.mjs";

const START = "start-gemsforge-api";
const STOP = "stop-gemsforge-api";

test("start: asks with the exact command, runs, and reports running only once healthy", async () => {
  const { mac, runner } = fakeMac({ onStart: (m) => { m.running = true; let n = 0; Object.defineProperty(m, "port", { get: () => (++n > 3 ? "healthy" : "free") }); return true; } });
  const result = await runner.run(START);
  assert.equal(result.result, "running");
  assert.equal(result.ok, true);
  assert.match(mac.asked[0].command, /GEMLIFE_ENVIRONMENT=prod .*GemsForgeAPI serve --hostname 127\.0\.0\.1 --port 8180$/);
  assert.equal(mac.starts, 1);
  assert.deepEqual(mac.log.map((row) => row.result), ["confirmed", "running"]);
});

test("cancel runs nothing", async () => {
  for (const [name, setup] of [[START, {}], [STOP, { port: "healthy", running: true }]]) {
    const { mac, runner } = fakeMac({ ...setup, answer: false });
    assert.equal((await runner.run(name)).result, "cancelled");
    assert.equal(mac.starts + mac.stops, 0);
  }
});

test("already running, starting, or port taken: no question and nothing started", async () => {
  for (const [setup, result] of [
    [{ port: "healthy", running: true }, "already_running"],
    [{ port: "healthy" }, "already_running"],
    [{ running: true }, "already_running"],
    [{ port: "busy" }, "failed"],
  ]) {
    const { mac, runner } = fakeMac(setup);
    assert.equal((await runner.run(START)).result, result);
    assert.equal(mac.starts, 0);
    assert.equal(mac.asked.length, 0);
  }
});

test("the API starting elsewhere while the question is open starts nothing", async () => {
  const { mac, runner } = fakeMac({ onConfirm: (m) => { m.port = "healthy"; } });
  assert.equal((await runner.run(START)).result, "already_running");
  assert.equal(mac.starts, 0);
});

test("failures say so", async () => {
  const refused = fakeMac({ onStart: () => false });
  assert.equal((await refused.runner.run(START)).result, "failed");
  const died = fakeMac({ onStart: () => true });
  const result = await died.runner.run(START);
  assert.equal(result.result, "failed");
  assert.match(result.message, /stopped before it answered/);
  const slow = fakeMac({ onStart: (m) => (m.running = true), startSeconds: 2 });
  assert.equal((await slow.runner.run(START)).result, "starting");
  const missing = fakeMac({ ready: () => "Not built." });
  assert.equal((await missing.runner.run(START)).result, "failed");
  assert.equal(missing.mac.asked.length, 0);
});

test("stop stops only the copy this utility started", async () => {
  const ours = fakeMac({ port: "healthy", running: true });
  assert.equal((await ours.runner.run(STOP)).result, "stopped");
  assert.equal(ours.mac.stops, 1);
  for (const [setup, result] of [[{ port: "healthy" }, "failed"], [{ port: "busy" }, "failed"], [{}, "already_stopped"]]) {
    const { mac, runner } = fakeMac(setup);
    assert.equal((await runner.run(STOP)).result, result);
    assert.equal(mac.stops, 0);
  }
  const stuck = fakeMac({ port: "healthy", running: true, onStop: () => true });
  assert.equal((await stuck.runner.run(STOP)).result, "failed");
});

test("two presses at once ask once", async () => {
  const { mac, runner } = fakeMac();
  const results = (await Promise.all([runner.run(START), runner.run(START)])).map((r) => r.result).sort();
  assert.deepEqual(results, ["busy", "running"]);
  assert.equal(mac.asked.length, 1);
  assert.equal(mac.starts, 1);
});

test("list_actions shows the state, exact commands and recent runs", async () => {
  const { call, runner } = fakeMac();
  await runner.run(START);
  const { structuredContent } = (await call("list_actions", {})).result;
  assert.equal(structuredContent.state, "running");
  assert.equal(structuredContent.actions.length, 2);
  assert.deepEqual(structuredContent.runs[0], { action: START, result: "running" });
});

test("the OK is on file before anything starts, and no log means no start", async () => {
  let logged;
  const first = fakeMac({ onStart: (m) => { logged = m.log.map((row) => row.result); m.running = true; m.port = "healthy"; return true; } });
  await first.runner.run(START);
  assert.deepEqual(logged, ["confirmed"]);
  const { mac, runner } = fakeMac({ onLog: () => { throw new Error("disk full"); } });
  assert.equal((await runner.run(START)).result, "failed");
  assert.equal(mac.starts, 0);
});

test("a log problem at the end doesn't hide that the API is running", async () => {
  const { runner } = fakeMac({ onLog: (_, result) => { if (result === "running") throw new Error("disk full"); } });
  const result = await runner.run(START);
  assert.equal(result.result, "running");
  assert.match(result.message, /run log couldn't be written/);
});

test("nothing runs when the job's state is unknown, and Stop doesn't claim success", async () => {
  const unknown = fakeMac({ port: "healthy", running: undefined });
  unknown.mac.running = undefined;
  for (const name of [START, STOP]) assert.equal((await unknown.runner.run(name)).result, "failed");
  assert.equal(unknown.mac.starts + unknown.mac.stops, 0);
  const lost = fakeMac({ port: "healthy", running: true, onStop: (m) => { m.running = undefined; return true; } });
  assert.equal((await lost.runner.run(STOP)).result, "failed");
});

test("files changed while the question is open: nothing runs", async () => {
  let changed;
  const { mac, runner } = fakeMac({ ready: () => changed, onConfirm: () => { changed = "Updated."; } });
  assert.equal((await runner.run(START)).result, "failed");
  assert.equal(mac.starts, 0);
});
