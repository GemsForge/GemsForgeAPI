import { Extension, InputRule } from "@tiptap/core";
import { Fragment, type Node as ProseMirrorNode, type ResolvedPos } from "@tiptap/pm/model";
import { NodeSelection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { AppBlockChoice } from "./appBlocks";
import { readCanvasPlace, withCanvasPlace } from "./canvasPlace";
import { containerKinds, defaultCalloutIcon, nodeNames } from "./convert";
import { colourKinds, colourNames, newBlockID, readColour, type KnownBlockKind } from "./model";

export type Dispatch = ((transaction: Transaction) => void) | undefined;
export type BlockCommand = (state: EditorState, dispatch?: Dispatch) => boolean;

export interface FoundBlock {
  node: ProseMirrorNode;
  pos: number;
  /** The block it is nested in, or the document. */
  parent: ProseMirrorNode;
  parentPos: number;
  /** Its position among everything in `parent`, where a containing block's own words come first. */
  index: number;
}

const isBlock = (node: ProseMirrorNode) => node.type.isInGroup("block");
const containerNodes = new Set([...containerKinds].map((kind) => nodeNames[kind as KnownBlockKind]));
export const isContainer = (node: ProseMirrorNode) => containerNodes.has(node.type.name);
/** An arrow between two blocks. It isn't a block to write in or move, and all arrows are at the end of the page. */
export const isArrow = (node: ProseMirrorNode) => node.type.name === "arrow";
export const isColumn = (node: ProseMirrorNode) => node.type.name === "column";
const isEmptyLine = (node: ProseMirrorNode) => node.type.name === "paragraph" && node.content.size === 0;
export const isEmptyColumn = (node: ProseMirrorNode) =>
  isColumn(node) && node.childCount === 1 && isEmptyLine(node.firstChild!);
/** A page and a column always hold at least one block, so their last one leaves an empty line behind. */
const isLastIn = ({ parent }: FoundBlock) =>
  (parent.type.name === "doc" || isColumn(parent)) && (parent.childCount === 1 || isArrow(parent.child(1)));
const listNodes = new Set(["bulletedList", "numberedList", "todo"]);

function found($pos: ResolvedPos, node: ProseMirrorNode): FoundBlock {
  return {
    node,
    pos: $pos.pos,
    parent: $pos.parent,
    parentPos: $pos.depth > 0 ? $pos.before() : -1,
    index: $pos.index(),
  };
}

export function blockAt(doc: ProseMirrorNode, pos: number): FoundBlock | null {
  const $pos = doc.resolve(pos);
  if ($pos.nodeAfter && isBlock($pos.nodeAfter)) return found($pos, $pos.nodeAfter);
  for (let depth = $pos.depth; depth > 0; depth -= 1)
    if (isBlock($pos.node(depth))) return found(doc.resolve($pos.before(depth)), $pos.node(depth));
  return null;
}

/** The innermost block holding the cursor, or the selected image, file or divider. */
export function currentBlock(state: EditorState): FoundBlock | null {
  const { selection } = state;
  if (selection instanceof NodeSelection && isBlock(selection.node)) return blockAt(state.doc, selection.from);
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth -= 1)
    if (isBlock($from.node(depth))) return found(state.doc.resolve($from.before(depth)), $from.node(depth));
  return null;
}

export function findBlock(doc: ProseMirrorNode, id: string): FoundBlock | null {
  let result: FoundBlock | null = null;
  doc.descendants((node, pos) => {
    if (!result && isBlock(node) && node.attrs.id === id) result = found(doc.resolve(pos), node);
    return !result;
  });
  return result;
}

const siblings = (block: FoundBlock) =>
  Array.from({ length: block.parent.childCount }, (_, at) => block.parent.child(at));
const sizeOf = (nodes: readonly ProseMirrorNode[]) => nodes.reduce((total, node) => total + node.nodeSize, 0);

/** Puts the cursor back at the same place in a block that moved from `oldPos` to `newPos`. */
function keepSelection(state: EditorState, transaction: Transaction, oldPos: number, newPos: number) {
  const { selection } = state;
  const shift = newPos - oldPos;
  if (selection instanceof NodeSelection)
    return transaction.setSelection(NodeSelection.create(transaction.doc, selection.from + shift));
  const inside = (pos: number) => Math.min(Math.max(pos + shift, 0), transaction.doc.content.size);
  return transaction.setSelection(
    TextSelection.between(
      transaction.doc.resolve(inside(selection.anchor)),
      transaction.doc.resolve(inside(selection.head)),
    ),
  );
}

/** Takes the block out of the page, ready to be put somewhere else. */
function takeOut(transaction: Transaction, block: FoundBlock) {
  const end = block.pos + block.node.nodeSize;
  if (isLastIn(block)) transaction.replaceWith(block.pos, end, transaction.doc.type.schema.nodes.paragraph.create());
  else transaction.delete(block.pos, end);
}

/** Puts the block at `pos`, or in place of the empty line of an empty column. Returns where it is. */
function putIn(transaction: Transaction, pos: number, node: ProseMirrorNode): number {
  const $pos = transaction.doc.resolve(pos);
  if (!isEmptyColumn($pos.parent)) {
    transaction.insert(pos, node);
    return pos;
  }
  transaction.replaceWith($pos.start(), $pos.end(), node);
  return $pos.start();
}

/** Where a move up or down goes when it enters, leaves or crosses columns, or null when it does none of these. */
function placeAcrossColumns(state: EditorState, block: FoundBlock, direction: -1 | 1): number | null {
  const { node, pos, parent, parentPos, index } = block;
  const neighbour = parent.maybeChild(index + direction);
  const end = pos + node.nodeSize;
  // Columns pass each other whole: they would only end up inside one another.
  if (neighbour?.type.name === "columns" && node.type.name !== "columns") return direction < 0 ? pos - 2 : end + 2;
  if (neighbour || !isColumn(parent)) return null;
  const $column = state.doc.resolve(parentPos);
  const isOutermost = direction < 0 ? $column.index() === 0 : $column.index() === $column.parent.childCount - 1;
  if (direction < 0) return isOutermost ? $column.before() : parentPos - 1;
  return isOutermost ? $column.after() : parentPos + parent.nodeSize + 1;
}

/**
 * Moves the block one place among its neighbours, or out of its parent at either end. Columns are walked
 * through in reading order, so a block can reach every one of them by keyboard.
 */
export const moveBlock =
  (direction: -1 | 1): BlockCommand =>
  (state, dispatch) => {
    const block = currentBlock(state);
    if (!block) return false;
    const { node, pos, parent, parentPos, index } = block;
    const place = placeAcrossColumns(state, block, direction);
    if (place !== null) {
      if (dispatch) {
        const transaction = state.tr;
        takeOut(transaction, block);
        const at = putIn(transaction, transaction.mapping.map(place), node);
        dispatch(keepSelection(state, transaction, pos, at).scrollIntoView());
      }
      return true;
    }
    const first = isContainer(parent) ? 1 : 0;
    const other = index + direction;
    if (other >= first && other < parent.childCount && !isArrow(parent.child(other))) {
      const neighbour = parent.child(other);
      const from = direction < 0 ? pos - neighbour.nodeSize : pos;
      const pair = direction < 0 ? [node, neighbour] : [neighbour, node];
      dispatch?.(
        keepSelection(
          state,
          state.tr.replaceWith(from, from + sizeOf(pair), pair),
          pos,
          direction < 0 ? from : pos + neighbour.nodeSize,
        ).scrollIntoView(),
      );
      return true;
    }
    if (!isContainer(parent)) return false;
    const rest = parent.copy(
      parent.content.cut(0, pos - parentPos - 1).append(parent.content.cut(pos - parentPos - 1 + node.nodeSize)),
    );
    const pair = direction < 0 ? [node, rest] : [rest, node];
    dispatch?.(
      keepSelection(
        state,
        state.tr.replaceWith(parentPos, parentPos + parent.nodeSize, pair),
        pos,
        direction < 0 ? parentPos : parentPos + rest.nodeSize,
      ).scrollIntoView(),
    );
    return true;
  };

export type DropSide = "before" | "after" | "inside";

/** Moves a dragged block beside another one, or in as the first block it holds. */
export const moveBlockTo =
  (id: string, targetID: string, side: DropSide): BlockCommand =>
  (state, dispatch) => {
    const block = findBlock(state.doc, id);
    const target = findBlock(state.doc, targetID);
    if (!block || !target || (side === "inside" && !isContainer(target.node))) return false;
    const end = block.pos + block.node.nodeSize;
    // A block can't go inside itself.
    if (target.pos >= block.pos && target.pos < end) return false;
    const to =
      side === "before"
        ? target.pos
        : side === "after"
          ? target.pos + target.node.nodeSize
          : target.pos + 1 + target.node.firstChild!.nodeSize;
    if (dispatch) {
      const transaction = state.tr;
      if (side === "inside" && target.node.type.name === "toggle")
        transaction.setNodeAttribute(target.pos, "open", true);
      takeOut(transaction, block);
      const at = putIn(transaction, transaction.mapping.map(to), block.node);
      dispatch(
        transaction.setSelection(
          block.node.isAtom
            ? NodeSelection.create(transaction.doc, at)
            : TextSelection.near(transaction.doc.resolve(at + 1)),
        ),
      );
    }
    return true;
  };

/** Puts the block inside the one above it. */
export const nestBlock: BlockCommand = (state, dispatch) => {
  const block = currentBlock(state);
  if (!block || block.index === 0) return false;
  const above = block.parent.child(block.index - 1);
  if (!isContainer(above)) return false;
  const start = block.pos - above.nodeSize;
  // A closed toggle opens, or the block would vanish as it goes in.
  const attrs = above.type.name === "toggle" ? { ...above.attrs, open: true } : above.attrs;
  const joined = above.type.create(attrs, above.content.addToEnd(block.node), above.marks);
  dispatch?.(
    keepSelection(
      state,
      state.tr.replaceWith(start, block.pos + block.node.nodeSize, joined),
      block.pos,
      block.pos - 1,
    ).scrollIntoView(),
  );
  return true;
};

/** Takes the block out of its parent. The blocks after it follow, so the reading order never changes. */
export const unnestBlock: BlockCommand = (state, dispatch) => {
  const block = currentBlock(state);
  if (!block || !isContainer(block.parent)) return false;
  const { node, parent, parentPos, pos, index } = block;
  const all = siblings(block);
  const kept = parent.copy(Fragment.from(all.slice(0, index)));
  const following = all.slice(index + 1);
  const lifted = isContainer(node) ? [node.copy(node.content.append(Fragment.from(following)))] : [node, ...following];
  dispatch?.(
    keepSelection(
      state,
      state.tr.replaceWith(parentPos, parentPos + parent.nodeSize, [kept, ...lifted]),
      pos,
      parentPos + kept.nodeSize,
    ).scrollIntoView(),
  );
  return true;
};

/** Where the block is on a grid page and on a canvas, for the block that takes its place. */
export const placesOf = ({ attrs }: ProseMirrorNode) => ({
  grid: attrs.grid as unknown,
  canvas: attrs.canvas as unknown,
});

const coloursOf = ({ attrs }: ProseMirrorNode) =>
  Object.fromEntries(colourKinds.map((kind) => [kind, readColour(attrs[kind])]));

const wordsOf = (node: ProseMirrorNode) => (isContainer(node) ? node.firstChild!.content : node.content);
const nestedIn = (node: ProseMirrorNode) =>
  isContainer(node) ? Array.from({ length: node.childCount - 1 }, (_, at) => node.child(at + 1)) : [];

export interface BlockChoice {
  kind: KnownBlockKind;
  attrs?: Record<string, unknown>;
}

/** Words as a code block takes them: a line break is a character, and a mention is its page's name. */
const wordsToCode = (words: Fragment, { schema }: EditorState) => {
  const text = words.textBetween(0, words.size, undefined, (leaf) =>
    leaf.type.name === "hardBreak" ? "\n" : (leaf.type.spec.leafText?.(leaf) ?? ""),
  );
  return text ? Fragment.from(schema.text(text)) : Fragment.empty;
};
const codeToWords = (code: ProseMirrorNode, { schema }: EditorState) =>
  Fragment.from(
    code.textContent
      .split("\n")
      .flatMap((line, index) => [
        ...(index > 0 ? [schema.nodes.hardBreak.create()] : []),
        ...(line ? [schema.text(line)] : []),
      ]),
  );

/** Changes the block's kind, keeping its words, its ID and the blocks inside it. */
export const turnInto =
  ({ kind, attrs = {} }: BlockChoice): BlockCommand =>
  (state, dispatch) => {
    const block = currentBlock(state);
    if (!block) return false;
    const { node, pos } = block;
    const { schema, selection } = state;
    if (!node.isTextblock && !isContainer(node)) return false;
    if (node.type.name === "image" || kind === "Image" || kind === "File") return false;
    const isCode = node.type.name === "codeBlock";
    if (isCode && kind === "Code") return false;
    const words =
      kind === "Code" ? wordsToCode(wordsOf(node), state) : isCode ? codeToWords(node, state) : wordsOf(node);
    const nested = nestedIn(node);
    const target = schema.nodes[nodeNames[kind]];
    const settings = {
      id: node.attrs.id as string,
      ...placesOf(node),
      // Code has the theme's colours, a divider has none, and a sticky note's background is its own.
      ...(kind === "Code" || kind === "Divider" ? {} : coloursOf(node)),
      ...(kind === "Note" ? { highlight: null } : {}),
      ...attrs,
    };
    const nodes = containerKinds.has(kind)
      ? [target.create(settings, [schema.nodes.blockText.create(null, words), ...nested])]
      : kind === "Divider"
        ? [
            ...(words.size > 0
              ? [schema.nodes.paragraph.create({ id: node.attrs.id as string, ...coloursOf(node) }, words)]
              : []),
            target.create(words.size > 0 ? null : settings),
            ...(nested.length > 0 ? nested : [schema.nodes.paragraph.create()]),
          ]
        : [target.create(settings, words), ...nested];
    if (dispatch) {
      const transaction = state.tr.replaceWith(pos, pos + node.nodeSize, nodes);
      const offset = kind === "Divider" ? sizeOf(nodes.slice(0, words.size > 0 ? 2 : 1)) : selection.$from.parentOffset;
      const most = kind === "Divider" ? offset : words.size;
      const inner = kind === "Divider" ? 1 : containerKinds.has(kind) ? 2 : 1;
      dispatch(
        transaction
          // As code, a mention becomes its name, so the same place can be further on.
          .setSelection(TextSelection.near(transaction.doc.resolve(pos + inner + Math.min(offset, most))))
          .scrollIntoView(),
      );
    }
    return true;
  };

export const deleteBlock: BlockCommand = (state, dispatch) => {
  const block = currentBlock(state);
  if (!block) return false;
  const { pos } = block;
  if (dispatch) {
    const transaction = state.tr;
    takeOut(transaction, block);
    const near = transaction.doc.resolve(Math.min(pos, transaction.doc.content.size));
    dispatch(transaction.setSelection(TextSelection.near(near, -1)).scrollIntoView());
  }
  return true;
};

/** Adds an empty text block after the current one, or reuses it when it is already empty. */
export const addBlockBelow: BlockCommand = (state, dispatch) => {
  const block = currentBlock(state);
  if (!block) return false;
  if (block.node.type.name === "paragraph" && block.node.content.size === 0) return true;
  if (dispatch) {
    const at = block.pos + block.node.nodeSize;
    const transaction = state.tr.insert(at, state.schema.nodes.paragraph.create());
    dispatch(transaction.setSelection(TextSelection.create(transaction.doc, at + 1)).scrollIntoView());
  }
  return true;
};

/** Joins a block's arrows to the one that takes its place, in the same step. */
export function moveArrows(transaction: Transaction, from: unknown, to: string) {
  transaction.doc.forEach((node, pos) => {
    if (!isArrow(node)) return;
    for (const end of ["from", "to"]) if (node.attrs[end] === from) transaction.setNodeAttribute(pos, end, to);
  });
  return transaction;
}

/** Puts one of the app's blocks after the current one, or in place of it when it is an empty line. */
export const addAppBlock =
  ({ content = {}, ...block }: AppBlockChoice["block"]): BlockCommand =>
  (state, dispatch) => {
    const current = currentBlock(state);
    if (!current) return false;
    const { node, pos } = current;
    const end = pos + node.nodeSize;
    const empty = node.type.name === "paragraph" && node.content.size === 0;
    if (dispatch) {
      const at = empty ? pos : end;
      const id = newBlockID();
      const transaction = state.tr.replaceWith(
        at,
        end,
        state.schema.nodes.appBlock.create({
          id,
          block: {
            ...block,
            content,
            props: withCanvasPlace(block.props, empty ? readCanvasPlace(node.attrs.canvas) : null),
          },
        }),
      );
      if (empty) moveArrows(transaction, node.attrs.id, id);
      dispatch(transaction.setSelection(NodeSelection.create(transaction.doc, at)).scrollIntoView());
    }
    return true;
  };

/** Switches the whole run of bulleted items around this one between bullets and dashes. */
export const setListMarker =
  (marker: "bullet" | "dash"): BlockCommand =>
  (state, dispatch) => {
    const block = currentBlock(state);
    if (block?.node.type.name !== "bulletedList") return false;
    const all = siblings(block);
    let start = block.index;
    let end = block.index;
    while (start > 0 && all[start - 1].type === block.node.type) start -= 1;
    while (end + 1 < all.length && all[end + 1].type === block.node.type) end += 1;
    const transaction = state.tr;
    let pos = block.pos - sizeOf(all.slice(start, block.index));
    for (const item of all.slice(start, end + 1)) {
      transaction.setNodeAttribute(pos, "marker", marker);
      pos += item.nodeSize;
    }
    dispatch?.(transaction);
    return true;
  };

/** Enter in the words of a list item, quote, toggle or callout, and in an image's caption. */
export const splitBlockText: BlockCommand = (state, dispatch) => {
  const { $from, $to } = state.selection;
  if (!$from.sameParent($to)) return false;
  const { schema } = state;
  const block = currentBlock(state);
  if (!block) return false;
  const { node, pos } = block;
  if (node.type.name === "image") {
    if (dispatch) {
      const at = pos + node.nodeSize;
      const transaction = state.tr.insert(at, schema.nodes.paragraph.create());
      dispatch(transaction.setSelection(TextSelection.create(transaction.doc, at + 1)).scrollIntoView());
    }
    return true;
  }
  if ($from.parent.type.name !== "blockText") return false;
  const words = $from.parent.content;
  const nested = nestedIn(node);
  if (words.size === 0 && nested.length === 0) {
    // Enter on an empty item steps out of the list, one level at a time.
    return unnestBlock(state, dispatch) || turnInto({ kind: "Text" })(state, dispatch);
  }
  const before = schema.nodes.blockText.create(null, words.cut(0, $from.parentOffset));
  const after = words.cut($to.parentOffset);
  const isList = listNodes.has(node.type.name);
  const fresh = {
    ...coloursOf(node),
    ...(node.type.name === "bulletedList" ? { marker: node.attrs.marker as string } : {}),
  };
  let nodes: ProseMirrorNode[];
  let cursor: number;
  if (!isList) {
    const attrs = node.type.name === "toggle" ? { ...node.attrs, open: true } : node.attrs;
    nodes = [node.type.create(attrs, [before, schema.nodes.paragraph.create(null, after), ...nested])];
    cursor = pos + 1 + before.nodeSize + 1;
  } else if (after.size === 0 && nested.length > 0) {
    const item = node.type.create(fresh, schema.nodes.blockText.create());
    nodes = [node.type.create(node.attrs, [before, item, ...nested])];
    cursor = pos + 1 + before.nodeSize + 2;
  } else {
    // The half that keeps the words keeps the ID, so adding a line above changes nothing else.
    const above = before.content.size === 0;
    const first = node.type.create(above ? fresh : node.attrs, before);
    const second = node.type.create(above ? node.attrs : fresh, [
      schema.nodes.blockText.create(null, after),
      ...nested,
    ]);
    nodes = [first, second];
    cursor = pos + first.nodeSize + 2;
  }
  if (dispatch) {
    const transaction = state.tr.replaceWith(pos, pos + node.nodeSize, nodes);
    dispatch(transaction.setSelection(TextSelection.create(transaction.doc, cursor)).scrollIntoView());
  }
  return true;
};

/** The position after the last words of a block, or null when it ends in something without words. */
function endOfWords(node: ProseMirrorNode, pos: number): number | null {
  if (isContainer(node)) {
    const last = node.lastChild!;
    if (node.childCount === 1 || (node.type.name === "toggle" && !node.attrs.open))
      return pos + 1 + node.firstChild!.nodeSize - 1;
    return endOfWords(last, pos + node.nodeSize - 1 - last.nodeSize);
  }
  return node.isTextblock && !["image", "codeBlock"].includes(node.type.name) ? pos + node.nodeSize - 1 : null;
}

/** Backspace at the very start of a block. */
export const backspaceAtStart: BlockCommand = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || !(state.selection instanceof TextSelection) || $from.parentOffset > 0) return false;
  const block = currentBlock(state);
  if (!block) return false;
  const { node, pos, parent, index } = block;
  if (node.type.name === "image") {
    dispatch?.(state.tr.setSelection(NodeSelection.create(state.doc, pos)));
    return true;
  }
  if (node.type.name !== "paragraph") return turnInto({ kind: "Text" })(state, dispatch);
  if (index === 0) return false;
  const above = parent.child(index - 1);
  const abovePos = pos - above.nodeSize;
  const end = above.type.name === "blockText" ? pos - 1 : endOfWords(above, abovePos);
  if (dispatch) {
    const transaction = state.tr;
    const last = isContainer(above) ? above.lastChild! : above;
    if (end === null && last.type.name === "codeBlock") {
      // Words never run into code: an empty line goes away, and the cursor moves to the end of the code.
      const target = pos - (isContainer(above) ? 2 : 1);
      if (node.content.size === 0) transaction.delete(pos, pos + node.nodeSize);
      transaction.setSelection(TextSelection.create(transaction.doc, target));
    } else if (end === null) {
      // The block above has no words to join: select it, so a second Backspace removes it.
      if (node.content.size === 0) transaction.delete(pos, pos + node.nodeSize);
      const target = isContainer(above) ? abovePos + above.nodeSize - 1 - above.lastChild!.nodeSize : abovePos;
      transaction.setSelection(NodeSelection.create(transaction.doc, target));
    } else {
      transaction.delete(pos, pos + node.nodeSize).insert(end, node.content);
      transaction.setSelection(TextSelection.create(transaction.doc, end));
    }
    dispatch(transaction.scrollIntoView());
  }
  return true;
};

/** Delete at the end of a block, when the next one holds others: joins its words and keeps the rest. */
export const deleteAtEnd: BlockCommand = (state, dispatch) => {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock || $from.parentOffset < $from.parent.content.size) return false;
  const next = state.doc.resolve($from.after()).nodeAfter;
  if (!next) return false;
  if ($from.parent.type.name === "codeBlock") {
    // Formatted words can't go into code, so they stay where they are. Only an empty line goes away.
    const isEmptyLine = next.type.name === "paragraph" && next.content.size === 0;
    if (isEmptyLine) dispatch?.(state.tr.delete($from.after(), $from.after() + next.nodeSize));
    return true;
  }
  if (!isContainer(next)) return false;
  if (dispatch) {
    const at = $from.after();
    const transaction = state.tr
      .replaceWith(at, at + next.nodeSize, nestedIn(next))
      .insert($from.pos, next.firstChild!.content);
    dispatch(transaction.setSelection(TextSelection.create(transaction.doc, $from.pos)).scrollIntoView());
  }
  return true;
};

const toggleChecked: BlockCommand = (state, dispatch) => {
  const block = currentBlock(state);
  if (block?.node.type.name !== "todo") return false;
  dispatch?.(state.tr.setNodeAttribute(block.pos, "checked", !block.node.attrs.checked));
  return true;
};

const shortcuts: [RegExp, BlockChoice][] = [
  [/^#\s$/, { kind: "Heading", attrs: { level: 1 } }],
  [/^##\s$/, { kind: "Heading", attrs: { level: 2 } }],
  [/^###\s$/, { kind: "Heading", attrs: { level: 3 } }],
  [/^\*\s$/, { kind: "BulletedList", attrs: { marker: "bullet" } }],
  [/^-\s$/, { kind: "BulletedList", attrs: { marker: "dash" } }],
  [/^1\.\s$/, { kind: "NumberedList" }],
  [/^>\s$/, { kind: "Quote" }],
  [/^\[ ?\]\s$/, { kind: "Todo" }],
  [/^---$/, { kind: "Divider" }],
];

/** Everything the slash menu and "Turn into" offer that needs no file. */
export const blockChoices: { label: string; hint?: string; words: string; choice: BlockChoice }[] = [
  { label: "Text", words: "paragraph plain", choice: { kind: "Text" } },
  { label: "Heading 1", hint: "#", words: "title h1 large", choice: { kind: "Heading", attrs: { level: 1 } } },
  { label: "Heading 2", hint: "##", words: "h2 medium", choice: { kind: "Heading", attrs: { level: 2 } } },
  { label: "Heading 3", hint: "###", words: "h3 small", choice: { kind: "Heading", attrs: { level: 3 } } },
  {
    label: "Bulleted list",
    hint: "*",
    words: "bullet unordered",
    choice: { kind: "BulletedList", attrs: { marker: "bullet" } },
  },
  {
    label: "Dashed list",
    hint: "-",
    words: "dash unordered",
    choice: { kind: "BulletedList", attrs: { marker: "dash" } },
  },
  { label: "Numbered list", hint: "1.", words: "ordered number", choice: { kind: "NumberedList" } },
  { label: "To-do", hint: "[]", words: "task checkbox check", choice: { kind: "Todo" } },
  { label: "Quote", hint: ">", words: "blockquote", choice: { kind: "Quote" } },
  { label: "Toggle", words: "collapse fold details", choice: { kind: "Toggle" } },
  { label: "Callout", words: "note tip info", choice: { kind: "Callout", attrs: { icon: defaultCalloutIcon } } },
  {
    label: "Sticky note",
    words: "postit post-it memo card",
    choice: { kind: "Note", attrs: { color: colourNames[0] } },
  },
  { label: "Code", hint: "```", words: "snippet program source", choice: { kind: "Code", attrs: { language: "" } } },
  { label: "Divider", hint: "---", words: "line rule separator", choice: { kind: "Divider" } },
];

/**
 * On a canvas the block before this one in the page can be anywhere, so its words are never joined with it.
 * A line that still follows the one above it is part of the same text, and joins as on any page.
 */
const staysApart = ({ selection, doc }: EditorState, direction: -1 | 1) => {
  const { $from, empty } = selection;
  if (!empty || !(selection instanceof TextSelection) || $from.depth === 0) return false;
  const isAtEdge = direction < 0 ? $from.pos === firstWord($from) : $from.pos === lastWord($from);
  if (!isAtEdge) return false;
  const next = direction < 0 ? $from.node(1) : doc.resolve($from.after(1)).nodeAfter;
  return !next || isArrow(next) || next.type.name !== "paragraph" || next.attrs.canvas !== null;
};
const firstWord = ($pos: ResolvedPos) => $pos.before(1) + $pos.depth;
const lastWord = ($pos: ResolvedPos) => $pos.after(1) - $pos.depth;

/** Backspace at the start of an item: an empty one goes away, and any other keeps its words to itself. */
const backspaceOnCanvas: BlockCommand = (state, dispatch) => {
  if (!staysApart(state, -1)) return backspaceAtStart(state, dispatch);
  const item = state.selection.$from.node(1);
  if (item.type.name !== "paragraph") return backspaceAtStart(state, dispatch);
  return item.content.size === 0 ? deleteBlock(state, dispatch) : true;
};

export const BlockKeys = Extension.create<{ isCanvas: boolean }>({
  name: "blockKeys",
  priority: 200,
  addOptions: () => ({ isCanvas: false }),
  addInputRules: () =>
    shortcuts.map(
      ([find, choice]) =>
        new InputRule({
          find,
          handler: ({ state, range }) => {
            if (state.selection.$from.parent.type.name !== "paragraph") return null;
            const { tr } = state;
            tr.delete(range.from, range.to);
            // Reading `tr` again brings the chainable state up to date with the deletion.
            void state.tr;
            // `state` here is Tiptap's chainable state, so the command adds to the same transaction.
            turnInto(choice)(state, () => undefined);
            return undefined;
          },
        }),
    ),
  addKeyboardShortcuts() {
    const { isCanvas } = this.options;
    // After Escape, Tab leaves the editor instead of nesting, so the keyboard is never trapped.
    let leaving = false;
    const run = (command: BlockCommand) => () => {
      leaving = false;
      return command(this.editor.state, this.editor.view.dispatch);
    };
    const nest = (command: BlockCommand) => () => {
      // On a canvas an item isn't nested in another by Tab, which goes on to the next control instead.
      if (leaving || (isCanvas && currentBlock(this.editor.state)?.parent.type.name === "doc")) {
        leaving = false;
        return false;
      }
      return command(this.editor.state, this.editor.view.dispatch);
    };
    return {
      Enter: run(splitBlockText),
      Backspace: run(isCanvas ? backspaceOnCanvas : backspaceAtStart),
      Delete: run(isCanvas ? (state, dispatch) => staysApart(state, 1) || deleteAtEnd(state, dispatch) : deleteAtEnd),
      Tab: nest(nestBlock),
      "Shift-Tab": nest(unnestBlock),
      Escape: () => {
        leaving = true;
        return false;
      },
      "Alt-Shift-ArrowUp": run(moveBlock(-1)),
      "Alt-Shift-ArrowDown": run(moveBlock(1)),
      "Mod-Enter": run(toggleChecked),
    };
  },
});
