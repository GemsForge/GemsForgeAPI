#!/usr/bin/env node
// Workspace MCP bridge (#868): a stdio MCP server that lets Claude Code, Codex and the Claude
// desktop app find, read and add Gem Life pages. It reads a gfc_ client token from macOS
// Keychain (service gemlife) and calls http://127.0.0.1:8180 only.
// Setup: Tools/workspace-mcp/README.md.
import { API_ORIGIN } from "../notebook-mcp/lib/api.mjs";
import { serveStdio } from "../notebook-mcp/lib/protocol.mjs";
import { stderrLogger } from "../notebook-mcp/lib/redact.mjs";
import { ACCOUNT, createBridge, SERVER_NAME, SERVER_VERSION } from "./lib/bridge.mjs";

const log = stderrLogger(process.stderr, SERVER_NAME);

log(`${SERVER_NAME} ${SERVER_VERSION} on stdio; API ${API_ORIGIN}; Keychain account "${ACCOUNT}"`);
await serveStdio(createBridge({ log }), { log });
