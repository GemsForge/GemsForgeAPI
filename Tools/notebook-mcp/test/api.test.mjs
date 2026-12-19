import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, test } from "node:test";
import { API_ORIGIN, API_PORT, createApiClient, createHttpTransport, httpTransport } from "../lib/api.mjs";
import { BridgeError } from "../lib/errors.mjs";
import { NEW_TOKEN, SLOT, TOKEN, fakeApi, testBridge } from "./helpers.mjs";

describe("API client", () => {
  test("is fixed to 127.0.0.1:8180", () => {
    assert.equal(API_ORIGIN, "http://127.0.0.1:8180");
    assert.equal(API_PORT, 8180);
  });

  test("reads the token once and keeps it for later calls", async () => {
    const harness = testBridge({ routes: { "GET /notebooks": { status: 200, body: [] } } });
    await harness.call("list_notebooks", {});
    await harness.call("list_notebooks", {});
    assert.equal(harness.tokenReads.length, 1);
  });

  test("after a 401 reads Keychain again once and retries with the new token", async () => {
    const tokens = [TOKEN, NEW_TOKEN];
    const reads = [];
    const api = fakeApi({
      "GET /notebooks": (request) => request.headers.Authorization === `Bearer ${NEW_TOKEN}`
        ? { status: 200, body: [] }
        : { status: 401, body: { error: true, reason: "The bearer session is invalid or expired." } },
    });
    const client = createApiClient({ transport: api.transport, readToken: async (options) => { reads.push(options); return tokens.shift(); } });
    const response = await client.request("GET", "/notebooks");
    assert.equal(response.status, 200);
    assert.deepEqual(reads, [{ refresh: false }, { refresh: true }]);
    assert.equal(api.requests.length, 2);
  });

  test("a second 401 is reported, not retried again", async () => {
    let reads = 0;
    const harness = testBridge({
      routes: { "GET /notebooks": { status: 401, body: { error: true, reason: "The bearer session is invalid or expired." } } },
      readToken: async () => { reads += 1; return TOKEN; },
    });
    const result = await harness.call("list_notebooks", {});
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /^HTTP 401 Not signed in: the API refused the bridge's token/);
    assert.equal(reads, 2);
    assert.equal(harness.requests.length, 2);
  });

  test("a Keychain problem becomes a tool error and the bridge keeps answering", async () => {
    const harness = testBridge({
      routes: { "GET /notebooks": { status: 200, body: [] } },
      readToken: async () => { throw new BridgeError("No token in Keychain for service gemsforge-notebooks."); },
    });
    const result = await harness.call("list_notebooks", {});
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /No token in Keychain/);
    const ping = await harness.bridge.handle({ jsonrpc: "2.0", id: 99, method: "ping" });
    assert.deepEqual(ping, { jsonrpc: "2.0", id: 99, result: {} });
  });

  test("with the API down, the tool says where it looked", async () => {
    const refused = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:8180"), { code: "ECONNREFUSED" });
    const harness = testBridge({ routes: { "GET /notebooks/p1/slots": { throw: refused } } });
    const result = await harness.call("list_slots", { project: "p1" });
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /isn't answering at http:\/\/127\.0\.0\.1:8180 \(ECONNREFUSED\)/);
  });

  test("the shared transport is the fixed one", () => {
    assert.equal(typeof httpTransport, "function");
  });
});

describe("HTTP transport", () => {
  let server;
  let port;
  const seen = [];

  before(async () => {
    server = http.createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => { body += chunk; });
      request.on("end", () => {
        seen.push({ method: request.method, url: request.url, headers: request.headers, body });
        if (request.url === "/redirect") {
          response.writeHead(302, { Location: "http://example.com/steal" });
          response.end();
          return;
        }
        if (request.url === "/big") {
          response.writeHead(200, { "Content-Type": "application/json" });
          response.end("x".repeat(6 * 1024 * 1024));
          return;
        }
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify(SLOT));
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
  });

  after(() => new Promise((resolve) => server.close(resolve)));

  test("sends the method, path, headers and body as given", async () => {
    const transport = createHttpTransport({ port });
    const client = createApiClient({ transport, readToken: async () => TOKEN });
    const response = await client.request("PUT", "/notebooks/p1/slots/s1", { body: { status: "Open" }, ifMatch: 2 });
    assert.equal(response.status, 200);
    assert.deepEqual(response.data, SLOT);
    const request = seen.at(-1);
    assert.equal(request.method, "PUT");
    assert.equal(request.url, "/notebooks/p1/slots/s1");
    assert.equal(request.headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(request.headers["if-match"], "2");
    assert.equal(request.headers.host, `127.0.0.1:${port}`);
    assert.deepEqual(JSON.parse(request.body), { status: "Open" });
  });

  test("does not follow a redirect", async () => {
    const transport = createHttpTransport({ port });
    const before = seen.length;
    const response = await transport({ method: "GET", path: "/redirect", headers: {} });
    assert.equal(response.status, 302);
    assert.equal(seen.length, before + 1);
  });

  test("refuses an answer over 5 MB", async () => {
    const transport = createHttpTransport({ port });
    await assert.rejects(transport({ method: "GET", path: "/big", headers: {} }), /larger than 5 MB/);
  });

  test("ends an answer that keeps trickling in past the deadline", async () => {
    const trickle = http.createServer((request, response) => {
      response.writeHead(200, { "Content-Type": "application/json" });
      const timer = setInterval(() => response.write(" "), 50);
      response.on("close", () => clearInterval(timer));
    });
    await new Promise((resolve) => trickle.listen(0, "127.0.0.1", resolve));
    try {
      const transport = createHttpTransport({ port: trickle.address().port, timeoutMs: 300 });
      await assert.rejects(transport({ method: "GET", path: "/notebooks", headers: {} }), /didn't answer within 0.3 seconds/);
    } finally {
      trickle.closeAllConnections();
      await new Promise((resolve) => trickle.close(resolve));
    }
  });

  test("times out a silent API", async () => {
    const silent = http.createServer(() => {});
    await new Promise((resolve) => silent.listen(0, "127.0.0.1", resolve));
    try {
      const transport = createHttpTransport({ port: silent.address().port, timeoutMs: 200 });
      await assert.rejects(transport({ method: "GET", path: "/notebooks", headers: {} }), /didn't answer within 0.2 seconds/);
    } finally {
      silent.closeAllConnections();
      await new Promise((resolve) => silent.close(resolve));
    }
  });
});
