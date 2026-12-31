#!/usr/bin/env node
// Copies the bridge out of the checkout, so a merge never changes what can run (#834).
// Shows what it would do; --apply does it. --login also starts the API at login, --no-login
// turns that off. It never starts or stops the API and never edits Claude's settings.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SERVICE, startCommand } from "./lib/actions.mjs";
import { apiLogPath } from "./lib/runlog.mjs";

const escapeXml = (text) => text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

export function plistText({ node, installed, home, login = false }) {
  const text = (value) => `<string>${escapeXml(value)}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${text(SERVICE.label)}
  <key>ProgramArguments</key>
  <array>
    ${text(node)}
    ${text(join(installed, "run-api.mjs"))}${login ? `\n    ${text("--login")}` : ""}
  </array>
  <key>EnvironmentVariables</key><dict><key>PATH</key>${text("/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin")}</dict>
  <key>RunAtLoad</key><true/>
  <key>ExitTimeOut</key><integer>20</integer>
  <key>StandardOutPath</key>${text(apiLogPath(home))}
  <key>StandardErrorPath</key>${text(apiLogPath(home))}
</dict>
</plist>
`;
}

export function installPlan({ args, home, node }) {
  const unknown = args.filter((arg) => !["--apply", "--login", "--no-login"].includes(arg));
  if (unknown.length || (args.includes("--login") && args.includes("--no-login"))) {
    throw new Error("Usage: node Tools/action-mcp/install.mjs [--login | --no-login] [--apply]");
  }
  const installed = join(home, "Library/Application Support/GemsForge/action-mcp");
  const loginPlist = join(home, "Library/LaunchAgents", `${SERVICE.label}.plist`);
  // Without a choice, an install keeps the current one but still refreshes the login copy.
  const login = args.includes("--login") || (!args.includes("--no-login") && existsSync(loginPlist)) ? "on" : "off";
  return {
    apply: args.includes("--apply"),
    installed,
    login,
    loginPlist,
    plist: plistText({ node, installed, home }),
    loginText: plistText({ node, installed, home, login: true }),
  };
}

export function applyPlan(plan, source, revision) {
  mkdirSync(plan.installed, { recursive: true });
  rmSync(join(plan.installed, "lib"), { recursive: true, force: true });
  for (const name of ["server.mjs", "run-api.mjs", "package.json", "lib"]) cpSync(join(source, name), join(plan.installed, name), { recursive: true });
  writeFileSync(join(plan.installed, `${SERVICE.label}.plist`), plan.plist);
  writeFileSync(join(plan.installed, "INSTALLED_FROM"), `${revision}\n`);
  if (plan.login === "on") {
    mkdirSync(dirname(plan.loginPlist), { recursive: true });
    writeFileSync(plan.loginPlist, plan.loginText);
  }
  if (plan.login === "off") rmSync(plan.loginPlist, { force: true });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const source = dirname(fileURLToPath(import.meta.url));
  let plan;
  try {
    const homebrew = "/opt/homebrew/bin/node";
    plan = installPlan({ args: process.argv.slice(2), home: homedir(), node: existsSync(homebrew) ? homebrew : process.execPath });
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
  console.log(`Install to:     ${plan.installed}\nStart at login: ${plan.login}\nCommand that Start will run, after you confirm it:\n  ${startCommand()}`);
  if (plan.login === "on") console.log("At login it runs without asking, and only if port 8180 is free.");
  const dirty = execFileSync("git", ["-C", source, "status", "--porcelain", "--", "."], { encoding: "utf8" }).trim();
  if (dirty) {
    console.error("This folder has uncommitted changes, so it can't be installed.");
    process.exit(1);
  }
  if (plan.apply) {
    const revision = execFileSync("git", ["-C", source, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
    applyPlan(plan, source, revision);
    console.log("Installed. Quit and reopen Claude to load it.");
  } else console.log("Preview only. Add --apply to install.");
}
