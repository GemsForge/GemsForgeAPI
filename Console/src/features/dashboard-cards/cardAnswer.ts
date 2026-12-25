import type { ViewSummary, ViewSummaryQuery, WorkspaceViewSummary } from "../../api";
import type { ViewQuestion } from "../../data/viewQueries";
import { cardContent, meterContent, meterOf, tileRowContent, type CardRecords } from "./cardData";
import type { CardSettings, ChosenFields, TileSettings } from "./cardSettings";
import type { CardContent } from "./cardTypes";

/**
 * How a saved card's settings and its views' answers become what it says. The card on a dashboard and
 * the menu bar item both use these, so they can't show different numbers (#677).
 */

/** The total a Meter that adds up every record asks the API for. Null for every other card. */
export function togetherQuestion(
  { kind, together, viewID }: CardSettings,
  { usedField, totalField }: ChosenFields,
): ViewQuestion | null {
  return kind === "Meter" && together && viewID && usedField && totalField
    ? { viewID, query: { function: "used", field: usedField.key, totalField: totalField.key } }
    : null;
}

/** What a card that reads one view's records says. A Tile row has none; see `tilesAnswer`. */
export function recordsAnswer(
  { kind, together }: CardSettings,
  records: CardRecords,
  fields: ChosenFields,
  total: ViewSummary | undefined,
  viewName: string | undefined,
  now: Date,
): CardContent | null {
  if (kind === "TileRow") return null;
  if (kind !== "Meter" || !together) return cardContent(kind, records, fields, now);
  if (!total || total.rowCount === 0) return null;
  const item = { id: "all", title: viewName || "Everything" };
  return meterContent([meterOf(item, total.value, total.total ?? null, fields.usedField)]);
}

/** The API's question for a tile, or null while its settings are unfinished. */
export function tileQuery({ viewID, function: kind, field, equals }: TileSettings): ViewSummaryQuery | null {
  if (!viewID) return null;
  if (kind === "count") return { function: "count" };
  if (!field) return null;
  if (kind === "sum") return { function: "sum", field };
  return equals ? { function: "used", field, equals } : null;
}

type Views = readonly WorkspaceViewSummary[] | undefined;
const viewOf = (tile: TileSettings, views: Views) => views?.find((item) => item.viewID === tile.viewID);

/** What each tile asks. A view that is gone isn't asked again on every visit. */
export const tileQuestions = (tiles: readonly TileSettings[], views: Views): Array<ViewQuestion | null> =>
  tiles.map((tile) => {
    const query = tileQuery(tile);
    return query && (!views || viewOf(tile, views)) ? { viewID: tile.viewID, query } : null;
  });

/** What a Tile row says, from the answers to `tileQuestions` in the same order. */
export const tilesAnswer = (
  tiles: readonly TileSettings[],
  views: Views,
  answers: ReadonlyArray<{ data?: ViewSummary; error?: Error | null }>,
): CardContent | null =>
  tileRowContent(
    tiles.map((tile, index) => ({
      id: tile.id,
      label: tile.label || viewOf(tile, views)?.name || "Untitled",
      function: tile.function,
      answer: answers[index].data ?? null,
      note:
        views && !viewOf(tile, views)
          ? "Its view is gone"
          : tileQuery(tile) === null
            ? "Not set up yet"
            : answers[index].error?.message,
    })),
  );
