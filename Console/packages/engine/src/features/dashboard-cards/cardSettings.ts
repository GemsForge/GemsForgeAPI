import type { EditorBlock } from "@gemsforge/editor";
import type { ViewField } from "../../api";
import { cardDefinition, type FieldRole, type FieldRoleKey } from "./cardDefinitions";
import { cardKinds, type CardKind, type CardSize } from "./cardTypes";

/**
 * How a card is saved: a `Metric` block, a kind the database has allowed since the block tables were
 * made, whose `props.card` names the card. The view is the block's own `viewID`, so deleting the view
 * clears it.
 */
export const cardBlockKind = "Metric";

export const tileFunctions = ["count", "sum", "share"] as const;
export type TileFunction = (typeof tileFunctions)[number];

/** One number of a Tile row. `share` is how many of the records have `equals` in `field`. */
export interface TileSettings {
  id: string;
  label: string;
  viewID: string;
  function: TileFunction;
  field: string;
  equals: string;
}
export const tileLimits = { least: 1, most: 6 } as const;

export interface CardSettings {
  kind: CardKind;
  question: string;
  size: CardSize;
  viewID: string | null;
  /** The field for each role. Left out, the best fit is used; empty means none. */
  fields: Partial<Record<FieldRoleKey, string>>;
  tiles: TileSettings[];
  /** A Meter that adds up every record instead of showing one meter for each. */
  together: boolean;
}

const isCardKind = (value: unknown): value is CardKind => (cardKinds as readonly unknown[]).includes(value);
const textOf = (value: unknown) => (typeof value === "string" ? value : "");
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

export const isCardBlock = (block: Pick<EditorBlock, "kind" | "props">) =>
  block.kind === cardBlockKind && isCardKind(block.props.card);

/** Reads a saved card. Anything it doesn't know falls back to the card's own defaults. */
export function readCardSettings(block: Pick<EditorBlock, "props" | "extra">): CardSettings {
  const { card, question, size, fields, tiles, together } = block.props;
  const kind = isCardKind(card) ? card : "StatusTable";
  const definition = cardDefinition(kind);
  const saved = isRecord(fields) ? fields : {};
  return {
    kind,
    question: textOf(question).trim() || definition.question,
    size: size === "S" || size === "M" || size === "L" ? size : definition.size,
    viewID: textOf(block.extra?.viewID) || null,
    fields: Object.fromEntries(
      definition.roles.flatMap(({ key }) => (typeof saved[key] === "string" ? [[key, saved[key]]] : [])),
    ),
    tiles: (Array.isArray(tiles) ? tiles : [])
      .filter(isRecord)
      .slice(0, tileLimits.most)
      .map((tile, index) => ({
        id: textOf(tile.id) || String(index),
        label: textOf(tile.label),
        viewID: textOf(tile.viewID),
        function: tileFunctions.find((name) => name === tile.function) ?? "count",
        field: textOf(tile.field),
        equals: textOf(tile.equals),
      })),
    together: together === true,
  };
}

/** The changes that save a card's settings. Settings another version added stay on the block. */
export function writeCardSettings(settings: CardSettings, block: Pick<EditorBlock, "props" | "extra">) {
  const { kind, question, size, viewID, fields, tiles, together } = settings;
  return {
    props: {
      ...block.props,
      card: kind,
      question: question.trim(),
      size,
      fields,
      ...(kind === "TileRow" ? { tiles } : {}),
      ...(kind === "Meter" ? { together } : {}),
    },
    extra: { ...block.extra, viewID },
  };
}

export type ChosenFields = Partial<Record<FieldRoleKey, ViewField>>;

/** The field each role reads: the chosen one, or the best fit. Answers with a sentence when a needed one is missing. */
export function chooseFields(
  roles: readonly FieldRole[],
  chosen: CardSettings["fields"],
  available: readonly ViewField[],
): { fields: ChosenFields; problem?: string } {
  const fields: ChosenFields = {};
  const taken = new Set(roles.flatMap(({ key }) => (chosen[key] ? [chosen[key]] : [])));
  let problem: string | undefined;
  for (const role of roles) {
    const key = chosen[role.key];
    if (key === "" && role.none !== undefined) continue;
    if (key) {
      const field = available.find((item) => item.key === key && role.accepts(item));
      if (field) fields[role.key] = field;
      // Another field in its place would quietly change what the card says.
      else problem ??= `The field this card used for “${role.label}” is gone. Choose another in its settings.`;
      continue;
    }
    const [best] = available
      .filter((field) => role.accepts(field) && !taken.has(field.key) && role.fit(field) > 0)
      .sort((left, right) => role.fit(right) - role.fit(left));
    if (best) {
      fields[role.key] = best;
      taken.add(best.key);
    } else if (role.none === undefined) problem ??= role.missing;
  }
  return { fields, problem };
}
