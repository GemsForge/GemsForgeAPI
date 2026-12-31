import { execFile } from "node:child_process";
import { SERVICE } from "./actions.mjs";

const run = (program, args, timeout) => new Promise((resolve) => {
  execFile(program, args, { timeout }, (error, stdout) => resolve({ ok: !error, stdout: String(stdout ?? "") }));
});

// The text arrives as an argument, never as AppleScript source.
const DIALOG = [
  "on run argv",
  "tell current application to activate",
  'set answer to display dialog (item 1 of argv) with title "GemsForge actions" buttons {"Cancel", "Run"} default button "Cancel" cancel button "Cancel" with icon caution giving up after 60',
  'if gave up of answer then return "Cancel"',
  "return button returned of answer",
  "end run",
];

/** Shows the exact command. Anything but a click on Run (Cancel, time-out, no screen) is a no. */
export async function confirmOnMac({ title, command, note }, exec = run) {
  const text = `${title}?\n\n${command}\n\n${note}`;
  const { ok, stdout } = await exec("/usr/bin/osascript", [...DIALOG.flatMap((line) => ["-e", line]), text], 75_000);
  return ok && stdout.trim() === "Run";
}

/** The launchd job that runs the API, so it doesn't depend on Claude staying open. */
export function createJob({ plist, uid = process.getuid(), label = SERVICE.label, exec = run, wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const target = `gui/${uid}/${label}`;
  const launchctl = (...args) => exec("/bin/launchctl", args, 10_000);
  return {
    async state() {
      const { ok, stdout } = await launchctl("list", label);
      return { loaded: ok, running: ok && /"PID"\s*=\s*\d+/.test(stdout) };
    },
    async start() {
      // Load it again so the job always matches the installed file. Callers check it isn't running.
      if ((await this.state()).loaded) await launchctl("bootout", target);
      for (let attempt = 0; attempt < 5; attempt += 1) {
        if ((await launchctl("bootstrap", `gui/${uid}`, plist)).ok) return true;
        await wait(500);
      }
      return false;
    },
    async stop() {
      return (await launchctl("kill", "SIGTERM", target)).ok;
    },
  };
}
