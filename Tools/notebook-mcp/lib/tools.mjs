import { BridgeError } from "./errors.mjs";
import { redact } from "./redact.mjs";
import { validateArguments } from "./schema.mjs";

// Same rule as the API's NotebookRules.isValidKey: 1 to 80 lowercase letters, digits or
// hyphens, starting with a letter or digit. Checked before any path is built.
export const KEY_PATTERN = "^[a-z0-9][a-z0-9-]{0,79}$";
export const LIST_KINDS = ["tools", "suggestions", "audit", "inventory", "refresh"];
export const SLOT_STATUSES = ["Decided", "Blocked", "Open", "Proposed"];
export const ROW_STATUSES = ["Done", "Proposed", "Good", "Weak", "Empty"];
const MAX_TEXT = 10_000;

const key = (description) => ({ type: "string", pattern: KEY_PATTERN, description });
const text = (description) => ({ type: "string", maxLength: MAX_TEXT, description });
const project = key("Notebook key, such as ai-workspace-suite (list_notebooks gives them).");
const kind = {
  type: "string",
  enum: LIST_KINDS,
  description: "Which list: tools, suggestions, audit, inventory or refresh.",
};
const ifMatch = {
  type: "integer",
  minimum: 0,
  description: "The row's version from your last read. The write is refused (409) if someone changed the row since. 0 means: only if the row doesn't exist yet.",
};
const order = { type: "integer", description: "Position in the list (lower comes first)." };

const READ_ONLY = { readOnlyHint: true, openWorldHint: false };
// destructiveHint: a put overwrites values (choice, fields) and can clear slot or status.
const WRITES = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

const segment = (value) => encodeURIComponent(value);

const TOOLS = [
  {
    name: "list_notebooks",
    title: "List notebooks",
    description: "List every project notebook in the owner's GemsForge hub, with slot counts (blocked, open, proposed, decided).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
    async run(api) {
      const response = await api.request("GET", "/notebooks");
      return { notebooks: response.data };
    },
  },
  {
    name: "list_slots",
    title: "List slots",
    description: "List a notebook's slots in order. A slot is one part of the project that needs a choice: Open means it's waiting on the owner, Proposed waits for the owner's yes, Blocked is decided but waits on something else, Decided is settled. Filter with status, for example Open for \"waiting on you\".",
    inputSchema: {
      type: "object",
      properties: {
        project,
        status: { type: "string", enum: SLOT_STATUSES, description: "Only slots with this status." },
      },
      required: ["project"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    async run(api, { project: notebook, status }) {
      const response = await api.request("GET", `/notebooks/${segment(notebook)}/slots`, { query: { status } });
      return { project: notebook, ...(status ? { status } : {}), slots: response.data };
    },
  },
  {
    name: "get_slot",
    title: "Get a slot",
    description: "Read one slot of a notebook, including its version (pass it as ifMatch when you change the slot).",
    inputSchema: {
      type: "object",
      properties: { project, key: key("Slot key, such as work-computer.") },
      required: ["project", "key"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    async run(api, { project: notebook, key: slot }) {
      const response = await api.request("GET", `/notebooks/${segment(notebook)}/slots/${segment(slot)}`);
      return { slot: response.data };
    },
  },
  {
    name: "put_slot",
    title: "Update a slot",
    description: "Update one slot in place, or create it when the key is new (a new slot needs slot, branch, choice and status). Send only the values to change. The server sets the date and adds 1 to the version. Pass ifMatch with the version you read so you don't overwrite someone else's change. Never make a second slot for the same part of the project: reuse its key.",
    inputSchema: {
      type: "object",
      properties: {
        project,
        key: key("Slot key, such as work-computer."),
        slot: text("Display name, such as Work computer."),
        branch: text("The group the slot belongs to, such as Setup."),
        choice: text("The current choice for this part of the project."),
        status: { type: "string", enum: SLOT_STATUSES, description: "Decided, Blocked, Open or Proposed." },
        why: text("Why this choice; for a decision, who decided and when."),
        order,
        ifMatch,
      },
      required: ["project", "key"],
      additionalProperties: false,
    },
    annotations: WRITES,
    async run(api, args) {
      const body = pick(args, ["slot", "branch", "choice", "status", "why", "order"]);
      if (!Object.keys(body).length) {
        throw new BridgeError("Send at least one value to change: slot, branch, choice, status, why or order.");
      }
      const response = await api.request("PUT", `/notebooks/${segment(args.project)}/slots/${segment(args.key)}`, {
        body,
        ifMatch: args.ifMatch,
      });
      return { created: response.status === 201, slot: response.data };
    },
  },
  {
    name: "list_rows",
    title: "List rows of a notebook list",
    description: "List one of a notebook's lists in order: tools, suggestions, audit, inventory or refresh. Filter by status or by the slot a row belongs to.",
    inputSchema: {
      type: "object",
      properties: {
        project,
        kind,
        status: { type: "string", enum: ROW_STATUSES, description: "Only rows with this status. tools, suggestions: Done or Proposed; audit: Good, Weak or Empty." },
        slot: text("Only rows that belong to this slot."),
      },
      required: ["project", "kind"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    async run(api, { project: notebook, kind: list, status, slot }) {
      const response = await api.request("GET", `/notebooks/${segment(notebook)}/${segment(list)}`, { query: { status, slot } });
      return { project: notebook, kind: list, rows: response.data };
    },
  },
  {
    name: "get_row",
    title: "Get a list row",
    description: "Read one row of a notebook list, including its version (pass it as ifMatch when you change the row).",
    inputSchema: {
      type: "object",
      properties: { project, kind, key: key("Row key, such as workspace-sync.") },
      required: ["project", "kind", "key"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    async run(api, { project: notebook, kind: list, key: row }) {
      const response = await api.request("GET", `/notebooks/${segment(notebook)}/${segment(list)}/${segment(row)}`);
      return { row: response.data };
    },
  },
  {
    name: "put_row",
    title: "Update a list row",
    description: "Update one list row in place, or create it when the key is new (a new row needs name). Send only the values to change; fields replaces the row's whole fields object. Send slot \"\" or status \"\" to clear one. Status words: tools and suggestions Done or Proposed; audit Good, Weak or Empty; inventory and refresh have none. The server sets the date; pass ifMatch with the version you read.",
    inputSchema: {
      type: "object",
      properties: {
        project,
        kind,
        key: key("Row key, such as workspace-sync."),
        name: text("Display name of the row."),
        slot: text("The slot this row belongs to; \"\" clears it."),
        status: { type: "string", enum: [...ROW_STATUSES, ""], description: "The row's status; \"\" clears it." },
        order,
        fields: { type: "object", description: "The list's own values, such as {\"kind\":\"Script\"}. Replaces the whole object." },
        ifMatch,
      },
      required: ["project", "kind", "key"],
      additionalProperties: false,
    },
    annotations: WRITES,
    async run(api, args) {
      const body = pick(args, ["name", "slot", "status", "order", "fields"]);
      if (!Object.keys(body).length) {
        throw new BridgeError("Send at least one value to change: name, slot, status, order or fields.");
      }
      const response = await api.request("PUT", `/notebooks/${segment(args.project)}/${segment(args.kind)}/${segment(args.key)}`, {
        body,
        ifMatch: args.ifMatch,
      });
      return { created: response.status === 201, row: response.data };
    },
  },
];

class ApiFailure extends Error {
  constructor(response) {
    super(`HTTP ${response.status}`);
    this.response = response;
  }
}

function pick(source, names) {
  return Object.fromEntries(names.filter((name) => source[name] !== undefined).map((name) => [name, source[name]]));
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

function apiErrorResult(response) {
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
    return errorResult(`${label}: the API refused the bridge's token (unknown, expired or revoked). Store a new notebook client token in Keychain (Tools/notebook-mcp/README.md). ${reason}`, { status });
  }
  return errorResult(`${label}: ${reason}`, { status });
}

/** The bridge's tools over an API client. `call` always resolves with an MCP tool result. */
export function createTools({ api, log = () => {} }) {
  // Tools see only 2xx answers; anything else becomes an ApiFailure, reported below.
  const client = {
    async request(method, path, options) {
      const response = await api.request(method, path, options);
      if (response.status < 200 || response.status >= 300) throw new ApiFailure(response);
      return response;
    },
  };
  const byName = new Map(TOOLS.map((tool) => [tool.name, tool]));

  return {
    definitions: TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({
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
          return apiErrorResult(error.response);
        }
        if (error instanceof BridgeError) {
          log(`${name} failed: ${error.message}`);
          return errorResult(error.message);
        }
        log(`${name} failed unexpectedly: ${error?.message ?? error}`);
        return errorResult("The notebook bridge hit an unexpected error; see its log.");
      }
    },
  };
}
