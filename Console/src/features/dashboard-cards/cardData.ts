import type { ViewField, ViewRow } from "../../api";
import { decodeMultiSelectValue } from "@gemsforge/ui-tamagui";
import { formatRecordNumber } from "../../table-kit";
import { daysBetween, today as todayOf } from "../../table-kit/calendarDays";
import { recordPath, viewFieldText } from "../workspace/viewValues";
import { dayText, momentText, readMoment, timeText, type Moment } from "./cardDates";
import type { ChosenFields } from "./cardSettings";
import { mostUrgentFirst, statusRank, statusTone } from "./cardStatus";
import type { CardContent, CardItem, CardKind, CardMeter, CardStatus } from "./cardTypes";

/** The records a card reads: every one the view matches, up to `CARD_ROWS_LIMIT`. */
export interface CardRecords {
  fields: readonly ViewField[];
  rows: readonly ViewRow[];
}

const numberFormats = { Currency: "currency", Percent: "percent" } as const;
const numberText = (value: number, field?: Pick<ViewField, "displayFormat">) =>
  formatRecordNumber(value, field?.displayFormat ? numberFormats[field.displayFormat] : "decimal");
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const isAre = (count: number) => (count === 1 ? "is" : "are");
const percentText = (share: number) => `${Math.round(share * 100)}%`;

const itemOf = (row: ViewRow): CardItem => ({
  id: `${row.sourceID ?? row.tableName}:${row.recordID}`,
  title: row.title?.trim() || "Untitled",
  href: recordPath(row),
});

/** A field's value in words, with day-first dates. Undefined when it is empty. */
function fieldText(field: ViewField, row: ViewRow): string | undefined {
  const raw = row.fields[field.key];
  if (field.isDate) {
    const moment = readMoment(raw);
    if (moment) return momentText(field.includesTime === false ? { ...moment, time: null } : moment);
  }
  return viewFieldText(field, raw, row.labels[field.key]);
}

function fieldNumber(field: ViewField, row: ViewRow): number | null {
  const raw = row.fields[field.key];
  if (raw === null || raw === undefined || raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function statusOf(field: ViewField, row: ViewRow): CardStatus {
  const word = fieldText(field, row);
  if (word === undefined) return { word: "No status", tone: "neutral" };
  const color = field.options.find((option) => option.value === row.fields[field.key])?.color;
  return { word, tone: statusTone(word, color ?? undefined) };
}

/** The value, or each of the values when the field holds several. */
function fieldValues(field: ViewField, row: ViewRow): string[] {
  const raw = row.fields[field.key];
  if (!raw) return [];
  if (field.type === "MultiSelect") return decodeMultiSelectValue(raw);
  const text = fieldText(field, row);
  return text === undefined ? [] : [text];
}

type Build = (records: CardRecords, fields: ChosenFields, now: Date) => CardContent | null;

const needsYou: Build = ({ rows }, { statusField, detailField }) => {
  const all = rows.map((row) => ({ ...itemOf(row), why: detailField && fieldText(detailField, row) }));
  const items: Array<(typeof all)[number] & { status?: CardStatus }> = statusField
    ? mostUrgentFirst(
        all
          .map((item, index) => ({ ...item, status: statusOf(statusField, rows[index]) }))
          .filter((item) => item.status.tone !== "ok"),
      )
    : all;
  if (items.length === 0) return null;
  const blocked = items.filter((item) => item.status && statusRank(item.status) === 0).length;
  return {
    finding: `${plural(items.length, "item needs", "items need")} you${
      !blocked ? "" : items.length === 1 ? ", and it is blocked" : `, and ${blocked} of them ${isAre(blocked)} blocked`
    }.`,
    body: { kind: "NeedsYou", items },
  };
};

const statusTable: Build = ({ rows, fields }, { statusField }) => {
  if (!statusField || rows.length === 0) return null;
  // The first field usually repeats the record's title, which the row already starts with.
  const others = fields.filter(
    (field) =>
      field.isVisible &&
      field.key !== statusField.key &&
      !rows.every((row) => (row.fields[field.key]?.trim() ?? "") === (row.title?.trim() ?? "")),
  );
  const items = mostUrgentFirst(
    rows.map((row) => ({
      ...itemOf(row),
      status: statusOf(statusField, row),
      cells: others.slice(0, 3).map((field) => fieldText(field, row) ?? "—"),
    })),
  );
  const bad = items.filter(({ status }) => status.tone === "bad").length;
  const done = items.filter(({ status }) => status.tone === "ok").length;
  return {
    finding: bad
      ? `${bad} of ${items.length} ${isAre(bad)} stuck, and ${done} ${isAre(done)} done.`
      : `Nothing is stuck, and ${done} of ${items.length} ${isAre(done)} done.`,
    body: { kind: "StatusTable", columns: others.slice(0, 3).map((field) => field.name), rows: items },
  };
};

const recap: Build = ({ rows }, { statusField }) => {
  if (!statusField || rows.length === 0) return null;
  const done: CardItem[] = [];
  const blocked: CardItem[] = [];
  const next: CardItem[] = [];
  for (const row of rows) {
    const { tone } = statusOf(statusField, row);
    (tone === "ok" ? done : tone === "bad" ? blocked : next).push(itemOf(row));
  }
  return {
    finding: `${done.length} done, ${blocked.length} blocked and ${plural(next.length, "follow-up")}.`,
    body: {
      kind: "Recap",
      columns: [
        { status: { word: "Done", tone: "ok" }, items: done },
        { status: { word: "Blocked", tone: "bad" }, items: blocked },
        { status: { word: "Follow-ups", tone: "watch" }, items: next },
      ],
    },
  };
};

/** A meter's words, from how much of the limit is used. Near starts at 85%. */
export function meterOf(
  item: CardItem,
  used: number | null,
  total: number | null,
  field?: Pick<ViewField, "displayFormat">,
): CardMeter {
  const usedText = used === null ? "—" : numberText(used, field);
  if (used === null || total === null || total <= 0)
    return {
      ...item,
      percent: null,
      used: usedText,
      total: total === null ? "—" : numberText(total, field),
      left: "",
      status: { word: used === null ? "No number yet" : "No limit set", tone: "neutral" },
    };
  const share = used / total;
  const status: CardStatus =
    share > 1
      ? { word: "Over the limit", tone: "bad" }
      : share === 1
        ? { word: "At the limit", tone: "bad" }
        : share >= 0.85
          ? { word: "Near the limit", tone: "watch" }
          : { word: "Room left", tone: "ok" };
  return {
    ...item,
    // Rounded so that 100% is only ever shown at the limit itself.
    percent:
      share < 1 ? Math.min(99, Math.round(share * 100)) : Math.max(share > 1 ? 101 : 100, Math.round(share * 100)),
    used: usedText,
    total: numberText(total, field),
    left: share > 1 ? `${numberText(used - total, field)} over` : `${numberText(total - used, field)} left`,
    status,
  };
}

export function meterContent(meters: readonly CardMeter[]): CardContent | null {
  if (meters.length === 0) return null;
  const sorted = [...meters].sort((left, right) => (right.percent ?? -1) - (left.percent ?? -1));
  const [fullest] = sorted;
  const pressed = sorted.filter(({ status }) => status.tone === "bad" || status.tone === "watch").length;
  const state =
    fullest.percent === null
      ? "No record has both a number and a limit yet."
      : sorted.length === 1
        ? `${fullest.title} is at ${fullest.percent}%, with ${fullest.left}.`
        : pressed
          ? `${pressed} of ${sorted.length} ${isAre(pressed)} near or past the limit. ${fullest.title} is fullest, at ${fullest.percent}%.`
          : `All have room. ${fullest.title} is fullest, at ${fullest.percent}%.`;
  return { finding: state, body: { kind: "Meter", meters: sorted } };
}

const meter: Build = ({ rows }, { usedField, totalField }) =>
  usedField && totalField
    ? meterContent(
        rows.map((row) => meterOf(itemOf(row), fieldNumber(usedField, row), fieldNumber(totalField, row), usedField)),
      )
    : null;

const matrix: Build = ({ rows }, { placeField, statusField }) => {
  if (!placeField) return null;
  const places = new Set(placeField.options.map((option) => option.value));
  const used = new Set<string>();
  const items = new Map<string, CardItem & { at: Map<string, CardStatus> }>();
  for (const row of rows) {
    const { title, ...item } = itemOf(row);
    const entry = items.get(title) ?? { ...item, title, at: new Map<string, CardStatus>() };
    items.set(title, entry);
    const status: CardStatus = statusField ? statusOf(statusField, row) : { word: "On", tone: "ok" };
    for (const place of fieldValues(placeField, row)) {
      places.add(place);
      used.add(place);
      const known = entry.at.get(place);
      // Two records for one place show the one that needs more attention.
      if (!known || statusRank(status) < statusRank(known)) entry.at.set(place, status);
    }
  }
  const across = [...places].filter((place) => used.has(place));
  if (across.length === 0) return null;
  const cells = [...items.values()].flatMap(({ at }) => [...at.values()]);
  const on = cells.filter(({ tone }) => tone === "ok").length;
  const bad = cells.filter(({ tone }) => tone === "bad").length;
  return {
    finding: `${on} of ${cells.length} ${isAre(on)} on${bad ? `, and ${bad} ${bad === 1 ? "needs" : "need"} a look` : ""}, across ${plural(across.length, "place")}.`,
    body: {
      kind: "Matrix",
      places: across,
      rows: [...items.values()].map(({ at, ...item }) => ({
        ...item,
        cells: across.map((place) => at.get(place) ?? null),
      })),
    },
  };
};

const bars: Build = ({ rows }, { valueField, labelField }) => {
  if (!valueField && !labelField) return null;
  const totals = new Map<string, CardItem & { value: number }>();
  for (const row of rows) {
    const value = valueField ? fieldNumber(valueField, row) : 1;
    if (value === null) continue;
    const label = labelField ? (fieldText(labelField, row) ?? `No ${labelField.name.toLowerCase()}`) : undefined;
    const item = label === undefined ? itemOf(row) : { id: label, title: label };
    totals.set(item.id, { ...item, value: (totals.get(item.id)?.value ?? 0) + value });
  }
  const sorted = [...totals.values()]
    .sort((left, right) => right.value - left.value)
    .map((bar) => ({ ...bar, text: numberText(bar.value, valueField) }));
  if (sorted.length === 0) return null;
  const top = sorted[0];
  const last = sorted[sorted.length - 1];
  return {
    finding:
      sorted.length === 1
        ? `${top.title} is the only one, at ${top.text}.`
        : top.value === last.value
          ? `All ${sorted.length} are level, at ${top.text}.`
          : `${top.title} is highest at ${top.text}, and ${last.title} is lowest at ${last.text}.`,
    body: { kind: "Bars", bars: sorted },
  };
};

const stackedBar: Build = ({ rows }, { statusField, reasonField }) => {
  if (!statusField || rows.length === 0) return null;
  const counts = new Map<string, { status: CardStatus; count: number }>();
  const reasons = new Map<string, number>();
  for (const row of rows) {
    const status = statusOf(statusField, row);
    counts.set(status.word, { status, count: (counts.get(status.word)?.count ?? 0) + 1 });
    if (reasonField && (status.tone === "bad" || status.tone === "watch"))
      for (const reason of fieldValues(reasonField, row)) reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  // Good first, so the bar fills from the left as things improve.
  const segments = [...counts.values()].sort(
    (left, right) => statusRank(right.status) - statusRank(left.status) || right.count - left.count,
  );
  const sum = (tone: CardStatus["tone"]) =>
    segments.reduce((total, segment) => total + (segment.status.tone === tone ? segment.count : 0), 0);
  const [good, bad] = [sum("ok"), sum("bad")];
  return {
    finding: `${good} of ${rows.length} ${good === 1 ? "passes" : "pass"} (${percentText(good / rows.length)}), and ${bad} ${bad === 1 ? "fails" : "fail"}.`,
    body: {
      kind: "StackedBar",
      segments,
      reasons: [...reasons]
        .map(([label, count]) => ({ label, count }))
        .sort((left, right) => right.count - left.count)
        .slice(0, 3),
    },
  };
};

const lanes: Build = ({ rows }, { stepField }) => {
  if (!stepField || rows.length === 0) return null;
  const known = stepField.options.map((option) => option.value);
  const steps = known.length > 0 ? known : [...new Set(rows.flatMap((row) => fieldValues(stepField, row)))];
  if (steps.length === 0) return null;
  const items = rows.map((row) => ({ ...itemOf(row), at: steps.indexOf(row.fields[stepField.key] ?? "") }));
  // A value the field no longer offers, or one shown by its label, still has to be found.
  for (const [index, item] of items.entries())
    if (item.at < 0) item.at = steps.indexOf(fieldValues(stepField, rows[index])[0] ?? "");
  const last = steps[steps.length - 1];
  const there = items.filter(({ at }) => at === steps.length - 1).length;
  return {
    finding: `${there} of ${items.length} ${there === 1 ? "has" : "have"} reached the last step, ${last}.`,
    body: { kind: "Lanes", steps, rows: items },
  };
};

const questions: Build = ({ rows }, { answerField, linkField }) => {
  if (!answerField || rows.length === 0) return null;
  const items = rows.map((row) => {
    const link = linkField && row.fields[linkField.key]?.trim();
    return {
      ...itemOf(row),
      answer: fieldText(answerField, row)?.trim() || null,
      // Only web addresses become links, so a stored `javascript:` address is never one.
      ...(link && /^https?:\/\//i.test(link) ? { link } : {}),
    };
  });
  const answered = items.filter((item) => item.answer !== null).length;
  return {
    finding: `${answered} of ${items.length} ${answered === 1 ? "has an answer" : "have answers"}.`,
    body: { kind: "QandA", items },
  };
};

const minutesOf = (time: Date) => time.getHours() * 60 + time.getMinutes();

function lengthText(minutes: number): string {
  if (minutes < 60) return plural(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  return minutes % 60 === 0 ? plural(hours, "hour") : `${plural(hours, "hour")} ${plural(minutes % 60, "minute")}`;
}

const dayTimeline: Build = ({ rows }, { dateField }, now) => {
  if (!dateField) return null;
  const today = todayOf(now);
  const allDay: CardItem[] = [];
  const events: Array<CardItem & { minutes: number; time: string }> = [];
  for (const row of rows) {
    const moment = readMoment(row.fields[dateField.key]);
    if (moment?.day !== today) continue;
    if (moment.time && dateField.includesTime !== false)
      events.push({ ...itemOf(row), minutes: minutesOf(moment.time), time: timeText(moment.time) });
    else allDay.push(itemOf(row));
  }
  if (allDay.length + events.length === 0) return null;
  events.sort((left, right) => left.minutes - right.minutes);
  const minutes = minutesOf(now);
  const left = events.filter((event) => event.minutes >= minutes);
  const [next] = left;
  const wait = next ? next.minutes - minutes : 0;
  const more = left.length - 1;
  return {
    finding: next
      ? `${next.title} is next at ${next.time}, ${wait === 0 ? "now" : `in ${lengthText(wait)}`}${more ? `, with ${more} more after it` : ""}.`
      : events.length
        ? `Nothing more today. ${plural(events.length, "event")} ${events.length === 1 ? "has" : "have"} passed.`
        : `${plural(allDay.length, "thing")} for today, at no set time.`,
    body: { kind: "DayTimeline", now: minutes, nowText: timeText(now), allDay, events },
  };
};

const countdown: Build = ({ rows }, { dateField, statusField }, now) => {
  if (!dateField) return null;
  const today = todayOf(now);
  const items = rows
    .flatMap((row) => {
      const moment = readMoment(row.fields[dateField.key]);
      if (!moment || (statusField && statusOf(statusField, row).tone === "ok")) return [];
      const days = daysBetween(today, moment.day);
      const status: CardStatus =
        days < 0
          ? { word: "Overdue", tone: "bad" }
          : days === 0
            ? { word: "Due today", tone: "watch" }
            : days <= 7
              ? { word: "Due soon", tone: "watch" }
              : { word: "Later", tone: "neutral" };
      const count = days < 0 ? `${plural(-days, "day")} late` : days === 0 ? "Today" : plural(days, "day");
      return [{ ...itemOf(row), days, count, when: dayText(moment.day), status }];
    })
    .sort((left, right) => left.days - right.days);
  if (items.length === 0) return null;
  const late = items.filter((item) => item.days < 0).length;
  const next = items.find((item) => item.days >= 0);
  const nextText = next && `${next.title} is due ${next.days === 0 ? "today" : `in ${plural(next.days, "day")}`}`;
  return {
    finding: late
      ? `${late} ${isAre(late)} overdue${nextText ? `, and ${nextText}` : ""}.`
      : `Nothing is overdue, and ${nextText}.`,
    body: { kind: "Countdown", items: items.map(({ days: _days, ...item }) => item) },
  };
};

function ageText(from: Moment, now: Date): string {
  const days = daysBetween(from.day, todayOf(now));
  if (from.time) {
    const minutes = Math.floor((now.getTime() - from.time.getTime()) / 60_000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${plural(minutes, "minute")} ago`;
    if (minutes < 24 * 60) return `${plural(Math.floor(minutes / 60), "hour")} ago`;
  }
  return days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

const freshness: Build = ({ rows }, { dateField }, now) => {
  if (!dateField) return null;
  const today = todayOf(now);
  // A date still to come says nothing about when the records last changed.
  const past = rows
    .flatMap((row) => readMoment(row.fields[dateField.key]) ?? [])
    .filter((moment) => (moment.time ? moment.time <= now : moment.day <= today));
  if (past.length === 0) return null;
  const at = (moment: Moment) => (moment.time ?? new Date(`${moment.day}T00:00:00`)).getTime();
  const last = past.reduce((latest, moment) => (at(moment) > at(latest) ? moment : latest));
  const age = ageText(last, now);
  const days = last.time ? (now.getTime() - last.time.getTime()) / 86_400_000 : daysBetween(last.day, today);
  const status: CardStatus =
    days <= 1
      ? { word: "Fresh", tone: "ok" }
      : days <= 7
        ? { word: "Getting old", tone: "watch" }
        : { word: "Stale", tone: "bad" };
  return {
    finding: `The last change was ${age}.`,
    body: { kind: "Freshness", stamp: momentText(last), age, status },
  };
};

const builders: Record<Exclude<CardKind, "TileRow">, Build> = {
  NeedsYou: needsYou,
  StatusTable: statusTable,
  Recap: recap,
  Meter: meter,
  Matrix: matrix,
  Bars: bars,
  StackedBar: stackedBar,
  Lanes: lanes,
  QandA: questions,
  DayTimeline: dayTimeline,
  Countdown: countdown,
  Freshness: freshness,
};

/** What the card says about these records. Null when there is nothing to show. */
export const cardContent = (
  kind: Exclude<CardKind, "TileRow">,
  records: CardRecords,
  fields: ChosenFields,
  now: Date,
): CardContent | null => builders[kind](records, fields, now);

/** One number of a Tile row, as the API answered it. Null while there is no answer. */
export interface TileAnswer {
  id: string;
  label: string;
  answer: { value: number; total?: number | null; rowCount: number; displayFormat?: ViewField["displayFormat"] } | null;
  function: "count" | "sum" | "share";
  note?: string;
}

export function tileRowContent(tiles: readonly TileAnswer[]): CardContent | null {
  if (tiles.length === 0) return null;
  const shown = tiles.map(({ id, label, answer, function: kind, note }) => {
    // Nothing to add up is not the same as adding up to nothing.
    const isEmpty = !answer || (kind !== "count" && answer.rowCount === 0);
    const value = isEmpty
      ? null
      : kind === "share"
        ? `${numberText(answer.value)} of ${numberText(answer.total ?? 0)}`
        : numberText(answer.value, answer);
    return { id, label, value, ...(note ? { note } : {}) };
  });
  const [first] = shown.filter((tile) => tile.value !== null);
  return {
    finding: first ? `${first.label}: ${first.value}.` : "None of these has a number yet.",
    body: { kind: "TileRow", tiles: shown },
  };
}
