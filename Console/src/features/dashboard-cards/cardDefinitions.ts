import type { ViewField } from "../../api";
import { cardKinds, type CardKind, type CardSize } from "./cardTypes";

/** What a card reads each field for. */
export type FieldRoleKey =
  | "statusField"
  | "detailField"
  | "dateField"
  | "usedField"
  | "totalField"
  | "valueField"
  | "labelField"
  | "placeField"
  | "stepField"
  | "reasonField"
  | "answerField"
  | "linkField";

export interface FieldRole {
  key: FieldRoleKey;
  label: string;
  accepts: (field: ViewField) => boolean;
  /** How well a field fits when none was chosen. Zero is never picked for the person. */
  fit: (field: ViewField) => number;
  /** Set when the card works without it: what choosing nothing means. */
  none?: string;
  /** What to say when the view has no such field. */
  missing: string;
}

const named = (field: ViewField, pattern: RegExp) => pattern.test(field.name) || pattern.test(field.key);
const isWords = (field: ViewField) => !field.isDate && !field.isNumber;

const status = (none?: string): FieldRole => ({
  key: "statusField",
  label: "Status",
  accepts: (field) => isWords(field) && (field.canGroup || field.options.length > 0) && !field.isMultiSelect,
  fit: (field) =>
    field.type === "Status" ? 4 : named(field, /status|stage|state|result/i) ? 3 : field.type === "Select" ? 1 : 0,
  none,
  missing: "This card needs a status field, and this view has none.",
});
const date = (label: string, fit: FieldRole["fit"], none?: string): FieldRole => ({
  key: "dateField",
  label,
  accepts: (field) => field.isDate,
  fit,
  none,
  missing: "This card needs a date field, and this view has none.",
});
const number = (key: FieldRoleKey, label: string, fit: FieldRole["fit"], none?: string): FieldRole => ({
  key,
  label,
  accepts: (field) => field.isNumber,
  fit,
  none,
  missing: `This card needs a number for “${label}”, and this view has none left.`,
});
const words = (key: FieldRoleKey, label: string, pattern: RegExp, none?: string): FieldRole => ({
  key,
  label,
  accepts: isWords,
  fit: (field) => (named(field, pattern) ? 2 : 0),
  none,
  missing: `Choose the field for “${label}” in this card's settings.`,
});
const group = (key: FieldRoleKey, label: string, fit: FieldRole["fit"], none?: string): FieldRole => ({
  key,
  label,
  accepts: (field) => isWords(field) && (field.canGroup || field.options.length > 0),
  fit,
  none,
  missing: `Choose the field for “${label}” in this card's settings.`,
});

export interface CardDefinition {
  kind: CardKind;
  /** The card's name in the menu and its settings. */
  name: string;
  /** Other words that find it in the menu. */
  words: string;
  question: string;
  size: CardSize;
  /** Shown when the view answers with nothing. */
  empty: string;
  roles: readonly FieldRole[];
  /** What the settings say about the records to choose. */
  hint: string;
}

const definitions: Record<CardKind, Omit<CardDefinition, "kind">> = {
  NeedsYou: {
    name: "Needs you",
    words: "waiting decision action todo",
    question: "What needs me?",
    size: "M",
    empty: "Nothing needs you right now",
    roles: [
      status("No status"),
      words("detailField", "Why it needs you", /why|reason|note|detail|next/i, "Leave it out"),
    ],
    hint: "Blocked records come first. Records whose status means done are left out.",
  },
  StatusTable: {
    name: "Status table",
    words: "list rows progress stuck",
    question: "Which moved, which are stuck?",
    size: "M",
    empty: "Nothing here yet",
    roles: [status()],
    hint: "Blocked records come first. The other columns are the fields the view shows.",
  },
  TileRow: {
    name: "Tile row",
    words: "numbers metrics kpi totals count sum",
    question: "What are the key numbers?",
    size: "L",
    empty: "No numbers chosen yet",
    roles: [],
    hint: "Each tile counts, adds up or shares out the records of one view.",
  },
  Meter: {
    name: "Meter",
    words: "limit budget used gauge usage",
    question: "Am I near a limit?",
    size: "M",
    empty: "No limits tracked",
    roles: [
      number("usedField", "Used", (field) => (named(field, /used|spent|current|actual/i) ? 3 : 1)),
      number("totalField", "Limit", (field) => (named(field, /limit|budget|total|max|target|goal|allow/i) ? 3 : 1)),
    ],
    hint: "Each record is one meter, fullest first.",
  },
  Recap: {
    name: "Recap",
    words: "summary done blocked follow-ups happened",
    question: "What happened lately?",
    size: "L",
    empty: "Nothing to recap",
    roles: [status()],
    hint: "Done and blocked records get their own column. Everything else is a follow-up.",
  },
  Countdown: {
    name: "Countdown",
    words: "due deadline days left",
    question: "How long until it's due?",
    size: "M",
    empty: "Nothing due",
    roles: [
      date("Due date", (field) => (named(field, /due|deadline|end|expire|renew/i) ? 3 : 1)),
      status("Count every record"),
    ],
    hint: "Overdue records come first. Records whose status means done are left out.",
  },
  DayTimeline: {
    name: "Day timeline",
    words: "today schedule calendar agenda",
    question: "What happens when today?",
    size: "L",
    empty: "Nothing scheduled today",
    roles: [date("Starts at", (field) => (field.includesTime ? 3 : 1))],
    hint: "Shows today's records in order, with a line for the time now.",
  },
  Bars: {
    name: "Bars",
    words: "compare chart rank",
    question: "How do these compare?",
    size: "M",
    empty: "No data for this period",
    roles: [
      number("valueField", "Number to compare", () => 1, "Count the records"),
      group("labelField", "One bar for each", () => 0, "Record"),
    ],
    hint: "Every bar is on one scale. Bars for a field add up its records.",
  },
  StackedBar: {
    name: "Stacked bar",
    words: "share pass fail split percent",
    question: "How much passes or fails?",
    size: "M",
    empty: "Nothing checked yet",
    roles: [
      status(),
      group("reasonField", "Top reasons", (field) => (named(field, /reason|why|cause/i) ? 2 : 0), "None"),
    ],
    hint: "Reasons are counted over the records that fail or need watching.",
  },
  Matrix: {
    name: "Matrix",
    words: "grid coverage where on off",
    question: "What do we have, and is it on?",
    size: "L",
    empty: "Nothing active",
    roles: [
      group("placeField", "Places across", (field) =>
        named(field, /place|repo|site|app|environment|where|location|room|area/i) ? 3 : 0,
      ),
      status("On when it is listed"),
    ],
    hint: "Records with the same name share a row.",
  },
  Lanes: {
    name: "Lanes",
    words: "flow steps pipeline stages",
    question: "Where is each thing in the flow?",
    size: "L",
    empty: "No lanes",
    roles: [
      group("stepField", "Step it is at", (field) =>
        named(field, /step|stage|phase/i) ? 4 : field.type === "Status" ? 3 : named(field, /status/i) ? 2 : 0,
      ),
    ],
    hint: "The steps are the field's options, in their own order.",
  },
  QandA: {
    name: "Q and A",
    words: "questions answers standing faq",
    question: "What are my standing questions?",
    size: "M",
    empty: "No questions yet",
    roles: [
      words("answerField", "Answer", /answer|finding|summary|reply/i),
      {
        ...words("linkField", "Source link", /source|link|url/i, "None"),
        accepts: (field) => field.type === "URL",
      },
    ],
    hint: "Each record's title is the question.",
  },
  Freshness: {
    name: "Freshness",
    words: "updated refresh stamp stale recent",
    question: "How fresh is this?",
    size: "S",
    empty: "Not refreshed yet",
    roles: [
      date("Last changed", (field) =>
        field.type === "LastEditedTime"
          ? 4
          : named(field, /updated|edited|refreshed|synced|checked/i)
            ? 3
            : field.type === "CreatedTime"
              ? 2
              : 1,
      ),
    ],
    hint: "Fresh is within a day, stale is more than a week.",
  },
};

export const cardDefinitions: readonly CardDefinition[] = cardKinds.map((kind) => ({ kind, ...definitions[kind] }));
export const cardDefinition = (kind: CardKind): CardDefinition => ({ kind, ...definitions[kind] });
