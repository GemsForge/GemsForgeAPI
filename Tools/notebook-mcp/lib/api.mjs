import http from "node:http";
import { BridgeError } from "./errors.mjs";
import { rememberToken } from "./redact.mjs";

// Fixed on purpose (#660): the bridge talks only to the API on this Mac. There is no
// setting that points it at another host or port.
export const API_HOST = "127.0.0.1";
export const API_PORT = 8180;
export const API_ORIGIN = `http://${API_HOST}:${API_PORT}`;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

/**
 * Builds the transport: one request per call with `node:http`, so no proxy setting is
 * read, no redirect is followed and no connection is pooled. Only tests build one for
 * another port; the bridge uses `httpTransport`, fixed to 127.0.0.1:8180.
 */
export function createHttpTransport({ host = API_HOST, port = API_PORT, timeoutMs = TIMEOUT_MS } = {}) {
  const origin = `http://${host}:${port}`;
  return ({ method, path, headers, body }) => new Promise((resolve, reject) => {
    const tooSlow = () => new BridgeError(`The API at ${origin} didn't answer within ${timeoutMs / 1000} seconds.`);
    // `timeout` below only catches an idle socket; this deadline also ends an answer that
    // keeps trickling in.
    const deadline = setTimeout(() => request.destroy(tooSlow()), timeoutMs);
    const settle = (fn) => (value) => {
      clearTimeout(deadline);
      fn(value);
    };
    resolve = settle(resolve);
    reject = settle(reject);
    const request = http.request({ host, port, method, path, headers, agent: false, timeout: timeoutMs }, (response) => {
      const chunks = [];
      let size = 0;
      response.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_RESPONSE_BYTES) {
          request.destroy(new BridgeError("The API's answer was larger than 5 MB."));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => resolve({ status: response.statusCode, text: Buffer.concat(chunks).toString("utf8") }));
      response.on("error", reject);
    });
    request.on("timeout", () => request.destroy(tooSlow()));
    request.on("error", reject);
    if (body !== undefined) request.write(body);
    request.end();
  });
}

export const httpTransport = createHttpTransport();

function unreachable(error) {
  if (error instanceof BridgeError) return error;
  return new BridgeError(
    `GemsForge API isn't answering at ${API_ORIGIN} (${error.code ?? "connection failed"}). `
    + "Start the API on this Mac and try again (Tools/notebook-mcp/README.md).",
  );
}

function parseJSON(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * The notebook API client. `readToken({ refresh })` supplies the bearer token; it is read
 * once, cached in memory, and read again once if the API answers 401 (for example after
 * the owner stored a new token).
 */
export function createApiClient({ readToken, transport = httpTransport }) {
  let cachedToken;

  async function token(refresh = false) {
    if (refresh || cachedToken === undefined) {
      cachedToken = await readToken({ refresh });
      rememberToken(cachedToken);
    }
    return cachedToken;
  }

  async function send(method, path, body, ifMatch, bearer) {
    const headers = { Accept: "application/json", Authorization: `Bearer ${bearer}` };
    let payload;
    if (body !== undefined) {
      payload = JSON.stringify(body);
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = Buffer.byteLength(payload);
    }
    if (ifMatch !== undefined) headers["If-Match"] = String(ifMatch);
    try {
      return await transport({ method, path, headers, body: payload });
    } catch (error) {
      throw unreachable(error);
    }
  }

  return {
    async request(method, path, { query, body, ifMatch } = {}) {
      const search = new URLSearchParams();
      for (const [name, value] of Object.entries(query ?? {})) {
        if (value !== undefined) search.set(name, String(value));
      }
      // %20 rather than "+" for spaces: unambiguous for any query decoder.
      const target = search.size ? `${path}?${search.toString().replace(/\+/g, "%20")}` : path;
      let response = await send(method, target, body, ifMatch, await token());
      if (response.status === 401) {
        cachedToken = undefined;
        response = await send(method, target, body, ifMatch, await token(true));
      }
      return { status: response.status, data: parseJSON(response.text), text: response.text ?? "" };
    },
  };
}
