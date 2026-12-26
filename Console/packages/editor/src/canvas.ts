import { Extension } from "@tiptap/core";
import { isHistoryTransaction } from "@tiptap/pm/history";
import { Fragment, Slice, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import {
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Selection,
  type Transaction,
} from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import type { AppBlocks } from "./appBlocks";
import {
  arrowLine,
  itemGap,
  minItemHeight,
  nearestBox,
  readCanvasPlace,
  tidyPlace,
  withCanvasPlace,
  type ArrowLine,
  type CanvasBox,
  type CanvasPlace,
  type CanvasPoint,
} from "./canvasPlace";
import { findBlock, isArrow, isContainer, type BlockCommand } from "./commands";
import type { EditorBlock } from "./model";

/** How far one arrow key or Move button moves an item. With Shift it is one unit. */
export const moveStep = 24;

const usualWidths: Readonly<Record<string, number>> = {
  note: 220,
  columns: 640,
  image: 360,
  file: 280,
  simpleTable: 480,
};
const appWidths = { S: 280, M: 420, L: 640 } as const;
/** What a block counts as before the browser has measured it. */
const unmeasured = 56;

const appBlockOf = (node: ProseMirrorNode): EditorBlock => ({
  ...(node.attrs.block as EditorBlock),
  id: String(node.attrs.id ?? ""),
  parentID: null,
});

/** The place saved for a block, or null while it follows the one before it. */
export function savedPlace(node: ProseMirrorNode): CanvasPlace | null {
  if (node.type.name === "appBlock") return readCanvasPlace(appBlockOf(node).props.canvas);
  if (node.type.name === "unknownBlock") {
    const [first] = node.attrs.blocks as EditorBlock[];
    return readCanvasPlace(first?.props.canvas);
  }
  return (node.attrs.canvas ?? null) as CanvasPlace | null;
}

function usualWidth(node: ProseMirrorNode, app?: AppBlocks) {
  if (node.type.name === "appBlock" && app) return appWidths[app.size(appBlockOf(node))];
  return usualWidths[node.type.name] ?? 320;
}

/** One block at the top level of a canvas page. */
export interface CanvasItem {
  id: string;
  node: ProseMirrorNode;
  pos: number;
}

export function canvasItems(doc: ProseMirrorNode): CanvasItem[] {
  const items: CanvasItem[] = [];
  doc.forEach((node, pos) => {
    if (!isArrow(node)) items.push({ id: String(node.attrs.id ?? ""), node, pos });
  });
  return items;
}

/**
 * Where every item is. One without a saved place sits right under the item before it, so a page that was
 * a document starts as a column in its reading order, and nothing has to be saved for that.
 */
export function canvasBoxes(
  doc: ProseMirrorNode,
  heights: ReadonlyMap<string, number>,
  app?: AppBlocks,
): Map<string, CanvasBox> {
  const boxes = new Map<string, CanvasBox>();
  let before: CanvasBox | null = null;
  for (const { id, node } of canvasItems(doc)) {
    const place = savedPlace(node);
    const usual = usualWidth(node, app);
    // The next line of a text keeps the width of the line above.
    const follows: CanvasPlace = before
      ? { x: before.x, y: before.y + before.height + itemGap, width: node.isTextblock ? before.width : usual }
      : { x: 0, y: 0, width: usual };
    const { x, y, width = usual, height = 0 } = place ?? follows;
    before = { x, y, width, height: Math.max(heights.get(id) ?? unmeasured, height) };
    boxes.set(id, before);
  }
  return boxes;
}

/** The item a block is in, or is. */
export function itemHolding(doc: ProseMirrorNode, id: string): CanvasItem | null {
  const block = id ? findBlock(doc, id) : null;
  if (!block) return null;
  const $pos = doc.resolve(block.pos);
  const pos = $pos.depth === 0 ? block.pos : $pos.before(1);
  const node = doc.nodeAt(pos)!;
  return { id: String(node.attrs.id ?? ""), node, pos };
}

/** The item holding the cursor, or the selected one. */
export function currentItem({ selection }: EditorState): CanvasItem | null {
  const { $from } = selection;
  const node = $from.depth > 0 ? $from.node(1) : selection instanceof NodeSelection ? selection.node : null;
  if (!node || isArrow(node)) return null;
  return { id: String(node.attrs.id ?? ""), node, pos: $from.depth > 0 ? $from.before(1) : selection.from };
}

/** Whether the item itself is selected, and not the words in it. */
export const isItemSelected = ({ selection }: EditorState) =>
  selection instanceof NodeSelection && selection.$from.depth === 0;

export interface CanvasArrow {
  id: string;
  node: ProseMirrorNode;
  pos: number;
  label: string;
  /** The items it joins, or null for one that isn't on this page. */
  from: CanvasItem | null;
  to: CanvasItem | null;
}

export function canvasArrows(doc: ProseMirrorNode): CanvasArrow[] {
  const arrows: CanvasArrow[] = [];
  doc.forEach((node, pos) => {
    if (!isArrow(node)) return;
    const { id, from, to, label } = node.attrs as Record<string, string>;
    arrows.push({ id, node, pos, label, from: itemHolding(doc, from), to: itemHolding(doc, to) });
  });
  return arrows;
}

export const currentArrow = ({ selection, doc }: EditorState): CanvasArrow | null =>
  selection instanceof NodeSelection && isArrow(selection.node)
    ? (canvasArrows(doc).find(({ pos }) => pos === selection.from) ?? null)
    : null;

/** The arrows that can be drawn: both ends are on the page, and they are two different items. */
export function drawnArrows(doc: ProseMirrorNode, boxes: ReadonlyMap<string, CanvasBox>) {
  return canvasArrows(doc).flatMap((arrow): (CanvasArrow & ArrowLine)[] => {
    const from = arrow.from && boxes.get(arrow.from.id);
    const to = arrow.to && boxes.get(arrow.to.id);
    return from && to && from !== to ? [{ ...arrow, ...arrowLine(from, to) }] : [];
  });
}

const kindNames: Readonly<Record<string, string>> = {
  paragraph: "Text",
  heading: "Heading",
  bulletedList: "List",
  numberedList: "List",
  todo: "To-do",
  quote: "Quote",
  toggle: "Toggle",
  callout: "Callout",
  note: "Sticky note",
  divider: "Divider",
  columns: "Columns",
  codeBlock: "Code",
  simpleTable: "Simple table",
  image: "Image",
  file: "File",
  appBlock: "Block",
  unknownBlock: "Locked block",
};
export const itemKind = (node: ProseMirrorNode) => kindNames[node.type.name] ?? "Block";

/** What an item is called where it can't be shown: the start of its words, or its kind. */
export function itemName(node: ProseMirrorNode, app?: AppBlocks): string {
  const leaf = (inner: ProseMirrorNode) => inner.type.spec.leafText?.(inner) ?? " ";
  const words =
    node.type.name === "appBlock"
      ? (app?.text(appBlockOf(node)) ?? "")
      : node.type.name === "file" || (node.type.name === "image" && node.content.size === 0)
        ? String(node.attrs.name ?? "")
        : node.textBetween(0, node.content.size, " ", leaf);
  const name = words.replace(/\s+/g, " ").trim();
  if (!name) return node.isTextblock || isContainer(node) ? `Empty ${itemKind(node).toLowerCase()}` : itemKind(node);
  return name.length > 48 ? `${name.slice(0, 47).trimEnd()}…` : name;
}

/** An arrow in words, the same in a list, on a document page and to a screen reader. */
export function arrowText({ from, to, label }: Pick<CanvasArrow, "from" | "to" | "label">, app?: AppBlocks): string {
  const name = (item: CanvasItem | null) => (item ? itemName(item.node, app) : "Missing block");
  return [name(from), ...(label ? [label] : []), name(to)].join(" → ");
}

/** A locked block is never changed, so it stays where it is. */
export const canPlace = (node: ProseMirrorNode) => node.type.name !== "unknownBlock" && !isArrow(node);

function setPlace(transaction: Transaction, { node, pos }: CanvasItem, place: CanvasPlace) {
  const tidy = tidyPlace(place);
  if (node.type.name !== "appBlock") return transaction.setNodeAttribute(pos, "canvas", tidy);
  const block = node.attrs.block as EditorBlock;
  return transaction.setNodeAttribute(pos, "block", { ...block, props: withCanvasPlace(block.props, tidy) });
}

/** The item's place, written out in full when it only followed the one before it. */
function placeNow(state: EditorState, { id, node }: CanvasItem): CanvasPlace | null {
  const place = savedPlace(node);
  const box = canvasKey.getState(state)?.boxes.get(id);
  return place ?? (box ? { x: box.x, y: box.y, width: box.width } : null);
}

/** Moves or resizes an item. A height of `undefined` fits the contents again. */
export const placeItem =
  (id: string, change: Partial<CanvasPlace>): BlockCommand =>
  (state, dispatch) => {
    const item = itemHolding(state.doc, id);
    const now = item && placeNow(state, item);
    if (!item || !now || !canPlace(item.node)) return false;
    const next = tidyPlace({ ...now, ...change });
    if (savedPlace(item.node) && JSON.stringify(tidyPlace(now)) === JSON.stringify(next)) return false;
    dispatch?.(setPlace(state.tr, item, next));
    return true;
  };

export const moveItem =
  (id: string, by: CanvasPoint): BlockCommand =>
  (state, dispatch) => {
    const item = itemHolding(state.doc, id);
    const now = item && placeNow(state, item);
    return now ? placeItem(id, { x: now.x + by.x, y: now.y + by.y })(state, dispatch) : false;
  };

/** Selects an item as a whole, so the arrow keys move it. */
export const selectItem =
  (id: string): BlockCommand =>
  (state, dispatch) => {
    const item = itemHolding(state.doc, id);
    if (!item) return false;
    dispatch?.(state.tr.setSelection(NodeSelection.create(state.doc, item.pos)));
    return true;
  };

export const selectArrow =
  (id: string): BlockCommand =>
  (state, dispatch) => {
    const arrow = canvasArrows(state.doc).find((item) => item.id === id);
    if (!arrow) return false;
    dispatch?.(state.tr.setSelection(NodeSelection.create(state.doc, arrow.pos)));
    return true;
  };

/** Where blocks end and the arrows, which are always last, begin. */
export function endOfItems(doc: ProseMirrorNode): number {
  let end = 0;
  doc.forEach((node, pos) => {
    if (!isArrow(node)) end = pos + node.nodeSize;
  });
  return end;
}

/** The nearest place at or below a point where a new item covers nothing. */
function clearPlace(boxes: ReadonlyMap<string, CanvasBox>, at: CanvasPoint, width: number): CanvasPoint {
  const place = { ...at };
  const inTheWay = () =>
    [...boxes.values()].find(
      (box) =>
        place.x < box.x + box.width &&
        box.x < place.x + width &&
        place.y < box.y + box.height &&
        box.y < place.y + unmeasured,
    );
  // Each step goes below the box it meets, so none is met twice.
  for (let box = inTheWay(); box; box = inTheWay()) place.y = box.y + box.height + itemGap;
  return place;
}

/**
 * Adds a sticky note or an empty line, ready to write in: exactly at a point the person chose, or near one,
 * clear of the other items.
 */
export const addItem =
  (kind: "note" | "paragraph", at: CanvasPoint, isExact = false): BlockCommand =>
  (state, dispatch) => {
    if (!dispatch) return true;
    const { note, paragraph, blockText } = state.schema.nodes;
    const boxes = canvasKey.getState(state)?.boxes ?? new Map<string, CanvasBox>();
    const width = usualWidth(state.schema.nodes[kind].create());
    const attrs = { canvas: tidyPlace(isExact ? at : clearPlace(boxes, at, width)) };
    const items = canvasItems(state.doc);
    const [only] = items;
    // The empty line of a new page becomes the first item.
    const isBlank = items.length === 1 && only.node.type.name === "paragraph" && only.node.content.size === 0;
    const start = isBlank ? only.pos : endOfItems(state.doc);
    const node = kind === "note" ? note.create(attrs, blockText.create()) : paragraph.create(attrs);
    const transaction = state.tr.replaceWith(start, isBlank ? start + only.node.nodeSize : start, node);
    dispatch(transaction.setSelection(TextSelection.near(transaction.doc.resolve(start + 1))).scrollIntoView());
    return true;
  };

/** Joins two items with an arrow and selects it. Two that are joined already get the arrow they have. */
export const connectItems =
  (fromID: string, toID: string): BlockCommand =>
  (state, dispatch) => {
    const from = itemHolding(state.doc, fromID);
    const to = itemHolding(state.doc, toID);
    if (!from || !to || from.id === to.id) return false;
    const same = canvasArrows(state.doc).find((arrow) => arrow.from?.id === from.id && arrow.to?.id === to.id);
    if (same) return selectArrow(same.id)(state, dispatch);
    if (dispatch) {
      const at = state.doc.content.size;
      const transaction = state.tr.insert(at, state.schema.nodes.arrow.create({ from: from.id, to: to.id }));
      dispatch(transaction.setSelection(NodeSelection.create(transaction.doc, at)));
    }
    return true;
  };

const changeArrow =
  (id: string, change: (arrow: CanvasArrow) => Record<string, unknown>): BlockCommand =>
  (state, dispatch) => {
    const arrow = canvasArrows(state.doc).find((item) => item.id === id);
    if (!arrow) return false;
    if (dispatch) {
      const transaction = state.tr;
      for (const [name, value] of Object.entries(change(arrow))) transaction.setNodeAttribute(arrow.pos, name, value);
      dispatch(transaction);
    }
    return true;
  };

export const labelArrow = (id: string, label: string) => changeArrow(id, () => ({ label: label.trim() }));
export const turnArrowAround = (id: string) =>
  changeArrow(id, ({ node }) => ({ from: node.attrs.to as unknown, to: node.attrs.from as unknown }));

/** Deletes the item with its arrows, or only the arrow when one is selected. */
export const deleteSelected: BlockCommand = (state, dispatch) => {
  const arrow = currentArrow(state);
  const item = currentItem(state);
  if (!arrow && !item) return false;
  if (!dispatch) return true;
  if (arrow) {
    const transaction = state.tr.delete(arrow.pos, arrow.pos + arrow.node.nodeSize);
    const next = arrow.from ?? canvasItems(transaction.doc)[0];
    dispatch(transaction.setSelection(NodeSelection.create(transaction.doc, next.pos)));
    return true;
  }
  const transaction = state.tr;
  const { node, pos } = item!;
  const isOnly = canvasItems(state.doc).length === 1;
  if (isOnly) transaction.replaceWith(pos, pos + node.nodeSize, state.schema.nodes.paragraph.create());
  else transaction.delete(pos, pos + node.nodeSize);
  const after = transaction.doc.resolve(pos);
  // The item that took its place, or the one before it when it was the last.
  const next = after.nodeAfter && !isArrow(after.nodeAfter) ? pos : pos - after.nodeBefore!.nodeSize;
  dispatch(transaction.setSelection(NodeSelection.create(transaction.doc, next)));
  return true;
};

export const setNoteColour =
  (id: string, color: string): BlockCommand =>
  (state, dispatch) => {
    const item = itemHolding(state.doc, id);
    if (item?.node.type.name !== "note") return false;
    dispatch?.(state.tr.setNodeAttribute(item.pos, "color", color));
    return true;
  };

/** What a drag shows before it is saved. */
export interface CanvasDrag {
  id: string;
  place: Partial<CanvasPlace>;
}

interface CanvasState {
  heights: ReadonlyMap<string, number>;
  /** Where every item is saved, or follows. */
  boxes: ReadonlyMap<string, CanvasBox>;
  drag: CanvasDrag | null;
}

export const canvasKey = new PluginKey<CanvasState>("canvas");

/** Where every item is now, with the one being dragged under the pointer. */
export function shownBoxes(state: EditorState): ReadonlyMap<string, CanvasBox> {
  const canvas = canvasKey.getState(state);
  if (!canvas) return new Map();
  const { boxes, drag } = canvas;
  const dragged = drag && boxes.get(drag.id);
  if (!drag || !dragged) return boxes;
  const { x = dragged.x, y = dragged.y, width = dragged.width, height } = drag.place;
  const own = "height" in drag.place ? (height ?? minItemHeight) : dragged.height;
  return new Map(boxes).set(drag.id, { x, y, width, height: own });
}

export const showDrag = (view: EditorView, drag: CanvasDrag | null) =>
  view.dispatch(view.state.tr.setMeta(canvasKey, { drag }));

/** The page is replaced by another version of itself, which must be shown as it is. */
const isReplaced = (transaction: Transaction) => transaction.getMeta("preventUpdate") === true;

/**
 * An item without a place follows the one before it. When that one is moved, or is deleted from a place of
 * its own, the item stays where it was instead of going along.
 */
function keepFollowers(before: EditorState, after: EditorState): Transaction | null {
  const old = canvasItems(before.doc);
  const oldBefore = new Map(old.slice(1).map(({ id }, index) => [id, old[index]]));
  const places = new Map(canvasItems(after.doc).map(({ id, node }) => [id, JSON.stringify(savedPlace(node))]));
  const boxes = canvasKey.getState(before)?.boxes;
  const transaction = after.tr;
  for (const item of canvasItems(after.doc)) {
    const box = boxes?.get(item.id);
    const leader = oldBefore.get(item.id);
    if (!box || !leader || savedPlace(item.node) || !canPlace(item.node)) continue;
    const was = savedPlace(leader.node);
    const now = places.get(leader.id);
    if (now === undefined ? was !== null : now !== JSON.stringify(was))
      setPlace(transaction, item, { x: box.x, y: box.y, width: box.width });
  }
  return transaction.docChanged ? transaction : null;
}

/** Watches what only the browser knows: how tall the items are, and what it does with the cursor. */
class ShownItems {
  private readonly observer: ResizeObserver | null;
  private readonly observed = new Set<Element>();
  private queued = false;
  private destroyed = false;
  private selectedAt = -Infinity;

  constructor(private readonly view: EditorView) {
    this.observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => this.measure());
    this.later();
  }

  update(_view: EditorView, old: EditorState) {
    const { state } = this.view;
    if (isItemSelected(state) && !old.selection.eq(state.selection)) this.selectedAt = performance.now();
    // The page can also start over with the same words and nothing measured (`showBlocks`).
    if (!old.doc.eq(state.doc) || canvasKey.getState(state)?.heights.size === 0) this.later();
  }

  destroy() {
    this.destroyed = true;
    this.observer?.disconnect();
  }

  /**
   * Chrome puts the cursor at the start of the page when it first draws a selected item that stands next to one of
   * the app's blocks. Nobody moves it that soon, so the item stays selected and the browser is told again.
   */
  keptSelection(): Selection | null {
    const { state } = this.view;
    if (!isItemSelected(state) || performance.now() - this.selectedAt > 100) return null;
    setTimeout(() => {
      if (!this.destroyed && this.view.hasFocus()) this.view.focus();
    });
    return state.selection;
  }

  /** After the page's own update, and before the browser paints. */
  private later() {
    if (this.queued) return;
    this.queued = true;
    queueMicrotask(() => {
      this.queued = false;
      this.measure();
    });
  }

  private measure() {
    // While the list is shown the canvas is hidden, and everything on it measures nothing.
    if (this.destroyed || this.view.dom.getClientRects().length === 0) return;
    const heights = new Map<string, number>();
    const shown = new Set<Element>();
    for (const { id, pos } of canvasItems(this.view.state.doc)) {
      const element = this.view.nodeDOM(pos);
      if (!(element instanceof HTMLElement)) continue;
      shown.add(element);
      if (!this.observed.has(element)) this.observer?.observe(element);
      heights.set(id, element.offsetHeight);
    }
    for (const element of this.observed) if (!shown.has(element)) this.observer?.unobserve(element);
    this.observed.clear();
    for (const element of shown) this.observed.add(element);
    const known = canvasKey.getState(this.view.state)!.heights;
    if (heights.size === known.size && [...heights].every(([id, height]) => known.get(id) === height)) return;
    this.view.dispatch(this.view.state.tr.setMeta(canvasKey, { heights }));
  }
}

const directions: Readonly<Record<string, CanvasPoint>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

/** Keys on a selected item. The words in an item have the same keys as on any page. */
function itemKey(view: EditorView, event: KeyboardEvent): boolean {
  const { state } = view;
  const item = currentItem(state);
  if (!isItemSelected(state)) {
    // From the words to the item. The answer lets the same key also get Tab ready to leave the page.
    if (event.key === "Escape" && item && !event.isComposing) selectItem(item.id)(state, view.dispatch);
    return false;
  }
  if (event.key === "Backspace" || event.key === "Delete") return deleteSelected(state, view.dispatch);
  if (!item) return event.key === "Enter";
  const direction = directions[event.key];
  if (direction && !event.metaKey && !event.ctrlKey) {
    if (event.altKey && event.shiftKey) return false;
    if (event.altKey) {
      const next = nearestBox(shownBoxes(state), item.id, direction);
      if (next) selectItem(next)(state, (transaction) => view.dispatch(transaction.scrollIntoView()));
      return true;
    }
    const step = event.shiftKey ? 1 : moveStep;
    moveItem(item.id, { x: direction.x * step, y: direction.y * step })(state, (transaction) =>
      view.dispatch(transaction.scrollIntoView()),
    );
    return true;
  }
  if (event.key === "Enter" && !event.metaKey && !event.ctrlKey) {
    if (!item.node.isAtom)
      view.dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(item.pos + 1))).scrollIntoView());
    return true;
  }
  return false;
}

/** Lays the page out as a canvas: every top-level block has a place of its own. */
export const CanvasLayout = Extension.create<{ app?: AppBlocks }>({
  name: "canvasLayout",
  // Before the keys of the other pages (`BlockKeys`).
  priority: 300,
  addOptions: () => ({}),
  addProseMirrorPlugins() {
    const { app } = this.options;
    let shown: ShownItems | null = null;
    return [
      new Plugin<CanvasState>({
        key: canvasKey,
        state: {
          init: (_config, { doc }) => ({ heights: new Map(), boxes: canvasBoxes(doc, new Map(), app), drag: null }),
          apply: (transaction, value) => {
            const change = transaction.getMeta(canvasKey) as Partial<CanvasState> | undefined;
            if (!change && !transaction.docChanged) return value;
            const next = { ...value, ...change };
            return change && !("heights" in change) && !transaction.docChanged
              ? next
              : { ...next, boxes: canvasBoxes(transaction.doc, next.heights, app) };
          },
        },
        appendTransaction: (transactions, before, after) =>
          transactions.some((item) => isHistoryTransaction(item) || isReplaced(item)) ||
          !transactions.some((item) => item.docChanged)
            ? null
            : keepFollowers(before, after),
        view: (view) => (shown = new ShownItems(view)),
        props: {
          decorations: (state) => {
            const canvas = canvasKey.getState(state)!;
            const boxes = shownBoxes(state);
            return DecorationSet.create(
              state.doc,
              canvasItems(state.doc).flatMap(({ id, node, pos }) => {
                const box = boxes.get(id);
                if (!box) return [];
                const { drag } = canvas;
                const least = drag?.id === id && "height" in drag.place ? drag.place.height : savedPlace(node)?.height;
                const style = `left: ${box.x}px; top: ${box.y}px; width: ${box.width}px; min-height: ${least ?? 0}px`;
                return [Decoration.node(pos, pos + node.nodeSize, { style })];
              }),
            );
          },
          createSelectionBetween: () => shown?.keptSelection() ?? null,
          handleKeyDown: itemKey,
          // Typing over a selected item would replace all of it.
          handleTextInput: (view) => isItemSelected(view.state),
          handlePaste: (view, _event, slice) => {
            if (!isItemSelected(view.state)) return false;
            const at = currentItem(view.state) ? view.state.selection.to : endOfItems(view.state.doc);
            view.dispatch(view.state.tr.replaceRange(at, at, slice).scrollIntoView());
            return true;
          },
        },
      }),
    ];
  },
});

function withoutArrows(content: Fragment) {
  const kept: ProseMirrorNode[] = [];
  content.forEach((node) => {
    if (!isArrow(node)) kept.push(node);
  });
  return Fragment.from(kept);
}

/** An arrow goes with the blocks it joins: deleting one of them deletes it in the same step. */
export const ArrowEnds = Extension.create({
  name: "arrowEnds",
  addProseMirrorPlugins: () => [
    new Plugin({
      key: new PluginKey("arrowEnds"),
      // A copied arrow would join the first blocks again, and not their copies.
      props: { transformPasted: (slice) => new Slice(withoutArrows(slice.content), slice.openStart, slice.openEnd) },
      appendTransaction: (transactions, before, after) => {
        if (
          !transactions.some((item) => item.docChanged) ||
          transactions.some((item) => isHistoryTransaction(item) || isReplaced(item)) ||
          !after.doc.lastChild ||
          !isArrow(after.doc.lastChild)
        )
          return null;
        const transaction = after.tr;
        const isLost = (id: unknown) =>
          typeof id === "string" && !findBlock(after.doc, id) && findBlock(before.doc, id) !== null;
        for (const { node, pos } of canvasArrows(after.doc).reverse())
          if (isLost(node.attrs.from) || isLost(node.attrs.to)) transaction.delete(pos, pos + node.nodeSize);
        return transaction.docChanged ? transaction : null;
      },
    }),
  ],
});
