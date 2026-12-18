/** An error whose message is safe to show to the MCP client (no token, no stack). */
export class BridgeError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "BridgeError";
    this.details = details;
  }
}
