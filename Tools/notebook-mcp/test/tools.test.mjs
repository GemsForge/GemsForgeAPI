import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ROW, SLOT, TOKEN, testBridge } from "./helpers.mjs";

const json = (result) => JSON.parse(result.content[0].text);

describe("tools/list", () => {
  test("lists exactly the seven notebook tools, with closed input schemas", async () => {
    const { bridge } = testBridge();
    const reply = await bridge.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const names = reply.result.tools.map((tool) => tool.name);
    assert.deepEqual(names, ["list_notebooks", "list_slots", "get_slot", "put_slot", "list_rows", "get_row", "put_row"]);
    for (const tool of reply.result.tools) {
      assert.equal(tool.inputSchema.type, "object");
      assert.equal(tool.inputSchema.additionalProperties, false, `${tool.name} accepts unknown arguments`);
      assert.ok(tool.description.length > 20, `${tool.name} needs a description`);
      assert.equal(tool.annotations.openWorldHint, false);
    }
    const readOnly = reply.result.tools.filter((tool) => tool.annotations.readOnlyHint).map((tool) => tool.name);
    assert.deepEqual(readOnly, ["list_notebooks", "list_slots", "get_slot", "list_rows", "get_row"]);
    // A put overwrites values, so clients that read the hints ask before calling it.
    const destructive = reply.result.tools.filter((tool) => tool.annotations.destructiveHint).map((tool) => tool.name);
    assert.deepEqual(destructive, ["put_slot", "put_row"]);
  });

  test("offers no import, delete or token tools", async () => {
    const { bridge } = testBridge();
    const reply = await bridge.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const text = JSON.stringify(reply.result.tools.map((tool) => tool.name));
    assert.doesNotMatch(text, /import|delete|token/i);
  });
});

describe("list_notebooks", () => {
  test("GETs /notebooks and returns the notebooks", async () => {
    const notebooks = [{ key: "ai-workspace-suite", title: "AI workspace suite", counts: { slots: 1, blocked: 0, open: 1, proposed: 0, decided: 0 } }];
    const harness = testBridge({ routes: { "GET /notebooks": { status: 200, body: notebooks } } });
    const result = await harness.call("list_notebooks", {});
    assert.equal(result.isError, false);
    assert.deepEqual(result.structuredContent, { notebooks });
    assert.deepEqual(json(result), { notebooks });
    assert.equal(harness.requests.length, 1);
    assert.equal(harness.requests[0].method, "GET");
    assert.equal(harness.requests[0].body, undefined);
  });
});

describe("list_slots", () => {
  test("GETs the slots in order", async () => {
    const harness = testBridge({ routes: { "GET /notebooks/ai-workspace-suite/slots": { status: 200, body: [SLOT] } } });
    const result = await harness.call("list_slots", { project: "ai-workspace-suite" });
    assert.deepEqual(result.structuredContent, { project: "ai-workspace-suite", slots: [SLOT] });
  });

  test("passes the status filter as a query value", async () => {
    const harness = testBridge({ routes: { "GET /notebooks/ai-workspace-suite/slots?status=Open": { status: 200, body: [SLOT] } } });
    const result = await harness.call("list_slots", { project: "ai-workspace-suite", status: "Open" });
    assert.equal(result.isError, false);
    assert.equal(result.structuredContent.status, "Open");
    assert.equal(harness.requests[0].path, "/notebooks/ai-workspace-suite/slots?status=Open");
  });

  test("refuses a status word that isn't a slot status, without calling the API", async () => {
    const harness = testBridge();
    const result = await harness.call("list_slots", { project: "ai-workspace-suite", status: "Done" });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /Decided, Blocked, Open, Proposed/);
    assert.equal(harness.requests.length, 0);
  });

  test("accepts Blocked as a slot status when listing and when writing", async () => {
    const blocked = { ...SLOT, status: "Blocked", version: 4 };
    const harness = testBridge({
      routes: {
        "GET /notebooks/ai-workspace-suite/slots?status=Blocked": { status: 200, body: [blocked] },
        "PUT /notebooks/ai-workspace-suite/slots/work-computer": { status: 200, body: blocked },
      },
    });
    const listed = await harness.call("list_slots", { project: "ai-workspace-suite", status: "Blocked" });
    assert.equal(listed.isError, false);
    assert.equal(listed.structuredContent.slots[0].status, "Blocked");
    const written = await harness.call("put_slot", { project: "ai-workspace-suite", key: "work-computer", status: "Blocked", ifMatch: 3 });
    assert.equal(written.isError, false);
    assert.deepEqual(JSON.parse(harness.requests[1].body), { status: "Blocked" });
  });
});

describe("get_slot", () => {
  test("GETs one slot", async () => {
    const harness = testBridge({ routes: { "GET /notebooks/ai-workspace-suite/slots/work-computer": { status: 200, body: SLOT } } });
    const result = await harness.call("get_slot", { project: "ai-workspace-suite", key: "work-computer" });
    assert.deepEqual(result.structuredContent, { slot: SLOT });
  });

  test("reports a missing slot with the API's reason", async () => {
    const harness = testBridge({
      routes: { "GET /notebooks/ai-workspace-suite/slots/gone": { status: 404, body: { error: true, reason: "No slot named gone." } } },
    });
    const result = await harness.call("get_slot", { project: "ai-workspace-suite", key: "gone" });
    assert.equal(result.isError, true);
    assert.equal(result.content[0].text, "HTTP 404 Not found: No slot named gone.");
    assert.equal(result.structuredContent.error.status, 404);
  });
});

describe("put_slot", () => {
  test("PUTs only the values sent, with If-Match", async () => {
    const updated = { ...SLOT, status: "Decided", version: 4 };
    const harness = testBridge({ routes: { "PUT /notebooks/ai-workspace-suite/slots/work-computer": { status: 200, body: updated } } });
    const result = await harness.call("put_slot", {
      project: "ai-workspace-suite",
      key: "work-computer",
      status: "Decided",
      why: "Agreed on 18 Dec 2026.",
      ifMatch: 3,
    });
    assert.deepEqual(result.structuredContent, { created: false, slot: updated });
    const [request] = harness.requests;
    assert.equal(request.method, "PUT");
    assert.deepEqual(JSON.parse(request.body), { status: "Decided", why: "Agreed on 18 Dec 2026." });
    assert.equal(request.headers["If-Match"], "3");
    assert.equal(request.headers["Content-Type"], "application/json");
  });

  test("reports created on 201", async () => {
    const harness = testBridge({ routes: { "PUT /notebooks/ai-workspace-suite/slots/new-part": { status: 201, body: { ...SLOT, key: "new-part", version: 1 } } } });
    const result = await harness.call("put_slot", {
      project: "ai-workspace-suite", key: "new-part", slot: "New part", branch: "Setup", choice: "TBD", status: "Open", ifMatch: 0,
    });
    assert.equal(result.structuredContent.created, true);
    assert.equal(harness.requests[0].headers["If-Match"], "0");
  });

  test("sends no If-Match when ifMatch is left out", async () => {
    const harness = testBridge({ routes: { "PUT /notebooks/ai-workspace-suite/slots/work-computer": { status: 200, body: SLOT } } });
    await harness.call("put_slot", { project: "ai-workspace-suite", key: "work-computer", order: 2 });
    assert.equal("If-Match" in harness.requests[0].headers, false);
    assert.deepEqual(JSON.parse(harness.requests[0].body), { order: 2 });
  });

  test("returns the current row on a version conflict", async () => {
    const current = { ...SLOT, version: 5 };
    const harness = testBridge({ routes: { "PUT /notebooks/ai-workspace-suite/slots/work-computer": { status: 409, body: current } } });
    const result = await harness.call("put_slot", { project: "ai-workspace-suite", key: "work-computer", status: "Decided", ifMatch: 3 });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /^HTTP 409 Conflict: .*version 5/);
    assert.deepEqual(result.structuredContent.error.current, current);
  });

  test("passes on the API's 422 reason for a bad status word", async () => {
    const harness = testBridge({
      routes: { "PUT /notebooks/ai-workspace-suite/slots/work-computer": { status: 422, body: { error: true, reason: "A new slot needs branch." } } },
    });
    const result = await harness.call("put_slot", { project: "ai-workspace-suite", key: "work-computer", slot: "Work computer" });
    assert.equal(result.isError, true);
    assert.equal(result.content[0].text, "HTTP 422 Not accepted: A new slot needs branch.");
  });

  test("refuses a date, unknown arguments and an empty change before any request", async () => {
    const harness = testBridge();
    const withDate = await harness.call("put_slot", { project: "ai-workspace-suite", key: "work-computer", date: "2026-01-01" });
    assert.match(withDate.content[0].text, /server sets it/);
    const unknown = await harness.call("put_slot", { project: "ai-workspace-suite", key: "work-computer", colour: "green" });
    assert.match(unknown.content[0].text, /Unknown argument colour/);
    const empty = await harness.call("put_slot", { project: "ai-workspace-suite", key: "work-computer", ifMatch: 2 });
    assert.match(empty.content[0].text, /at least one value/);
    const badVersion = await harness.call("put_slot", { project: "ai-workspace-suite", key: "work-computer", status: "Open", ifMatch: -1 });
    assert.match(badVersion.content[0].text, /ifMatch must be 0 or more/);
    assert.equal(harness.requests.length, 0);
  });

  test("refuses argument names inherited from Object, such as constructor and __proto__", async () => {
    const harness = testBridge();
    for (const json of ['{"constructor":"x"}', '{"toString":5}', '{"__proto__":1}', '{"hasOwnProperty":true}']) {
      const result = await harness.call("list_notebooks", JSON.parse(json));
      assert.equal(result.isError, true, `${json} was accepted`);
      assert.match(result.content[0].text, /Unknown argument/);
    }
    assert.equal(harness.requests.length, 0);
  });
});

describe("list_rows", () => {
  test("GETs one list with status and slot filters", async () => {
    const harness = testBridge({
      routes: { "GET /notebooks/ai-workspace-suite/tools?status=Proposed&slot=Work%20computer": { status: 200, body: [ROW] } },
    });
    const result = await harness.call("list_rows", { project: "ai-workspace-suite", kind: "tools", status: "Proposed", slot: "Work computer" });
    assert.equal(result.isError, false);
    assert.deepEqual(result.structuredContent, { project: "ai-workspace-suite", kind: "tools", rows: [ROW] });
  });

  test("accepts only the five list kinds", async () => {
    const harness = testBridge();
    for (const kind of ["slots", "import", "client-tokens", "../slots"]) {
      const result = await harness.call("list_rows", { project: "ai-workspace-suite", kind });
      assert.equal(result.isError, true, kind);
      assert.match(result.content[0].text, /tools, suggestions, audit, inventory, refresh/);
    }
    assert.equal(harness.requests.length, 0);
  });
});

describe("get_row", () => {
  test("GETs one list row", async () => {
    const harness = testBridge({ routes: { "GET /notebooks/ai-workspace-suite/tools/workspace-sync": { status: 200, body: ROW } } });
    const result = await harness.call("get_row", { project: "ai-workspace-suite", kind: "tools", key: "workspace-sync" });
    assert.deepEqual(result.structuredContent, { row: ROW });
  });
});

describe("put_row", () => {
  test("PUTs a row with fields and clears a status with an empty string", async () => {
    const harness = testBridge({ routes: { "PUT /notebooks/ai-workspace-suite/tools/workspace-sync": { status: 201, body: ROW } } });
    const result = await harness.call("put_row", {
      project: "ai-workspace-suite",
      kind: "tools",
      key: "workspace-sync",
      name: "workspace-sync",
      status: "",
      slot: "",
      fields: { kind: "Script", notion: "" },
      ifMatch: 0,
    });
    assert.deepEqual(result.structuredContent, { created: true, row: ROW });
    const [request] = harness.requests;
    assert.deepEqual(JSON.parse(request.body), { name: "workspace-sync", slot: "", status: "", fields: { kind: "Script", notion: "" } });
    assert.equal(request.headers["If-Match"], "0");
  });

  test("passes on 403 for a token without notebooks:write", async () => {
    const harness = testBridge({
      routes: { "PUT /notebooks/ai-workspace-suite/audit/goal": { status: 403, body: { error: true, reason: "This client token lacks the notebooks:write scope." } } },
    });
    const result = await harness.call("put_row", { project: "ai-workspace-suite", kind: "audit", key: "goal", status: "Good" });
    assert.equal(result.content[0].text, "HTTP 403 Not allowed: This client token lacks the notebooks:write scope.");
  });

  test("refuses fields that isn't an object", async () => {
    const harness = testBridge();
    const result = await harness.call("put_row", { project: "ai-workspace-suite", kind: "tools", key: "x", fields: ["a"] });
    assert.match(result.content[0].text, /fields must be an object/);
    assert.equal(harness.requests.length, 0);
  });
});

describe("keys and paths", () => {
  test("refuses keys that could leave the notebook routes, before any request", async () => {
    const harness = testBridge();
    const bad = ["../client-tokens", "Work-Computer", "work computer", "-leading", "a/b", "", "a".repeat(81), "work%2fcomputer"];
    for (const key of bad) {
      const asProject = await harness.call("list_slots", { project: key });
      const asSlot = await harness.call("get_slot", { project: "ai-workspace-suite", key });
      const asRow = await harness.call("put_row", { project: "ai-workspace-suite", kind: "tools", key, name: "x" });
      for (const result of [asProject, asSlot, asRow]) {
        assert.equal(result.isError, true, `accepted ${JSON.stringify(key)}`);
      }
    }
    assert.equal(harness.requests.length, 0);
  });

  test("every request path stays under /notebooks", async () => {
    const harness = testBridge({ routes: {} });
    await harness.call("list_notebooks", {});
    await harness.call("list_slots", { project: "p1", status: "Open" });
    await harness.call("get_slot", { project: "p1", key: "s1" });
    await harness.call("put_slot", { project: "p1", key: "s1", status: "Open" });
    await harness.call("list_rows", { project: "p1", kind: "audit" });
    await harness.call("get_row", { project: "p1", kind: "audit", key: "r1" });
    await harness.call("put_row", { project: "p1", kind: "audit", key: "r1", status: "Weak" });
    assert.equal(harness.requests.length, 7);
    for (const request of harness.requests) assert.match(request.path, /^\/notebooks(\/|$|\?)/);
  });
});

describe("unknown tools", () => {
  test("answers a JSON-RPC invalid params error", async () => {
    const { bridge } = testBridge();
    const reply = await bridge.handle({ jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "import_notebook", arguments: {} } });
    assert.equal(reply.error.code, -32602);
    assert.match(reply.error.message, /Unknown tool/);
  });
});

describe("the token", () => {
  test("travels only in the Authorization header", async () => {
    const harness = testBridge({ routes: { "PUT /notebooks/p1/slots/s1": { status: 200, body: SLOT } } });
    await harness.call("put_slot", { project: "p1", key: "s1", why: "text" });
    const [request] = harness.requests;
    assert.equal(request.headers.Authorization, `Bearer ${TOKEN}`);
    assert.equal(request.path.includes(TOKEN), false);
    assert.equal(request.body.includes(TOKEN), false);
    const otherHeaders = Object.entries(request.headers).filter(([name]) => name !== "Authorization");
    assert.equal(JSON.stringify(otherHeaders).includes("gfc_"), false);
  });

  test("is redacted if the API ever echoes it, in results and logs", async () => {
    const harness = testBridge({
      routes: {
        "GET /notebooks/p1/slots/s1": { status: 200, body: { ...SLOT, why: `pasted ${TOKEN} here` } },
        "GET /notebooks/p1/slots/s2": { status: 400, body: { error: true, reason: `bad ${TOKEN}` } },
      },
    });
    const ok = await harness.call("get_slot", { project: "p1", key: "s1" });
    const failed = await harness.call("get_slot", { project: "p1", key: "s2" });
    const everything = JSON.stringify([ok, failed, harness.logs]);
    assert.equal(everything.includes(TOKEN), false);
    assert.match(ok.structuredContent.slot.why, /gfc_\[redacted\]/);
    assert.match(failed.content[0].text, /gfc_\[redacted\]/);
  });

  test("leaves ordinary text that only starts with gfc_ alone", async () => {
    const why = "set the env var gfc_TOKEN_NAME, see gfc_notes";
    const harness = testBridge({ routes: { "GET /notebooks/p1/slots/s1": { status: 200, body: { ...SLOT, why } } } });
    const result = await harness.call("get_slot", { project: "p1", key: "s1" });
    assert.equal(result.structuredContent.slot.why, why);
  });

  test("is redacted wherever the token the bridge read appears, whatever its shape", async () => {
    const odd = "gfc_TESTodd";
    const harness = testBridge({
      readToken: async () => odd,
      routes: { "GET /notebooks/p1/slots/s1": { status: 200, body: { ...SLOT, why: `echo ${odd}!` } } },
    });
    const result = await harness.call("get_slot", { project: "p1", key: "s1" });
    assert.equal(result.structuredContent.slot.why, "echo gfc_[redacted]!");
  });

  test("never appears in the log lines", async () => {
    const harness = testBridge({ routes: { "GET /notebooks": { status: 200, body: [] } } });
    await harness.call("list_notebooks", {});
    await harness.call("get_slot", { project: "p1", key: "missing" });
    assert.ok(harness.logs.length >= 2);
    assert.equal(harness.logs.join("\n").includes("gfc_"), false);
  });
});
