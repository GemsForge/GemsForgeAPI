import { BridgeError } from "./errors.mjs";
import { redact } from "./redact.mjs";
import { validateArguments } from "./schema.mjs";

class ApiFailure extends Error {
  constructor(response) {
    super(`HTTP ${response.status}`);
    this.response = response;
  }
}

const STATUS_TEXT = {
  400: "Bad request",
  401: "Not signed in",
  403: "Not allowed",
  404: "Not found",
  409: "Conflict",
  422: "Not accepted",
};

function textResult(value, isError = false) {
  const json = redact(JSON.stringify(value));
  const structured = JSON.parse(json);
  return { content: [{ type: "text", text: json }], structuredContent: structured, isError };
}

function errorResult(message, extra = {}) {
  const safe = redact(message);
  return {
    content: [{ type: "text", text: safe }],
    structuredContent: JSON.parse(redact(JSON.stringify({ error: { message: safe, ...extra } }))),
    isError: true,
  };
}

function apiErrorResult(response, newToken) {
  const { status, data, text } = response;
  const label = `HTTP ${status}${STATUS_TEXT[status] ? ` ${STATUS_TEXT[status]}` : ""}`;
  const reason = typeof data?.reason === "string" ? data.reason : text.slice(0, 500) || "No reason given.";
  if (status === 409 && data && typeof data.version === "number") {
    return errorResult(
      `${label}: the row changed since you read it; it is now version ${data.version}. Re-read it, then try again with ifMatch ${data.version}. Current row: ${JSON.stringify(data)}`,
      { status, current: data },
    );
  }
  if (status === 401) {
    return errorResult(`${label}: the API refused the bridge's token (unknown, expired or revoked). ${newToken} ${reason}`, { status });
  }
  return errorResult(`${label}: ${reason}`, { status });
}

/**
 * A bridge's tools over an API client. `call` always resolves with an MCP tool result. `newToken` says how to
 * store a new token, and `bridge` names the bridge in an unexpected error.
 */
export function createToolRunner({ tools, api, newToken, bridge, log = () => {} }) {
  // Tools see only 2xx answers; anything else becomes an ApiFailure, reported below.
  const client = {
    async request(method, path, options) {
      const response = await api.request(method, path, options);
      if (response.status < 200 || response.status >= 300) throw new ApiFailure(response);
      return response;
    },
  };
  const byName = new Map(tools.map((tool) => [tool.name, tool]));

  return {
    definitions: tools.map(({ name, title, description, inputSchema, annotations }) => ({
      name,
      title,
      description,
      inputSchema,
      annotations,
    })),
    has: (name) => byName.has(name),
    async call(name, args = {}) {
      const tool = byName.get(name);
      const problem = validateArguments(tool.inputSchema, args);
      if (problem) {
        log(`${name} refused: ${problem}`);
        return errorResult(problem);
      }
      try {
        const outcome = await tool.run(client, args);
        log(`${name} -> ok`);
        return textResult(outcome);
      } catch (error) {
        if (error instanceof ApiFailure) {
          log(`${name} -> HTTP ${error.response.status}`);
          return apiErrorResult(error.response, newToken);
        }
        if (error instanceof BridgeError) {
          log(`${name} failed: ${error.message}`);
          return errorResult(error.message);
        }
        log(`${name} failed unexpectedly: ${error?.message ?? error}`);
        return errorResult(`The ${bridge} hit an unexpected error; see its log.`);
      }
    },
  };
}
