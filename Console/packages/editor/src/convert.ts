import type { JSONContent } from "@tiptap/core";
import { readGridSize, withGridSize, type GridSize } from "./gridSize";
import { readCanvasPlace, withCanvasPlace, type CanvasPlace } from "./canvasPlace";
import {
  childrenByParent,
  colourKinds,
  colourNames,
  isKnownKind,
  newBlockID,
  readColour,
  safeLink,
  withColours,
  type EditorBlock,
  type KnownBlockKind,
} from "./model";
import { applyStep } from "./sync";

/** The editor's node for each block kind, and back. */
export const nodeNames: Record<KnownBlockKind, string> = {
  Text: "paragraph",
  Heading: "heading",
  BulletedList: "bulletedList",
  NumberedList: "numberedList",
  Todo: "todo",
  Quote: "quote",
  Toggle: "toggle",
  Callout: "callout",
  Divider: "divider",
  Columns: "columns",
  Image: "image",
  File: "file",
  Note: "note",
  Arrow: "arrow",
  Code: "codeBlock",
  SimpleTable: "simpleTable",
};
const kindOfNode = new Map(Object.entries(nodeNames).map(([kind, node]) => [node, kind as KnownBlockKind]));

/** Kinds that hold other blocks. Their own words sit in a `blockText` node before the nested blocks. */
export const containerKinds: ReadonlySet<string> = new Set([
  "BulletedList",
  "NumberedList",
  "Todo",
  "Quote",
  "Toggle",
  "Callout",
  "Note",
]);

export const defaultCalloutIcon = "💡";
const colourMarks: ReadonlySet<string> = new Set(colourKinds);
const markNames = new Set(["bold", "italic", "underline", "strike", "code", "link", ...colourKinds]);

/** The settings each kind owns: how they are read into the editor, with a safe value when missing. */
const propsToAttrs: Partial<Record<KnownBlockKind, (props: Record<string, unknown>) => Record<string, unknown>>> = {
  Heading: ({ level }) => ({ level: level === 1 || level === 2 || level === 3 ? level : 1 }),
  BulletedList: ({ marker }) => ({ marker: marker === "dash" ? "dash" : "bullet" }),
  Todo: ({ checked }) => ({ checked: checked === true }),
  Toggle: ({ open }) => ({ open: open !== false }),
  Callout: ({ icon }) => ({ icon: typeof icon === "string" && icon ? icon : defaultCalloutIcon }),
  Image: ({ fileId, name }) => ({
    fileId: typeof fileId === "string" ? fileId : null,
    name: typeof name === "string" ? name : "",
  }),
  File: ({ fileId, name, size }) => ({
    fileId: typeof fileId === "string" ? fileId : null,
    name: typeof name === "string" ? name : "",
    size: typeof size === "number" ? size : null,
  }),
  // A colour this version doesn't know keeps its name and looks plain.
  Note: ({ color }) => ({ color: typeof color === "string" && color ? color : colourNames[0] }),
  Arrow: ({ from, to }) => ({
    from: typeof from === "string" ? from : "",
    to: typeof to === "string" ? to : "",
  }),
  // A language this version doesn't know keeps its name and shows as plain text.
  Code: ({ language, lineNumbers }) => ({
    language: typeof language === "string" ? language : "",
    lineNumbers: lineNumbers === true,
  }),
  SimpleTable: ({ headerRow, headerColumn }) => ({
    headerRow: headerRow === true,
    headerColumn: headerColumn === true,
  }),
};
const ownedProps = (kind: string | undefined) =>
  Object.keys((kind && propsToAttrs[kind as KnownBlockKind]?.({})) || {});

/** A mention's page and its name when it was written, from a saved block or from the editor's document. */
function mentionOf(node: JSONContent): { pageId: string; label: string } | null {
  if (node.type !== "mention") return null;
  const { pageId, label } = (node.attrs ?? node) as Record<string, unknown>;
  if (typeof pageId !== "string" || !pageId) return null;
  return { pageId, label: typeof label === "string" ? label : "" };
}

const inlineText = (nodes: readonly JSONContent[]) =>
  nodes.map((node) => (node.type === "hardBreak" ? "\n" : (mentionOf(node)?.label ?? node.text ?? ""))).join("");

function textToInline(text: string): JSONContent[] {
  return text
    .split(/\r\n|\r|\n/)
    .flatMap((line, index) => [
      ...(index > 0 ? [{ type: "hardBreak" }] : []),
      ...(line ? [{ type: "text", text: line }] : []),
    ]);
}

const isInline = (value: unknown): value is JSONContent => {
  if (!value || typeof value !== "object") return false;
  const node = value as JSONContent;
  if (node.type === "hardBreak" || mentionOf(node)) return true;
  return (
    node.type === "text" &&
    typeof node.text === "string" &&
    node.text.length > 0 &&
    (node.marks === undefined || (Array.isArray(node.marks) && node.marks.every((mark) => markNames.has(mark?.type))))
  );
};

/** The block's words for the editor, or null when they use formatting this editor doesn't know. */
function contentToInline(content: Record<string, unknown>): JSONContent[] | null {
  const text = typeof content.text === "string" ? content.text : "";
  if (!Array.isArray(content.rich)) return textToInline(text);
  if (!content.rich.every(isInline)) return null;
  // Something else may have rewritten only the plain words; those are the newer ones.
  if (typeof content.text === "string" && inlineText(content.rich) !== text) return textToInline(text);
  return cleanMarks(content.rich);
}

function cleanMarks(nodes: readonly JSONContent[]): JSONContent[] {
  return nodes.map((node) => {
    // Formatting across a line break marks the break too, which means nothing.
    if (node.type === "hardBreak") return { type: "hardBreak" };
    const mention = mentionOf(node);
    const marks = (node.marks ?? []).flatMap((mark) => {
      if (colourMarks.has(mark.type)) {
        const color = readColour(mark.attrs?.color);
        return color ? [{ type: mark.type, attrs: { color } }] : [];
      }
      if (mark.type !== "link") return [{ type: mark.type }];
      const href = safeLink(mark.attrs?.href);
      return href ? [{ type: "link", attrs: { href } }] : [];
    });
    if (mention) {
      // It has a look of its own, so only a colour over the words around it covers it too.
      const colours = marks.filter(({ type }) => colourMarks.has(type));
      return { type: "mention", attrs: mention, ...(colours.length > 0 ? { marks: colours } : {}) };
    }
    return marks.length > 0 ? { type: "text", text: node.text, marks } : { ...node, marks: undefined };
  });
}

export function inlineToContent(nodes: readonly JSONContent[]): Record<string, unknown> {
  const cleaned = cleanMarks(nodes);
  const text = inlineText(cleaned);
  if (!cleaned.some((node) => node.marks || node.type === "mention")) return { text };
  // A saved mention is flat, so an app can find the pages a block names without knowing the editor.
  const rich = cleaned.map((node) =>
    node.type === "mention"
      ? { type: "mention", ...mentionOf(node), ...(node.marks ? { marks: node.marks } : {}) }
      : node,
  );
  return { text, rich: JSON.parse(JSON.stringify(rich)) as unknown };
}

/**
 * The words of a simple table's cells, or null when it holds something this editor doesn't know. Without
 * `rows`, the plain words are read as lines of cells with tabs between them.
 */
function contentToRows({ rows, text }: Record<string, unknown>): JSONContent[][][] | null {
  if (rows === undefined)
    return (typeof text === "string" ? text : "")
      .split(/\r\n|\r|\n/)
      .map((line) => line.split("\t").map((cell) => textToInline(cell)));
  if (!Array.isArray(rows)) return null;
  const read = rows.map((row: unknown) => {
    if (!Array.isArray(row)) return null;
    const cells = row.map((cell: unknown) =>
      cell && typeof cell === "object" && Object.keys(cell).every((key) => key === "text" || key === "rich")
        ? contentToInline(cell as Record<string, unknown>)
        : null,
    );
    return cells.every((cell) => cell !== null) ? cells : null;
  });
  return read.every((row) => row !== null) ? read : null;
}

/** A simple table as the editor's rows, each as long as the longest one. */
function rowNodes(rows: JSONContent[][][]): JSONContent[] {
  const width = Math.max(1, ...rows.map((row) => row.length));
  return (rows.length > 0 ? rows : [[]]).map((row) => ({
    type: "tableRow",
    content: Array.from({ length: width }, (_, at) => ({
      type: "tableCell",
      content: [{ type: "cellText", content: row[at] ?? [] }],
    })),
  }));
}

/** The cells with their formatting, and the plain words of all of them with a tab between two cells. */
function rowsToContent(rows: readonly JSONContent[]) {
  const cells = rows.map((row) => (row.content ?? []).map((cell) => inlineToContent(cell.content?.[0]?.content ?? [])));
  const plain = ({ text }: Record<string, unknown>) => String(text).replace(/\s+/g, " ");
  return { text: cells.map((row) => row.map(plain).join("\t")).join("\n"), rows: cells };
}

/** The block's words can be shown and written back. */
const isReadable = ({ kind, content }: EditorBlock) =>
  (kind === "SimpleTable" ? contentToRows(content) : contentToInline(content)) !== null;

/** Whether the app draws the block itself (`AppBlocks`). */
export type IsAppBlock = (block: EditorBlock) => boolean;
const noAppBlocks: IsAppBlock = () => false;

function descendants(block: EditorBlock, groups: Map<string | null, EditorBlock[]>): EditorBlock[] {
  return (groups.get(block.id) ?? []).flatMap((child) => [child, ...descendants(child, groups)]);
}

/** Whether the editor can only show the block, with everything inside it, and not edit it. */
const lockedUnless = (isAppBlock: IsAppBlock) => (block: EditorBlock) =>
  !isAppBlock(block) && (!isKnownKind(block.kind) || !isReadable(block));

/**
 * This page's blocks for replacing a page saved elsewhere, without losing what the editor can't write:
 * locked blocks take their saved version, and ones added elsewhere come along. `base` is the page both
 * versions started from, so a locked block deleted here stays deleted.
 */
export function keepLockedBlocks(
  mine: readonly EditorBlock[],
  base: readonly EditorBlock[],
  saved: readonly EditorBlock[],
  isAppBlock: IsAppBlock = noAppBlocks,
): EditorBlock[] {
  const isLocked = lockedUnless(isAppBlock);
  const known = new Set(base.map((block) => block.id));
  const groups = childrenByParent(saved);
  let result = [...mine];
  const isColumn = (item: EditorBlock) =>
    item.kind === "Columns" && result.some(({ id, kind }) => id === item.parentID && kind === "Columns");
  const holdsBlocks = (item: EditorBlock) => containerKinds.has(item.kind) || isColumn(item);
  const has = (id: string) => result.some((item) => item.id === id);
  const lockedInSaved: EditorBlock[] = [];
  const collect = (parentID: string | null) => {
    for (const block of groups.get(parentID) ?? [])
      if (isLocked(block)) lockedInSaved.push(block);
      else collect(block.id);
  };
  collect(null);

  // First the locked blocks on both pages: each keeps its place here and takes its saved contents.
  const replaced = new Set<string>();
  const takenOut = new Set<string>();
  for (const block of lockedInSaved) {
    const own = result.find((item) => item.id === block.id);
    if (!own || !isLocked(own)) continue;
    replaced.add(block.id);
    const inside = new Set(descendants(own, childrenByParent(result)).map((item) => item.id));
    for (const id of inside) takenOut.add(id);
    result = result
      .filter((item) => !inside.has(item.id))
      .map((item) => (item === own ? { ...block, parentID: own.parentID } : item));
  }

  // Then what is missing: locked blocks added elsewhere, and blocks moved out of a locked one there.
  const visit = (parentID: string | null) => {
    const siblings = groups.get(parentID) ?? [];
    siblings.forEach((block, index) => {
      const locked = isLocked(block);
      if (!has(block.id) && (takenOut.has(block.id) || (locked && !known.has(block.id)))) {
        const parent = result.find((item) => item.id === parentID && holdsBlocks(item) && !isLocked(item));
        const place = parent?.id ?? null;
        const isBeside = (item: EditorBlock) => result.some(({ id, parentID: at }) => id === item.id && at === place);
        const after = siblings.slice(0, index).filter(isBeside).at(-1);
        const before = result.find((item) => item.parentID === place);
        result = applyStep(result, {
          type: "create",
          block,
          place: { parentID: place, ...(after ? { afterID: after.id } : before ? { beforeID: before.id } : {}) },
        });
        if (locked) replaced.add(block.id);
      }
      if (!locked) return visit(block.id);
      if (!replaced.has(block.id)) return;
      for (const child of descendants(block, groups))
        if (!has(child.id))
          result = applyStep(result, { type: "create", block: child, place: { parentID: child.parentID } });
    });
  };
  visit(null);
  return result;
}

const emptyLine = (): JSONContent => ({ type: "paragraph", attrs: { id: newBlockID() } });
const readWidth = (width: unknown) => (typeof width === "number" && width > 0 ? width : null);

/** Turns a page's blocks into the editor's document. */
export function blocksToDoc(blocks: readonly EditorBlock[], isAppBlock: IsAppBlock = noAppBlocks): JSONContent {
  const groups = childrenByParent(blocks);
  // They come after everything else, wherever they were saved.
  const arrows: JSONContent[] = [];
  const toNodes = (block: EditorBlock): JSONContent[] => {
    if (isAppBlock(block)) {
      const { kind, content, props, extra } = block;
      const node = { type: "appBlock", attrs: { id: block.id, block: { kind, content, props, extra } } };
      return [node, ...(groups.get(block.id) ?? []).flatMap(toNodes)];
    }
    if (block.kind === "Arrow") {
      const { text } = block.content;
      const label = typeof text === "string" ? text : "";
      arrows.push({ type: "arrow", attrs: { id: block.id, label, ...propsToAttrs.Arrow!(block.props) } });
      return (groups.get(block.id) ?? []).flatMap(toNodes);
    }
    if (!isKnownKind(block.kind) || !isReadable(block)) {
      // Kept whole, with everything inside it, and handed back unchanged.
      const locked = [block, ...descendants(block, groups)];
      return [{ type: "unknownBlock", attrs: { id: block.id, kind: block.kind, blocks: locked } }];
    }
    const inline = block.kind === "SimpleTable" ? [] : contentToInline(block.content)!;
    const grid = readGridSize(block.props.grid);
    const canvas = readCanvasPlace(block.props.canvas);
    const attrs = {
      id: block.id,
      ...Object.fromEntries(colourKinds.map((kind) => [kind, readColour(block.props[kind])])),
      ...(grid ? { grid } : {}),
      ...(canvas ? { canvas } : {}),
      ...propsToAttrs[block.kind]?.(block.props),
    };
    const type = nodeNames[block.kind];
    if (block.kind === "Columns") return [{ type, attrs, content: columnNodes(groups.get(block.id) ?? []) }];
    const nested = (groups.get(block.id) ?? []).flatMap(toNodes);
    if (block.kind === "SimpleTable")
      return [{ type, attrs, content: rowNodes(contentToRows(block.content)!) }, ...nested];
    if (block.kind === "Code") {
      // Code is plain words, with its own line breaks.
      const text = inlineText(inline);
      return [{ type, attrs, ...(text ? { content: [{ type: "text", text }] } : {}) }, ...nested];
    }
    if (containerKinds.has(block.kind))
      return [{ type, attrs, content: [{ type: "blockText", content: inline }, ...nested] }];
    // The other kinds can't hold blocks here, so anything saved inside one shows right after it.
    if (block.kind === "Divider" || block.kind === "File") return [{ type, attrs }, ...nested];
    return [{ type, attrs, content: inline }, ...nested];
  };
  /** Each block inside Columns is a column. Anything else saved there gets a column of its own. */
  const columnNodes = (children: readonly EditorBlock[]): JSONContent[] => {
    const column = (attrs: Record<string, unknown>, blocks: readonly EditorBlock[]): JSONContent => {
      const nodes = blocks.flatMap(toNodes);
      return { type: "column", attrs, content: nodes.length > 0 ? nodes : [emptyLine()] };
    };
    if (children.length === 0) return [column({ id: newBlockID() }, []), column({ id: newBlockID() }, [])];
    return children.map((child) =>
      child.kind === "Columns" && !isAppBlock(child)
        ? column({ id: child.id, width: readWidth(child.props.width) }, groups.get(child.id) ?? [])
        : column({ id: newBlockID() }, [child]),
    );
  };
  const content = (groups.get(null) ?? []).flatMap(toNodes);
  return { type: "doc", content: [...(content.length > 0 ? content : [emptyLine()]), ...arrows] };
}

/**
 * Turns the editor's document into blocks. `previous` holds the blocks as last loaded or saved, so
 * settings the editor doesn't use (such as a dashboard position) stay on their block.
 */
export function docToBlocks(doc: JSONContent, previous: ReadonlyMap<string, EditorBlock> = new Map()): EditorBlock[] {
  const blocks: EditorBlock[] = [];
  const withPlaces = (props: Record<string, unknown>, node: JSONContent) =>
    withCanvasPlace(
      withGridSize(withColours(props, node.attrs), (node.attrs?.grid ?? null) as GridSize | null),
      (node.attrs?.canvas ?? null) as CanvasPlace | null,
    );
  const visit = (node: JSONContent, parentID: string | null) => {
    const id = typeof node.attrs?.id === "string" ? node.attrs.id : newBlockID();
    if (node.type === "unknownBlock") {
      const [first, ...rest] = (node.attrs?.blocks ?? []) as EditorBlock[];
      if (!first) return;
      // A pasted copy has a new ID, so the blocks inside it need new ones too.
      const ids = new Map([[first.id, id]]);
      blocks.push({ ...first, id, parentID });
      for (const block of rest) {
        ids.set(block.id, id === first.id ? block.id : `${id}:${block.id}`);
        blocks.push({ ...block, id: ids.get(block.id)!, parentID: ids.get(block.parentID ?? "") ?? id });
      }
      return;
    }
    if (node.type === "appBlock") {
      blocks.push({ ...(node.attrs?.block as EditorBlock), id, parentID });
      return;
    }
    const old = previous.get(id);
    if (node.type === "columns" || node.type === "column") {
      const props = { ...old?.props };
      const width = readWidth(node.attrs?.width);
      if (width !== null) props.width = width;
      else if (readWidth(props.width) !== null) delete props.width;
      blocks.push({
        id,
        parentID,
        kind: "Columns",
        content: old?.content ?? {},
        props: withPlaces(props, node),
        ...(old?.extra ? { extra: old.extra } : {}),
      });
      for (const child of node.content ?? []) visit(child, id);
      return;
    }
    const kind = kindOfNode.get(node.type ?? "");
    if (!kind) return;
    const owned = new Set([...ownedProps(kind), ...ownedProps(old?.kind)]);
    const otherProps = Object.fromEntries(Object.entries(old?.props ?? {}).filter(([key]) => !owned.has(key)));
    const otherContent = Object.fromEntries(
      Object.entries(old?.content ?? {}).filter(
        ([key]) => key !== "text" && key !== "rich" && !(key === "rows" && old?.kind === "SimpleTable"),
      ),
    );
    const {
      id: _id,
      grid: _grid,
      canvas: _canvas,
      textColor: _text,
      highlight: _highlight,
      label,
      ...attrs
    } = node.attrs ?? {};
    const container = containerKinds.has(kind);
    const inline = container ? (node.content?.[0]?.content ?? []) : (node.content ?? []);
    const text =
      kind === "Divider"
        ? {}
        : kind === "File" || kind === "Arrow"
          ? { text: String((kind === "File" ? attrs.name : label) ?? "") }
          : kind === "SimpleTable"
            ? rowsToContent(node.content ?? [])
            : inlineToContent(inline);
    blocks.push({
      id,
      parentID,
      kind,
      content: { ...otherContent, ...text },
      props: withPlaces({ ...otherProps, ...(propsToAttrs[kind] ? attrs : {}) }, node),
      ...(old?.extra ? { extra: old.extra } : {}),
    });
    if (container) for (const child of (node.content ?? []).slice(1)) visit(child, id);
  };
  for (const node of doc.content ?? []) visit(node, null);
  return blocks;
}
