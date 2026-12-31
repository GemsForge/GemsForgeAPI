import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const actionLogPath = (home) => join(home, "Library/Logs/gemsforge-actions.log");
export const apiLogPath = (home) => join(home, "Library/Logs/gemsforge-api.log");

/** One JSON line per run: time, action and result. Never output, arguments from a caller, or data. */
export function createRunLog(path, now = () => new Date()) {
  return {
    add(action, result) {
      mkdirSync(dirname(path), { recursive: true });
      appendFileSync(path, `${JSON.stringify({ at: now().toISOString(), action, result })}\n`, { mode: 0o600 });
    },
    recent(limit = 10) {
      let text;
      try { text = readFileSync(path, "utf8"); } catch { return []; }
      const rows = [];
      let newer;
      for (const line of text.trim().split("\n").reverse()) {
        if (rows.length === limit) break;
        try {
          const { at, action, result } = JSON.parse(line);
          // "confirmed" only matters when the outcome never got written.
          if (result !== "confirmed" || newer !== action) rows.push({ at, action, result });
          newer = action;
        } catch { /* Skip a damaged line. */ }
      }
      return rows;
    },
  };
}
