import { join } from "node:path";

// The approved list. An action is a fixed program with fixed arguments: callers choose a
// name and nothing else, and no shell reads any of this. Adding or changing one needs a
// story, a review and the owner's approval of the exact command (README, "Add an action").
export const SERVICE = Object.freeze({
  label: "com.gemsforge.api",
  title: "GemsForge API",
  hostname: "127.0.0.1",
  port: 8180,
  cwd: "GemsForgeAPI",
  program: ".build/release/GemsForgeAPI",
  args: Object.freeze(["serve", "--hostname", "127.0.0.1", "--port", "8180"]),
  env: Object.freeze({ GEMLIFE_ENVIRONMENT: "prod" }),
  // Paths under the home folder, so no user name is written here.
  homeEnv: Object.freeze({
    DATABASE_PATH_PROD: "DBeaver/GemLife_DB_prod.sqlite",
    LIVE_DATABASE_BACKUP_DIRECTORY_PROD: "DBeaver/database-backups/prod",
    // The built screens. Without this the API answers but `/app/` is a 503.
    GEM_LIFE_ASSETS_DIRECTORY: "GemsForgeAPI/.build/release/GemsForgeAPI_GemLifeHost.bundle/Contents/Resources/Console",
  }),
});

/** The command as the owner would type it, built from what actually runs so the two can't differ. */
export function startCommand(service = SERVICE) {
  const env = [
    ...Object.entries(service.env).map(([key, value]) => `${key}=${value}`),
    ...Object.entries(service.homeEnv).map(([key, path]) => `${key}="$HOME/${path}"`),
  ];
  return [`cd ~/${service.cwd} &&`, ...env, service.program, ...service.args].join(" ");
}

export function stopCommand(service = SERVICE) {
  return `launchctl kill SIGTERM gui/$(id -u)/${service.label}`;
}

/** What the runner starts: a program, its arguments, folder and environment. */
export function resolveService(home, service = SERVICE) {
  const cwd = join(home, service.cwd);
  const homeEnv = Object.fromEntries(Object.entries(service.homeEnv).map(([key, path]) => [key, join(home, path)]));
  return { cwd, program: join(cwd, service.program), args: [...service.args], env: { ...service.env, ...homeEnv } };
}

export const ACTIONS = Object.freeze({
  "start-gemsforge-api": Object.freeze({
    kind: "start",
    title: "Start GemsForge API",
    command: startCommand(),
    note: "This opens the production database.",
  }),
  "stop-gemsforge-api": Object.freeze({
    kind: "stop",
    title: "Stop GemsForge API",
    command: stopCommand(),
    note: "This stops only the copy that this utility started.",
  }),
});

export const ACTION_NAMES = Object.freeze(Object.keys(ACTIONS));
