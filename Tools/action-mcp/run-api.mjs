#!/usr/bin/env node
// What launchd runs (#834). It starts the API only if nothing answers on its port, and
// passes a stop on to it. `--login`, set only in the login copy of the job, records the start.
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { resolveService } from "./lib/actions.mjs";
import { probe } from "./lib/health.mjs";
import { actionLogPath, createRunLog } from "./lib/runlog.mjs";
import { startService } from "./lib/service.mjs";

const home = homedir();
const log = (text) => console.log(`${new Date().toISOString()} ${text}`);
const onStarted = () => {
  if (!process.argv.includes("--login")) return;
  try { createRunLog(actionLogPath(home)).add("start-gemsforge-api", "started_at_login"); } catch { log("Couldn't write the run log."); }
};
process.exit(await startService({ probe, spawn, service: resolveService(home), signals: process, env: process.env, log, onStarted }));
