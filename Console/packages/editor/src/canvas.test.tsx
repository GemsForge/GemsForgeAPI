import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryAdapter } from "./adapter";
import { AppBlockHost, type AppBlocks } from "./appBlocks";
import { BlockEditor } from "./BlockEditor";
import {
  addItem,
  canvasArrows,
  canvasItems,
  CanvasLayout,
  connectItems,
  currentItem,
  deleteSelected,
  drawnArrows,
  labelArrow,
  moveItem,
  placeItem,
  selectItem,
  setNoteColour,
  shownBoxes,
  turnArrowAround,
} from "./canvas";
import {
  arrowLine,
  boundsOf,
  cameraShowing,
  fitCamera,
  nearestBox,
  readCanvasPlace,
  withCanvasPlace,
  zoomAt,
} from "./canvasPlace";
import {
  addAppBlock,
  addBlockBelow,
  BlockKeys,
  deleteBlock,
  findBlock,
  moveBlock,
  turnInto,
  type BlockCommand,
} from "./commands";
import { blocksToDoc, docToBlocks } from "./convert";
import { addColumns } from "./layout";
import type { EditorBlock } from "./model";
import { editorExtensions } from "./schema";
import { applyStep, saveSteps } from "./sync";

configure({ asyncUtilTimeout: 4_000 });

const make = (id: string, kind = "Text", props = {}, text = id, parentID: string | null = null): EditorBlock => ({
  id,
  parentID,
  kind,
  content: { text },
  props,
});
const at = (x: number, y: number, width = 200) => ({ canvas: { x, y, width } });
const arrow = (id: string, from: string, to: string, label = "") => make(id, "Arrow", { from, to }, label);
const plan = () => [
  make("a", "Note", { color: "gold", ...at(0, 0) }),
  make("b", "Note", { color: "mint", ...at(400, 0) }),
  make("c", "Text", at(0, 300)),
  arrow("ab", "a", "b", "then"),
  arrow("bc", "b", "c"),
];
const cards: AppBlocks = {
  matches: (block) => block.kind === "Metric",
  choices: [],
  size: () => "S",
  text: () => "Card",
  render: () => <span>Card</span>,
};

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

function open(blocks: EditorBlock[], isCanvas = true) {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: [
      ...editorExtensions({ readFile: () => new Promise(() => undefined) }, { app: cards, host: new AppBlockHost() }),
      ...(isCanvas ? [CanvasLayout.configure({ app: cards })] : []),
      BlockKeys.configure({ isCanvas }),
    ],
    content: blocksToDoc(blocks, cards.matches),
  });
  const saved = new Map(blocks.map((block) => [block.id, block]));
  const run = (command: BlockCommand) => command(editor!.state, editor!.view.dispatch);
  return {
    editor,
    run,
    blocks: () => docToBlocks(editor!.getJSON(), saved),
    ids: () => docToBlocks(editor!.getJSON(), saved).map(({ id }) => id),
    place: (id: string) => {
      const { x, y } = shownBoxes(editor!.state).get(id)!;
      return [x, y];
    },
    press: (key: string, more = {}) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more });
      editor!.view.dom.dispatchEvent(event);
      return event.defaultPrevented;
    },
    cursorIn: (id: string) => {
      const { pos } = findBlock(editor!.state.doc, id)!;
      const { tr } = editor!.state;
      editor!.view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1))));
    },
  };
}

describe("places on a canvas", () => {
  it("reads only a place it can use and hands back the rest", () => {
    expect(readCanvasPlace({ x: 1.4, y: 2, width: 5, height: "tall" })).toEqual({ x: 1, y: 2, width: 120 });
    expect(readCanvasPlace({ x: 1 })).toBeNull();
    expect(readCanvasPlace({ x: Number.NaN, y: 0 })).toBeNull();
    const props = { canvas: { x: 1, y: 2, layer: 3 }, level: 1 };
    expect(withCanvasPlace(props, { x: 1, y: 2 })).toBe(props);
    expect(withCanvasPlace(props, { x: 5, y: 2 })).toEqual({ canvas: { x: 5, y: 2, layer: 3 }, level: 1 });
    expect(withCanvasPlace({ level: 1, canvas: { x: 1, y: 2 } }, null)).toEqual({ level: 1 });
  });

  it("fits, zooms around a point and shows what is outside the window", () => {
    const view = { width: 1000, height: 600 };
    expect(fitCamera({ x: 0, y: 0, width: 200, height: 100 }, view)).toEqual({ zoom: 1, x: 400, y: 250 });
    const small = fitCamera({ x: -500, y: 0, width: 1872, height: 100 }, view);
    expect(small).toEqual({ zoom: 0.5, x: 282, y: 275 });
    // The point under the pointer stays there.
    const zoomed = zoomAt({ x: 10, y: 20, zoom: 1 }, 2, { x: 110, y: 120 });
    expect(zoomed).toEqual({ x: -90, y: -80, zoom: 2 });
    expect(zoomAt(zoomed, 99, { x: 0, y: 0 }).zoom).toBe(2);
    const box = { x: 990, y: 10, width: 50, height: 20 };
    expect(cameraShowing({ x: 0, y: 0, zoom: 1 }, box, view)).toEqual({ x: -64, y: 0, zoom: 1 });
    const seen = { x: 5, y: 5, zoom: 1 };
    expect(cameraShowing(seen, { ...box, x: 100 }, view)).toBe(seen);
  });

  it("draws an arrow between facing sides and finds the next item in a direction", () => {
    const a = { x: 0, y: 0, width: 100, height: 100 };
    const right = { x: 300, y: 0, width: 100, height: 100 };
    const under = { x: 20, y: 300, width: 100, height: 100 };
    expect(arrowLine(a, right).path).toMatch(/^M 100 50 .*300 50$/);
    expect(arrowLine(a, under).path).toMatch(/^M 50 100 .*70 300$/);
    expect(arrowLine(right, a).middle).toEqual({ x: 200, y: 50 });
    const boxes = new Map([
      ["a", a],
      ["right", right],
      ["under", under],
    ]);
    expect(nearestBox(boxes, "a", { x: 1, y: 0 })).toBe("right");
    expect(nearestBox(boxes, "a", { x: 0, y: 1 })).toBe("under");
    expect(nearestBox(boxes, "a", { x: -1, y: 0 })).toBeNull();
    expect(boundsOf(boxes.values())).toEqual({ x: 0, y: 0, width: 400, height: 400 });
    expect(boundsOf([])).toBeNull();
  });
});

describe("a page as a canvas", () => {
  it("lays blocks without a place in reading order and changes nothing by opening", () => {
    const blocks = [make("one"), make("two", "Heading", { level: 1 }), make("three")];
    const page = open(blocks);
    expect(page.blocks()).toEqual(blocks);
    const tops = canvasItems(page.editor.state.doc).map(({ id }) => page.place(id)[1]);
    expect(tops).toEqual([...tops].sort((a, b) => a - b));
    expect(new Set(tops).size).toBe(3);
  });

  it("keeps a block that followed another where it is when that one moves, in one step to undo", () => {
    const blocks = [make("one"), make("two"), make("three")];
    const page = open(blocks);
    const [two, three] = [page.place("two"), page.place("three")];
    page.run(moveItem("one", { x: 500, y: 40 }));
    expect(page.place("one")).toEqual([500, 40]);
    expect([page.place("two"), page.place("three")]).toEqual([two, three]);
    page.editor.commands.undo();
    expect(page.blocks()).toEqual(blocks);
  });

  it("moves, resizes and colours in one undo step each", () => {
    const page = open(plan());
    page.run(placeItem("a", { x: 10, y: 20 }));
    page.run(placeItem("a", { width: 300, height: 90 }));
    page.run(setNoteColour("a", "red"));
    expect(page.blocks()[0].props).toEqual({ color: "red", canvas: { x: 10, y: 20, width: 300, height: 90 } });
    expect(page.run(placeItem("a", { x: 10 }))).toBe(false);
    page.run(placeItem("a", { height: undefined }));
    expect(page.blocks()[0].props.canvas).toEqual({ x: 10, y: 20, width: 300 });
  });

  it("keeps the place of an app block, a dashboard size and what a newer version saved", () => {
    const blocks = [
      { ...make("card", "Metric", { source: "x", grid: { width: 3 }, ...at(5, 5) }), content: {} },
      make("text", "Text", { grid: { width: 6 }, canvas: { x: 1, y: 2, layer: 9 } }),
    ];
    const page = open(blocks);
    expect(page.blocks()).toEqual(blocks);
    page.run(moveItem("card", { x: 10, y: 0 }));
    page.run(moveItem("text", { x: 10, y: 0 }));
    expect(page.blocks().map(({ props }) => props)).toEqual([
      { source: "x", grid: { width: 3 }, canvas: { x: 15, y: 5, width: 200 } },
      { grid: { width: 6 }, canvas: { x: 11, y: 2, layer: 9 } },
    ]);
  });

  it("keeps an item's place when it becomes another kind", () => {
    const page = open(plan());
    page.cursorIn("a");
    page.run(turnInto({ kind: "Quote" }));
    expect(page.blocks()[0]).toEqual({ ...make("a", "Quote", at(0, 0)) });
  });

  it("adds a note in the place of a new page's empty line, and the next one clear of it", () => {
    const page = open([]);
    page.run(addItem("note", { x: 50, y: 60 }));
    page.run(addItem("note", { x: 60, y: 40 }));
    page.run(addItem("paragraph", { x: 70, y: 50 }, true));
    expect(page.blocks().map(({ kind, props }) => [kind, props.canvas])).toEqual([
      ["Note", { x: 50, y: 60 }],
      ["Note", { x: 60, y: 132 }],
      // Where the person double-clicked, even beside something.
      ["Text", { x: 70, y: 50 }],
    ]);
  });
});

describe("arrows", () => {
  it("are always last, wherever they were saved", () => {
    const [a, b, c, ab, bc] = plan();
    expect(open([ab, a, bc, b, c]).ids()).toEqual(["a", "b", "c", "ab", "bc"]);
  });

  it("are saved after a block added in the same visit", () => {
    const before = plan();
    const page = open(before);
    page.run(addItem("note", { x: 900, y: 900 }));
    const added = currentItem(page.editor.state)!.id;
    page.run(connectItems("a", added));
    const steps = saveSteps(before, page.blocks());
    expect(steps.map((step) => step.type === "create" && step.block.kind)).toEqual(["Note", "Arrow"]);
    expect(steps.reduce(applyStep, before)).toEqual(page.blocks());
  });

  it("are not made twice or from an item to itself, and can be labelled and turned around", () => {
    const page = open(plan());
    expect(page.run(connectItems("a", "a"))).toBe(false);
    page.run(connectItems("a", "b"));
    expect(page.blocks()).toHaveLength(5);
    page.run(labelArrow("ab", " first "));
    page.run(turnArrowAround("ab"));
    expect(page.blocks()[3]).toEqual(arrow("ab", "b", "a", "first"));
  });

  it("stay with an item when a copy of it is put above it", () => {
    const page = open(plan());
    const { state, view } = page.editor;
    view.dispatch(state.tr.insert(0, findBlock(state.doc, "b")!.node));
    expect(page.blocks().map(({ content }) => content.text)).toEqual(["b", "a", "b", "c", "then", ""]);
    expect(page.ids().slice(1)).toEqual(["a", "b", "c", "ab", "bc"]);
    expect(page.ids()[0]).not.toBe("b");
    expect(canvasArrows(page.editor.state.doc)).toHaveLength(2);
  });

  it("join what takes the place of an empty item", () => {
    const start = () => [
      make("a", "Note", { color: "mint", ...at(0, 0) }),
      make("b", "Text", at(400, 0), ""),
      arrow("ab", "a", "b"),
    ];
    for (const command of [addAppBlock({ kind: "Metric", props: {} }), addColumns(2)]) {
      const page = open(start());
      page.cursorIn("b");
      page.run(command);
      const taken = canvasItems(page.editor.state.doc)[1].id;
      expect(taken).not.toBe("b");
      expect(page.blocks().at(-1)).toEqual(arrow("ab", "a", taken));
      page.editor.commands.undo();
      expect(page.blocks()).toEqual(start());
      page.editor.destroy();
    }
  });

  it("go with an item in one step, and come back with it", () => {
    const page = open(plan());
    page.run(selectItem("b"));
    page.run(deleteSelected);
    expect(page.ids()).toEqual(["a", "c"]);
    page.editor.commands.undo();
    expect(page.blocks()).toEqual(plan());
    page.cursorIn("a");
    page.run(deleteBlock);
    expect(page.ids()).toEqual(["b", "c", "bc"]);
  });

  it("leave an empty line when the only item is deleted", () => {
    const page = open([make("a", "Note", at(0, 0))]);
    page.run(selectItem("a"));
    page.run(deleteSelected);
    expect(page.blocks().map(({ kind }) => kind)).toEqual(["Text"]);
  });

  it("aren't drawn when an end is missing, and are kept", () => {
    const blocks = [make("a", "Note", { color: "gold" }), arrow("x", "a", "gone"), arrow("y", "", "a")];
    const page = open(blocks);
    expect(canvasArrows(page.editor.state.doc)).toHaveLength(2);
    expect(drawnArrows(page.editor.state.doc, shownBoxes(page.editor.state))).toEqual([]);
    expect(page.blocks()).toEqual(blocks);
  });

  it("stay last when a document page changes around them", async () => {
    const page = open([make("a"), make("b"), arrow("ab", "a", "b", "then")], false);
    await waitFor(() => expect(page.editor.view.dom.textContent).toContain("a → then → b"));
    page.cursorIn("b");
    expect(page.run(moveBlock(1))).toBe(false);
    page.run(addBlockBelow);
    page.editor.state.doc.check();
    expect(page.blocks().map(({ kind }) => kind)).toEqual(["Text", "Text", "Text", "Arrow"]);
    // Selected on a document page, an arrow never lets anything in after it.
    const { tr, doc } = page.editor.state;
    page.editor.view.dispatch(tr.setSelection(NodeSelection.create(doc, doc.content.size - 1)));
    page.press("Enter");
    page.press("Backspace");
    page.editor.state.doc.check();
    expect(page.blocks().at(-1)!.kind).not.toBe("Arrow");
  });
});

describe("keys on a canvas", () => {
  it("select, move, visit, write in and delete an item", () => {
    const page = open(plan());
    page.cursorIn("a");
    page.press("Escape");
    expect(page.editor.state.selection).toBeInstanceOf(NodeSelection);
    page.press("ArrowRight");
    page.press("ArrowDown", { shiftKey: true });
    expect(page.place("a")).toEqual([24, 1]);
    page.press("ArrowRight", { altKey: true });
    expect(currentItem(page.editor.state)!.id).toBe("b");
    // Tab leaves the page, so the keyboard is never trapped.
    expect(page.press("Tab")).toBe(false);
    page.press("Enter");
    expect(page.editor.state.selection).toBeInstanceOf(TextSelection);
    page.press("Escape");
    page.press("Delete");
    expect(page.ids()).toEqual(["a", "c"]);
  });

  it("never join words of items that only follow each other in the page", () => {
    const page = open([make("a", "Text", at(0, 0)), make("b", "Text", at(500, 0)), make("line")]);
    page.cursorIn("b");
    page.press("Backspace");
    expect(page.ids()).toEqual(["a", "b", "line"]);
    const end = findBlock(page.editor.state.doc, "a")!;
    page.editor.commands.setTextSelection(end.pos + end.node.nodeSize - 1);
    page.press("Delete");
    expect(page.ids()).toEqual(["a", "b", "line"]);
  });
});

describe("BlockEditor as a canvas", () => {
  const openPage = async (blocks: EditorBlock[], isReadOnly = false) => {
    const adapter = createMemoryAdapter(blocks);
    const shown = render(
      <BlockEditor adapter={adapter} label="Plan" layout="canvas" appBlocks={cards} isReadOnly={isReadOnly} />,
    );
    await screen.findByRole("group", { name: "Canvas" });
    return { adapter, ...shown };
  };

  it("does everything from the list, and saves it", async () => {
    const { adapter, unmount } = await openPage(plan());
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    const items = screen.getByRole("list", { name: "Items" });
    expect(within(items).getAllByRole("listitem")).toHaveLength(3);
    const across = screen.getByRole("spinbutton", { name: "Across, a" });
    fireEvent.change(across, { target: { value: "150" } });
    fireEvent.keyDown(across, { key: "Enter" });
    fireEvent.change(screen.getByRole("combobox", { name: "Connect c to" }), { target: { value: "a" } });
    const connections = screen.getByRole("list", { name: "Connections" });
    expect(within(connections).getByRole("button", { name: "c → a" })).toBeTruthy();
    const label = screen.getByRole("textbox", { name: "Label of c → a" });
    fireEvent.change(label, { target: { value: "again" } });
    fireEvent.blur(label);
    fireEvent.click(screen.getByRole("button", { name: "Delete b" }));
    expect(within(connections).getAllByRole("listitem")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "c" }));
    expect(screen.queryByRole("list", { name: "Items" })).toBeNull();
    unmount();
    await waitFor(() => expect(adapter.blocks().map(({ id }) => id)).toHaveLength(3));
    expect(adapter.blocks()[0].props.canvas).toEqual({ x: 150, y: 0, width: 200 });
    expect(adapter.blocks()[2]).toMatchObject({ kind: "Arrow", content: { text: "again" }, props: { from: "c" } });
  });

  it("adds a sticky note and offers its colour and what to connect it to", async () => {
    await openPage(plan());
    fireEvent.click(await screen.findByRole("button", { name: "Sticky note" }));
    fireEvent.change(screen.getByRole("combobox", { name: "Note colour" }), { target: { value: "purple" } });
    fireEvent.change(screen.getByRole("combobox", { name: "Connect this item to" }), { target: { value: "a" } });
    // Ready to name, because the choice that had the focus is gone.
    expect(document.activeElement).toBe(await screen.findByRole("textbox", { name: "Arrow label" }));
    expect(document.querySelectorAll('[data-color="purple"]')).toHaveLength(1);
  });

  it("shows the canvas again when something is added from the list", async () => {
    await openPage(plan());
    fireEvent.click(await screen.findByRole("button", { name: "List" }));
    fireEvent.click(screen.getByRole("button", { name: "Sticky note" }));
    expect(screen.getByRole("button", { name: "List" }).getAttribute("aria-pressed")).toBe("false");
  });

  it("only shows a read-only page: no tools, handles or fields", async () => {
    const { adapter } = await openPage(plan(), true);
    expect(screen.queryByRole("button", { name: "Sticky note" })).toBeNull();
    expect(document.querySelector("[data-canvas-handle]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(screen.queryByRole("button", { name: /Delete/ })).toBeNull();
    expect(screen.getByRole("button", { name: "a → b" })).toBeTruthy();
    expect(adapter.steps).toEqual([]);
  });

  it("changes nothing when the page goes to another layout and back", async () => {
    const adapter = createMemoryAdapter(plan());
    const page = (layout: "canvas" | "document" | "grid") => (
      <BlockEditor adapter={adapter} label="Plan" layout={layout} />
    );
    const { rerender, unmount } = render(page("canvas"));
    await screen.findByRole("group", { name: "Canvas" });
    for (const layout of ["document", "grid", "canvas"] as const) {
      rerender(page(layout));
      await screen.findByRole("textbox", { name: "Plan" });
    }
    unmount();
    expect(adapter.steps).toEqual([]);
    expect(adapter.blocks()).toEqual(plan());
  });
});
