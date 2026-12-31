#!/usr/bin/env node
// What launchd runs (#834). It starts the API only if nothing answers on its port, and
// passes a stop on to it. It takes no arguments.
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { resolveService } from "./lib/actions.mjs";
import { probe } from "./lib/health.mjs";

if ((await probe()) !== "free") {
  console.log(`${new Date().toISOString()} Port already in use; nothing started.`);
  process.exit(0);
}
const { program, args, cwd, env } = resolveService(homedir());
const child = spawn(program, args, { cwd, env: { ...process.env, ...env }, stdio: "inherit" });
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => child.kill("SIGTERM"));
child.on("error", (error) => {
  console.error(`Couldn't start the API: ${error.code}`);
  process.exit(1);
});
child.on("exit", (code) => process.exit(code ?? 0));
