import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryAdapter } from "./adapter";
import { BlockEditor } from "./BlockEditor";
import { colourBlock } from "./colours";
import { splitBlockText, turnInto, type BlockCommand } from "./commands";
import { blocksToDoc, docToBlocks } from "./convert";
import { colourNames, type EditorBlock } from "./model";
import { editorExtensions } from "./schema";

configure({ asyncUtilTimeout: 4_000 });

const block = (kind: string, text: string, props = {}, content = {}): EditorBlock => ({
  id: text || kind,
  parentID: null,
  kind,
  content: { text, ...content },
  props,
});
const coloured = (type: string, color: string, text = "beans") => ({
  type: "text",
  text,
  marks: [{ type, attrs: { color } }],
});

let editor: Editor;
function open(blocks: EditorBlock[]) {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: editorExtensions({ readFile: () => Promise.reject(new Error("unused")) }),
    content: blocksToDoc(blocks),
  });
  const previous = new Map(blocks.map((item) => [item.id, item]));
  return () => docToBlocks(editor.getJSON(), previous);
}
const run = (command: BlockCommand) => command(editor.state, editor.view.dispatch);

beforeEach(() => {
  document.elementFromPoint = () => null;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
afterEach(() => {
  cleanup();
  editor?.destroy();
});

describe("coloured words", () => {
  it.each(colourNames)("keeps %s by its name, on words and behind them", (color) => {
    const rich = [coloured("textColor", color, "Sow "), coloured("highlight", color)];
    const saved = open([block("Text", "Sow beans", {}, { rich })]);
    expect(saved()[0].content).toEqual({ text: "Sow beans", rich });
  });

  it("keeps a name it doesn't know, and drops a colour without one", () => {
    const unknown = { rich: [coloured("textColor", "teal")] };
    expect(open([block("Text", "beans", {}, unknown)])()[0].content).toEqual({ text: "beans", ...unknown });
    const nameless = { rich: [{ type: "text", text: "beans", marks: [{ type: "highlight" }] }] };
    expect(open([block("Text", "beans", {}, nameless)])()[0].content).toEqual({ text: "beans" });
  });

  it("colours inline code, bold words and links alike", () => {
    const saved = open([block("Text", "beans")]);
    for (const mark of ["code", "bold", "link"]) {
      editor.commands.selectAll();
      editor.commands.unsetAllMarks();
      editor.commands.setMark(mark, mark === "link" ? { href: "https://example.com/" } : {});
      editor.commands.setMark("highlight", { color: "gold" });
      editor.commands.setMark("textColor", { color: "blue" });
      const [{ marks }] = saved()[0].content.rich as [{ marks: { type: string }[] }];
      expect(marks.map(({ type }) => type).sort()).toEqual([mark, "highlight", "textColor"].sort());
    }
  });

  it("still keeps code apart from the other formats", () => {
    const saved = open([block("Text", "beans")]);
    editor.commands.selectAll();
    editor.commands.setMark("bold");
    editor.commands.setMark("code");
    expect(saved()[0].content.rich).toEqual([{ type: "text", text: "beans", marks: [{ type: "code" }] }]);
  });

  it("covers a mention among the words", () => {
    const mention = { type: "mention", pageId: "p1", label: "Garden" };
    const saved = open([block("Text", "See Garden", {}, { rich: [{ type: "text", text: "See " }, mention] })]);
    editor.commands.selectAll();
    editor.commands.setMark("highlight", { color: "mint" });
    const marks = [{ type: "highlight", attrs: { color: "mint" } }];
    expect(saved()[0].content.rich).toEqual([
      { type: "text", text: "See ", marks },
      { ...mention, marks },
    ]);
    expect(docToBlocks(blocksToDoc(saved()))[0].content).toEqual(saved()[0].content);
  });

  it("survives a copy to another page", () => {
    const rich = [coloured("highlight", "red")];
    open([block("Text", "beans", { textColor: "blue" }, { rich })]);
    const html = editor.getHTML();
    editor.destroy();
    const saved = open([block("Text", "")]);
    editor.commands.setContent(html);
    expect(saved()[0]).toMatchObject({ content: { rich }, props: { textColor: "blue" } });
  });
});

describe("a coloured block", () => {
  it.each(["Text", "Heading", "Todo", "Toggle", "Callout", "Quote", "BulletedList", "NumberedList"])(
    "colours a %s, shows it, and takes the colour away in one undo step",
    (kind) => {
      const saved = open([block(kind, "beans")]);
      run(colourBlock("highlight", "gold"));
      expect(saved()[0].props.highlight).toBe("gold");
      expect(editor.view.dom.querySelector('[data-highlight="gold"]')).not.toBeNull();
      editor.commands.undo();
      expect(saved()[0].props).not.toHaveProperty("highlight");
      expect(editor.view.dom.querySelector("[data-highlight]")).toBeNull();
    },
  );

  it("removes a saved colour, and keeps a name it doesn't know until then", () => {
    const saved = open([block("Text", "beans", { textColor: "teal", size: 2 })]);
    expect(saved()[0].props).toEqual({ textColor: "teal", size: 2 });
    run(colourBlock("textColor", null));
    expect(saved()[0].props).toEqual({ size: 2 });
  });

  it("leaves a note's own colour, code, dividers and pictures alone", () => {
    for (const [kind, ok] of [
      ["Note", true],
      ["Code", false],
      ["Image", false],
    ] as const) {
      open([block(kind, "beans", { color: "gold" })]);
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(1))));
      expect(run(colourBlock("highlight", "blue")), kind).toBe(false);
      expect(run(colourBlock("textColor", "blue")), kind).toBe(ok);
      editor.destroy();
    }
  });

  it("keeps its colours as another kind and in both halves of a split item", () => {
    const saved = open([block("BulletedList", "beans", { textColor: "green" })]);
    editor.commands.setTextSelection(4);
    run(splitBlockText);
    expect(saved().map(({ props }) => props.textColor)).toEqual(["green", "green"]);
    run(turnInto({ kind: "Heading", attrs: { level: 2 } }));
    expect(saved()[1]).toMatchObject({ kind: "Heading", props: { textColor: "green", level: 2 } });
  });
});

describe("the colour lists", () => {
  async function openPage() {
    const adapter = createMemoryAdapter([block("Text", "beans")]);
    const view = render(<BlockEditor adapter={adapter} label="Page content" />);
    const page = await screen.findByRole("textbox", { name: "Page content" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Block actions" })).toHaveProperty("disabled", false),
    );
    return { adapter, page: (page as unknown as { editor: Editor }).editor, ...view };
  }

  it("colours the chosen words with the keyboard, and shows which colour they have", async () => {
    const { adapter, page, unmount } = await openPage();
    act(() => void page.commands.selectAll());
    fireEvent.click(screen.getByRole("button", { name: "Highlight" }));
    const menu = screen.getByRole("menu", { name: "Highlight" });
    expect(within(menu).getAllByRole("menuitemradio")).toHaveLength(9);
    expect(document.activeElement).toBe(within(menu).getByRole("menuitemradio", { name: "None", checked: true }));
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    fireEvent.click(document.activeElement!);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Highlight" }));
    expect(screen.getByRole("menuitemradio", { name: "Gold", checked: true })).toBe(document.activeElement);
    unmount();
    await waitFor(() => expect(adapter.blocks()[0].content.rich).toEqual([coloured("highlight", "gold")]));
  });

  it("colours the whole block from Block actions", async () => {
    const { adapter, unmount } = await openPage();
    fireEvent.click(screen.getByRole("button", { name: "Block actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Colour the whole block…" }));
    const menu = await screen.findByRole("menu", { name: "Text colour of the whole block" });
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Purple" }));
    unmount();
    await waitFor(() => expect(adapter.blocks()[0].props).toEqual({ textColor: "purple" }));
    expect(adapter.blocks()[0].content).toEqual({ text: "beans" });
  });
});
