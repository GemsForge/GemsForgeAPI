import { ACTIONS, SERVICE } from "./actions.mjs";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs the two approved actions. Every effect on the Mac is passed in, so tests start nothing. */
export function createRunner({ probe, job, confirm, runLog, ready = () => undefined, wait = sleep, startSeconds = 45, stopSeconds = 15 }) {
  let busy = false;

  async function state() {
    const [port, { running }] = await Promise.all([probe(), job.state()]);
    if (running === undefined) return "unknown";
    if (port === "healthy") return running ? "running" : "running_elsewhere";
    if (running) return "starting";
    return port === "busy" ? "port_busy" : "stopped";
  }

  const TEXT = {
    running: `${SERVICE.title} is running.`,
    running_elsewhere: `${SERVICE.title} is already running. Something else started it, so it can't be stopped from here.`,
    starting: `${SERVICE.title} is still starting.`,
    port_busy: `Another program is using port ${SERVICE.port}.`,
    stopped: `${SERVICE.title} is off.`,
    unknown: "The Mac didn't say whether the API is running.",
  };

  function finish(name, result, current, message) {
    // The action already happened (or didn't): a log problem must not hide that.
    try { runLog.add(name, result); } catch { message = `${message} The run log couldn't be written.`; }
    return { ok: ["running", "stopped", "already_running", "already_stopped"].includes(result), result, state: current, message };
  }

  /** Why nothing should run now, or undefined to go ahead. */
  function refusal(kind, current) {
    const problem = ready(kind);
    if (problem) return ["failed", `${problem} Nothing was run.`];
    if (current === "unknown") return ["failed", `${TEXT.unknown} Nothing was run.`];
    if (kind === "start") {
      if (["running", "running_elsewhere", "starting"].includes(current)) return ["already_running", `${TEXT[current]} Nothing was started.`];
      if (current === "port_busy") return ["failed", `${TEXT.port_busy} Nothing was started.`];
      return undefined;
    }
    if (current === "stopped") return ["already_stopped", TEXT.stopped];
    if (current === "running_elsewhere" || current === "port_busy") return ["failed", `${TEXT[current]} Nothing was stopped.`];
    return undefined;
  }

  async function start(name) {
    if (!(await job.start())) return finish(name, "failed", await state(), "macOS couldn't start it. Nothing is running.");
    for (let second = 0; second < startSeconds; second += 1) {
      await wait(1000);
      const current = await state();
      if (current === "running") return finish(name, "running", current, TEXT.running);
      if (current === "running_elsewhere") return finish(name, "already_running", current, TEXT.running_elsewhere);
      if (current !== "starting" && current !== "unknown") {
        return finish(name, "failed", current, `${SERVICE.title} stopped before it answered. See ~/Library/Logs/gemsforge-api.log.`);
      }
    }
    return finish(name, "starting", "starting", `${TEXT.starting} It hasn't answered after ${startSeconds} seconds.`);
  }

  async function stop(name) {
    if (!(await job.stop())) return finish(name, "failed", await state(), "macOS couldn't stop it.");
    for (let second = 0; second < stopSeconds; second += 1) {
      await wait(1000);
      if ((await job.state()).running === false) return finish(name, "stopped", await state(), `${SERVICE.title} stopped.`);
    }
    return finish(name, "failed", await state(), `${SERVICE.title} didn't stop within ${stopSeconds} seconds.`);
  }

  return {
    state,
    async run(name) {
      if (!Object.hasOwn(ACTIONS, name)) throw new Error("That action isn't on the approved list.");
      if (busy) return { ok: false, result: "busy", state: await state(), message: "Another action is waiting or running. Nothing new was started." };
      busy = true;
      try {
        const action = ACTIONS[name];
        let current = await state();
        let refused = refusal(action.kind, current);
        if (refused) return finish(name, refused[0], current, refused[1]);
        if (!(await confirm(action))) return finish(name, "cancelled", current, "Cancelled. Nothing was run.");
        // Things can change while the question is on screen.
        current = await state();
        refused = refusal(action.kind, current);
        if (refused) return finish(name, refused[0], current, refused[1]);
        // Recorded first, so a run is on file even if Claude closes before it finishes.
        try { runLog.add(name, "confirmed"); } catch {
          return { ok: false, result: "failed", state: current, message: "The run log couldn't be written. Nothing was run." };
        }
        return await (action.kind === "start" ? start(name) : stop(name));
      } finally {
        busy = false;
      }
    },
  };
}
