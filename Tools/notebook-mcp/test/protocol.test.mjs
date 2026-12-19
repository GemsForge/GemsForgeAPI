import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, test } from "node:test";
import { PROTOCOL_VERSIONS } from "../lib/protocol.mjs";
import { SLOT, TOKEN, stdioHarness, testBridge } from "./helpers.mjs";

const initialize = (id, protocolVersion) => ({
  jsonrpc: "2.0",
  id,
  method: "initialize",
  params: { protocolVersion, capabilities: {}, clientInfo: { name: "test", version: "1" } },
});

describe("MCP protocol", () => {
  test("initialize answers with the client's version when supported, else the latest", async () => {
    const { bridge } = testBridge();
    for (const version of PROTOCOL_VERSIONS) {
      const reply = await bridge.handle(initialize(1, version));
      assert.equal(reply.result.protocolVersion, version);
    }
    const unknown = await bridge.handle(initialize(2, "1999-01-01"));
    assert.equal(unknown.result.protocolVersion, PROTOCOL_VERSIONS[0]);
    assert.deepEqual(unknown.result.capabilities, { tools: { listChanged: false } });
    assert.equal(unknown.result.serverInfo.name, "gemsforge-notebooks");
    assert.match(unknown.result.instructions, /put_slot/);
  });

  test("notifications get no answer; unknown methods get -32601", async () => {
    const { bridge } = testBridge();
    assert.equal(await bridge.handle({ jsonrpc: "2.0", method: "notifications/initialized" }), undefined);
    assert.equal(await bridge.handle({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 1 } }), undefined);
    const reply = await bridge.handle({ jsonrpc: "2.0", id: "x", method: "resources/list" });
    assert.deepEqual(reply, { jsonrpc: "2.0", id: "x", error: { code: -32601, message: "Method not found: resources/list" } });
    const proto = await bridge.handle({ jsonrpc: "2.0", id: 3, method: "__proto__" });
    assert.equal(proto.error.code, -32601);
  });

  test("bad messages get JSON-RPC errors", async () => {
    const { bridge } = testBridge();
    assert.equal((await bridge.handle({ id: 1, method: "ping" })).error.code, -32600);
    assert.equal((await bridge.handle({ jsonrpc: "2.0", id: { a: 1 }, method: "ping" })).error.code, -32600);
    assert.equal((await bridge.handle([])).error.code, -32600);
    assert.equal((await bridge.handle({ jsonrpc: "2.0", id: 4, method: "tools/call", params: {} })).error.code, -32602);
  });

  test("a batch gets one answer per request", async () => {
    const { bridge } = testBridge();
    const replies = await bridge.handle([
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
    ]);
    assert.deepEqual(replies.map((reply) => reply.id), [1, 2]);
  });

  test("over stdio: one JSON line per answer, a parse error for junk, nothing for notifications", async () => {
    const { bridge } = testBridge({ routes: { "GET /notebooks/p1/slots/s1": { status: 200, body: SLOT } } });
    const output = await stdioHarness(bridge).exchange([
      initialize(1, "2025-06-18"),
      { jsonrpc: "2.0", method: "notifications/initialized" },
      "this is not json",
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "get_slot", arguments: { project: "p1", key: "s1" } } },
    ]);
    const lines = output.trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(lines.length, 3);
    const byId = Object.fromEntries(lines.map((line) => [line.id, line]));
    assert.equal(byId[1].result.protocolVersion, "2025-06-18");
    assert.equal(byId.null.error.code, -32700);
    assert.deepEqual(byId[2].result.structuredContent, { slot: SLOT });
    assert.equal(output.includes(TOKEN), false);
  });
});

describe("server.mjs", () => {
  test("starts over stdio, answers initialize and tools/list, writes only JSON to stdout, and exits when stdin closes", async () => {
    const server = fileURLToPath(new URL("../server.mjs", import.meta.url));
    const child = spawn(process.execPath, [server], {
      env: { PATH: process.env.PATH, GEMSFORGE_NOTEBOOKS_ACCOUNT: "notebook MCP bridge (test, never stored)" },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.stdin.write(`${JSON.stringify(initialize(1, "2025-06-18"))}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`);
    child.stdin.end();
    const code = await new Promise((resolve) => child.on("close", resolve));
    assert.equal(code, 0, stderr);
    const lines = stdout.trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(lines.map((line) => line.id), [1, 2]);
    assert.equal(lines[1].result.tools.length, 7);
    assert.match(stderr, /gemsforge-notebooks 1\.0\.0 on stdio; API http:\/\/127\.0\.0\.1:8180/);
    assert.equal(stderr.includes("gfc_"), false);
  });

  test("refuses to start with an unusable Keychain account name", async () => {
    const server = fileURLToPath(new URL("../server.mjs", import.meta.url));
    const child = spawn(process.execPath, [server], {
      env: { PATH: process.env.PATH, GEMSFORGE_NOTEBOOKS_ACCOUNT: " " },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stdin.end();
    const code = await new Promise((resolve) => child.on("close", resolve));
    assert.equal(code, 2);
    assert.equal(stdout, "");
  });
});
