import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** A fingerprint of the files that decide what runs. The bridge takes it at start and again before each run. */
export function fingerprint(folder) {
  const hash = createHash("sha256");
  const names = ["run-api.mjs", "com.gemsforge.api.plist", ...readdirSync(join(folder, "lib")).sort().map((name) => join("lib", name))];
  for (const name of names) {
    let text;
    try { text = readFileSync(join(folder, name)); } catch { text = "missing"; }
    hash.update(`${name}\0`).update(text).update("\0");
  }
  return hash.digest("hex");
}

/** Why a run can't go ahead, or undefined. The dialog must never show an older command than the one on disk. */
export function changedSince(folder, started) {
  try {
    if (fingerprint(folder) === started) return undefined;
  } catch { /* Files are missing: treat as changed. */ }
  return "The action helper was updated since Claude opened. Quit and reopen Claude, then try again.";
}
