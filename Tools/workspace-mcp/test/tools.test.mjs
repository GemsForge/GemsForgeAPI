import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { readKeychainToken } from "../../notebook-mcp/lib/keychain.mjs";
import { ACCOUNT, KEYCHAIN_ENTRY } from "../lib/bridge.mjs";
import { GARDEN, page, testBridge, TOKEN } from "./helpers.mjs";

const url = (id) => `http://127.0.0.1:8180/app/p/${id}`;

describe("the gemlife bridge", () => {
  test("offers five tools, and none that changes or deletes", async () => {
    const { bridge } = testBridge();
    const start = await bridge.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    assert.deepEqual([start.result.serverInfo.name, start.result.serverInfo.title], ["gemlife", "Gem Life"]);
    const { tools } = (await bridge.handle({ jsonrpc: "2.0", id: 2, method: "tools/list" })).result;
    assert.deepEqual(tools.map(({ name, annotations }) => [name, annotations.readOnlyHint]), [
      ["list_spaces", true], ["find_pages", true], ["read_page", true], ["create_page", false], ["add_to_page", false],
    ]);
    for (const tool of tools) {
      assert.equal(tool.inputSchema.additionalProperties, false);
      assert.notEqual(tool.annotations.destructiveHint, true);
    }
  });

  test("finds pages by words in the title, and says how many there are", async () => {
    const harness = testBridge({
      "GET /spaces": { status: 200, body: [GARDEN] },
      "GET /pages": { status: 200, body: [page("P-1", "Bean diary"), page("P-2", "Diary of beans"), page("P-3", "Rent")] },
      "GET /pages?spaceID=S-1": { status: 200, body: [page("P-1", "Bean diary")] },
    });
    assert.deepEqual((await harness.call("list_spaces")).structuredContent, { spaces: [{ id: "S-1", name: "Garden", parentSpaceID: null }] });
    const found = (await harness.call("find_pages", { title: "DIARY bean", limit: 1 })).structuredContent;
    assert.equal(found.total, 2);
    assert.deepEqual(found.pages, [{ id: "P-1", title: "Bean diary", spaceID: "S-1", parentPageID: null, updatedAt: "2031-05-12T09:00:00Z", url: url("P-1") }]);
    assert.equal((await harness.call("find_pages", { space_id: "S-1" })).structuredContent.total, 1);
  });

  test("reads a page as Markdown, and says when it was cut", async () => {
    const block = (text) => ({ blockID: "B", kind: "Text", content: { text }, props: {} });
    const harness = testBridge({
      "GET /pages/P-1": { status: 200, body: page("P-1", "Bean diary") }, "GET /pages/P-1/blocks": { status: 200, body: [block("Sown")] },
      "GET /pages/P-2": { status: 200, body: page("P-2", "Long") }, "GET /pages/P-2/blocks": { status: 200, body: [block("x".repeat(100_001))] },
    });
    assert.equal((await harness.call("read_page", { page_id: "P-1" })).structuredContent.markdown, "Sown");
    const long = (await harness.call("read_page", { page_id: "P-2" })).structuredContent;
    assert.deepEqual([long.markdown.length, long.cutAt, long.length], [100_000, 100_000, 100_001]);
  });

  test("creates a page and its text in one request", async () => {
    const harness = testBridge({ "POST /pages": { status: 201, body: page("P-9", "Bean diary") } });
    const made = await harness.call("create_page", { title: "Bean diary", space_id: "S-1", markdown: "# Week one\n\nSown" });
    assert.deepEqual([made.structuredContent.page.url, made.structuredContent.blocksAdded], [url("P-9"), 2]);
    assert.equal(harness.requests.length, 1);
    assert.deepEqual(JSON.parse(harness.requests[0].body), {
      title: "Bean diary", spaceID: "S-1",
      blocks: [{ id: "1", kind: "Heading", content: { text: "Week one" }, props: { level: 1 } }, { id: "2", kind: "Text", content: { text: "Sown" }, props: {} }],
    });
    await harness.call("create_page", { title: "Empty" });
    assert.deepEqual(JSON.parse(harness.requests[1].body), { title: "Empty" });
  });

  test("adds to the end of a page", async () => {
    const harness = testBridge({ "POST /pages/P-1/blocks/append": { status: 201, body: [{}, {}] } });
    const added = await harness.call("add_to_page", { page_id: "P-1", markdown: "- a\n- b" });
    assert.deepEqual(added.structuredContent, { pageID: "P-1", url: url("P-1"), blocksAdded: 2 });
    const empty = await harness.call("add_to_page", { page_id: "P-1", markdown: " " });
    assert.equal(empty.isError, true);
    assert.equal(harness.requests.length, 1);
  });

  test("refuses anything that isn't an ID before it calls the API", async () => {
    const harness = testBridge();
    for (const value of ["../client-tokens", "P-1/share", "", "a b"]) {
      const result = await harness.call("read_page", { page_id: value });
      assert.equal(result.isError, true);
      assert.match(result.content[0].text, /an ID from list_spaces/);
    }
    assert.equal(harness.requests.length, 0);
  });

  test("passes on the API's reason, and never the key", async () => {
    const harness = testBridge({
      "GET /pages/P-1": { status: 404, body: { error: true, reason: "No page P-1." } },
      "GET /spaces": { status: 401, body: { error: true, reason: `The bearer session ${TOKEN} is invalid.` } },
    });
    assert.equal((await harness.call("read_page", { page_id: "P-1" })).content[0].text, "HTTP 404 Not found: No page P-1.");
    const refused = JSON.stringify(await harness.call("list_spaces"));
    assert.match(refused, /Tools\/workspace-mcp\/README\.md/);
    assert.doesNotMatch(refused + harness.logs.join(), new RegExp(TOKEN));
  });

  test("reads its own key from Keychain", async () => {
    let asked;
    const token = await readKeychainToken({ account: ACCOUNT, entry: KEYCHAIN_ENTRY, execFile: (_, args, __, done) => { asked = args; done(null, TOKEN); } });
    assert.equal(token, TOKEN);
    assert.deepEqual(asked, ["find-generic-password", "-s", "gemlife", "-a", "workspace MCP bridge", "-w"]);
    await assert.rejects(
      readKeychainToken({ account: ACCOUNT, entry: KEYCHAIN_ENTRY, execFile: (_, __, ___, done) => done(Object.assign(new Error(""), { code: 44 })) }),
      /No token in Keychain for service gemlife, account "workspace MCP bridge"\. Store a workspace client token/,
    );
  });
});
