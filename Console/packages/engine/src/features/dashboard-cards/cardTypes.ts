/**
 * What a dashboard card shows, as plain data. `DashboardCard` draws it without knowing where it came
 * from, so a widget or another app can hand it the same shapes.
 */

export const cardKinds = [
  "NeedsYou",
  "StatusTable",
  "TileRow",
  "Meter",
  "Recap",
  "Countdown",
  "DayTimeline",
  "Bars",
  "StackedBar",
  "Matrix",
  "Lanes",
  "QandA",
  "Freshness",
] as const;
export type CardKind = (typeof cardKinds)[number];

/** A quarter, half or all of a 12-column page, and the small, medium and large widget. */
export type CardSize = "S" | "M" | "L";

export type Tone = "bad" | "watch" | "neutral" | "ok";
export interface CardStatus {
  word: string;
  tone: Tone;
}

/** One record on a card, and where it opens. */
export interface CardItem {
  id: string;
  title: string;
  href?: string;
}

export interface CardMeter extends CardItem {
  /** Null when the record has no limit, or no number yet. */
  percent: number | null;
  used: string;
  total: string;
  /** What is left of the limit, or how far past it. */
  left: string;
  status: CardStatus;
}

export type CardBody =
  | { kind: "NeedsYou"; items: Array<CardItem & { why?: string; status?: CardStatus }> }
  | { kind: "Recap"; columns: Array<{ status: CardStatus; items: CardItem[] }> }
  | { kind: "TileRow"; tiles: Array<{ id: string; label: string; value: string | null; note?: string }> }
  | { kind: "Meter"; meters: CardMeter[] }
  | { kind: "StatusTable"; columns: string[]; rows: Array<CardItem & { status: CardStatus; cells: string[] }> }
  | { kind: "Matrix"; places: string[]; rows: Array<CardItem & { cells: Array<CardStatus | null> }> }
  | { kind: "Bars"; bars: Array<CardItem & { value: number; text: string }> }
  | {
      kind: "StackedBar";
      segments: Array<{ status: CardStatus; count: number }>;
      reasons: Array<{ label: string; count: number }>;
    }
  | { kind: "Lanes"; steps: string[]; rows: Array<CardItem & { at: number }> }
  | { kind: "QandA"; items: Array<CardItem & { answer: string | null; link?: string }> }
  | {
      kind: "DayTimeline";
      /** Minutes since midnight. */
      now: number;
      nowText: string;
      allDay: CardItem[];
      events: Array<CardItem & { minutes: number; time: string }>;
    }
  | { kind: "Countdown"; items: Array<CardItem & { count: string; when: string; status: CardStatus }> }
  | { kind: "Freshness"; stamp: string | null; age: string; status: CardStatus | null };

export interface CardContent {
  /** One sentence that answers the question. It is worked out from the records, never typed. */
  finding: string;
  body: CardBody;
}

/** Where a card's numbers come from, for the line at its foot. */
export interface CardSource {
  name: string;
  href?: string;
  /** How much was read, such as "28 records". */
  detail?: string;
}
