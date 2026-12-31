#!/usr/bin/env node
// Action bridge (#834): a stdio MCP server that runs only the actions in lib/actions.mjs,
// each after the owner clicks Run on this Mac. Setup: README.md.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { resolveService } from "./lib/actions.mjs";
import { createBridge, serveStdio } from "./lib/bridge.mjs";
import { probe } from "./lib/health.mjs";
import { confirmOnMac, createJob } from "./lib/mac.mjs";
import { actionLogPath, createRunLog } from "./lib/runlog.mjs";
import { createRunner } from "./lib/runner.mjs";
import { changedSince, fingerprint } from "./lib/version.mjs";

const home = homedir();
const folder = fileURLToPath(new URL(".", import.meta.url));
const started = fingerprint(folder);
const plist = fileURLToPath(new URL("./com.gemsforge.api.plist", import.meta.url));
const runLog = createRunLog(actionLogPath(home));
const log = (text) => process.stderr.write(`[gemsforge-actions] ${text}\n`);

const ready = (kind) => {
  const changed = changedSince(folder, started);
  if (changed) return changed;
  if (kind !== "start") return undefined;
  if (!existsSync(plist)) return "The utility isn't installed here (README, Install).";
  if (!existsSync(resolveService(home).program)) return "The API hasn't been built (no release build in ~/GemsForgeAPI).";
  return undefined;
};

const runner = createRunner({ probe, job: createJob({ plist }), confirm: confirmOnMac, runLog, ready });
serveStdio(createBridge({ runner, runLog, log }));
log("ready on stdio");
