import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryAdapter } from "./adapter";
import { AppBlockHost, type AppBlocks } from "./appBlocks";
import { BlockEditor } from "./BlockEditor";
import { BlockKeys, deleteBlock, findBlock, moveBlock, moveBlockTo, turnInto, type BlockCommand } from "./commands";
import { blocksToDoc, docToBlocks, keepLockedBlocks } from "./convert";
import { draggedSize, withGridSize } from "./gridSize";
import {
  addColumn,
  addColumns,
  columnWidths,
  gridSizeOf,
  removeColumn,
  resizeColumn,
  resizeOnGrid,
  selectColumns,
} from "./layout";
import type { EditorBlock } from "./model";
import { editorExtensions } from "./schema";
import { applyStep, saveSteps } from "./sync";

configure({ asyncUtilTimeout: 4_000 });

const text = (id: string, parentID: string | null = null, props = {}): EditorBlock => ({
  id,
  parentID,
  kind: "Text",
  content: { text: id },
  props,
});
const columns = (id: string, parentID: string | null = null, props = {}): EditorBlock => ({
  id,
  parentID,
  kind: "Columns",
  content: {},
  props,
});
/** Two columns: a and b in the first, c in the second, with a line above and one below. */
const page = [
  text("above"),
  columns("row"),
  columns("one", "row", { width: 8 }),
  text("a", "one"),
  text("b", "one"),
  columns("two", "row", { width: 4 }),
  text("c", "two"),
  text("below"),
];

const cards: AppBlocks = {
  matches: (block) => block.kind === "Metric",
  choices: [],
  size: (block) => (block.props.size as "S" | undefined) ?? "M",
  text: () => "Card",
  render: (block, change) => (
    <button type="button" onClick={() => change({ props: { size: "S" } })}>
      {`Card ${String(block.props.size)}`}
    </button>
  ),
};
const card = (id: string, props = {}): EditorBlock => ({
  id,
  parentID: null,
  kind: "Metric",
  content: {},
  props,
});

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  editor = undefined;
  cleanup();
});
beforeEach(() => {
  // jsdom has no layout.
  document.elementFromPoint = () => null;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});

const byID = (blocks: readonly EditorBlock[]) => new Map(blocks.map((block) => [block.id, block]));
function open(blocks: EditorBlock[]) {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: [
      ...editorExtensions({ readFile: () => new Promise(() => undefined) }, { app: cards, host: new AppBlockHost() }),
      BlockKeys,
    ],
    content: blocksToDoc(blocks, cards.matches),
  });
  return editor;
}
const saved = (previous: readonly EditorBlock[] = []) => docToBlocks(editor!.getJSON(), byID(previous));
/** The page on one line: columns in brackets, split by a bar. */
function shape() {
  const blocks = saved();
  const inside = (parentID: string | null): string =>
    blocks
      .filter((block) => block.parentID === parentID)
      .map((block) => {
        if (block.kind !== "Columns") return String(block.content.text || "_");
        const parts = blocks.filter((item) => item.parentID === block.id);
        return `[${parts.map((part) => inside(part.id)).join(" | ")}]`;
      })
      .join(" ");
  return inside(null);
}
function at(id: string) {
  const { state, view } = editor!;
  view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, findBlock(state.doc, id)!.pos + 1)));
}
function run(command: BlockCommand) {
  const can = command(editor!.state);
  expect(command(editor!.state, editor!.view.dispatch)).toBe(can);
  editor!.state.doc.check();
  return can;
}
const widths = () => columnWidths(findBlock(editor!.state.doc, "row")!.node);

describe("saving columns", () => {
  it("gives back the same blocks, with settings it doesn't use", () => {
    const blocks = page.map((block) => (block.id === "row" ? { ...block, props: { tone: "calm" } } : block));
    open(blocks);
    expect(saved(blocks)).toEqual(blocks);
  });

  it("saves columns inside a column", () => {
    const blocks = [
      columns("row"),
      columns("one", "row"),
      columns("inner", "one"),
      columns("inner-one", "inner"),
      text("a", "inner-one"),
      columns("inner-two", "inner"),
      text("b", "inner-two"),
      columns("two", "row"),
      text("c", "two"),
    ];
    open(blocks);
    expect(saved(blocks)).toEqual(blocks);
    expect(shape()).toBe("[[a | b] | c]");
  });

  it("shows a block saved beside the columns as a column, and an empty one with a line to write on", () => {
    open([columns("row"), columns("one", "row"), text("loose", "row")]);
    expect(shape()).toBe("[_ | loose]");
  });

  it("saves new columns in steps that can each be applied", () => {
    const before = [text("above")];
    open(before);
    at("above");
    run(addColumns(2));
    const next = saved(before);
    const steps = saveSteps(before, next);
    expect(steps.map((step) => step.type)).toEqual(Array(5).fill("create"));
    expect(steps.reduce(applyStep, before)).toEqual(next);
  });

  it("keeps a locked block that was added to a column elsewhere", () => {
    const base = page;
    const locked: EditorBlock = { id: "x", parentID: "two", kind: "Embed", content: {}, props: {} };
    const elsewhere = [...page.slice(0, 7), locked, ...page.slice(7)];
    expect(keepLockedBlocks(page, base, elsewhere)).toEqual(elsewhere);
  });
});

describe("moving through columns", () => {
  it("walks a block down through every column and out again", () => {
    open(page);
    at("above");
    const seen = Array.from({ length: 6 }, () => {
      run(moveBlock(1));
      return shape();
    });
    expect(seen).toEqual([
      "[above a b | c] below",
      "[a above b | c] below",
      "[a b above | c] below",
      "[a b | above c] below",
      "[a b | c above] below",
      "[a b | c] above below",
    ]);
    expect(editor!.state.selection.$from.parent.textContent).toBe("above");
  });

  it("walks a block up, and leaves an empty line in a column it empties", () => {
    open(page);
    at("c");
    run(moveBlock(-1));
    expect(shape()).toBe("above [a b c | _] below");
    run(moveBlock(1));
    expect(shape()).toBe("above [a b | c] below");
  });

  it("moves columns past each other whole", () => {
    open([
      columns("row"),
      columns("one", "row"),
      text("a", "one"),
      columns("next"),
      columns("two", "next"),
      text("b", "two"),
    ]);
    at("a");
    run(selectColumns);
    run(moveBlock(1));
    expect(shape()).toBe("[b] [a]");
  });

  it("drops a block in a column, and refuses to put columns inside themselves", () => {
    open(page);
    run(moveBlockTo("below", "c", "before"));
    expect(shape()).toBe("above [a b | below c]");
    run(moveBlockTo("c", "above", "before"));
    run(moveBlockTo("below", "above", "before"));
    expect(shape()).toBe("c below above [a b | _]");
    expect(run(moveBlockTo("row", "a", "before"))).toBe(false);
  });

  it("deletes the last block of a column and keeps the column", () => {
    open(page);
    at("c");
    run(deleteBlock);
    expect(shape()).toBe("above [a b | _] below");
  });
});

describe("columns", () => {
  it("adds columns in place of an empty line, ready to write in the first", () => {
    open([text("")]);
    run(addColumns(3));
    expect(shape()).toBe("[_ | _ | _]");
    editor!.commands.insertContent("Hello");
    expect(shape()).toBe("[Hello | _ | _]");
  });

  it("adds up to four and shares the width again", () => {
    open(page);
    at("a");
    expect(widths()).toEqual([8, 4]);
    run(addColumn);
    expect(shape()).toBe("above [a b | _ | c] below");
    expect(widths()).toEqual([4, 4, 4]);
    run(addColumn);
    expect(run(addColumn)).toBe(false);
    expect(widths()).toEqual([3, 3, 3, 3]);
  });

  it("removes a column without losing what is in it", () => {
    open([...page.slice(0, 7), columns("three", "row"), text("d", "three")]);
    at("c");
    run(removeColumn);
    expect(shape()).toBe("above [a b c | d]");
    expect(editor!.state.selection.$from.parent.textContent).toBe("c");
    at("a");
    run(removeColumn);
    expect(shape()).toBe("above a b c d");
  });

  it("changes two widths together and never makes one too narrow", () => {
    open(page);
    run(resizeColumn("row", 0, 7));
    expect(widths()).toEqual([7, 5]);
    run(resizeColumn("row", 1, 40));
    expect(widths()).toEqual([2, 10]);
    expect(run(resizeColumn("row", 0, 1))).toBe(false);
    expect(
      saved()
        .filter((block) => block.kind === "Columns")
        .map((block) => block.props),
    ).toEqual([{}, { width: 2 }, { width: 10 }]);
  });
});

describe("sizes on a grid page", () => {
  it("saves nothing for a block at its usual size", () => {
    open([text("a"), card("m")]);
    expect(run(resizeOnGrid("a", { width: 12 }, cards))).toBe(false);
    run(resizeOnGrid("a", { width: 5, height: 2 }, cards));
    run(resizeOnGrid("m", { width: 6, height: 4 }, cards));
    expect(saved().map((block) => block.props)).toEqual([{ grid: { width: 5, height: 2 } }, { grid: { height: 4 } }]);
    run(resizeOnGrid("a", { width: 40 }, cards));
    expect(saved()[0].props).toEqual({});
  });

  it("keeps a size when the kind changes, and gives a new line the full width", () => {
    open([text("a", null, { grid: { width: 6 } })]);
    at("a");
    run(turnInto({ kind: "Quote" }));
    expect(saved()[0]).toMatchObject({ kind: "Quote", props: { grid: { width: 6 } } });
    run(turnInto({ kind: "Text" }));
    editor!.commands.setTextSelection(2);
    editor!.commands.splitBlock();
    expect(saved().map((block) => block.props)).toEqual([{ grid: { width: 6 } }, {}]);
  });

  it("hands back what else is saved beside the size, and a size it can't use", () => {
    const blocks = [text("a", null, { grid: { width: 6, pinned: true } }), text("b", null, { grid: { width: 99 } })];
    open(blocks);
    expect(saved(blocks)).toEqual(blocks);
    run(resizeOnGrid("a", { width: 4 }));
    expect(saved(blocks)[0].props).toEqual({ grid: { width: 4, pinned: true } });
    expect(withGridSize({ grid: { width: 4 }, open: true }, null)).toEqual({ open: true });
  });

  it("leaves a locked block at the full width", () => {
    open([{ ...text("x"), kind: "Embed" }]);
    expect(run(resizeOnGrid("x", { width: 6 }))).toBe(false);
  });

  it("turns a drag into columns and rows", () => {
    const desktop = { columns: 12, step: 100, gap: 10, row: 48 };
    const box = { width: 390, height: 100 };
    expect(draggedSize(box, { width: 4 }, { dx: 190, dy: 5 }, desktop)).toEqual({
      size: { width: 6, height: undefined },
      width: 590,
      height: 100,
    });
    expect(draggedSize(box, { width: 4 }, { dx: -900, dy: 90 }, desktop).size).toEqual({ width: 3, height: 4 });
    // On a tablet a block takes half the page or all of it, and keeps its desktop width while that stays the same.
    const tablet = { ...desktop, columns: 6 };
    expect(draggedSize({ width: 590, height: 100 }, { width: 9 }, { dx: 0, dy: 90 }, tablet).size.width).toBe(9);
    expect(draggedSize({ width: 590, height: 100 }, { width: 9 }, { dx: -200, dy: 0 }, tablet).size.width).toBe(3);
    expect(draggedSize({ width: 290, height: 100 }, { width: 4 }, { dx: 0, dy: 90 }, tablet).size.width).toBe(4);
  });
});

describe("the page tools", () => {
  async function show(blocks: EditorBlock[]) {
    const adapter = createMemoryAdapter(blocks);
    const view = render(<BlockEditor adapter={adapter} label="Page content" appBlocks={cards} layout="grid" />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Block actions" })).toBeEnabled());
    return { adapter, ...view };
  }

  it("resizes with buttons that keep the focus and stop at the limits", async () => {
    const { adapter, unmount } = await show([text("a", null, { grid: { width: 4 } })]);
    const narrower = screen.getByRole("button", { name: "Narrower" });
    narrower.focus();
    fireEvent.click(narrower);
    await waitFor(() => expect(screen.getByRole("group", { name: "Width" })).toHaveTextContent("Width 3 of 12"));
    expect(narrower).toHaveFocus();
    expect(narrower).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(narrower);
    fireEvent.click(screen.getByRole("button", { name: "Taller" }));
    await waitFor(() => expect(screen.getByRole("group", { name: "Height" })).toHaveTextContent("Height 1"));
    unmount();
    await waitFor(() => expect(adapter.blocks()[0].props).toEqual({ grid: { width: 3, height: 1 } }));
  });

  it("lets a card's own setting replace the width it was dragged to", async () => {
    const { adapter, container, unmount } = await show([card("m", { size: "M", grid: { width: 9, height: 2 } })]);
    const shown = await waitFor(() => container.querySelector<HTMLElement>("[data-kind='App']")!);
    expect(shown.style.getPropertyValue("--_width")).toBe("9");
    fireEvent.click(await screen.findByRole("button", { name: "Card M" }));
    await screen.findByRole("button", { name: "Card S" });
    expect(shown.style.getPropertyValue("--_width")).toBe("3");
    unmount();
    await waitFor(() => expect(adapter.blocks()[0].props).toEqual({ size: "S", grid: { height: 2 } }));
  });

  it("adds columns from the slash menu and offers their actions", async () => {
    const { adapter, unmount } = await show([text("a")]);
    fireEvent.click(screen.getByRole("button", { name: "Add block" }));
    fireEvent.click(within(await screen.findByRole("listbox", { name: "Blocks" })).getByText("2 columns"));
    fireEvent.click(await screen.findByRole("button", { name: "Wider column" }));
    await waitFor(() => expect(screen.getByRole("group", { name: "Column" })).toHaveTextContent("7 of 12"));
    fireEvent.click(screen.getByRole("button", { name: "Block actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Select all the columns" }));
    fireEvent.click(screen.getByRole("button", { name: "Block actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Move up/ }));
    unmount();
    await waitFor(() =>
      expect(adapter.blocks().map((block) => block.kind)).toEqual([
        "Columns",
        "Columns",
        "Text",
        "Columns",
        "Text",
        "Text",
      ]),
    );
    expect(adapter.blocks().at(-1)?.id).toBe("a");
  });
});

it("reads a card's usual width from the app", () => {
  open([card("m", { size: "S" }), text("a")]);
  const [first, second] = [editor!.state.doc.child(0), editor!.state.doc.child(1)];
  expect(gridSizeOf(first, cards).width).toBe(3);
  expect(gridSizeOf(second, cards).width).toBe(12);
  expect(NodeSelection.isSelectable(first)).toBe(true);
});
