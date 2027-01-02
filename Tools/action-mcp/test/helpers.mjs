import { createBridge } from "../lib/bridge.mjs";
import { createRunner } from "../lib/runner.mjs";

/** A bridge wired to a pretend Mac. Nothing here starts a program, shows a dialog or opens a database. */
export function fakeMac({ port = "free", running = false, answer = true, ready = () => undefined, onStart, onStop, onConfirm, onLog, startSeconds } = {}) {
  const mac = { port, running, asked: [], starts: 0, stops: 0, log: [] };
  const runLog = {
    add: (action, result) => { onLog?.(mac, result); mac.log.push({ action, result }); },
    recent: () => [...mac.log].reverse(),
  };
  const job = {
    state: async () => ({ loaded: mac.running, running: mac.running }),
    start: async () => { mac.starts += 1; return onStart ? onStart(mac) : ((mac.running = true), (mac.port = "healthy"), true); },
    stop: async () => { mac.stops += 1; return onStop ? onStop(mac) : ((mac.running = false), (mac.port = "free"), true); },
  };
  const confirm = async (action) => { mac.asked.push(action); if (onConfirm) await onConfirm(mac); return answer; };
  const runner = createRunner({ probe: async () => mac.port, job, confirm, runLog, ready, wait: async () => {}, startSeconds });
  const bridge = createBridge({ runner, runLog });
  const call = async (name, args) => (await bridge.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
  return { mac, runner, bridge, call };
}
