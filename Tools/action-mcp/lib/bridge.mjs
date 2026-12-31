import readline from "node:readline";
import { ACTION_NAMES, ACTIONS } from "./actions.mjs";

export const SERVER_NAME = "gemsforge-actions";
export const SERVER_VERSION = "1.0.0";
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const rpcError = (code, message) => Object.assign(new Error(message), { code });

const TOOLS = [
  {
    name: "list_actions",
    title: "List approved actions",
    description: "The approved actions with their exact commands, whether GemsForge API is running, and the last runs. Changes nothing.",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "run_action",
    title: "Run an approved action",
    description: "Runs one approved action by name, after the owner clicks Run in a dialog on this Mac that shows the exact command. Use it only when the owner asks for it.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["action"],
      properties: { action: { type: "string", enum: [...ACTION_NAMES] } },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

const answer = (value, isError = false) => ({
  content: [{ type: "text", text: JSON.stringify(value) }],
  structuredContent: value,
  ...(isError ? { isError: true } : {}),
});
const refuse = (message) => answer({ ok: false, result: "refused", message: `${message} Nothing was run.` }, true);

/** MCP over stdio, one JSON-RPC message per line. It opens no port. */
export function createBridge({ runner, runLog, log = () => {} }) {
  async function callTool({ name, arguments: input = {} }) {
    if (!isObject(input)) return refuse("The arguments must be an object.");
    const keys = Object.keys(input);
    if (name === "list_actions") {
      if (keys.length) return refuse("list_actions takes no arguments.");
      const actions = ACTION_NAMES.map((id) => ({ name: id, title: ACTIONS[id].title, command: ACTIONS[id].command, note: ACTIONS[id].note }));
      return answer({ state: await runner.state(), actions, runs: runLog.recent() });
    }
    if (name === "run_action") {
      if (keys.length !== 1 || keys[0] !== "action") return refuse("run_action takes only an action name.");
      if (typeof input.action !== "string" || !Object.hasOwn(ACTIONS, input.action)) {
        log("run_action refused: not on the approved list");
        return refuse("That action isn't on the approved list.");
      }
      const result = await runner.run(input.action);
      log(`run_action ${input.action} -> ${result.result}`);
      return answer(result);
    }
    throw rpcError(-32602, "Unknown tool.");
  }

  const handlers = {
    initialize: (params) => ({
      protocolVersion: PROTOCOL_VERSIONS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOL_VERSIONS[0],
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: SERVER_NAME, title: "GemsForge actions", version: SERVER_VERSION },
      instructions: "Approved actions on the owner's Mac. Run one only when the owner asks. The owner confirms each run on the Mac.",
    }),
    ping: () => ({}),
    "tools/list": () => ({ tools: TOOLS }),
    "tools/call": (params) => {
      if (!isObject(params) || typeof params.name !== "string") throw rpcError(-32602, "tools/call needs a tool name.");
      return callTool(params);
    },
  };

  return {
    async handle(message) {
      if (!isObject(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
        return { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Expected a JSON-RPC 2.0 request." } };
      }
      const { id, method, params } = message;
      if (id === undefined) return undefined;
      try {
        if (!Object.hasOwn(handlers, method)) throw rpcError(-32601, "Method not found.");
        return { jsonrpc: "2.0", id, result: await handlers[method](params) };
      } catch (error) {
        const known = typeof error?.code === "number";
        if (!known) log(`${method} failed`);
        return { jsonrpc: "2.0", id, error: { code: known ? error.code : -32603, message: known ? error.message : "Internal error." } };
      }
    },
  };
}

export function serveStdio(bridge, { input = process.stdin, output = process.stdout } = {}) {
  const write = (reply) => { if (reply) output.write(`${JSON.stringify(reply)}\n`); };
  readline.createInterface({ input, crlfDelay: Infinity }).on("line", (line) => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch {
      write({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "That line isn't valid JSON." } });
      return;
    }
    bridge.handle(message).then(write);
  });
}
