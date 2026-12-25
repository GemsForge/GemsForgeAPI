import type { QueryClient } from "@tanstack/react-query";
import type { WorkspaceBlock, WorkspaceViewSummary } from "../../api";
import { cardRowsOptions, viewSummaryOptions } from "../../data/viewQueries";
import { recordsAnswer, tileQuestions, tilesAnswer, togetherQuestion } from "../dashboard-cards/cardAnswer";
import { cardDefinition } from "../dashboard-cards/cardDefinitions";
import { chooseFields, isCardBlock, readCardSettings, type CardSettings } from "../dashboard-cards/cardSettings";
import type { CardBody, CardContent, CardKind, CardStatus } from "../dashboard-cards/cardTypes";

/**
 * Reads dashboard cards for the Mac app's menu bar item (#677) and desktop widgets (#772), with the
 * dashboard's own code, so none of them can show a different number.
 */

/** Cut between whole characters: half an emoji makes the host reject the summary. */
export const short = (text: string, limit: number = 60) => {
  const characters = [...text];
  if (characters.length <= limit) return text;
  const kept = characters.slice(0, limit - 1).join("");
  return `${kept.trimEnd()}…`;
};

/**
 * Every read answers or fails at once. React Query holds a retry until its window is in view, so in a
 * minimized window one failed read would leave the menu waiting.
 */
export const atOnce = { staleTime: 0, retry: false } as const;

const countText = (count: number) => count.toLocaleString("en-GB");
export const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A page's cards, in the page's order. */
export const cardsOn = (blocks: readonly WorkspaceBlock[]) =>
  blocks
    .map(({ blockID, kind, props, viewID, notebookID }) => ({ blockID, kind, props, extra: { viewID, notebookID } }))
    .filter(isCardBlock)
    .map((block) => ({ blockID: block.blockID, settings: readCardSettings(block) }));

/** `cut` says so when the card counts only a view's first records, and `failed` is a read that got no answer. */
export type Answer = { content: CardContent | null; problem?: string; cut?: string; failed?: true };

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
  const isCut = records.rows.length < records.total && !settings.together;
  return {
    content: recordsAnswer(settings, records, fields, total, view.name, now),
    ...(isCut ? { cut: ` (first ${countText(records.rows.length)} of ${countText(records.total)} records)` } : {}),
  };
}

/** One card that can't be read says why on its own line, as on the dashboard, and the others still answer. */
export const readLine = (...card: Parameters<typeof readCard>): Promise<Answer> =>
  readCard(...card).catch((error: unknown) => ({ content: null, problem: reasonOf(error), failed: true }));

export const bodyOf = <Kind extends CardKind>({ content }: Answer, kind: Kind) =>
  content?.body.kind === kind ? (content.body as Extract<CardBody, { kind: Kind }>) : undefined;

/** A status word comes from the owner's own options, so it can be any length. */
export const shortStatus = ({ word, tone }: CardStatus): CardStatus => ({ word: short(word, 30), tone });

/** The status that speaks for the whole card: its most urgent item's, as each card lists that one first. */
export function headlineStatus(kind: CardKind, answer: Answer): CardStatus | undefined {
  if (answer.problem) return undefined;
  const body = answer.content?.body;
  // Nothing left to do is good news, but only once the card could be worked out.
  if (!body) return kind === "NeedsYou" ? { word: "All clear", tone: "ok" } : undefined;
  const status =
    body.kind === "NeedsYou" || body.kind === "Countdown"
      ? body.items[0]?.status
      : body.kind === "Meter"
        ? body.meters[0]?.status
        : body.kind === "StatusTable"
          ? body.rows[0]?.status
          : body.kind === "Freshness"
            ? body.status
            : undefined;
  return status ? shortStatus(status) : undefined;
}
