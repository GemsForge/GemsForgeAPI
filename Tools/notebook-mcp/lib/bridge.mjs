import { createApiClient, httpTransport } from "./api.mjs";
import { DEFAULT_ACCOUNT, readKeychainToken } from "./keychain.mjs";
import { createMcpServer } from "./protocol.mjs";
import { createTools } from "./tools.mjs";

export const SERVER_NAME = "gemsforge-notebooks";
export const SERVER_VERSION = "1.0.0";

const INSTRUCTIONS = [
  "Project notebooks from the owner's GemsForge API on this Mac.",
  "A slot is one row per part of a project: change it in place with put_slot and reuse its key; never create a second slot for the same part.",
  "Slot status: Decided, Blocked, Open or Proposed (Open is waiting on the owner; Blocked is decided but waits on something else). Lists: tools and suggestions use Done or Proposed, audit uses Good, Weak or Empty.",
  "Read a row first and pass its version as ifMatch when you change it. The server sets the date.",
].join(" ");

/**
 * Wires the MCP server to the notebook API. Tests pass their own `transport` and
 * `readToken`; the real bridge reads Keychain and calls 127.0.0.1:8180.
 */
export function createBridge({
  account = DEFAULT_ACCOUNT,
  readToken = () => readKeychainToken({ account }),
  transport = httpTransport,
  log = () => {},
} = {}) {
  const api = createApiClient({ readToken, transport });
  const tools = createTools({ api, log });
  return createMcpServer({ name: SERVER_NAME, version: SERVER_VERSION, instructions: INSTRUCTIONS, tools, log });
}
