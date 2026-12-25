import type { QueryClient } from "@tanstack/react-query";
import { api } from "../../api";
import { workspaceQueryKeys } from "../../data/workspaceQueries";
import { cardDefinition } from "../dashboard-cards/cardDefinitions";
import type { CardBody, CardStatus } from "../dashboard-cards/cardTypes";
import { atOnce, cardsOn, headlineStatus, readLine, short, shortStatus } from "./cardReader";

/** One line of a widget. `fraction` draws a bar, from 0 to 1. */
export interface WidgetRow {
  title: string;
  value?: string;
  status?: CardStatus;
  fraction?: number;
}

/**
 * One dashboard card as plain text, for the Mac's desktop widgets (#772). The host saves it and the
 * widget only draws it; `GemLifeHost/WidgetCards.swift` reads the same shape.
 */
export interface WidgetCard {
  id: string;
  dashboardID: string;
  dashboard: string;
  question: string;
  finding: string;
  status?: CardStatus;
  rows: WidgetRow[];
  /** How many rows the card has, which can be more than `rows` holds. */
  total: number;
}

/** A large widget has room for seven rows. */
const limits = { cards: 60, rows: 7, value: 40, finding: 200 } as const;

const share = (part: number, whole: number) => (whole > 0 ? Math.min(1, Math.max(0, part / whole)) : 0);

/** Every row of a card, in the card's own order and words. */
export function rowsOf(body: CardBody): WidgetRow[] {
  switch (body.kind) {
    case "NeedsYou":
      return body.items.map(({ title, why, status }) => ({ title, value: why, status }));
    case "StatusTable":
      return body.rows.map(({ title, status }) => ({ title, status }));
    case "TileRow":
      return body.tiles.map(({ label, value, note }) => ({ title: label, value: value ?? note ?? "—" }));
    case "Meter":
      return body.meters.map(({ title, percent, used, status }) => ({
        title,
        value: percent === null ? used : `${percent}%`,
        status,
        ...(percent === null ? {} : { fraction: share(percent, 100) }),
      }));
    case "Recap":
      return body.columns.flatMap(({ status, items }) => items.map(({ title }) => ({ title, status })));
    case "Countdown":
      return body.items.map(({ title, count, status }) => ({ title, value: count, status }));
    case "DayTimeline": {
      const events = body.events.map(({ title, time, minutes }) => ({ title, value: time, minutes }));
      // What is still to come leads. A widget has no room to show the whole day.
      const [left, past] = [true, false].map((isLeft) =>
        events
          .filter(({ minutes }) => minutes >= body.now === isLeft)
          .map(({ title, value }) => (isLeft ? { title, value } : { title, value: `${value}, passed` })),
      );
      return [...left, ...body.allDay.map(({ title }) => ({ title, value: "All day" })), ...past];
    }
    case "Bars": {
      const most = Math.max(...body.bars.map(({ value }) => value));
      return body.bars.map(({ title, text, value }) => ({ title, value: text, fraction: share(value, most) }));
    }
    case "StackedBar": {
      const all = body.segments.reduce((sum, { count }) => sum + count, 0);
      return body.segments.map(({ status, count }) => ({
        title: status.word,
        value: String(count),
        status,
        fraction: share(count, all),
      }));
    }
    case "Matrix":
      return body.rows.map(({ title, cells }) => ({
        title,
        value: `On in ${cells.filter((cell) => cell?.tone === "ok").length} of ${body.places.length}`,
      }));
    case "Lanes":
      return body.rows.map(({ title, at }) => ({ title, value: body.steps[at] ?? "No step" }));
    case "QandA":
      return body.items.map(({ title, answer }) => ({ title, value: answer ?? "No answer yet" }));
    case "Freshness":
      return body.stamp ? [{ title: "Last change", value: body.stamp }] : [];
  }
}

const shortRow = ({ title, value, status, fraction }: WidgetRow): WidgetRow => ({
  title: short(title),
  ...(value ? { value: short(value, limits.value) } : {}),
  ...(status ? { status: shortStatus(status) } : {}),
  ...(fraction === undefined ? {} : { fraction }),
});

/**
 * Every card on every dashboard, so Edit Widget can offer them all. Answers with nothing when no card
 * could be read, and the widgets then keep their last numbers and the time those were read.
 */
export async function loadWidgetCards(
  client: QueryClient,
  now: () => Date = () => new Date(),
): Promise<WidgetCard[] | undefined> {
  try {
    const [pages, views] = await Promise.all([
      client.fetchQuery({
        queryKey: workspaceQueryKeys.pages,
        queryFn: ({ signal }) => api.listWorkspacePages(signal),
        ...atOnce,
      }),
      client.fetchQuery({
        queryKey: workspaceQueryKeys.views,
        queryFn: ({ signal }) => api.listViews(signal),
        ...atOnce,
      }),
    ]);
    const cards: WidgetCard[] = [];
    let failed = 0;
    // One dashboard at a time, so a refresh in the background never floods the API.
    for (const { pageID, title } of pages.filter((page) => page.layout === "Dashboard")) {
      const found = cardsOn(await api.listPageBlocks(pageID)).slice(0, limits.cards - cards.length);
      const answers = await Promise.all(found.map(({ settings }) => readLine(client, settings, views, now())));
      failed += answers.filter((answer) => answer.failed).length;
      cards.push(
        ...found.map(({ blockID, settings }, index) => {
          const answer = answers[index];
          const rows = answer.content ? rowsOf(answer.content.body) : [];
          const finding = answer.problem ?? answer.content?.finding ?? cardDefinition(settings.kind).empty;
          const status = headlineStatus(settings.kind, answer);
          return {
            id: blockID,
            dashboardID: pageID,
            dashboard: short(title),
            question: short(settings.question),
            finding: short(finding, limits.finding) + (answer.cut ?? ""),
            ...(status ? { status } : {}),
            rows: rows.slice(0, limits.rows).map(shortRow),
            total: rows.length,
          };
        }),
      );
      if (cards.length >= limits.cards) break;
    }
    return cards.length > 0 && failed === cards.length ? undefined : cards;
  } catch {
    return undefined;
  }
}
