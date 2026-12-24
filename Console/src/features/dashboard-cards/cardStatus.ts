import type { CardStatus, Tone } from "./cardTypes";

/** The words a status can use, by what they mean. A status keeps its own word; only its colour comes from here. */
const words: Record<Exclude<Tone, "neutral">, ReadonlySet<string>> = {
  bad: new Set(
    "blocked blocker stuck broken fail failed failing failure error errors overdue late expired missing empty rejected critical urgent stale down".split(
      " ",
    ),
  ),
  watch: new Set(
    "open weak slow waiting wait hold held paused pending review reviewing decision warning risk soon near nearly almost partly partially partial draft unpaid behind".split(
      " ",
    ),
  ),
  ok: new Set(
    "done complete completed finished closed good decided pass passed passing moved approved accepted resolved paid sent released shipped live active on yes healthy fresh ok ready".split(
      " ",
    ),
  ),
};
const negations = new Set(["not", "no", "never", "non"]);

/** Colours an unknown word by the colour its own option was given. */
const optionTones: Record<string, Tone> = { red: "bad", orange: "watch", gold: "watch", green: "ok", mint: "ok" };

const tokens = (word: string) =>
  word
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter(Boolean);

export function statusTone(word: string, optionColor?: string): Tone {
  const parts = tokens(word);
  // "Not started" and "not blocked" say what isn't so, which is no reason to colour it either way.
  if (parts.some((part) => negations.has(part))) return "neutral";
  if (parts.includes("past") && parts.includes("due")) return "bad";
  for (const tone of ["bad", "watch", "ok"] as const) if (parts.some((part) => words[tone].has(part))) return tone;
  return optionTones[optionColor ?? ""] ?? "neutral";
}

const isBlocked = ({ word, tone }: CardStatus) =>
  tone === "bad" && tokens(word).some((part) => ["blocked", "blocker", "stuck"].includes(part));
const toneRank: Record<Tone, number> = { bad: 1, watch: 2, neutral: 3, ok: 4 };

/** Blocked is always first, then anything else that went wrong, then what to watch. */
export const statusRank = (status: CardStatus) => (isBlocked(status) ? 0 : toneRank[status.tone]);

/** Sorts by urgency and keeps the view's own order within each status. */
export const mostUrgentFirst = <Item extends { status: CardStatus }>(items: readonly Item[]) =>
  [...items].sort((left, right) => statusRank(left.status) - statusRank(right.status));
