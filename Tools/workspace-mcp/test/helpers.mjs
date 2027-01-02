import { fakeApi, TOKEN } from "../../notebook-mcp/test/helpers.mjs";
import { createBridge } from "../lib/bridge.mjs";

export { TOKEN };

// Made-up rows in the shape the API sends.
export const GARDEN = { spaceID: "S-1", name: "Garden", parentSpaceID: null, sortOrder: 0 };
export const page = (pageID, title, spaceID = "S-1") => ({ pageID, title, spaceID, parentPageID: null, layout: "Document", version: 1, updatedAt: "2031-05-12T09:00:00Z" });

/** A bridge over a fake API. */
export function testBridge(routes = {}) {
  const api = fakeApi(routes);
  const logs = [];
  const bridge = createBridge({ transport: api.transport, readToken: async () => TOKEN, log: (line) => logs.push(line) });
  return {
    bridge,
    logs,
    requests: api.requests,
    async call(name, args = {}) {
      return (await bridge.handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })).result;
    },
  };
}
