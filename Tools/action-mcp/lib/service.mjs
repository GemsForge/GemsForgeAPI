/** Starts the API once if its port is free, passes a stop on to it, and resolves with an exit code. */
export async function startService({ probe, spawn, service, signals, env, log, onStarted = () => {} }) {
  if ((await probe()) !== "free") {
    log("Port already in use; nothing started.");
    return 0;
  }
  const { program, args, cwd, env: fixed } = service;
  const child = spawn(program, args, { cwd, env: { ...env, ...fixed }, stdio: "inherit" });
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) signals.on(signal, () => child.kill("SIGTERM"));
  return new Promise((resolve) => {
    child.on("spawn", onStarted);
    child.on("error", (error) => { log(`Couldn't start the API: ${error.code}`); resolve(1); });
    child.on("exit", (code) => resolve(code ?? 0));
  });
}
