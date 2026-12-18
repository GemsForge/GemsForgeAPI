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

export function setupHint(account) {
  return `Store a notebook client token with: security add-generic-password -U -s ${KEYCHAIN_SERVICE} -a "${account}" -w`
    + " (see Tools/notebook-mcp/README.md).";
}

/**
 * Reads the client token from the login keychain. The token arrives on the child's stdout,
 * never in its arguments, and is checked to be a `gfc_` client token, so an owner session
 * token stored here by mistake is refused.
 */
export function readKeychainToken({ account, execFile = nodeExecFile } = {}) {
  return new Promise((resolve, reject) => {
    const args = ["find-generic-password", "-s", KEYCHAIN_SERVICE, "-a", account, "-w"];
    execFile(SECURITY_TOOL, args, { timeout: 10_000, encoding: "utf8" }, (error, stdout) => {
      if (error) {
        const reason = error.code === ITEM_NOT_FOUND
          ? `No token in Keychain for service ${KEYCHAIN_SERVICE}, account "${account}". ${setupHint(account)}`
          : `Couldn't read the token from Keychain (service ${KEYCHAIN_SERVICE}, account "${account}"). ${setupHint(account)}`;
        reject(new BridgeError(reason));
        return;
      }
      const token = String(stdout).trim();
      if (!TOKEN_FORMAT.test(token)) {
        reject(new BridgeError(`The Keychain item for account "${account}" isn't a gfc_ client token. ${setupHint(account)}`));
        return;
      }
      resolve(token);
    });
  });
}
