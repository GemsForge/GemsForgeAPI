#!/usr/bin/env node
// Notebook MCP bridge (#660): a stdio MCP server for Claude Code, Codex and the Claude
// desktop app. It reads a gfc_ client token from macOS Keychain (service
// gemsforge-notebooks) and calls the notebook routes on http://127.0.0.1:8180 only.
// Setup: Tools/notebook-mcp/README.md.
import { createBridge, SERVER_NAME, SERVER_VERSION } from "./lib/bridge.mjs";
import { keychainAccount } from "./lib/keychain.mjs";
import { serveStdio } from "./lib/protocol.mjs";
import { stderrLogger } from "./lib/redact.mjs";
import { API_ORIGIN } from "./lib/api.mjs";

const log = stderrLogger();

let account;
try {
  account = keychainAccount();
} catch (error) {
  log(error.message);
  process.exit(2);
}

log(`${SERVER_NAME} ${SERVER_VERSION} on stdio; API ${API_ORIGIN}; Keychain account "${account}"`);
await serveStdio(createBridge({ account, log }), { log });
