import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { addDays, daysBetween, formatDay, monthWeeks } from "./calendarDays";

/** One record as Board, Calendar and Timeline draw it. The consumer decides its address and its facts. */
export interface LayoutRecord {
  id: string;
  title: string;
  href: string;
  /** Where the record comes from, when a view mixes sources. */
  source?: string;
  /** The day it sits on, `YYYY-MM-DD`. */
  day?: string | null;
  facts?: ReadonlyArray<{ id: string; label: string; value: ReactNode }>;
}

type OpenRecord = (record: LayoutRecord) => void;

/** A real link, so a new tab and the keyboard work; a plain click stays inside the app. */
function RecordLink({ record, onOpen }: { record: LayoutRecord; onOpen: OpenRecord }) {
  const open = (event: MouseEvent) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    onOpen(record);
  };
  const title = record.source ? `${record.title} (${record.source})` : record.title;
  return (
    <a className="table-kit-record-link" href={record.href} onClick={open} title={title}>
      {record.title}
      {record.source ? <span className="table-kit-visually-hidden">, {record.source}</span> : null}
    </a>
  );
}

function RecordCard({ record, onOpen }: { record: LayoutRecord; onOpen: OpenRecord }) {
  return (
    <li className="table-kit-card">
      <RecordLink record={record} onOpen={onOpen} />
      {record.source ? (
        <small className="table-kit-card-source" aria-hidden="true">
          {record.source}
        </small>
      ) : null}
      {record.facts?.length ? (
        <dl>
          {record.facts.map((fact) => (
            <div key={fact.id}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </li>
  );
}

/** Records as cards without covers. `RecordGallery` is the one for records with images. */
export function RecordCards({
  label,
  records,
  onOpen,
}: {
  label: string;
  records: readonly LayoutRecord[];
  onOpen: OpenRecord;
}) {
  return (
    <ul className="table-kit-cards" aria-label={label}>
      {records.map((record) => (
        <RecordCard key={record.id} record={record} onOpen={onOpen} />
      ))}
    </ul>
  );
}

export interface BoardColumn {
  id: string;
  label: string;
  /** Every record in the column, loaded or not. */
  total: number;
  records: readonly LayoutRecord[];
  isLoading?: boolean;
  /** Why the last "Show more" failed. */
  error?: string;
}

/** Records in columns, one for each value of a field, with a count and its own "Show more". */
export function RecordBoard({
  label,
  columns,
  onOpen,
  onShowMore,
}: {
  label: string;
  columns: readonly BoardColumn[];
  onOpen: OpenRecord;
  onShowMore: (columnID: string) => void;
}) {
  return (
    // Focusable so the arrow keys can scroll the columns sideways.
    <div className="table-kit-board" role="region" aria-label={label} tabIndex={0}>
      {columns.map((column) => {
        const left = column.total - column.records.length;
        return (
          <section key={column.id} className="table-kit-board-column" aria-label={`${column.label}, ${column.total}`}>
            <h3>
              <span>{column.label}</span>
              <small>{column.total}</small>
            </h3>
            <ul>
              {column.records.map((record) => (
                <RecordCard key={record.id} record={record} onOpen={onOpen} />
              ))}
            </ul>
            {column.error ? <p role="alert">{column.error}</p> : null}
            {left > 0 ? (
              <button
                type="button"
                className="table-kit-more"
                aria-disabled={column.isLoading}
                aria-label={`Show more in ${column.label}`}
                onClick={() => {
                  if (!column.isLoading) onShowMore(column.id);
                }}
              >
                {column.isLoading ? "Loading…" : `Show more (${left} left)`}
              </button>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

const weekdays = ["2026-01-04", "2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08", "2026-01-09", "2026-01-10"];

/** One month of records by day. On a phone the days with records read as a list. */
export function RecordCalendar({
  label,
  month,
  today,
  records,
  onOpen,
}: {
  label: string;
  /** Any day of the month to show. */
  month: string;
  today: string;
  records: readonly LayoutRecord[];
  onOpen: OpenRecord;
}) {
  const byDay = new Map<string, LayoutRecord[]>();
  for (const record of records) {
    if (record.day) byDay.set(record.day, [...(byDay.get(record.day) ?? []), record]);
  }
  return (
    <div className="table-kit-calendar" role="region" aria-label={label}>
      <div className="table-kit-calendar-weekdays" aria-hidden="true">
        {weekdays.map((day) => (
          <span key={day}>{formatDay(day, { weekday: "short" })}</span>
        ))}
      </div>
      <ol>
        {monthWeeks(month).map((day) => {
          const here = byDay.get(day) ?? [];
          const className = [
            day.slice(0, 7) === month.slice(0, 7) ? "" : "is-outside",
            day === today ? "is-today" : "",
            here.length ? "" : "is-empty",
          ];
          return (
            <li
              key={day}
              className={className.filter(Boolean).join(" ") || undefined}
              aria-current={day === today ? "date" : undefined}
            >
              <time dateTime={day}>
                <span className="table-kit-calendar-number" aria-hidden="true">
                  {Number(day.slice(8))}
                </span>
                <span className="table-kit-calendar-name">
                  {formatDay(day, { weekday: "long", month: "long", day: "numeric" })}
                </span>
              </time>
              {here.length ? (
                <ul>
                  {here.map((record) => (
                    <li key={record.id} className="table-kit-chip">
                      <RecordLink record={record} onOpen={onOpen} />
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export interface TimelineLane {
  id: string;
  label: string;
  records: readonly LayoutRecord[];
}

/** How many day columns one record's name takes. */
const chipDays = 4;

/** Places each record on the first row where its name doesn't cover the one before it. */
export function timelineRows(records: readonly LayoutRecord[], start: string, days: number) {
  const ends: number[] = [];
  return [...records]
    .filter((record) => record.day && record.day >= start && daysBetween(start, record.day) < days)
    .sort((left, right) => (left.day ?? "").localeCompare(right.day ?? ""))
    .map((record) => {
      // Near the right edge the name grows to the left of its day instead of leaving the grid.
      const day = daysBetween(start, record.day ?? start);
      const from = Math.max(0, Math.min(day, days - chipDays));
      const free = ends.findIndex((end) => end <= from);
      const row = free === -1 ? ends.length : free;
      ends[row] = from + chipDays;
      return { record, column: from + 1, row: row + 1, isPulledLeft: from < day };
    });
}

/** Records along a row of days, in one lane for each value of a field. On a phone each lane reads as a list. */
export function RecordTimeline({
  label,
  start,
  days,
  today,
  lanes,
  onOpen,
}: {
  label: string;
  start: string;
  days: number;
  today: string;
  lanes: readonly TimelineLane[];
  onOpen: OpenRecord;
}) {
  const allDays = Array.from({ length: days }, (_, index) => addDays(start, index));
  const todayIndex = daysBetween(start, today);
  const style = {
    "--timeline-days": days,
    ...(todayIndex >= 0 && todayIndex < days ? { "--timeline-today": todayIndex } : {}),
  } as CSSProperties;
  return (
    // Focusable so the arrow keys can scroll the days sideways.
    <div className="table-kit-timeline" role="region" aria-label={label} tabIndex={0} style={style}>
      <div className="table-kit-timeline-days" aria-hidden="true">
        {allDays.map((day) => (
          <span key={day} className={day === today ? "is-today" : undefined}>
            {day === start || day.endsWith("-01") ? <b>{formatDay(day, { month: "short" })}</b> : null}
            {Number(day.slice(8))}
          </span>
        ))}
      </div>
      {lanes.map((lane) => (
        <section key={lane.id} className="table-kit-timeline-lane" aria-label={lane.label}>
          <h3>
            {lane.label} <small>{lane.records.length}</small>
          </h3>
          <ol className={todayIndex >= 0 && todayIndex < days ? "has-today" : undefined}>
            {timelineRows(lane.records, start, days).map(({ record, column, row, isPulledLeft }) => (
              <li
                key={record.id}
                className={`table-kit-chip${isPulledLeft ? " is-pulled-left" : ""}`}
                style={{ "--chip-column": `${column} / span ${chipDays}`, "--chip-row": row } as CSSProperties}
              >
                <time dateTime={record.day ?? undefined}>
                  {formatDay(record.day ?? start, { month: "short", day: "numeric" })}
                </time>
                <RecordLink record={record} onOpen={onOpen} />
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}
