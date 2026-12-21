import { PassThrough } from "node:stream";
import { createBridge } from "../lib/bridge.mjs";
import { serveStdio } from "../lib/protocol.mjs";

// Synthetic tokens in the real format (gfc_ + 43 base64url characters). Never real ones.
export const TOKEN = "gfc_TESTtokenAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
export const NEW_TOKEN = "gfc_TESTtokenBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";

export const SLOT = {
  key: "work-computer",
  slot: "Work computer",
  branch: "Setup",
  choice: "Keep it separate",
  status: "Open",
  why: "Synthetic example.",
  date: "2026-12-18",
  order: 7,
  version: 3,
  updatedAt: "2026-12-18T15:20:00Z",
};

export const ROW = {
  kind: "tools",
  key: "workspace-sync",
  name: "workspace-sync",
  slot: null,
  status: "Proposed",
  date: "2026-12-18",
  order: 1,
  fields: { kind: "Script" },
  version: 1,
  updatedAt: "2026-12-18T15:20:00Z",
};

/**
 * A fake API: records every request the bridge sends and answers from `routes`,
 * keyed "METHOD /path?query". A route value is { status, body } or a function of the request.
 */
export function fakeApi(routes = {}) {
  const requests = [];
  const transport = async (request) => {
    requests.push(request);
    const route = routes[`${request.method} ${request.path}`];
    const answer = typeof route === "function" ? route(request) : route;
    if (!answer) return { status: 404, text: JSON.stringify({ error: true, reason: "No such route in the fake." }) };
    if (answer.throw) throw answer.throw;
    return { status: answer.status, text: answer.body === undefined ? "" : JSON.stringify(answer.body) };
  };
  return { transport, requests };
}

/** A bridge over a fake API, with its log lines captured. */
export function testBridge({ routes, readToken } = {}) {
  const api = fakeApi(routes);
  const logs = [];
  const tokenReads = [];
  const bridge = createBridge({
    transport: api.transport,
    readToken: readToken ?? (async (options) => {
      tokenReads.push(options);
      return TOKEN;
    }),
    log: (line) => logs.push(line),
  });
  let nextId = 1;
  return {
    bridge,
    requests: api.requests,
    logs,
    tokenReads,
    async call(name, args) {
      const reply = await bridge.handle({ jsonrpc: "2.0", id: nextId++, method: "tools/call", params: { name, arguments: args } });
      return reply.result ?? reply;
    },
  };
}

/** Runs a bridge over in-memory stdio; returns a function that sends lines and collects replies. */
export function stdioHarness(bridge) {
  const input = new PassThrough();
  const output = new PassThrough();
  const chunks = [];
  output.on("data", (chunk) => chunks.push(chunk));
  const done = serveStdio(bridge, { input, output });
  return {
    async exchange(lines) {
      for (const line of lines) input.write(`${typeof line === "string" ? line : JSON.stringify(line)}\n`);
      input.end();
      await done;
      return Buffer.concat(chunks).toString("utf8");
    },
  };
}
