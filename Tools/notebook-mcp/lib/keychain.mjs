import { execFile as nodeExecFile } from "node:child_process";
import { BridgeError } from "./errors.mjs";

export const KEYCHAIN_SERVICE = "gemsforge-notebooks";
export const DEFAULT_ACCOUNT = "notebook MCP bridge";
const SECURITY_TOOL = "/usr/bin/security";
// The API issues `gfc_` + 43 base64url characters; anything shorter is refused, so every
// accepted token also matches the redaction pattern in redact.mjs.
const TOKEN_FORMAT = /^gfc_[A-Za-z0-9_-]{40,200}$/;
// `security` exits with 44 when no item matches.
const ITEM_NOT_FOUND = 44;

export function keychainAccount(env = process.env) {
  const account = (env.GEMSFORGE_NOTEBOOKS_ACCOUNT ?? DEFAULT_ACCOUNT).trim();
  if (!account || account.length > 128 || /[\u0000-\u001f\u007f]/.test(account)) {
    throw new BridgeError("GEMSFORGE_NOTEBOOKS_ACCOUNT must be 1 to 128 printable characters.");
  }
  return account;
}

export function setupHint(account, { service = KEYCHAIN_SERVICE, kind = "notebook", readme = "Tools/notebook-mcp/README.md" } = {}) {
  return `Store a ${kind} client token with: security add-generic-password -U -s ${service} -a "${account}" -w`
    + ` (see ${readme}).`;
}

/**
 * Reads the client token from the login keychain. The token arrives on the child's stdout,
 * never in its arguments, and is checked to be a `gfc_` client token, so an owner session
 * token stored here by mistake is refused. `entry` names another bridge's Keychain service, kind of token and README.
 */
export function readKeychainToken({ account, execFile = nodeExecFile, entry = {} } = {}) {
  const { service = KEYCHAIN_SERVICE } = entry;
  return new Promise((resolve, reject) => {
    const args = ["find-generic-password", "-s", service, "-a", account, "-w"];
    execFile(SECURITY_TOOL, args, { timeout: 10_000, encoding: "utf8" }, (error, stdout) => {
      if (error) {
        const reason = error.code === ITEM_NOT_FOUND
          ? `No token in Keychain for service ${service}, account "${account}". ${setupHint(account, entry)}`
          : `Couldn't read the token from Keychain (service ${service}, account "${account}"). ${setupHint(account, entry)}`;
        reject(new BridgeError(reason));
        return;
      }
      const token = String(stdout).trim();
      if (!TOKEN_FORMAT.test(token)) {
        reject(new BridgeError(`The Keychain item for account "${account}" isn't a gfc_ client token. ${setupHint(account, entry)}`));
        return;
      }
      resolve(token);
    });
  });
}
