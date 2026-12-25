import type { QueryClient } from "@tanstack/react-query";
import { api, type WorkspaceBlock, type WorkspacePage, type WorkspaceViewSummary } from "../../api";
import { tableRegistryQueryKeys } from "../../data/tableRegistryQueries";
import { cardRowsOptions, viewSummaryOptions } from "../../data/viewQueries";
import { workflowQueryKeys } from "../../data/workflowQueries";
import { workspaceQueryKeys } from "../../data/workspaceQueries";
import { recordsAnswer, tileQuestions, tilesAnswer, togetherQuestion } from "../dashboard-cards/cardAnswer";
import { cardDefinition } from "../dashboard-cards/cardDefinitions";
import { chooseFields, isCardBlock, readCardSettings, type CardSettings } from "../dashboard-cards/cardSettings";
import type { CardBody, CardContent, CardKind, Tone } from "../dashboard-cards/cardTypes";
import { collectionEntries, collectionTitle } from "../workspace/workspaceTargets";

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
  /** The colour the dashboard gives each line's status. A line whose card has no status is left out. */
  tones?: { needs?: Tone; number?: Tone; next?: Tone };
}

/** This older table can be read but has no New record, so Log leaves it out. */
const readOnlyTable = "ServiceLogoAssets";

/** The bridge carries at most 16 KB, so lists and names are kept short. */
const limits = { dashboards: 20, tables: 30, title: 60, text: 200 } as const;
const short = (text: string, limit: number = limits.title) =>
  text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;

/**
 * Every read answers or fails at once. React Query holds a retry until its window is in view, so in a
 * minimized window one failed read would leave the menu waiting.
 */
const atOnce = { staleTime: 0, retry: false } as const;

const cardOf = (block: WorkspaceBlock) => ({
  kind: block.kind,
  props: block.props,
  extra: { viewID: block.viewID, notebookID: block.notebookID },
});

type Answer = { content: CardContent | null; problem?: string };

/** Reads one card's views again, through the cache the dashboard's own cards read from. */
async function readCard(
  client: QueryClient,
  settings: CardSettings,
  views: readonly WorkspaceViewSummary[],
  now: Date,
): Promise<Answer> {
  const { kind, viewID, tiles } = settings;
  if (kind === "TileRow") {
    const answers = await Promise.all(
      tileQuestions(tiles, views).map(async (question) => {
        if (!question) return {};
        try {
          return { data: await client.fetchQuery({ ...viewSummaryOptions(question), ...atOnce }) };
        } catch (error) {
          return { error: error instanceof Error ? error : new Error(String(error)) };
        }
      }),
    );
    const failed = answers.every((answer) => !answer.data) && answers.find((answer) => answer.error);
    if (failed) throw failed.error;
    return { content: tilesAnswer(tiles, views, answers) };
  }
  const view = views.find((item) => item.viewID === viewID);
  if (!viewID || !view)
    return { content: null, problem: viewID ? "The view this card read is gone." : "This card has no view yet." };
  const records = await client.fetchQuery({ ...cardRowsOptions(viewID), ...atOnce });
  const { fields, problem } = chooseFields(cardDefinition(kind).roles, settings.fields, records.fields);
  if (problem) return { content: null, problem };
  const question = togetherQuestion(settings, fields);
  const total = question ? await client.fetchQuery({ ...viewSummaryOptions(question), ...atOnce }) : undefined;
  return { content: recordsAnswer(settings, records, fields, total, view.name, now) };
}

const bodyOf = <Kind extends CardKind>({ content }: Answer, kind: Kind) =>
  content?.body.kind === kind ? (content.body as Extract<CardBody, { kind: Kind }>) : undefined;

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
    return meter.percent === null
      ? `${short(meter.title)}: ${meter.used}`
      : `${short(meter.title)}: ${meter.percent}%, ${meter.status.word.toLowerCase()}`;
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

/** The most urgent item's status. Nothing left to do is good news, but only once the card could be worked out. */
function needsTone(answer: Answer): Tone | undefined {
  if (answer.problem) return undefined;
  const items = bodyOf(answer, "NeedsYou")?.items ?? [];
  // The card lists the most urgent first, so the first one speaks for the line.
  return items.length === 0 ? "ok" : items[0].status?.tone;
}

const numberTone = (answer: Answer) => bodyOf(answer, "Meter")?.meters[0]?.status.tone;
const nextTone = (answer: Answer) => bodyOf(answer, "Countdown")?.items[0]?.status.tone;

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

    const cards = (await api.listPageBlocks(page.pageID)).map(cardOf).filter(isCardBlock).map(readCardSettings);
    const first = (...kinds: CardKind[]) => cards.find((card) => kinds.includes(card.kind));
    const [needs, number, next] = [first("NeedsYou"), first("Meter", "TileRow"), first("DayTimeline", "Countdown")];
    const read = (card: CardSettings | undefined) => card && readCard(client, card, views, now());
    const [needsAnswer, numberAnswer, nextAnswer] = await Promise.all([read(needs), read(number), read(next)]);
    const needed = needsAnswer && needsLine(needsAnswer);
    return {
      ...lists,
      state: "ready",
      ...(needed ? { needs: { ...needed, text: short(needed.text, limits.text) } } : {}),
      ...(number && numberAnswer ? { number: short(numberLine(number.kind, numberAnswer), limits.text) } : {}),
      ...(next && nextAnswer ? { next: short(nextLine(next.kind, nextAnswer), limits.text) } : {}),
      tones: {
        needs: needsAnswer && needsTone(needsAnswer),
        number: numberAnswer && numberTone(numberAnswer),
        next: nextAnswer && nextTone(nextAnswer),
      },
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ...lists, state: "failed", message: short(reason, limits.text) };
  }
}
