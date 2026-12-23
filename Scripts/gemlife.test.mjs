// Checks Scripts/gemlife (#579) with a stub API binary in a temporary folder. It never runs a real
// backup and never installs a launchd job.
//
// Run: node --test Scripts/gemlife.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const script = join(dirname(fileURLToPath(import.meta.url)), "gemlife");
const roots = [];
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

/** A repository folder with the script, a `.env` and a stub API binary that prints what it was given. */
function repository(env = "", name = "repo") {
  const root = join(realpathSync(mkdtempSync(join(tmpdir(), "gemlife-"))), name);
  roots.push(dirname(root));
  mkdirSync(join(root, "Scripts"), { recursive: true });
  mkdirSync(join(root, ".build/release"), { recursive: true });
  copyFileSync(script, join(root, "Scripts/gemlife"));
  writeFileSync(join(root, ".env"), env);
  writeFileSync(
    join(root, ".build/release/GemsForgeAPI"),
    '#!/bin/bash\necho "args=$* env=$GEMLIFE_ENVIRONMENT db=$DATABASE_PATH_PROD keep=$LIVE_DATABASE_BACKUP_KEEP password=$LOCAL_AUTH_PASSWORD cwd=$PWD"\nexit ${STUB_EXIT:-0}\n',
    { mode: 0o755 },
  );
  return root;
}

function run(root, args, env = {}) {
  return spawnSync("/bin/bash", [join(root, "Scripts/gemlife"), ...args], {
    cwd: tmpdir(),
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: join(root, "home"), ...env },
  });
}

test("backup reads only the database settings from .env and runs in the repository", () => {
  const root = repository(
    'GEMLIFE_ENVIRONMENT=dev\nexport DATABASE_PATH_PROD="/data/with space.sqlite"\nLOCAL_AUTH_PASSWORD=synthetic\nLIVE_DATABASE_BACKUP_KEEP=5',
  );
  const result = run(root, ["backup"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), `args=backup env=dev db=/data/with space.sqlite keep=5 password= cwd=${root}`);
});

test("--environment and explicit exports win over .env, and the exit code is passed on", () => {
  const root = repository("GEMLIFE_ENVIRONMENT=dev\nLIVE_DATABASE_BACKUP_KEEP=5\n");
  const result = run(root, ["backup", "--environment", "prod"], { LIVE_DATABASE_BACKUP_KEEP: "9", STUB_EXIT: "1" });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /env=prod .*keep=9/);
});

test("the command works through a link on the PATH", () => {
  const root = repository();
  const link = join(dirname(root), "linked-gemlife");
  symlinkSync(join(root, "Scripts/gemlife"), link);
  const result = spawnSync("/bin/bash", [link, "backup"], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: root } });
  assert.match(result.stdout, new RegExp(`cwd=${root}\n`));
});

test("nightly-job prints a valid job, installs nothing and holds no path to the database", () => {
  const root = repository("DATABASE_PATH_PROD=/data/live.sqlite\n", "repo & <co>");
  const result = run(root, ["nightly-job", "--environment", "prod", "--time", "02:09"]);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /live\.sqlite/);
  assert.equal(existsSync(join(root, "home")), false);
  if (process.platform !== "darwin") return;
  const json = spawnSync("plutil", ["-convert", "json", "-o", "-", "-"], { input: result.stdout, encoding: "utf8" });
  const job = JSON.parse(json.stdout);
  assert.equal(job.Label, "com.gemsforge.gemlife.backup.prod");
  assert.deepEqual(job.ProgramArguments, ["/bin/bash", join(root, "Scripts/gemlife"), "backup", "--environment", "prod"]);
  assert.deepEqual(job.StartCalendarInterval, { Hour: 2, Minute: 9 });
});

test("unsafe or unclear requests are refused", () => {
  const root = repository();
  for (const args of [[], ["restore"], ["backup", "--force"], ["backup", "--environment"], ["backup", "--environment", "live"],
    ["nightly-job"], ["nightly-job", "--environment", "prod", "--time", "25:00"]]) {
    const result = run(root, args);
    assert.notEqual(result.status, 0, args.join(" "));
    assert.equal(result.stdout, "", args.join(" "));
  }
  // The temporary folder has no .git directory, like a worktree.
  const install = run(root, ["nightly-job", "--environment", "prod", "--install"]);
  assert.equal(install.status, 1);
  assert.match(install.stderr, /main checkout/);
  assert.equal(existsSync(join(root, "home")), false);
});
