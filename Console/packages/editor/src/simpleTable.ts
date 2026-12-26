import { Extension, mergeAttributes, Node } from "@tiptap/core";
import { Fragment, Slice, type Node as ProseMirrorNode, type Schema } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import {
  CellSelection,
  __pastedCells as cellsIn,
  isInTable,
  selectedRect,
  tableEditing,
  type Rect,
} from "@tiptap/pm/tables";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { scrollByKey } from "./codeBlock";
import { currentBlock, isArrow, moveArrows, placesOf, type BlockCommand } from "./commands";
import { inlineToContent } from "./convert";
import { newBlockID } from "./model";
import { maxPastedCells } from "./pastedTables";

export const isSimpleTable = (node: ProseMirrorNode) => node.type.name === "simpleTable";

/** What `prosemirror-tables` calls each of the nodes. */
const roles: Readonly<Record<string, string>> = { simpleTable: "table", tableRow: "row", tableCell: "cell" };

type HeaderScope = "col" | "row";
const scopeIn = (decorations: readonly { spec: unknown }[]) =>
  decorations.map(({ spec }) => (spec as { scope?: HeaderScope }).scope).find(Boolean);

const flag = (name: "headerRow" | "headerColumn", data: string, isOn: (table: HTMLTableElement) => boolean) => ({
  default: false,
  parseHTML: (element: HTMLElement) =>
    element.hasAttribute(data) ? element.getAttribute(data) === "true" : isOn(element as HTMLTableElement),
  renderHTML: (attrs: Record<string, unknown>) => ({ [data]: String(attrs[name] === true) }),
});
const isHeading = (cell: Element | undefined) => cell?.nodeName === "TH";

/** Rows of cells typed straight into the page. It is not one of the app's data tables. */
const SimpleTable = (blockAttributes: Record<string, object>) =>
  Node.create({
    name: "simpleTable",
    group: "block",
    content: "tableRow+",
    isolating: true,
    addAttributes: () => ({
      ...blockAttributes,
      headerRow: flag("headerRow", "data-header-row", ({ rows }) => {
        const cells = Array.from(rows[0]?.cells ?? []);
        return cells.length > 0 && cells.every(isHeading);
      }),
      headerColumn: flag(
        "headerColumn",
        "data-header-column",
        ({ rows }) => rows.length > 1 && Array.from(rows).every(({ cells }) => isHeading(cells[0])),
      ),
    }),
    extendNodeSchema: ({ name }: { name: string }) => (roles[name] ? { tableRole: roles[name] } : {}),
    parseHTML: () => [{ tag: "table" }],
    renderHTML: ({ HTMLAttributes }) => [
      "table",
      mergeAttributes(HTMLAttributes, { "data-kind": "SimpleTable" }),
      ["tbody", 0],
    ],
    addNodeView:
      () =>
      ({ node, editor }) => {
        const dom = document.createElement("div");
        dom.dataset.kind = "SimpleTable";
        // A wide table scrolls in here, and the page stays where it is.
        const frame = document.createElement("div");
        frame.className = "block-editor-table";
        frame.setAttribute("role", "group");
        frame.setAttribute("aria-label", "Table");
        const table = document.createElement("table");
        const contentDOM = document.createElement("tbody");
        table.append(contentDOM);
        frame.append(table);
        dom.append(frame);
        const show = (current: ProseMirrorNode) => {
          dom.dataset.id = String(current.attrs.id ?? "");
        };
        show(node);
        scrollByKey(frame, editor.isEditable);
        return {
          dom,
          contentDOM,
          update: (next) => {
            if (next.type !== node.type) return false;
            show(next);
            return true;
          },
          ignoreMutation: (mutation) => mutation.type !== "selection" && !contentDOM.contains(mutation.target),
        };
      },
    addProseMirrorPlugins: () => [headerCells(), cellPaste(), tableEditing({ allowTableNodeSelection: true })],
  });

const TableRow = Node.create({
  name: "tableRow",
  content: "tableCell+",
  parseHTML: () => [{ tag: "tr" }],
  renderHTML: () => ["tr", 0],
});

const TableCell = Node.create({
  name: "tableCell",
  content: "cellText",
  isolating: true,
  // `prosemirror-tables` reads these. Cells are never merged here, so they always have these values.
  addAttributes: () => ({
    colspan: { default: 1, rendered: false, parseHTML: () => 1 },
    rowspan: { default: 1, rendered: false, parseHTML: () => 1 },
    colwidth: { default: null, rendered: false, parseHTML: () => null },
  }),
  parseHTML: () => [{ tag: "td" }, { tag: "th" }],
  renderHTML: () => ["td", 0],
  addNodeView:
    () =>
    ({ node, decorations }) => {
      const scope = scopeIn(decorations);
      const dom = document.createElement(scope ? "th" : "td");
      if (scope) dom.setAttribute("scope", scope);
      return {
        dom,
        contentDOM: dom,
        // A cell that becomes a header, or stops being one, is another element.
        update: (next, nextDecorations) => next.type === node.type && scopeIn(nextDecorations) === scope,
      };
    },
});

const CellText = Node.create({
  name: "cellText",
  content: "inline*",
  parseHTML: () => [{ tag: "div[data-cell-text]", priority: 60 }],
  renderHTML: () => ["div", { "data-cell-text": "" }, 0],
});

export const simpleTableNodes = (blockAttributes: Record<string, object>) => [
  SimpleTable(blockAttributes),
  TableRow,
  TableCell,
  CellText,
];

/** Marks the header cells, which follow from where a cell is and the table's two settings. */
function headerDecorations(doc: ProseMirrorNode) {
  const headers: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (!isSimpleTable(node)) return !node.isTextblock;
    const { headerRow, headerColumn } = node.attrs;
    if (headerRow || headerColumn)
      node.forEach((row, rowOffset, rowIndex) =>
        row.forEach((cell, cellOffset, column) => {
          const scope = headerRow && rowIndex === 0 ? "col" : headerColumn && column === 0 ? "row" : null;
          const from = pos + 2 + rowOffset + cellOffset;
          if (scope) headers.push(Decoration.node(from, from + cell.nodeSize, {}, { scope }));
        }),
      );
    return false;
  });
  return headers.length > 0 ? DecorationSet.create(doc, headers) : DecorationSet.empty;
}

const headerKey = new PluginKey<DecorationSet>("simpleTableHeaders");
const headerCells = () =>
  new Plugin<DecorationSet>({
    key: headerKey,
    state: {
      init: (_config, { doc }) => headerDecorations(doc),
      apply: (transaction, shown) => (transaction.docChanged ? headerDecorations(transaction.doc) : shown),
    },
    props: { decorations: (state) => headerKey.getState(state) },
    view: (view) => {
      let wasEditable = view.editable;
      return {
        update: ({ editable, dom }) => {
          if (editable === wasEditable) return;
          // A page becomes read-only after its blocks are drawn, which draws none of them again.
          wasEditable = editable;
          dom.querySelectorAll<HTMLElement>(".block-editor-table").forEach((frame) => scrollByKey(frame, editable));
        },
      };
    },
  });

/** What a page can keep in one table. The API takes 200,000 bytes, and this leaves room to go on writing. */
const maxTableBytes = 150_000;

/** The cells of a slice or a table, and about how many bytes their words take when they are saved. */
function sizeOf(content: Fragment) {
  const encoder = new TextEncoder();
  let bytes = 0;
  content.descendants((node) => {
    if (node.type.name !== "cellText") return true;
    const saved = inlineToContent(node.toJSON().content ?? []);
    bytes += encoder.encode(JSON.stringify(saved)).length + encoder.encode(JSON.stringify(saved.text)).length;
    return false;
  });
  return bytes;
}

/** Whether pasting or dropping this would make a table that is too large to save. */
export function isTooLarge(state: EditorState, slice: Slice): boolean {
  const cells = isInTable(state) ? cellsIn(slice) : null;
  if (cells) {
    const { table, top, left } = selectedRect(state);
    const rows = Math.max(table.childCount, top + cells.height);
    const columns = Math.max(table.child(0).childCount, left + cells.width);
    const bytes = sizeOf(table.content) + cells.rows.reduce((total, row) => total + sizeOf(row), 0);
    return rows * columns > maxPastedCells || bytes > maxTableBytes;
  }
  let isLarge = false;
  slice.content.descendants((node) => {
    if (isSimpleTable(node))
      isLarge ||= node.childCount * node.child(0).childCount > maxPastedCells || sizeOf(node.content) > maxTableBytes;
    return !node.isTextblock;
  });
  return isLarge;
}

/** Copied blocks as the words of one cell: each block starts on a new line. */
export function wordsForCell({ content }: Slice, schema: Schema): Fragment {
  const lines: Fragment[] = [];
  const visit = (nodes: Fragment) => {
    let loose = Fragment.empty;
    nodes.forEach((node) => {
      if (node.isInline) loose = loose.addToEnd(node);
      else if (node.type.spec.code) {
        for (const line of node.textContent.split("\n"))
          lines.push(line ? Fragment.from(schema.text(line)) : Fragment.empty);
      } else if (node.isTextblock) lines.push(node.content);
      else visit(node.content);
    });
    if (loose.size > 0) lines.push(loose);
  };
  visit(content);
  return lines.reduce(
    (all, line, index) => (index > 0 ? all.addToEnd(schema.nodes.hardBreak.create()) : all).append(line),
    Fragment.empty,
  );
}

/** Copied cells as text that a spreadsheet can read, or "" when something else was copied. */
function cellsAsText({ content }: Slice): string {
  const first = content.firstChild;
  if (content.childCount === 1 && first && isSimpleTable(first)) return cellsAsText(new Slice(first.content, 0, 0));
  if (first?.type.name !== "tableRow" || first.childCount === 0) return "";
  const lines: string[] = [];
  content.forEach((row) => {
    const cells: string[] = [];
    row.forEach((cell) => {
      const words = String(inlineToContent(cell.firstChild!.toJSON().content ?? []).text);
      cells.push(/[\t\n]/.test(words) ? `"${words.replace(/"/g, '""')}"` : words);
    });
    lines.push(cells.join("\t"));
  });
  return lines.join("\n");
}

/** Copied cells fill the cells from this one on (`tableEditing`). Anything else goes into the cell as words. */
const cellPaste = () =>
  new Plugin({
    key: new PluginKey("simpleTablePaste"),
    props: {
      // Words copied from inside one cell are only words.
      clipboardTextSerializer: (slice, { state: { selection } }) =>
        selection instanceof TextSelection ? "" : cellsAsText(slice),
      handlePaste: (view, _event, slice) => {
        const { state } = view;
        if (!isInTable(state) || slice.size === 0 || cellsIn(slice)) return false;
        const words = wordsForCell(slice, state.schema);
        const transaction = state.tr;
        if (state.selection instanceof CellSelection) {
          const { text } = cursorCell(state);
          clearCells(transaction, state.selection);
          const start = transaction.mapping.map(text);
          transaction.insert(start, words);
          transaction.setSelection(TextSelection.create(transaction.doc, start + words.size));
        } else transaction.replaceSelection(new Slice(words, 0, 0));
        view.dispatch(transaction.scrollIntoView().setMeta("paste", true).setMeta("uiEvent", "paste"));
        return true;
      },
      // Dropped blocks become words of the cell too. Left to itself, the editor would split the table for them.
      handleDrop: (view, event, slice, moved) => {
        const { state } = view;
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (!at || slice.size === 0 || state.doc.resolve(at.pos).parent.type.name !== "cellText") return false;
        const transaction = state.tr;
        if (moved) transaction.deleteSelection();
        const start = transaction.mapping.map(at.pos);
        if (transaction.doc.resolve(start).parent.type.name !== "cellText") return false;
        const words = wordsForCell(slice, state.schema);
        transaction.insert(start, words);
        transaction.setSelection(TextSelection.create(transaction.doc, start, start + words.size));
        view.focus();
        view.dispatch(transaction.setMeta("uiEvent", "drop"));
        event.preventDefault();
        return true;
      },
    },
  });

function clearCells(transaction: Transaction, selection: CellSelection) {
  selection.forEachCell((cell, pos) => {
    const from = transaction.mapping.map(pos + 2);
    transaction.delete(from, from + cell.firstChild!.content.size);
  });
}

/** The first cell of the selection: its place in the table, and where its words start in the page. */
function cursorCell(state: EditorState) {
  const { top, left, table, tableStart, map } = selectedRect(state);
  return { row: top, column: left, text: tableStart + map.positionAt(top, left, table) + 2 };
}

/** Makes a rectangular table. Rows that are short are filled with empty cells. */
export function createTable(
  schema: Schema,
  attrs: Record<string, unknown>,
  rows: readonly (readonly (Fragment | string)[])[],
): ProseMirrorNode {
  const { simpleTable, tableRow, tableCell, cellText } = schema.nodes;
  const width = Math.max(1, ...rows.map((row) => row.length));
  const lines = (text: string) =>
    text
      .split(/\r\n|\r|\n/)
      .flatMap((line, index) => [
        ...(index > 0 ? [schema.nodes.hardBreak.create()] : []),
        ...(line ? [schema.text(line)] : []),
      ]);
  return simpleTable.create(
    attrs,
    rows.map((row) =>
      tableRow.create(
        null,
        Array.from({ length: width }, (_, at) => {
          const words = row[at] ?? "";
          return tableCell.create(null, cellText.create(null, typeof words === "string" ? lines(words) : words));
        }),
      ),
    ),
  );
}

/** Puts an empty table after the current block, or in place of it when it is an empty line. */
export const addSimpleTable: BlockCommand = (state, dispatch) => {
  const current = currentBlock(state);
  if (!current) return false;
  const { node, pos } = current;
  const end = pos + node.nodeSize;
  const isEmpty = node.type.name === "paragraph" && node.content.size === 0;
  if (dispatch) {
    const at = isEmpty ? pos : end;
    const id = newBlockID();
    const attrs = { id, headerRow: true, ...(isEmpty ? placesOf(node) : {}) };
    const blank = Array.from({ length: 3 }, () => ["", "", ""]);
    const transaction = state.tr.replaceWith(at, end, createTable(state.schema, attrs, blank));
    if (isEmpty) moveArrows(transaction, node.attrs.id, id);
    // Into the first cell: past the table, its row, the cell and the cell's words.
    dispatch(transaction.setSelection(TextSelection.create(transaction.doc, at + 4)).scrollIntoView());
  }
  return true;
};

type Grid = ProseMirrorNode[][];

/** Changes the rows and columns as one step, with the cursor in the cell that `change` answers. */
const changeTable =
  (change: (grid: Grid, chosen: Rect, empty: () => ProseMirrorNode) => [row: number, column: number] | null) =>
  (state: EditorState, dispatch?: (transaction: Transaction) => void): boolean => {
    if (!isInTable(state)) return false;
    const { table, tableStart, top, left, right, bottom } = selectedRect(state);
    const { tableRow, tableCell } = state.schema.nodes;
    const grid = Array.from({ length: table.childCount }, (_, row) =>
      Array.from({ length: table.child(row).childCount }, (_, column) => table.child(row).child(column)),
    );
    const before = grid[top][left];
    const cursor = change(grid, { top, left, right, bottom }, () => tableCell.createAndFill()!);
    if (!cursor) return false;
    if (dispatch) {
      const [row, column] = cursor;
      const next = table.copy(Fragment.from(grid.map((cells) => tableRow.create(null, cells))));
      const from = tableStart - 1;
      const transaction = state.tr.replaceWith(from, from + table.nodeSize, next);
      const cell = grid[row][column];
      const { selection } = state;
      // The cursor keeps its place in a cell that only moved.
      const inCell =
        cell === before && selection instanceof TextSelection
          ? selection.$head.parentOffset
          : cell.firstChild!.content.size;
      transaction.setSelection(TextSelection.create(transaction.doc, wordsOf(next, from, row, column) + inCell));
      dispatch(transaction.scrollIntoView());
    }
    return true;
  };

/** Where the words of a cell start. */
function wordsOf(table: ProseMirrorNode, pos: number, row: number, column: number) {
  let at = pos + 1;
  for (let index = 0; index < row; index += 1) at += table.child(index).nodeSize;
  at += 1;
  for (let index = 0; index < column; index += 1) at += table.child(row).child(index).nodeSize;
  return at + 2;
}

export const addRow = (side: "above" | "below") =>
  changeTable((grid, { top, left, bottom }, empty) => {
    const at = side === "above" ? top : bottom;
    grid.splice(at, 0, grid[0].map(empty));
    return [at, left];
  });

export const addTableColumn = (side: "left" | "right") =>
  changeTable((grid, { top, left, right }, empty) => {
    const at = side === "left" ? left : right;
    for (const row of grid) row.splice(at, 0, empty());
    return [top, at];
  });

/** Removes the chosen rows. The last row stays: deleting the block removes the table. */
export const removeRows = changeTable((grid, { top, bottom, left }) => {
  if (bottom - top === grid.length) return null;
  grid.splice(top, bottom - top);
  return [Math.min(top, grid.length - 1), left];
});

export const removeTableColumns = changeTable((grid, { top, left, right }) => {
  if (right - left === grid[0].length) return null;
  for (const row of grid) row.splice(left, right - left);
  return [top, Math.min(left, grid[0].length - 1)];
});

export const moveRows = (direction: -1 | 1) =>
  changeTable((grid, { top, bottom, left }) => {
    if (direction < 0 ? top === 0 : bottom === grid.length) return null;
    grid.splice(top + direction, 0, ...grid.splice(top, bottom - top));
    return [top + direction, left];
  });

export const moveTableColumns = (direction: -1 | 1) =>
  changeTable((grid, { top, left, right }) => {
    if (direction < 0 ? left === 0 : right === grid[0].length) return null;
    for (const row of grid) row.splice(left + direction, 0, ...row.splice(left, right - left));
    return [top, left + direction];
  });

/** The table around the cursor, or null. */
export function currentTable(state: EditorState): ProseMirrorNode | null {
  return isInTable(state) ? selectedRect(state).table : null;
}

export const toggleHeader =
  (name: "headerRow" | "headerColumn"): BlockCommand =>
  (state, dispatch) => {
    if (!isInTable(state)) return false;
    const { table, tableStart } = selectedRect(state);
    dispatch?.(state.tr.setNodeAttribute(tableStart - 1, name, !table.attrs[name]));
    return true;
  };

/** Tab and Shift+Tab. After the last cell comes a new row; before the first there is nowhere to go. */
export const goToCell =
  (direction: 1 | -1): BlockCommand =>
  (state, dispatch) => {
    if (!isInTable(state)) return false;
    const { table, tableStart, top, left } = selectedRect(state);
    const width = table.child(0).childCount;
    const next = top * width + left + direction;
    if (next < 0) return true;
    if (next >= width * table.childCount)
      return changeTable((grid, _chosen, empty) => {
        grid.push(grid[0].map(empty));
        return [grid.length - 1, 0];
      })(state, dispatch);
    const row = Math.floor(next / width);
    const column = next % width;
    const end = wordsOf(table, tableStart - 1, row, column) + table.child(row).child(column).firstChild!.content.size;
    dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, end)).scrollIntoView());
    return true;
  };

/** Goes on in a new line of text under the table. */
export const leaveTable: BlockCommand = (state, dispatch) => {
  if (!isInTable(state)) return false;
  const { pos, node } = currentBlock(state)!;
  if (dispatch) {
    const at = pos + node.nodeSize;
    const transaction = state.tr.insert(at, state.schema.nodes.paragraph.create());
    dispatch(transaction.setSelection(TextSelection.create(transaction.doc, at + 1)).scrollIntoView());
  }
  return true;
};

/** Whether the cursor is in the last row, with nothing under the table to go to. */
function isAtEnd(state: EditorState) {
  if (!isInTable(state) || !state.selection.empty) return false;
  const { table, bottom } = selectedRect(state);
  const { parent, index } = currentBlock(state)!;
  const next = parent.maybeChild(index + 1);
  return bottom === table.childCount && (!next || isArrow(next));
}

const breakLine: BlockCommand = (state, dispatch) => {
  if (!isInTable(state)) return false;
  // Enter on several chosen cells must not empty them.
  if (state.selection instanceof TextSelection)
    dispatch?.(state.tr.replaceSelectionWith(state.schema.nodes.hardBreak.create()).scrollIntoView());
  return true;
};

/** A cell keeps its words to itself: at its edge, Backspace and Delete do nothing. */
const stopAtEdge =
  (edge: "start" | "end"): BlockCommand =>
  ({ selection }) => {
    const { $from, empty } = selection;
    if (!empty || !(selection instanceof TextSelection) || $from.parent.type.name !== "cellText") return false;
    return $from.parentOffset === (edge === "start" ? 0 : $from.parent.content.size);
  };

export const TableKeys = Extension.create<{ isCanvas: boolean }>({
  name: "tableKeys",
  // Before `BlockKeys`, whose Tab nests a block.
  priority: 300,
  addOptions: () => ({ isCanvas: false }),
  addStorage: () => ({ isLeaving: false }),
  onTransaction({ transaction }) {
    if (transaction.docChanged || transaction.selectionSet) this.storage.isLeaving = false;
  },
  addKeyboardShortcuts() {
    const run = (command: BlockCommand) => () => command(this.editor.state, this.editor.view.dispatch);
    // After Escape, Tab goes on to the next control, so the keyboard is never trapped in the table.
    const unlessLeaving = (command: BlockCommand) => () => {
      const { isLeaving } = this.storage;
      this.storage.isLeaving = false;
      return !isLeaving && run(command)();
    };
    return {
      Enter: run(breakLine),
      "Shift-Enter": run(breakLine),
      "Mod-Enter": run(leaveTable),
      Backspace: run(stopAtEdge("start")),
      Delete: run(stopAtEdge("end")),
      Tab: unlessLeaving(goToCell(1)),
      "Shift-Tab": unlessLeaving(goToCell(-1)),
      ...(this.options.isCanvas
        ? {}
        : {
            ArrowDown: () => isAtEnd(this.editor.state) && this.editor.view.endOfTextblock("down") && run(leaveTable)(),
          }),
      Escape: () => {
        this.storage.isLeaving = true;
        return false;
      },
    };
  },
});
