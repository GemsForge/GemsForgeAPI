// Client tokens are `gfc_` + 43 base64url characters. Anything that leaves the bridge
// (tool results, error messages, log lines) passes through here, so a token can't leak
// even if the API or a row ever echoes one. Only token-length strings are matched, so
// ordinary text such as `gfc_TOKEN_NAME` comes back unchanged; the tokens the bridge
// has actually read are also removed wherever they appear.
const TOKEN_PATTERN = /gfc_[A-Za-z0-9_-]{40,}/g;
const REDACTED = "gfc_[redacted]";
const knownTokens = new Set();

/** Remembers a token the bridge has read, so it is redacted even if its shape is unusual. */
export function rememberToken(token) {
  if (typeof token === "string" && token.length > 0) knownTokens.add(token);
}

export function redact(text) {
  let result = String(text);
  for (const token of knownTokens) result = result.split(token).join(REDACTED);
  return result.replace(TOKEN_PATTERN, REDACTED);
}

/** A logger that writes one redacted line per message to stderr (stdout is the MCP channel). */
export function stderrLogger(stream = process.stderr, name = "gemsforge-notebooks") {
  return (message) => {
    stream.write(`[${name}] ${redact(message)}\n`);
  };
}
