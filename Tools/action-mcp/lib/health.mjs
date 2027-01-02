import http from "node:http";
import net from "node:net";
import { SERVICE } from "./actions.mjs";

/** "healthy" when the API answers /health, "busy" when something else holds the port, else "free". */
export async function probe({ hostname = SERVICE.hostname, port = SERVICE.port, timeout = 2000 } = {}) {
  const status = await new Promise((resolve) => {
    const request = http.get({ hostname, port, path: "/health", timeout, agent: false }, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on("timeout", () => request.destroy());
    request.on("error", () => resolve(undefined));
  });
  if (status === 200) return "healthy";
  if (status !== undefined) return "busy";
  const open = await new Promise((resolve) => {
    const socket = net.connect({ host: hostname, port });
    socket.setTimeout(timeout, () => { socket.destroy(); resolve(true); });
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", () => resolve(false));
  });
  return open ? "busy" : "free";
}
