import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { ViewRow, ViewRows, ViewRowsQuery, WorkspaceViewSummary } from "../../api";
import { useViewGroupPages, useViewRowsQuery, VIEW_ROWS_LIMIT } from "../../data/viewQueries";
import {
  addDays,
  addMonths,
  formatDay,
  monthWeeks,
  RecordBoard,
  RecordCalendar,
  RecordCards,
  RecordList,
  RecordTable,
  RecordTimeline,
  startOfWeek,
  today as currentDay,
  type LayoutRecord,
  type RecordPropertyDefinition,
  type TableRecord,
} from "../../table-kit";
import { groupLabel, layoutRecord, recordPath, viewFieldValue } from "./viewValues";

const boardCards = 20;
const timelineDays = 28;

const countOf = (count: number, noun: string) => `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`;

/** Reads a saved view's records. `day` is the place in time a Calendar or Timeline shows. */
export function useViewRecords(
  view: WorkspaceViewSummary,
  { day, term = "", pageSize = 50 }: { day: string; term?: string; pageSize?: number },
) {
  const layout = view.viewType;
  const range =
    layout === "Calendar"
      ? { from: monthWeeks(day)[0], to: monthWeeks(day).at(-1) ?? day }
      : layout === "Timeline"
        ? { from: startOfWeek(day), to: addDays(startOfWeek(day), timelineDays - 1) }
        : {};
  const query: ViewRowsQuery & { limit: number } = {
    limit: "from" in range ? VIEW_ROWS_LIMIT : pageSize,
    ...(term ? { search: term } : {}),
    ...(layout === "Board" ? { perGroup: boardCards } : range),
  };
  const rows = useViewRowsQuery(view.viewID, query);
  const data = rows.data?.pages[0];
  const loaded = useMemo(() => rows.data?.pages.flatMap((page) => page.rows) ?? [], [rows.data]);
  return { view, layout, day, term, range, rows, data, loaded };
}
type ViewRecordsAnswer = ReturnType<typeof useViewRecords>;

/** Moves a Calendar or Timeline in time. Other layouts have none. */
export function ViewDates({ answer, onDay }: { answer: ViewRecordsAnswer; onDay: (day: string) => void }) {
  const { layout, range, day } = answer;
  if (!("from" in range)) return null;
  return (
    <DateControls
      label={
        layout === "Calendar"
          ? formatDay(day, { month: "long", year: "numeric" })
          : `${formatDay(range.from ?? day, { month: "short", day: "numeric" })} to ${formatDay(range.to ?? day, { month: "short", day: "numeric", year: "numeric" })}`
      }
      unit={layout === "Calendar" ? "month" : "four weeks"}
      onPrevious={() => onDay(layout === "Calendar" ? addMonths(day, -1) : addDays(startOfWeek(day), -timelineDays))}
      onToday={() => onDay(currentDay())}
      onNext={() => onDay(layout === "Calendar" ? addMonths(day, 1) : addDays(startOfWeek(day), timelineDays))}
    />
  );
}

/** A saved view's records in its own layout, or why they can't be shown. A record opens on its own page. */
export function ViewRecords({
  answer,
  onOpenSettings,
  settingsLabel = "Open View settings",
}: {
  answer: ViewRecordsAnswer;
  onOpenSettings: () => void;
  settingsLabel?: string;
}) {
  const navigate = useNavigate();
  const { view, layout, day, term, range, rows, data, loaded } = answer;
  const today = currentDay();
  const open = (record: LayoutRecord) => void navigate(record.href);

  // The API refuses a board or a calendar whose field is gone with 422; the settings say which one to choose.
  const needs =
    rows.error && "status" in rows.error && rows.error.status === 422
      ? layout === "Board"
        ? "Choose the field this board groups by."
        : layout === "Calendar" || layout === "Timeline"
          ? "Choose the date field that places records."
          : undefined
      : undefined;

  return (
    <>
      {data?.notices.length ? (
        <ul className="saved-view-notices" aria-label="About this view">
          {data.notices.map((notice) => (
            <li key={notice}>{notice}</li>
          ))}
        </ul>
      ) : null}
      <p className="table-kit-visually-hidden" role="status">
        {rows.isPending ? "Loading records…" : data && !rows.isPlaceholderData ? countOf(data.total, "record") : ""}
      </p>

      {needs ? (
        <div className="saved-view-message">
          <p>{needs}</p>
          <button type="button" className="table-kit-more" onClick={onOpenSettings}>
            {settingsLabel}
          </button>
        </div>
      ) : rows.error && !data ? (
        <div className="saved-view-message" role="alert">
          <p>Couldn't load this view: {rows.error.message}</p>
          <button type="button" className="table-kit-more" onClick={() => void rows.refetch()}>
            Try again
          </button>
        </div>
      ) : !data ? (
        <p className="saved-view-message" aria-hidden="true">
          Loading records…
        </p>
      ) : (
        <div className="saved-view-content" aria-busy={rows.isPlaceholderData}>
          {rows.error ? (
            <p className="wireframe-system-error" role="alert">
              These records may be out of date: {rows.error.message}
            </p>
          ) : null}
          {data.total === 0 && !("from" in range) ? (
            <p className="saved-view-message">
              {term ? `No record matches “${term}”.` : "No record matches this view yet."}
            </p>
          ) : layout === "Board" ? (
            <Board key={term} view={view} data={data} search={term} onOpen={open} />
          ) : layout === "Calendar" ? (
            <RecordCalendar
              label={`${view.name}, ${formatDay(day, { month: "long", year: "numeric" })}`}
              month={day}
              today={today}
              records={loaded.map((row) => layoutRecord(row, data))}
              onOpen={open}
            />
          ) : layout === "Timeline" ? (
            <Timeline
              label={view.name}
              start={range.from ?? day}
              today={today}
              data={data}
              rows={loaded}
              onOpen={open}
            />
          ) : layout === "Gallery" ? (
            <RecordCards
              label={`${view.name} records`}
              records={loaded.map((row) => layoutRecord(row, data))}
              onOpen={open}
            />
          ) : (
            <Records layout={layout} data={data} rows={loaded} onOpen={(row) => void navigate(recordPath(row))} />
          )}
          {"from" in range && data.total === 0 ? (
            <p className="saved-view-message">
              {term ? `No record matches “${term}” in these dates.` : "No record falls in these dates."}
            </p>
          ) : null}
          {rows.hasNextPage ? (
            <button
              type="button"
              className="table-kit-more"
              aria-disabled={rows.isFetchingNextPage}
              onClick={() => {
                if (!rows.isFetchingNextPage) void rows.fetchNextPage();
              }}
            >
              {rows.isFetchingNextPage
                ? "Loading…"
                : `Show more (${(data.total - loaded.length).toLocaleString()} left)`}
            </button>
          ) : null}
          {"from" in range && data.undated > 0 ? (
            <p className="saved-view-note">{countOf(data.undated, "record")} without a date can't be placed here.</p>
          ) : null}
        </div>
      )}
    </>
  );
}

function DateControls({
  label,
  unit,
  onPrevious,
  onToday,
  onNext,
}: {
  label: string;
  unit: string;
  onPrevious: () => void;
  onToday: () => void;
  onNext: () => void;
}) {
  return (
    <div className="saved-view-dates" role="group" aria-label="Dates">
      <button type="button" className="workspace-toolbar-button" aria-label={`Previous ${unit}`} onClick={onPrevious}>
        ‹
      </button>
      <button type="button" className="workspace-toolbar-button is-labelled saved-view-today" onClick={onToday}>
        Today
      </button>
      <button type="button" className="workspace-toolbar-button" aria-label={`Next ${unit}`} onClick={onNext}>
        ›
      </button>
      <h3 aria-live="polite">{label}</h3>
    </div>
  );
}

type OpenRecord = (record: LayoutRecord) => void;
/** The API reads records without a value as the group `""`. */
const groupID = (group: { value?: string | null }) => group.value ?? "";

function Board({
  view,
  data,
  search,
  onOpen,
}: {
  view: WorkspaceViewSummary;
  data: ViewRows;
  search: string;
  onOpen: OpenRecord;
}) {
  const [asked, setAsked] = useState<Record<string, number>>({});
  const pages = Object.entries(asked).flatMap(([group, count]) =>
    Array.from({ length: count }, (_, index) => ({ group, offset: boardCards * (index + 1) })),
  );
  const more = useViewGroupPages(view.viewID, pages, { limit: boardCards, ...(search ? { search } : {}) });
  const columns = data.groups.map((group) => {
    const id = groupID(group);
    const own = pages.flatMap((page, index) => (page.group === id ? [more[index]] : []));
    const failed = own.find((page) => page.isError);
    const seen = new Set<string>();
    const records = [data.rows.filter((row) => (row.group ?? "") === id), ...own.map((page) => page.data?.rows ?? [])]
      .flat()
      .map((row) => layoutRecord(row, data))
      // A record that moved up a page while the board was open is listed once.
      .filter((record) => !seen.has(record.id) && seen.add(record.id));
    return {
      id,
      label: groupLabel(data, group),
      total: group.total,
      records,
      isLoading: own.some((page) => page.isFetching && !page.data),
      error: failed ? `Couldn't load more: ${failed.error?.message}` : undefined,
      retry: failed?.refetch,
    };
  });
  const shown = data.groups.reduce((sum, group) => sum + group.total, 0);
  return (
    <>
      <RecordBoard
        label={`${view.name} board`}
        columns={columns}
        onOpen={onOpen}
        onShowMore={(id) => {
          const retry = columns.find((column) => column.id === id)?.retry;
          if (retry) void retry();
          else setAsked((current) => ({ ...current, [id]: (current[id] ?? 0) + 1 }));
        }}
      />
      {shown < data.total ? (
        <p className="saved-view-note">
          Only the first {data.groups.length} columns are shown. Group by a field with fewer values to see every record.
        </p>
      ) : null}
    </>
  );
}

function Timeline({
  label,
  start,
  today,
  data,
  rows,
  onOpen,
}: {
  label: string;
  start: string;
  today: string;
  data: ViewRows;
  rows: readonly ViewRow[];
  onOpen: OpenRecord;
}) {
  const records = (own: readonly ViewRow[]) => own.map((row) => layoutRecord(row, data));
  const lanes = data.groupByField
    ? data.groups.map((group) => ({
        id: groupID(group),
        label: groupLabel(data, group),
        records: records(rows.filter((row) => (row.group ?? "") === groupID(group))),
      }))
    : [{ id: "all", label: "Records", records: records(rows) }];
  return (
    <RecordTimeline
      label={`${label} timeline`}
      start={start}
      days={timelineDays}
      today={today}
      lanes={lanes}
      onOpen={onOpen}
    />
  );
}

/** Table and List, through the same renderers the tables use. */
function Records({
  layout,
  data,
  rows,
  onOpen,
}: {
  layout: string;
  data: ViewRows;
  rows: readonly ViewRow[];
  onOpen: (row: ViewRow) => void;
}) {
  const items = useMemo(() => rows.map((row) => ({ row, card: layoutRecord(row, data) })), [data, rows]);
  const records: TableRecord<ViewRow>[] = items.map(({ row, card }) => ({
    id: card.id,
    source: row,
    title: card.title,
    subtitle: card.source,
    icon: card.title.slice(0, 1).toUpperCase(),
  }));
  const cards = new Map(items.map(({ row, card }) => [row, card]));
  const properties: RecordPropertyDefinition<ViewRow>[] = [
    ...(layout !== "List"
      ? [
          {
            id: "title",
            label: "Name",
            primary: true,
            getValue: (row: ViewRow) => ({
              display: (
                // A row opens on a click anywhere; this link lets the keyboard open it too.
                <a
                  className="table-kit-record-link"
                  href={cards.get(row)?.href}
                  onClick={(event) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey) event.stopPropagation();
                    else event.preventDefault();
                  }}
                >
                  {cards.get(row)?.title}
                </a>
              ),
            }),
          },
        ]
      : []),
    ...(data.sources.length > 1
      ? [
          {
            id: "source-table",
            label: "Table",
            getValue: (row: ViewRow) => ({ display: cards.get(row)?.source ?? "—" }),
          },
        ]
      : []),
    ...data.fields
      .filter((field) => field.isVisible)
      .map((field) => ({
        id: `field:${field.key}`,
        label: field.name,
        getValue: (row: ViewRow) => ({ raw: row.fields[field.key], display: viewFieldValue(field, row) ?? "—" }),
      })),
  ];
  const Renderer = layout === "List" ? RecordList : RecordTable;
  return (
    <Renderer
      records={records}
      properties={properties}
      onExpansionChange={(id) => {
        const item = items.find(({ card }) => card.id === id);
        if (item) onOpen(item.row);
      }}
    />
  );
}
