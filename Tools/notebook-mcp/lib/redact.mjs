// Client tokens look like `gfc_` + base64url. Anything that leaves the bridge (tool
// results, error messages, log lines) passes through here, so a token can't leak even
// if the API or a row ever echoes one.
const TOKEN_PATTERN = /gfc_[A-Za-z0-9_-]+/g;

export function redact(text) {
  return String(text).replace(TOKEN_PATTERN, "gfc_[redacted]");
}

/** A logger that writes one redacted line per message to stderr (stdout is the MCP channel). */
export function stderrLogger(stream = process.stderr) {
  return (message) => {
    stream.write(`[gemsforge-notebooks] ${redact(message)}\n`);
  };
}
