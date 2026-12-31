import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ACTION_NAMES } from "../lib/actions.mjs";
import { fakeMac } from "./helpers.mjs";

const untouched = (mac) => {
  assert.equal(mac.starts + mac.stops, 0);
  assert.deepEqual(mac.asked, []);
  assert.deepEqual(mac.log, []);
};

describe("refusing anything off the approved list", () => {
  for (const action of ["rm -rf ~", "start-gemsforge-api; ls", "START-GEMSFORGE-API", "", " start-gemsforge-api", "__proto__", "constructor", "toString", null, 1, ["start-gemsforge-api"], {}]) {
    test(`action ${JSON.stringify(action)}`, async () => {
      const { mac, call } = fakeMac();
      const { result } = await call("run_action", { action });
      assert.equal(result.isError, true);
      assert.equal(result.structuredContent.result, "refused");
      untouched(mac);
    });
  }

  test("extra text beside an approved name", async () => {
    const { mac, call } = fakeMac();
    for (const args of [{ action: "start-gemsforge-api", command: "ls" }, { action: "start-gemsforge-api", args: [] }, {}, "start-gemsforge-api", null]) {
      assert.equal((await call("run_action", args)).result.isError, true);
    }
    untouched(mac);
  });

  test("the runner refuses by itself too", async () => {
    const { mac, runner } = fakeMac();
    await assert.rejects(runner.run("ls"), /approved list/);
    await assert.rejects(runner.run("__proto__"), /approved list/);
    untouched(mac);
  });

  test("unknown tools and methods", async () => {
    const { mac, bridge, call } = fakeMac();
    assert.equal((await call("run_command", { command: "ls" })).error.code, -32602);
    assert.equal((await bridge.handle({ jsonrpc: "2.0", id: 1, method: "__proto__" })).error.code, -32601);
    untouched(mac);
  });
});

test("the tools list offers only the approved names and marks run_action as not read-only", async () => {
  const { bridge } = fakeMac();
  const { result } = await bridge.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" });
  assert.deepEqual(result.tools.map((tool) => tool.name), ["list_actions", "run_action"]);
  const run = result.tools[1];
  assert.deepEqual(run.inputSchema.properties.action.enum, [...ACTION_NAMES]);
  assert.equal(run.inputSchema.additionalProperties, false);
  assert.equal(run.annotations.readOnlyHint, false);
});
