import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryAdapter } from "./adapter";
import { BlockEditor } from "./BlockEditor";
import { CodeKeys, indentCode, leaveCode, newLineInCode, setCodeLanguage } from "./codeBlock";
import { colourCode, loadLanguage } from "./codeColours";
import { backspaceAtStart, BlockKeys, deleteAtEnd, turnInto, type BlockCommand } from "./commands";
import { blocksToDoc, docToBlocks } from "./convert";
import { codeLanguages, findLanguage, languageLabel, searchLanguages } from "./languages";
import type { EditorBlock } from "./model";
import { editorExtensions } from "./schema";

configure({ asyncUtilTimeout: 4_000 });

const block = (kind: string, text: string, props = {}, content = {}): EditorBlock => ({
  id: `${kind}-${text}`.slice(0, 24),
  parentID: null,
  kind,
  content: { text, ...content },
  props,
});
const code = (text: string, props = {}) => block("Code", text, { language: "", lineNumbers: false, ...props });

let editor: Editor;
/** Opens a page with the cursor in its first block: at `from`, or over the words up to `to`. */
function open(blocks: EditorBlock[], from = 0, to = from) {
  editor = new Editor({
    element: document.createElement("div"),
    extensions: [
      ...editorExtensions({ readFile: () => Promise.reject(new Error("unused")) }),
      CodeKeys,
      BlockKeys.configure({ isCanvas: false }),
    ],
    content: blocksToDoc(blocks),
  });
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from + 1, to + 1)));
}
const run = (command: BlockCommand) => command(editor.state, editor.view.dispatch);
const saved = () => docToBlocks(editor.getJSON());
const words = () => saved().map(({ kind, content }) => [kind, content.text]);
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

describe("writing code", () => {
  it("starts a line as far in as the one above", () => {
    open([code("if dry {\n  water()")], 18);
    run(newLineInCode);
    expect(saved()[0].content.text).toBe("if dry {\n  water()\n  ");
  });

  it("indents and un-indents the chosen lines, in one undo step", () => {
    open([code("one\ntwo\nthree")], 1, 6);
    run(indentCode(1));
    expect(saved()[0].content.text).toBe("  one\n  two\nthree");
    run(indentCode(-1));
    expect(saved()[0].content.text).toBe("one\ntwo\nthree");
    run(indentCode(-1));
    expect(saved()[0].content.text).toBe("one\ntwo\nthree");
  });

  it("indents with tabs where the code has them", () => {
    open([code("a\n\tb")], 0);
    run(indentCode(1));
    expect(saved()[0].content.text).toBe("\ta\n\tb");
  });

  it("indents with Tab, and lets Tab leave after Escape until something is typed", () => {
    open([code("one")]);
    expect(press("Tab")).toBe(false);
    expect(saved()[0].content.text).toBe("  one");
    press("Escape");
    expect(press("Tab")).toBe(true);
    expect(saved()[0].content.text).toBe("  one");
    press("Escape");
    editor.commands.insertContent("x");
    expect(press("Tab")).toBe(false);
  });

  it("goes on in a line of text under the code", () => {
    open([code("one")], 3);
    run(leaveCode);
    expect(words()).toEqual([
      ["Code", "one"],
      ["Text", ""],
    ]);
    expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
  });

  it("leaves at the end of the page with Arrow down, but not from an earlier line", () => {
    open([code("one\ntwo")], 1);
    press("ArrowDown");
    expect(saved()).toHaveLength(1);
    editor.commands.setTextSelection(8);
    press("ArrowDown");
    expect(saved()).toHaveLength(2);
  });

  it("never runs formatted words into code", () => {
    const rich = [{ type: "text", text: "bold", marks: [{ type: "bold" }] }];
    open([code("one"), block("Text", "bold", {}, { rich })]);
    editor.commands.setTextSelection(6);
    run(backspaceAtStart);
    expect(words()).toEqual([
      ["Code", "one"],
      ["Text", "bold"],
    ]);
    expect(editor.state.selection.from).toBe(4);
    open([code("one"), block("Quote", "said")], 3);
    expect(run(deleteAtEnd)).toBe(true);
    expect(words()).toEqual([
      ["Code", "one"],
      ["Quote", "said"],
    ]);
  });

  it("keeps the words after code when Delete is pressed at its end", () => {
    const rich = [{ type: "text", text: "bold", marks: [{ type: "bold" }] }];
    const after = block("Text", "bold", {}, { rich });
    open([code("one"), after], 3);
    expect(run(deleteAtEnd)).toBe(true);
    expect(saved()[1]).toEqual(after);
    open([code("one"), block("Text", "")], 3);
    run(deleteAtEnd);
    expect(words()).toEqual([["Code", "one"]]);
  });

  it("joins words to a closed toggle's title, not to the code inside it", () => {
    const toggle = block("Toggle", "More", { open: false });
    open([toggle, { ...code("one"), parentID: toggle.id }, block("Text", "hello")]);
    const at = editor.state.doc.firstChild!.nodeSize + 1;
    editor.commands.setTextSelection(at);
    run(backspaceAtStart);
    expect(words()).toEqual([
      ["Toggle", "Morehello"],
      ["Code", "one"],
    ]);
  });

  it("indents again after the keyboard left and came back", () => {
    open([block("BulletedList", "item"), code("one")]);
    editor.commands.setTextSelection(editor.state.doc.firstChild!.nodeSize + 1);
    press("Escape");
    expect(press("Tab")).toBe(true);
    press("Tab");
    expect(saved().map(({ parentID, content }) => [parentID, content.text])).toEqual([
      [null, "item"],
      [null, "  one"],
    ]);
  });

  it("removes an empty line under the code", () => {
    open([code("one"), block("Text", "")]);
    editor.commands.setTextSelection(6);
    run(backspaceAtStart);
    expect(words()).toEqual([["Code", "one"]]);
  });
});

describe("turning into code and back", () => {
  it("keeps the words, the line breaks and a mention's name, and drops the formatting", () => {
    const rich = [
      { type: "text", text: "See", marks: [{ type: "bold" }] },
      { type: "hardBreak" },
      { type: "mention", pageId: "p1", label: "Garden" },
    ];
    open([block("Text", "See\nGarden", { highlight: "gold" }, { rich })], 5);
    run(turnInto({ kind: "Code", attrs: { language: "swift" } }));
    expect(saved()[0]).toMatchObject({
      kind: "Code",
      content: { text: "See\nGarden" },
      props: { language: "swift", lineNumbers: false },
    });
    expect(saved()[0].content.rich).toBeUndefined();
    expect(saved()[0].props.highlight).toBeUndefined();
    run(turnInto({ kind: "Text" }));
    expect(saved()[0]).toMatchObject({ kind: "Text", content: { text: "See\nGarden" } });
    expect(editor.state.doc.firstChild!.child(1).type.name).toBe("hardBreak");
  });

  it("does nothing to a block that is code already, so its language stays", () => {
    open([code("one", { language: "swift" })]);
    expect(run(turnInto({ kind: "Code", attrs: { language: "" } }))).toBe(false);
  });

  it.each([
    ["```", ""],
    ["```ts", "typescript"],
    ["```gemscript", "gemscript"],
  ])("starts code when %s and a space are typed", (typed, language) => {
    open([block("Text", typed)], typed.length);
    const { view } = editor;
    const { from } = view.state.selection;
    view.someProp("handleTextInput", (handle) => handle(view, from, from, " ", () => view.state.tr));
    expect(saved()[0]).toMatchObject({ kind: "Code", content: { text: "" }, props: { language } });
  });
});

describe("a code block's settings", () => {
  it("keeps a language it doesn't know, and undoes a change in one step", () => {
    open([code("one", { language: "gemscript" })]);
    expect(saved()[0].props.language).toBe("gemscript");
    run(setCodeLanguage("swift"));
    expect(saved()[0].props.language).toBe("swift");
    editor.commands.undo();
    expect(saved()[0].props.language).toBe("gemscript");
  });

  it("numbers the lines", () => {
    open([code("one\ntwo\n")]);
    const lines = editor.view.dom.querySelector<HTMLElement>(".block-editor-code-lines")!;
    expect(lines.hidden).toBe(true);
    fireEvent.click(within(editor.view.dom).getByRole("button", { name: "Line numbers" }));
    expect(lines.hidden).toBe(false);
    expect(lines.textContent).toBe("1\n2\n3");
    expect(saved()[0].props.lineNumbers).toBe(true);
  });

  it("copies exactly the code", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    open([code("one\n  two\n", { lineNumbers: true })]);
    fireEvent.click(within(editor.view.dom).getByRole("button", { name: "Copy code" }));
    expect(writeText).toHaveBeenCalledWith("one\n  two\n");
    expect(await within(editor.view.dom).findByText("Copied")).toBeTruthy();
    Reflect.deleteProperty(navigator, "clipboard");
  });

  it("copies another way where the clipboard is refused, and says when nothing worked", async () => {
    const writeText = () => Promise.reject(new Error("refused"));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    let copied = "";
    document.execCommand = () => {
      copied = (document.activeElement as HTMLTextAreaElement).value;
      return copied !== "two";
    };
    open([code("one")]);
    fireEvent.click(within(editor.view.dom).getByRole("button", { name: "Copy code" }));
    expect(await within(editor.view.dom).findByText("Copied")).toBeTruthy();
    expect(copied).toBe("one");
    editor.destroy();
    open([code("two")]);
    fireEvent.click(within(editor.view.dom).getByRole("button", { name: "Copy code" }));
    expect(await within(editor.view.dom).findByText("Could not be copied")).toBeTruthy();
    expect(document.querySelector("body > textarea")).toBeNull();
    Reflect.deleteProperty(navigator, "clipboard");
    Reflect.deleteProperty(document, "execCommand");
  });

  it("reads code pasted from another page, with its language", () => {
    open([block("Text", "")]);
    editor.commands.setContent('<pre><code class="hljs language-python">a = 1\n  b</code></pre>');
    expect(saved()[0]).toMatchObject({ kind: "Code", content: { text: "a = 1\n  b" }, props: { language: "python" } });
  });
});

describe("the languages", () => {
  it("finds one by its name or alias, and calls anything else by its own name", () => {
    expect(findLanguage("TS")?.id).toBe("typescript");
    expect(languageLabel("js")).toBe("JavaScript");
    expect(languageLabel("")).toBe("Plain text");
    expect(languageLabel("gemscript")).toBe("gemscript");
    expect(searchLanguages("html")[0].id).toBe("xml");
    expect(searchLanguages("java").map(({ id }) => id)).toEqual(["java", "javascript"]);
    expect(searchLanguages("no such thing")).toEqual([]);
  });

  it("has rules for every language, and each language inside another", async () => {
    expect(new Set(codeLanguages.map(({ id }) => id)).size).toBe(codeLanguages.length);
    for (const { id, holds } of codeLanguages) {
      expect(await loadLanguage(id), id).toBe(true);
      expect(holds.every((name) => findLanguage(name)?.id === name)).toBe(true);
      expect(() => colourCode(id, "let a = 1 // one")).not.toThrow();
    }
  }, 30_000);

  it("colours pieces that are in order and never overlap", async () => {
    await loadLanguage("swift");
    const text = 'let gem = "a \\(1 + 2)" // one';
    const pieces = colourCode("swift", text).map(({ from, to, token }) => [text.slice(from, to), token]);
    expect(pieces).toContainEqual(["let", "keyword"]);
    expect(pieces).toContainEqual(["// one", "comment"]);
    expect(pieces).toContainEqual(["1", "number"]);
    let end = 0;
    for (const { from, to } of colourCode("swift", text)) {
      expect(from).toBeGreaterThanOrEqual(end);
      end = to;
    }
  });

  it("waits for a language's own inner languages, even when another one brought it", async () => {
    vi.resetModules();
    const fresh = await import("./codeColours");
    await fresh.loadLanguage("twig");
    expect(fresh.isLanguageReady("xml")).toBe(false);
    await fresh.loadLanguage("xml");
    const html = "<script>let a = 1</script>";
    expect(fresh.colourCode("xml", html).map(({ from, to }) => html.slice(from, to))).toContain("let");
  });

  it("leaves a very long run of letters plain", async () => {
    await loadLanguage("typescript");
    expect(colourCode("typescript", `let a = "${"A".repeat(5_000)}"`)).toEqual([]);
  });

  it("shows an unknown language as plain text", async () => {
    expect(await loadLanguage("gemscript")).toBe(false);
    expect(colourCode("gemscript", "let a = 1")).toEqual([]);
  });

  it("draws the colours without changing the page", async () => {
    open([code("let gem = 1", { language: "swift" })]);
    const before = editor.getJSON();
    await waitFor(() => expect(editor.view.dom.querySelector(".block-editor-code-keyword")?.textContent).toBe("let"));
    expect(editor.getJSON()).toEqual(before);
    expect(editor.can().undo()).toBe(false);
    run(setCodeLanguage(""));
    expect(editor.view.dom.querySelector(".block-editor-code-keyword")).toBeNull();
  });
});

describe("a code block on the page", () => {
  async function openPage(blocks: EditorBlock[], isReadOnly = false) {
    const adapter = createMemoryAdapter(blocks);
    const view = render(<BlockEditor adapter={adapter} label="Page content" isReadOnly={isReadOnly} />);
    await screen.findByRole(isReadOnly ? "group" : "textbox", { name: "Page content" });
    if (!isReadOnly)
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Block actions" })).toHaveProperty("disabled", false),
      );
    return { adapter, ...view };
  }

  it("takes a language found by its name, with the keyboard", async () => {
    const { adapter, unmount } = await openPage([code("a = 1")]);
    fireEvent.click(screen.getByRole("button", { name: "Language: Plain text. Change it" }));
    const field = await screen.findByRole("combobox", { name: "Search languages" });
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "pyth" } });
    expect(screen.getAllByRole("option")[0].textContent).toBe("Python");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(await screen.findByRole("button", { name: "Language: Python. Change it" })).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
    unmount();
    await waitFor(() => expect(adapter.blocks()[0].props.language).toBe("python"));
  });

  it("opens the list of languages from Block actions too", async () => {
    await openPage([code("a = 1")]);
    fireEvent.click(screen.getByRole("button", { name: "Block actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Language of the code…" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("combobox")));
  });

  it("closes the list of languages with Escape, changing nothing", async () => {
    const { adapter, unmount } = await openPage([code("a = 1", { language: "swift" })]);
    fireEvent.click(screen.getByRole("button", { name: /^Language: Swift/ }));
    const field = await screen.findByRole("combobox");
    expect(field.getAttribute("aria-activedescendant")).toBe(screen.getByRole("option", { name: /^Swift/ }).id);
    fireEvent.keyDown(field, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("combobox")).toBeNull());
    unmount();
    await Promise.resolve();
    expect(adapter.steps).toEqual([]);
  });

  it("has no formats to offer in code, and opens no menu for a slash", async () => {
    await openPage([code("one")]);
    expect(screen.getByRole("button", { name: "Bold" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Text colour" })).toHaveProperty("disabled", true);
    act(() => {
      const { editor: page } = screen.getByRole("textbox") as unknown as { editor: Editor };
      page.commands.insertContent("/");
    });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("can't be changed on a page that is only shown", async () => {
    const { adapter, unmount } = await openPage([code("one")], true);
    expect(document.querySelector("[data-kind='Code'] pre")?.getAttribute("tabindex")).toBe("0");
    fireEvent.click(screen.getByRole("button", { name: "Line numbers" }));
    fireEvent.click(screen.getByRole("button", { name: /^Language/ }));
    expect(screen.queryByRole("combobox")).toBeNull();
    unmount();
    await Promise.resolve();
    expect(adapter.steps).toEqual([]);
  });
});

it("selects a code block whole, like any other", () => {
  open([code("one")]);
  editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, 0)));
  expect(run(setCodeLanguage("swift"))).toBe(true);
});
