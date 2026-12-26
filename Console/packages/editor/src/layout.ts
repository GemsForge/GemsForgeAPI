import { Fragment, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { AppBlocks } from "./appBlocks";
import { blockAt, currentBlock, findBlock, isColumn, isEmptyColumn, moveArrows, type BlockCommand } from "./commands";
import { gridColumns, maxGridHeight, minGridWidth, readGridSize, withGridSize, type GridSize } from "./gridSize";
import { newBlockID, type EditorBlock } from "./model";

export const maxColumns = 4;
export const minColumnWidth = 2;

/** The column holding the cursor, or the selected block. */
export interface FoundColumn {
  row: ProseMirrorNode;
  rowPos: number;
  index: number;
}

export function currentColumn(state: EditorState): FoundColumn | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 1; depth -= 1)
    if (isColumn($from.node(depth)))
      return { row: $from.node(depth - 1), rowPos: $from.before(depth - 1), index: $from.index(depth - 1) };
  return null;
}

/** The columns' widths, which always add up to 12. Widths that don't are shared out evenly. */
export function columnWidths(row: ProseMirrorNode): number[] {
  const count = row.childCount;
  const given = Array.from({ length: count }, (_, at) => row.child(at).attrs.width as number | null);
  const fits = given.every((width) => width !== null && Number.isInteger(width) && width >= minColumnWidth);
  if (fits && given.reduce<number>((total, width) => total + width!, 0) === gridColumns) return given as number[];
  return given.map((_, at) => Math.floor(gridColumns / count) + (at < gridColumns % count ? 1 : 0));
}

/** The width a column can have: what it and the column beside it share, less the least that one needs. */
export function columnRange(row: ProseMirrorNode, index: number) {
  const widths = columnWidths(row);
  const beside = index + 1 < widths.length ? index + 1 : index - 1;
  const max = widths[index] + (widths[beside] ?? 0) - minColumnWidth;
  return { width: widths[index], beside, min: minColumnWidth, max };
}

const columnPos = (row: ProseMirrorNode, rowPos: number, index: number) => {
  let pos = rowPos + 1;
  for (let at = 0; at < index; at += 1) pos += row.child(at).nodeSize;
  return pos;
};

/** Gives a column this width. The next column, or the one before the last, gives or takes the difference. */
export const resizeColumn =
  (rowID: string, index: number, wanted: number): BlockCommand =>
  (state, dispatch) => {
    const found = findBlock(state.doc, rowID);
    if (found?.node.type.name !== "columns" || index >= found.node.childCount) return false;
    const { node: row, pos: rowPos } = found;
    const { width, beside, min, max } = columnRange(row, index);
    const next = Math.min(Math.max(wanted, min), max);
    if (next === width) return false;
    if (dispatch) {
      const widths = columnWidths(row);
      widths[beside] += width - next;
      widths[index] = next;
      const transaction = state.tr;
      widths.forEach((value, at) => transaction.setNodeAttribute(columnPos(row, rowPos, at), "width", value));
      dispatch(transaction);
    }
    return true;
  };

/** Puts empty columns after the current block, or in place of it when it is an empty line. */
export const addColumns =
  (count: number): BlockCommand =>
  (state, dispatch) => {
    const current = currentBlock(state);
    if (!current) return false;
    const { node, pos } = current;
    const end = pos + node.nodeSize;
    const at = node.type.name === "paragraph" && node.content.size === 0 ? pos : end;
    if (dispatch) {
      const { columns, column, paragraph } = state.schema.nodes;
      const id = newBlockID();
      const row = columns.create(
        { id, ...(at === pos ? { canvas: node.attrs.canvas as unknown } : {}) },
        Array.from({ length: count }, () => column.create(null, paragraph.create())),
      );
      const transaction = state.tr.replaceWith(at, end, row);
      if (at === pos) moveArrows(transaction, node.attrs.id, id);
      // Into the first column's empty line.
      dispatch(transaction.setSelection(TextSelection.create(transaction.doc, at + 3)).scrollIntoView());
    }
    return true;
  };

/** Adds an empty column after this one, and shares the width out evenly again. */
export const addColumn: BlockCommand = (state, dispatch) => {
  const found = currentColumn(state);
  if (!found || found.row.childCount >= maxColumns) return false;
  if (dispatch) {
    const { row, rowPos, index } = found;
    const { column, paragraph } = state.schema.nodes;
    const transaction = state.tr;
    for (let at = 0; at < row.childCount; at += 1)
      transaction.setNodeAttribute(columnPos(row, rowPos, at), "width", null);
    const end = columnPos(row, rowPos, index + 1);
    transaction.insert(end, column.create(null, paragraph.create()));
    dispatch(transaction.setSelection(TextSelection.create(transaction.doc, end + 2)).scrollIntoView());
  }
  return true;
};

/** Removes this column and keeps its blocks, in the column beside it. One column left is no columns at all. */
export const removeColumn: BlockCommand = (state, dispatch) => {
  const found = currentColumn(state);
  if (!found) return false;
  if (dispatch) {
    const { row, rowPos, index } = found;
    const contents = Array.from({ length: row.childCount }, (_, at) =>
      isEmptyColumn(row.child(at)) ? Fragment.empty : row.child(at).content,
    );
    const into = index > 0 ? index - 1 : 1;
    const first = Math.min(index, into);
    const joined = (contents[first] ?? Fragment.empty).append(contents[first + 1] ?? Fragment.empty);
    const filled = joined.size > 0 ? joined : Fragment.from(state.schema.nodes.paragraph.create());
    const transaction = state.tr;
    let start: number;
    if (row.childCount <= 2) {
      start = rowPos;
      transaction.replaceWith(rowPos, rowPos + row.nodeSize, filled);
    } else {
      start = columnPos(row, rowPos, first) + 1;
      const kept = row.child(into).copy(filled);
      transaction.replaceWith(start - 1, columnPos(row, rowPos, first + 2), kept);
      const left = transaction.doc.nodeAt(rowPos)!;
      for (let at = 0; at < left.childCount; at += 1)
        transaction.setNodeAttribute(columnPos(left, rowPos, at), "width", null);
    }
    // To the first block that came from the removed column.
    const at = start + (index > 0 ? contents[first].size : 0);
    dispatch(transaction.setSelection(nearBlock(transaction, at)).scrollIntoView());
  }
  return true;
};

function nearBlock(transaction: Transaction, pos: number) {
  const block = blockAt(transaction.doc, Math.min(pos, transaction.doc.content.size));
  return block?.node.isAtom
    ? NodeSelection.create(transaction.doc, block.pos)
    : TextSelection.near(transaction.doc.resolve(Math.min(pos + 1, transaction.doc.content.size)));
}

/** Selects the columns as one block, to move or delete them together. */
export const selectColumns: BlockCommand = (state, dispatch) => {
  const found = currentColumn(state);
  if (!found) return false;
  dispatch?.(state.tr.setSelection(NodeSelection.create(state.doc, found.rowPos)));
  return true;
};

const appWidths = { S: 3, M: 6, L: gridColumns } as const;

/** A top-level block's size on a grid page. */
export function gridSizeOf(node: ProseMirrorNode, app?: AppBlocks): { width: number; height?: number } {
  if (node.type.name !== "appBlock") {
    const size = node.attrs.grid as GridSize | null | undefined;
    return { width: size?.width ?? gridColumns, height: size?.height };
  }
  const block = { ...(node.attrs.block as EditorBlock), id: String(node.attrs.id ?? ""), parentID: null };
  const size = readGridSize(block.props.grid);
  return { width: size?.width ?? (app ? appWidths[app.size(block)] : gridColumns), height: size?.height };
}

/** The block a grid page places: the one at the top level around the cursor. */
export function currentGridBlock(state: EditorState): { node: ProseMirrorNode; pos: number } | null {
  const { selection } = state;
  const { $from } = selection;
  if ($from.depth > 0) return { node: $from.node(1), pos: $from.before(1) };
  return selection instanceof NodeSelection ? { node: selection.node, pos: selection.from } : null;
}

/** A locked block is never changed, so it keeps the whole width. */
export const canResizeOnGrid = (node: ProseMirrorNode) => node.type.name !== "unknownBlock";

/** Changes a top-level block's size on a grid page. A height of `undefined` fits the contents again. */
export const resizeOnGrid =
  (id: string, wanted: { width: number; height?: number }, app?: AppBlocks): BlockCommand =>
  (state, dispatch) => {
    const found = findBlock(state.doc, id);
    if (!found || found.parent.type.name !== "doc" || !canResizeOnGrid(found.node)) return false;
    const { node, pos } = found;
    const now = gridSizeOf(node, app);
    const width = Math.min(Math.max(wanted.width, minGridWidth), gridColumns);
    const height = wanted.height === undefined ? undefined : Math.min(Math.max(wanted.height, 1), maxGridHeight);
    if (width === now.width && height === now.height) return false;
    const isApp = node.type.name === "appBlock";
    const own = isApp ? readGridSize((node.attrs.block as EditorBlock).props.grid) : null;
    // A width is saved only when it isn't the usual one, so a card's own setting keeps working.
    const setsWidth = isApp ? own?.width !== undefined || width !== now.width : width !== gridColumns;
    const size = readGridSize({ ...(setsWidth ? { width } : {}), height });
    if (dispatch) {
      if (isApp) {
        const block = node.attrs.block as EditorBlock;
        const props = withGridSize(block.props, size);
        dispatch(state.tr.setNodeAttribute(pos, "block", { ...block, props }));
      } else dispatch(state.tr.setNodeAttribute(pos, "grid", size));
    }
    return true;
  };
