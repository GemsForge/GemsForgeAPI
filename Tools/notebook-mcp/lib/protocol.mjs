import readline from "node:readline";
import { redact } from "./redact.mjs";

// MCP over stdio: one JSON-RPC 2.0 message per line on stdin and stdout. Only what the
// bridge needs is implemented: initialize, ping, tools/list and tools/call (#660).
export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const validId = (id) => typeof id === "string" || (typeof id === "number" && Number.isFinite(id));

function failure(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

export function createMcpServer({ name, title = "GemsForge notebooks", version, instructions, tools, log = () => {} }) {
  const handlers = {
    initialize(params) {
      const requested = isObject(params) ? params.protocolVersion : undefined;
      const protocolVersion = PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0];
      const client = isObject(params?.clientInfo) ? `${params.clientInfo.name ?? "client"} ${params.clientInfo.version ?? ""}`.trim() : "client";
      log(`initialize from ${client}, protocol ${protocolVersion}`);
      return {
        protocolVersion,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name, title, version },
        instructions,
      };
    },
    ping() {
      return {};
    },
    "tools/list"() {
      return { tools: tools.definitions };
    },
    async "tools/call"(params) {
      if (!isObject(params) || typeof params.name !== "string") {
        throw Object.assign(new Error("tools/call needs a tool name."), { code: INVALID_PARAMS });
      }
      if (!tools.has(params.name)) {
        throw Object.assign(new Error(`Unknown tool: ${params.name}`), { code: INVALID_PARAMS });
      }
      return tools.call(params.name, params.arguments ?? {});
    },
  };

  async function handleOne(message) {
    if (!isObject(message) || message.jsonrpc !== "2.0") {
      return failure(null, INVALID_REQUEST, "Expected a JSON-RPC 2.0 message.");
    }
    const isRequest = "id" in message;
    if (typeof message.method !== "string") {
      // A response to something we never sent: nothing to do.
      return isRequest && !("result" in message || "error" in message)
        ? failure(validId(message.id) ? message.id : null, INVALID_REQUEST, "Missing method.")
        : undefined;
    }
    if (!isRequest) return undefined; // Notifications (initialized, cancelled, …) need no answer.
    if (!validId(message.id)) return failure(null, INVALID_REQUEST, "The id must be a string or a number.");

    const handler = Object.hasOwn(handlers, message.method) ? handlers[message.method] : undefined;
    if (!handler) return failure(message.id, METHOD_NOT_FOUND, `Method not found: ${message.method}`);
    try {
      return { jsonrpc: "2.0", id: message.id, result: await handler(message.params) };
    } catch (error) {
      const code = error.code === INVALID_PARAMS ? INVALID_PARAMS : INTERNAL_ERROR;
      if (code === INTERNAL_ERROR) log(`${message.method} failed: ${error?.message ?? error}`);
      return failure(message.id, code, code === INVALID_PARAMS ? error.message : "Internal error.");
    }
  }

  return {
    /** Answers one parsed message (or batch). Resolves undefined when no reply is due. */
    async handle(message) {
      if (Array.isArray(message)) {
        if (!message.length) return failure(null, INVALID_REQUEST, "Empty batch.");
        const replies = (await Promise.all(message.map(handleOne))).filter(Boolean);
        return replies.length ? replies : undefined;
      }
      return handleOne(message);
    },
  };
}

/** Reads newline-delimited JSON-RPC from `input` and writes replies to `output`. */
export function serveStdio(server, { input = process.stdin, output = process.stdout, log = () => {} } = {}) {
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  const pending = new Set();

  const write = (reply) => {
    if (reply !== undefined) output.write(`${redact(JSON.stringify(reply))}\n`);
  };

  lines.on("line", (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      write(failure(null, PARSE_ERROR, "That line isn't valid JSON."));
      return;
    }
    const task = server.handle(message).then(write, (error) => log(`unhandled: ${error?.message ?? error}`));
    pending.add(task);
    task.finally(() => pending.delete(task));
  });

  return new Promise((resolve) => {
    lines.on("close", async () => {
      await Promise.allSettled([...pending]);
      resolve();
    });
  });
}
