/** One block of a page, as plain data. Siblings are in order within the array. */
export interface EditorBlock {
  id: string;
  parentID: string | null;
  kind: string;
  /** `text` holds the plain words; `rich` is added only when they are formatted. */
  content: Record<string, unknown>;
  /** Settings of the kind, such as a heading's level. */
  props: Record<string, unknown>;
  /** Fields only the app understands. The editor hands them back unchanged. */
  extra?: Record<string, unknown>;
}

export const blockKinds = [
  "Text",
  "Heading",
  "BulletedList",
  "NumberedList",
  "Todo",
  "Quote",
  "Toggle",
  "Callout",
  "Divider",
  "Columns",
  "Image",
  "File",
  "Note",
  "Arrow",
  "Code",
  "SimpleTable",
] as const;
export type KnownBlockKind = (typeof blockKinds)[number];

/** The shared colour names. A page saves the name, and the theme decides how it looks. */
export const colourNames = ["gold", "mint", "blue", "green", "purple", "orange", "red", "gray"] as const;

/** The two ways to colour words or a whole block. Both save one of `colourNames`. */
export type ColourKind = "textColor" | "highlight";
export const colourKinds = ["textColor", "highlight"] as const;

export const readColour = (value: unknown) => (typeof value === "string" && value ? value : null);

/**
 * A block's props with the colours its node has now. A name this version doesn't know is kept, and so is
 * a value that isn't a name at all.
 */
export function withColours(props: Record<string, unknown>, attrs: Record<string, unknown> | undefined) {
  const next = { ...props };
  for (const kind of colourKinds) {
    if (attrs?.[kind] === undefined) continue;
    const colour = readColour(attrs[kind]);
    if (colour) next[kind] = colour;
    else if (readColour(next[kind])) delete next[kind];
  }
  return next;
}

export const isKnownKind = (kind: string): kind is KnownBlockKind => (blockKinds as readonly string[]).includes(kind);

export function newBlockID(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // randomUUID needs https or localhost; an app on a plain address still gets a random ID.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** JSON with sorted keys, so two equal values always give the same text. */
export function stableJSON(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([left], [right]) => (left < right ? -1 : 1)))
      : item,
  );
}

/** Groups blocks by parent, keeping their order. A block whose parent is missing counts as top level. */
export function childrenByParent(blocks: readonly EditorBlock[]): Map<string | null, EditorBlock[]> {
  const ids = new Set(blocks.map((block) => block.id));
  const groups = new Map<string | null, EditorBlock[]>();
  for (const block of blocks) {
    const parent = block.parentID !== null && ids.has(block.parentID) ? block.parentID : null;
    groups.set(parent, [...(groups.get(parent) ?? []), block]);
  }
  return groups;
}

/** Only web and mail links are kept, so a pasted `javascript:` link can't run. */
export function safeLink(value: unknown): string | null {
  if (typeof value !== "string" || !/^(https?:\/\/|mailto:)/i.test(value.trim())) return null;
  try {
    return new URL(value.trim()).href;
  } catch {
    return null;
  }
}
