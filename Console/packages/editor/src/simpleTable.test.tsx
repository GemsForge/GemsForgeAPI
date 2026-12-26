import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryAdapter } from "./adapter";
import { BlockEditor } from "./BlockEditor";
import { canvasItems, itemName } from "./canvas";
import { backspaceAtStart, BlockKeys, deleteBlock, moveBlock, turnInto, type BlockCommand } from "./commands";
import { blocksToDoc, docToBlocks } from "./convert";
import type { EditorBlock } from "./model";
import { maxPastedCells, readCells } from "./pastedTables";
import { editorExtensions } from "./schema";
import { cleanPastedHTML } from "./session";
import {
  addRow,
  addSimpleTable,
  addTableColumn,
  goToCell,
  leaveTable,
  moveRows,
  moveTableColumns,
  removeRows,
  removeTableColumns,
  TableKeys,
  toggleHeader,
} from "./simpleTable";

configure({ asyncUtilTimeout: 4_000 });

type Cell = string | Record<string, unknown>;
const table = (rows: Cell[][], props: Record<string, unknown> = {}, id = "table"): EditorBlock => {
  const cells = rows.map((row) => row.map((cell) => (typeof cell === "string" ? { text: cell } : cell)));
  return {
    id,
    parentID: null,
    kind: "SimpleTable",
    content: { text: cells.map((row) => row.map(({ text }) => text).join("\t")).join("\n"), rows: cells },
    props: { headerRow: false, headerColumn: false, ...props },
  };
};
const line = (text: string, id = `line-${text}`): EditorBlock => ({
  id,
  parentID: null,
  kind: "Text",
  content: { text },
  props: {},
});
const seeds = [
  ["Seed", "Days"],
  ["Bean", "60"],
  ["Pea", "70"],
];

let editor: Editor;
function open(blocks: EditorBlock[]) {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: [
      ...editorExtensions({ readFile: () => Promise.reject(new Error("unused")) }),
      TableKeys,
      BlockKeys.configure({ isCanvas: false }),
    ],
    content: blocksToDoc(blocks),
  });
}
/** Where a cell with these words is in the page. */
function cellPos(words: string) {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "tableCell" && node.textContent === words && found < 0) found = pos;
  });
  return found;
}
const putCursor = (words: string, offset = 0) => editor.commands.setTextSelection(cellPos(words) + 2 + offset);
const chooseCells = (from: string, to: string) =>
  editor.view.dispatch(
    editor.state.tr.setSelection(CellSelection.create(editor.state.doc, cellPos(from), cellPos(to))),
  );
const run = (command: BlockCommand) => command(editor.state, editor.view.dispatch);
const saved = () => docToBlocks(editor.getJSON());
const rowsOf = (block: EditorBlock) =>
  (block.content.rows as { text: string }[][]).map((row) => row.map(({ text }) => text));
const rows = () => rowsOf(saved().find(({ kind }) => kind === "SimpleTable")!);
const cursorCell = () => editor.state.selection.$from.parent.textContent;
const press = (key: string, init = {}) => fireEvent.keyDown(editor.view.dom, { key, ...init });

beforeEach(() => {
  document.elementFromPoint = () => null;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
afterEach(() => {
  cleanup();
  editor?.destroy();
  vi.restoreAllMocks();
});

describe("saving a simple table", () => {
  it("comes back as it was saved, with its formatting, header choices and other settings", () => {
    const rich = [
      { type: "text", text: "60", marks: [{ type: "bold" }] },
      { type: "text", text: " " },
      { type: "mention", pageId: "p1", label: "Garden" },
    ];
    const block = table(
      [
        ["Seed", "Days"],
        ["Bean", { text: "60 Garden", rich }],
      ],
      {
        headerRow: true,
        grid: { width: 6 },
        canvas: { x: 1, y: 2 },
        later: "kept",
      },
    );
    block.content.note = "kept too";
    const previous = new Map([[block.id, block]]);
    open([block]);
    expect(docToBlocks(editor.getJSON(), previous)).toEqual([block]);
  });

  it("keeps a table it can't read whole, and doesn't open it", () => {
    for (const cell of [
      { text: "a", color: "mint" },
      { text: "a", rich: [{ type: "text", text: "a", marks: [{ type: "sparkle" }] }] },
      "just words" as unknown as Record<string, unknown>,
    ]) {
      const block = { ...table([["x"]]), content: { text: "a", rows: [[cell]] } };
      expect(blocksToDoc([block]).content![0].type).toBe("unknownBlock");
      expect(docToBlocks(blocksToDoc([block]))).toEqual([block]);
    }
  });

  it("fills short rows, and reads a table that has only plain words", () => {
    open([table([["a", "b"], ["c"]])]);
    expect(rows()).toEqual([
      ["a", "b"],
      ["c", ""],
    ]);
    open([{ ...table([]), content: { text: "a\tb\nc\td" } }]);
    expect(rows()).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
    open([{ ...table([]), content: {} }]);
    expect(rows()).toEqual([[""]]);
  });

  it("puts one tab between cells in the plain words, whatever is in them", () => {
    open([table([["a\nb", "c"]])]);
    expect(saved()[0].content.text).toBe("a b\tc");
    expect(rows()).toEqual([["a\nb", "c"]]);
  });
});

describe("rows and columns", () => {
  const cases: [string, BlockCommand, string[][], string][] = [
    [
      "adds a row above",
      addRow("above"),
      [
        ["Seed", "Days"],
        ["", ""],
        ["Bean", "60"],
        ["Pea", "70"],
      ],
      "",
    ],
    [
      "adds a row below",
      addRow("below"),
      [
        ["Seed", "Days"],
        ["Bean", "60"],
        ["", ""],
        ["Pea", "70"],
      ],
      "",
    ],
    [
      "moves a row up",
      moveRows(-1),
      [
        ["Bean", "60"],
        ["Seed", "Days"],
        ["Pea", "70"],
      ],
      "Bean",
    ],
    [
      "moves a row down",
      moveRows(1),
      [
        ["Seed", "Days"],
        ["Pea", "70"],
        ["Bean", "60"],
      ],
      "Bean",
    ],
    [
      "removes a row",
      removeRows,
      [
        ["Seed", "Days"],
        ["Pea", "70"],
      ],
      "Pea",
    ],
    [
      "adds a column on the left",
      addTableColumn("left"),
      [
        ["", "Seed", "Days"],
        ["", "Bean", "60"],
        ["", "Pea", "70"],
      ],
      "",
    ],
    [
      "adds a column on the right",
      addTableColumn("right"),
      [
        ["Seed", "", "Days"],
        ["Bean", "", "60"],
        ["Pea", "", "70"],
      ],
      "",
    ],
    [
      "moves a column right",
      moveTableColumns(1),
      [
        ["Days", "Seed"],
        ["60", "Bean"],
        ["70", "Pea"],
      ],
      "Bean",
    ],
    ["removes a column", removeTableColumns, [["Days"], ["60"], ["70"]], "60"],
  ];
  it.each(cases)("%s, in one undo step", (_name, command, after, cell) => {
    open([table(seeds)]);
    putCursor("Bean", 2);
    expect(run(command)).toBe(true);
    expect(rows()).toEqual(after);
    expect(cursorCell()).toBe(cell);
    expect(saved()[0].id).toBe("table");
    editor.commands.undo();
    expect(rows()).toEqual(seeds);
  });

  it("keeps the cursor's place in a row that moves", () => {
    open([table(seeds)]);
    putCursor("Bean", 2);
    run(moveRows(1));
    expect(editor.state.selection.$from.parentOffset).toBe(2);
  });

  it("works on all the rows that are chosen", () => {
    open([table(seeds)]);
    chooseCells("Bean", "70");
    run(moveRows(-1));
    expect(rows()).toEqual([
      ["Bean", "60"],
      ["Pea", "70"],
      ["Seed", "Days"],
    ]);
    chooseCells("Bean", "70");
    run(removeRows);
    expect(rows()).toEqual([["Seed", "Days"]]);
  });

  it("never removes the last row or column, or moves past an edge", () => {
    open([table([["only"]])]);
    putCursor("only");
    for (const command of [
      removeRows,
      removeTableColumns,
      moveRows(1),
      moveRows(-1),
      moveTableColumns(1),
      moveTableColumns(-1),
    ])
      expect(run(command)).toBe(false);
    run(deleteBlock);
    expect(saved().map(({ kind }) => kind)).toEqual(["Text"]);
  });

  it("offers nothing outside a table", () => {
    open([line("words"), table(seeds)]);
    editor.commands.setTextSelection(2);
    for (const command of [addRow("below"), removeRows, toggleHeader("headerRow"), goToCell(1), leaveTable])
      expect(run(command)).toBe(false);
  });
});

describe("headers", () => {
  const heads = () =>
    Array.from(editor.view.dom.querySelectorAll("th"), (cell) => [cell.textContent, cell.getAttribute("scope")]);

  it("reads the first row and the first column as headers when they are on", () => {
    open([table(seeds)]);
    putCursor("60");
    expect(heads()).toEqual([]);
    run(toggleHeader("headerRow"));
    expect(heads()).toEqual([
      ["Seed", "col"],
      ["Days", "col"],
    ]);
    run(toggleHeader("headerColumn"));
    expect(heads()).toEqual([
      ["Seed", "col"],
      ["Days", "col"],
      ["Bean", "row"],
      ["Pea", "row"],
    ]);
    expect(saved()[0].props).toEqual({ headerRow: true, headerColumn: true });
    editor.commands.undo();
    editor.commands.undo();
    expect(heads()).toEqual([]);
  });

  it("follows the place and not the row, when rows move", () => {
    open([table(seeds, { headerRow: true })]);
    putCursor("Bean");
    run(moveRows(-1));
    expect(heads().map(([words]) => words)).toEqual(["Bean", "60"]);
  });
});

describe("keys in a table", () => {
  it("goes from cell to cell with Tab, and adds a row after the last one", () => {
    open([
      table([
        ["a", "b"],
        ["c", "d"],
      ]),
    ]);
    putCursor("b");
    press("Tab");
    expect(cursorCell()).toBe("c");
    press("Tab", { shiftKey: true });
    press("Tab", { shiftKey: true });
    expect(cursorCell()).toBe("a");
    expect(press("Tab", { shiftKey: true })).toBe(false);
    expect(cursorCell()).toBe("a");
    putCursor("d");
    press("Tab");
    expect(rows()).toEqual([
      ["a", "b"],
      ["c", "d"],
      ["", ""],
    ]);
    expect(editor.state.selection.$from.index(1)).toBe(2);
  });

  it("lets Tab leave after Escape", () => {
    open([table(seeds)]);
    putCursor("Bean");
    press("Escape");
    expect(press("Tab")).toBe(true);
    expect(cursorCell()).toBe("Bean");
    expect(press("Tab")).toBe(false);
  });

  it("starts a line in the cell with Enter", () => {
    open([table([["ab"]])]);
    putCursor("ab", 1);
    press("Enter");
    expect(rows()).toEqual([["a\nb"]]);
  });

  it("goes on under the table with Cmd or Ctrl and Enter", () => {
    open([table(seeds)]);
    putCursor("Bean");
    run(leaveTable);
    expect(saved().map(({ kind }) => kind)).toEqual(["SimpleTable", "Text"]);
    expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
  });

  it("goes on under the table with Arrow down, only from the last row and when nothing is there", () => {
    open([table(seeds)]);
    editor.view.endOfTextblock = () => true;
    putCursor("Bean");
    press("ArrowDown");
    expect(cursorCell()).toBe("Pea");
    press("ArrowDown");
    expect(saved()).toHaveLength(2);
    putCursor("Pea");
    press("ArrowDown");
    expect(saved()).toHaveLength(2);
  });

  it("keeps the words of a cell to itself with Backspace and Delete", () => {
    open([table(seeds)]);
    putCursor("Bean");
    press("Backspace");
    putCursor("Bean", 4);
    press("Delete");
    expect(rows()).toEqual(seeds);
  });

  it("empties the chosen cells with Backspace", () => {
    open([table(seeds)]);
    chooseCells("Bean", "70");
    press("Backspace");
    expect(rows()).toEqual([
      ["Seed", "Days"],
      ["", ""],
      ["", ""],
    ]);
  });

  it("selects the table when Backspace meets it from below", () => {
    open([table(seeds), line("")]);
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    run(backspaceAtStart);
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
    expect(saved().map(({ kind }) => kind)).toEqual(["SimpleTable"]);
  });
});

describe("the table as a block", () => {
  it("takes the place of an empty line, or goes under one with words", () => {
    open([line("")]);
    run(addSimpleTable);
    expect(saved()).toHaveLength(1);
    expect(rows()).toEqual([
      ["", "", ""],
      ["", "", ""],
      ["", "", ""],
    ]);
    expect(saved()[0].props.headerRow).toBe(true);
    expect(editor.state.selection.$from.parent.type.name).toBe("cellText");
    open([line("words")]);
    run(addSimpleTable);
    expect(saved().map(({ kind }) => kind)).toEqual(["Text", "SimpleTable"]);
  });

  it("moves with its cells, and isn't turned into something else", () => {
    open([line("words"), table(seeds)]);
    putCursor("Bean");
    run(moveBlock(-1));
    expect(saved().map(({ kind }) => kind)).toEqual(["SimpleTable", "Text"]);
    expect(rows()).toEqual(seeds);
    expect(cursorCell()).toBe("Bean");
    expect(run(turnInto({ kind: "Text" }))).toBe(false);
  });

  it("has a name on a canvas", () => {
    open([table(seeds)]);
    expect(itemName(canvasItems(editor.state.doc)[0].node)).toBe("Seed Days Bean 60 Pea 70");
    open([table([["", ""]])]);
    expect(itemName(canvasItems(editor.state.doc)[0].node)).toBe("Simple table");
  });
});

describe("reading copied cells", () => {
  it("reads tabs as columns and quotes around a line break as one cell", () => {
    expect(readCells("Seed\tDays\r\nBean\t60\r\n")).toEqual([
      ["Seed", "Days"],
      ["Bean", "60"],
    ]);
    expect(readCells('a\t"one\ntwo ""quoted"""\nb\t"typed"')).toEqual([
      ["a", 'one\ntwo "quoted"'],
      ["b", '"typed"'],
    ]);
  });

  it("leaves other text alone", () => {
    for (const text of ["words", "\tif dry\n\t\twater()", "a\tb\nc", "one\ntwo"]) expect(readCells(text)).toBeNull();
  });

  const tidy = (html: string) => cleanPastedHTML(html);
  it("splits merged cells and keeps the words in the first", () => {
    expect(
      tidy(
        '<table><thead><tr><td colspan="2">Seeds</td></tr></thead><tr><td rowspan="2">Bean</td><td>60</td></tr><tr><td>70</td></tr></table>',
      ),
    ).toBe(
      "<table><tbody><tr><th>Seeds</th><th></th></tr><tr><td>Bean</td><td>60</td></tr><tr><td></td><td>70</td></tr></tbody></table>",
    );
  });

  it("turns the blocks in a cell into lines", () => {
    expect(tidy("<table><tr><td><p>one</p><p><b>two</b></p><ul><li>three</li></ul></td><td>x</td></tr></table>")).toBe(
      "<table><tbody><tr><td>one<br><b>two</b><br>three</td><td>x</td></tr></tbody></table>",
    );
  });

  it("ignores the empty columns that only a merged title reaches", () => {
    expect(tidy('<table><tr><td colspan="16384">Seeds</td></tr><tr><td>Bean</td><td>60</td></tr></table>')).toBe(
      "<table><tbody><tr><td>Seeds</td><td></td></tr><tr><td>Bean</td><td>60</td></tr></tbody></table>",
    );
  });

  it("keeps the blocks in a table of one cell, the lines of code in a cell and the caption of a layout", () => {
    expect(tidy("<table><tr><td><h1>Title</h1><p>One</p><pre>a\n  b</pre></td></tr></table>")).toBe(
      "<div><h1>Title</h1><p>One</p><pre>a\n  b</pre></div>",
    );
    expect(tidy("<table><tr><td><pre>a\nb\n</pre></td><td>x</td></tr></table>")).toBe(
      "<table><tbody><tr><td>a<br>b</td><td>x</td></tr></tbody></table>",
    );
    expect(
      tidy("<table><caption>Cap</caption><tr><td><table><tr><td>a</td><td>b</td></tr></table></td></tr></table>"),
    ).toMatch(/^<p>Cap<\/p><div><table>/);
  });

  it("takes a layout apart, keeps a caption and leaves one cell as words", () => {
    expect(tidy("<table><tr><td>Hello<table><tr><td>a</td><td>b</td></tr></table></td></tr></table>")).toBe(
      "<div>Hello<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table></div>",
    );
    expect(tidy("<table><caption>Seeds</caption><tr><td>a</td><td>b</td></tr></table>")).toMatch(
      /^<p>Seeds<\/p><table>/,
    );
    expect(tidy("<table><tr><td>42</td></tr></table>")).toBe("<span>42</span>");
  });
});

describe("in the page", () => {
  async function show(blocks: EditorBlock[], props: Partial<Parameters<typeof BlockEditor>[0]> = {}) {
    const adapter = createMemoryAdapter(blocks);
    render(<BlockEditor adapter={adapter} label="Page content" {...props} />);
    const page = await screen.findByLabelText("Page content");
    editor = (page as HTMLElement & { editor: Editor }).editor;
    return { adapter, page };
  }
  const paste = (page: HTMLElement, data: Record<string, string>) =>
    act(() => {
      fireEvent.paste(page, {
        clipboardData: { getData: (type: string) => data[type] ?? "", files: [], types: Object.keys(data) },
      });
    });

  it("adds a table from the slash menu and saves what is typed in it", async () => {
    const { adapter } = await show([line("")]);
    act(() => void editor.chain().focus().insertContent("/simple").run());
    fireEvent.click(await screen.findByRole("option", { name: "Simple table" }));
    act(() => void editor.commands.insertContent("Seed"));
    expect(screen.getAllByRole("columnheader")).toHaveLength(3);
    await waitFor(() => expect(adapter.blocks()[0].content.text).toMatch(/^Seed\t\t\n/), { timeout: 4_000 });
  });

  it("changes rows, columns and headers from a menu that only shows in a table", async () => {
    await show([line("words"), table(seeds)]);
    act(() => void editor.commands.setTextSelection(2));
    expect(screen.queryByRole("button", { name: "Rows and columns" })).toBeNull();
    act(() => void putCursor("Bean"));
    const choose = (role: string, name: string) => {
      fireEvent.click(screen.getByRole("button", { name: "Rows and columns" }));
      fireEvent.click(within(screen.getByRole("menu")).getByRole(role, { name }));
    };
    choose("menuitem", "Add a row below");
    expect(screen.getAllByRole("row")).toHaveLength(4);
    choose("menuitemcheckbox", "Header column");
    expect(screen.getAllByRole("rowheader")).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "Rows and columns" }));
    expect(screen.getByRole("menuitemcheckbox", { name: "Header column" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("menuitemcheckbox", { name: "Header row" }).getAttribute("aria-checked")).toBe("false");
  });

  const pasted = () => docToBlocks(editor.getJSON()).filter(({ kind }) => kind === "SimpleTable");

  it("makes a table of cells pasted from a spreadsheet, as HTML or as text", async () => {
    const { page } = await show([line("")]);
    paste(page, {
      "text/html":
        "<html><body><table><tr><td>Seed</td><td>Days</td></tr><tr><td><b>Bean</b></td><td>60</td></tr></table></body></html>",
      "text/plain": "Seed\tDays\nBean\t60",
    });
    expect(rowsOf(pasted()[0])).toEqual([
      ["Seed", "Days"],
      ["Bean", "60"],
    ]);
    expect((pasted()[0].content.rows as unknown[][])[1][0]).toEqual({
      text: "Bean",
      rich: [{ type: "text", text: "Bean", marks: [{ type: "bold" }] }],
    });
    cleanup();
    const next = await show([line("")]);
    paste(next.page, { "text/plain": "Seed\tDays\nBean\t60" });
    expect(rowsOf(pasted()[0])).toEqual([
      ["Seed", "Days"],
      ["Bean", "60"],
    ]);
  });

  it("fills the cells from the cursor on, and grows the table when it needs to", async () => {
    const { page } = await show([table(seeds)]);
    act(() => void putCursor("70"));
    paste(page, { "text/plain": "80\tyes\n90\tno" });
    expect(rowsOf(pasted()[0])).toEqual([
      ["Seed", "Days", ""],
      ["Bean", "60", ""],
      ["Pea", "80", "yes"],
      ["", "90", "no"],
    ]);
  });

  it("puts pasted paragraphs into one cell as lines", async () => {
    const { page } = await show([table(seeds)]);
    act(() => void putCursor("Bean", 4));
    paste(page, { "text/html": "<p>one</p><ul><li>two</li></ul><pre>three\nfour</pre>", "text/plain": "one two" });
    expect(rowsOf(pasted()[0])[1]).toEqual(["Beanone\ntwo\nthree\nfour", "60"]);
    act(() => chooseCells("Pea", "70"));
    paste(page, { "text/plain": "x\n\ny" });
    expect(docToBlocks(editor.getJSON())).toHaveLength(1);
    expect(rowsOf(pasted()[0])[2]).toEqual(["x\ny", ""]);
  });

  it("copies chosen cells and whole tables inside the editor", async () => {
    const { page } = await show([table(seeds, { headerRow: true }), line("")]);
    const copy = () => {
      const data: Record<string, string> = {};
      const clipboardData = {
        clearData: () => undefined,
        setData: (type: string, value: string) => void (data[type] = value),
      };
      act(() => void fireEvent.copy(page, { clipboardData }));
      return data;
    };
    const pasteBelow = (data: Record<string, string>) => {
      act(() => void editor.commands.setTextSelection(editor.state.doc.content.size - 1));
      paste(page, data);
    };
    act(() => chooseCells("Bean", "70"));
    const cells = copy();
    expect(cells["text/html"]).toContain("<table");
    expect(cells["text/plain"]).toBe("Bean\t60\nPea\t70");
    pasteBelow(cells);
    expect(rowsOf(pasted()[1])).toEqual(seeds.slice(1));
    act(() => {
      editor.commands.undo();
      editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 0)));
    });
    pasteBelow(copy());
    expect(rowsOf(pasted()[1])).toEqual(seeds);
    expect(pasted()[1].props.headerRow).toBe(true);
    expect(pasted()[1].id).not.toBe(pasted()[0].id);
  });

  it("leaves cells pasted into code as text, and refuses more than a page can keep", async () => {
    const { page } = await show([{ ...line("x", "code"), kind: "Code" }, line("")]);
    act(() => void editor.commands.setTextSelection(TextSelection.atStart(editor.state.doc).from));
    paste(page, { "text/plain": "a\tb\nc\td" });
    expect(docToBlocks(editor.getJSON())[0].content.text).toBe("a\tb\nc\tdx");
    act(() => void editor.commands.setTextSelection(editor.state.doc.content.size - 1));
    paste(page, { "text/plain": Array.from({ length: maxPastedCells / 2 + 1 }, () => "a\tb").join("\n") });
    expect(pasted()).toHaveLength(0);
    expect(screen.getByRole("alert").textContent).toContain("up to 2,000 cells");
  });

  const alert = () => screen.queryByRole("alert")?.textContent ?? "";
  it("refuses cells with more words than a page can save, and a table that would grow too large", async () => {
    const { page } = await show([line("")]);
    paste(page, {
      "text/plain": Array.from({ length: 100 }, () => Array(10).fill("w".repeat(100)).join("\t")).join("\n"),
    });
    expect(pasted()).toHaveLength(0);
    expect(alert()).toContain("too large");
    cleanup();
    const wide = await show([table([Array.from({ length: 30 }, (_, at) => `c${at}`)])]);
    act(() => void putCursor("c0"));
    paste(wide.page, { "text/plain": Array.from({ length: 100 }, () => "a\tb").join("\n") });
    expect(rowsOf(pasted()[0])).toHaveLength(1);
    expect(alert()).toContain("too large");
  });

  it("puts dropped paragraphs into the cell, and takes moved words away from where they were", async () => {
    const { page } = await show([line("one"), line("two"), table(seeds)]);
    const drop = (moves: boolean) => {
      const { view, state } = editor;
      const slice = state.doc.slice(1, 9);
      act(() => {
        view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, 1, 9)));
        view.dragging = moves ? { slice, move: true } : null;
        view.posAtCoords = () => ({ pos: cellPos("60") + 4, inside: 0 });
        fireEvent.drop(page, {
          dataTransfer: {
            getData: (type: string) => (type === "text/html" ? "<p>one</p><p>two</p>" : ""),
            files: [],
            types: [],
          },
        });
      });
    };
    drop(false);
    expect(docToBlocks(editor.getJSON()).map(({ kind }) => kind)).toEqual(["Text", "Text", "SimpleTable"]);
    expect(rowsOf(pasted()[0])[1]).toEqual(["Bean", "60one\ntwo"]);
    act(() => void editor.commands.undo());
    drop(true);
    expect(rowsOf(pasted()[0])[1]).toEqual(["Bean", "60one\ntwo"]);
    expect(docToBlocks(editor.getJSON())[0].content.text).toBe("");
  });

  it("can be scrolled by keyboard where nothing can be typed", async () => {
    await show([table(seeds, { headerRow: true })], { isReadOnly: true });
    const frame = await screen.findByRole("group", { name: "Table" });
    await waitFor(() => expect(frame.tabIndex).toBe(0));
    expect(screen.queryByRole("button", { name: "Rows and columns" })).toBeNull();
    expect(within(frame).getAllByRole("columnheader")).toHaveLength(2);
  });
});
