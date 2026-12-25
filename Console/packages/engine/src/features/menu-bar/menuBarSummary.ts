import type { QueryClient } from "@tanstack/react-query";
import { api, type WorkspacePage } from "../../api";
import { tableRegistryQueryKeys } from "../../data/tableRegistryQueries";
import { workflowQueryKeys } from "../../data/workflowQueries";
import { workspaceQueryKeys } from "../../data/workspaceQueries";
import { cardDefinition } from "../dashboard-cards/cardDefinitions";
import type { CardSettings } from "../dashboard-cards/cardSettings";
import type { CardKind, CardStatus } from "../dashboard-cards/cardTypes";
import { collectionEntries, collectionTitle } from "../workspace/workspaceTargets";
import { atOnce, bodyOf, cardsOn, headlineStatus, readLine, reasonOf, short, type Answer } from "./cardReader";

/** Something the menu bar can list: a dashboard to read, or a table to log to. */
export interface MenuBarChoice {
  id: string;
  title: string;
}

/**
 * What the Mac's menu bar item shows (#677). The Console works it out from the chosen dashboard's own
 * cards and hands it to the native host, which only draws it.
 */
export interface MenuBarSummary {
  /** `choose` waits for the owner to pick a dashboard, `none` has none to pick, and `closed` is signed out. */
  state: "ready" | "choose" | "none" | "closed" | "failed";
  /** Why the last refresh failed. */
  message?: string;
  dashboards: MenuBarChoice[];
  dashboardID?: string;
  tables: MenuBarChoice[];
  /** From the first Needs you card. `count` is left out when the card can't be worked out. */
  needs?: { count?: number; text: string };
  /** From the first Meter or Tile row card. */
  number?: string;
  /** From the first Day timeline or Countdown card. */
  next?: string;
  /** Each line's status, in the word and colour its card uses. A line whose card has no status is left out. */
  status?: { needs?: CardStatus; number?: CardStatus; next?: CardStatus };
}

/** This older table can be read but has no New record, so Log leaves it out. */
const readOnlyTable = "ServiceLogoAssets";

/** The bridge carries at most 16 KB, so lists and names are kept short. */
const limits = { dashboards: 20, tables: 30, text: 200 } as const;

function needsLine(answer: Answer): MenuBarSummary["needs"] {
  if (answer.problem) return { text: answer.problem };
  return {
    count: bodyOf(answer, "NeedsYou")?.items.length ?? 0,
    text: answer.content?.finding ?? cardDefinition("NeedsYou").empty,
  };
}

function numberLine(kind: CardKind, answer: Answer): string {
  const [meter] = bodyOf(answer, "Meter")?.meters ?? [];
  if (meter)
    return meter.percent === null ? `${short(meter.title)}: ${meter.used}` : `${short(meter.title)}: ${meter.percent}%`;
  const tile = bodyOf(answer, "TileRow")?.tiles.find((item) => item.value !== null);
  if (tile) return `${short(tile.label)}: ${tile.value}`;
  return answer.problem ?? answer.content?.finding ?? cardDefinition(kind).empty;
}

function nextLine(kind: CardKind, answer: Answer): string {
  const day = bodyOf(answer, "DayTimeline");
  const event = day?.events.find((item) => item.minutes >= day.now);
  if (event) return `${short(event.title)} at ${event.time}`;
  const [due] = bodyOf(answer, "Countdown")?.items ?? [];
  if (due) return `${short(due.title)}: ${due.count.toLowerCase()}`;
  return answer.problem ?? answer.content?.finding ?? cardDefinition(kind).empty;
}

/** The dashboard to read: the chosen one, or the only one. Never a guess between several. */
export function chosenDashboard(dashboards: readonly WorkspacePage[], chosenID: string): WorkspacePage | undefined {
  return dashboards.find((page) => page.pageID === chosenID) ?? (dashboards.length === 1 ? dashboards[0] : undefined);
}

export const closedSummary: MenuBarSummary = { state: "closed", dashboards: [], tables: [] };

export async function loadMenuBarSummary(
  client: QueryClient,
  chosenID: string,
  now: () => Date = () => new Date(),
): Promise<MenuBarSummary> {
  const lists: Pick<MenuBarSummary, "dashboards" | "tables" | "dashboardID"> = { dashboards: [], tables: [] };
  try {
    const [pages, views, tables, custom] = await Promise.all([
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
      client.fetchQuery({
        queryKey: tableRegistryQueryKeys.tables,
        queryFn: ({ signal }) => api.listTables(signal),
        retry: false,
      }),
      client.fetchQuery({
        queryKey: workflowQueryKeys.schemaPageTables,
        queryFn: ({ signal }) => api.getSchemaPageTables(signal),
        retry: false,
      }),
    ]);
    const dashboards = pages.filter((page) => page.layout === "Dashboard");
    const page = chosenDashboard(dashboards, chosenID);
    lists.tables = collectionEntries(custom.tables)
      .filter(({ tableName }) => tableName !== readOnlyTable)
      .slice(0, limits.tables)
      .map(({ tableName }) => ({ id: tableName, title: short(collectionTitle(tableName, tables)) }));
    // The chosen one is always listed, however many there are.
    lists.dashboards = [...dashboards]
      .sort((left, right) => Number(right === page) - Number(left === page))
      .slice(0, limits.dashboards)
      .map(({ pageID, title }) => ({ id: pageID, title: short(title) }));
    if (!page) return { ...lists, state: dashboards.length === 0 ? "none" : "choose" };
    lists.dashboardID = page.pageID;

    const cards = cardsOn(await api.listPageBlocks(page.pageID)).map(({ settings }) => settings);
    const first = (...kinds: CardKind[]) => cards.find((card) => kinds.includes(card.kind));
    const [needs, number, next] = [first("NeedsYou"), first("Meter", "TileRow"), first("DayTimeline", "Countdown")];
    const read = (card: CardSettings | undefined) => card && readLine(client, card, views, now());
    const [needsAnswer, numberAnswer, nextAnswer] = await Promise.all([read(needs), read(number), read(next)]);
    const answers = [needsAnswer, numberAnswer, nextAnswer].filter((answer) => answer !== undefined);
    if (answers.length > 0 && answers.every((answer) => answer.failed))
      return { ...lists, state: "failed", message: short(answers[0].problem ?? "", limits.text) };
    const needed = needsAnswer && needsLine(needsAnswer);
    const line = (text: string, answer: Answer) => short(text, limits.text) + (answer.cut ?? "");
    return {
      ...lists,
      state: "ready",
      ...(needed && needsAnswer ? { needs: { ...needed, text: line(needed.text, needsAnswer) } } : {}),
      ...(number && numberAnswer ? { number: line(numberLine(number.kind, numberAnswer), numberAnswer) } : {}),
      ...(next && nextAnswer ? { next: line(nextLine(next.kind, nextAnswer), nextAnswer) } : {}),
      status: {
        needs: needs && needsAnswer && headlineStatus(needs.kind, needsAnswer),
        number: number && numberAnswer && headlineStatus(number.kind, numberAnswer),
        next: next && nextAnswer && headlineStatus(next.kind, nextAnswer),
      },
    };
  } catch (error) {
    return { ...lists, state: "failed", message: short(reasonOf(error), limits.text) };
  }
}
