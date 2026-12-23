import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import {
  addBlockBelow,
  backspaceAtStart,
  BlockKeys,
  deleteAtEnd,
  deleteBlock,
  findBlock,
  moveBlock,
  moveBlockTo,
  nestBlock,
  setListMarker,
  splitBlockText,
  turnInto,
  unnestBlock,
  type BlockCommand,
} from "./commands";
import { blocksToDoc, docToBlocks } from "./convert";
import type { EditorBlock } from "./model";
import { editorExtensions } from "./schema";
import { cleanPastedHTML } from "./session";

// jsdom has no clipboard events, and ProseMirror makes one for each paste.
globalThis.ClipboardEvent ??= class extends Event {} as typeof ClipboardEvent;

let editor: Editor;
afterEach(() => editor?.destroy());

const kinds: Record<string, string> = {
  p: "Text",
  h: "Heading",
  "*": "BulletedList",
  "1": "NumberedList",
  "[]": "Todo",
  ">": "Quote",
  t: "Toggle",
  "!": "Callout",
  "-": "Divider",
  i: "Image",
};
const signs = Object.fromEntries(Object.entries(kinds).map(([sign, kind]) => [kind, sign]));

/** Opens a page written as an outline: two spaces nest, the first word is the kind, the rest is text and ID. */
function open(outline: string) {
  const parents: string[] = [];
  const blocks = outline
    .split("\n")
    .filter((line) => line.trim())
    .map((line, index): EditorBlock => {
      const depth = (line.length - line.trimStart().length) / 2;
      const [sign, ...words] = line.trim().split(" ");
      const text = words.join(" ");
      const id = text || `empty-${index}`;
      parents[depth] = id;
      return { id, parentID: depth ? parents[depth - 1] : null, kind: kinds[sign], content: { text }, props: {} };
    });
  editor = new Editor({
    element: document.createElement("div"),
    extensions: [...editorExtensions({ readFile: () => new Promise(() => undefined) }), BlockKeys],
    content: blocksToDoc(blocks),
  });
}
const blocks = () => docToBlocks(editor.getJSON());
function outline() {
  const depths = new Map<string, number>();
  return blocks()
    .map((block) => {
      const depth = block.parentID ? depths.get(block.parentID)! + 1 : 0;
      depths.set(block.id, depth);
      return `${"  ".repeat(depth)}${signs[block.kind]} ${String(block.content.text ?? "")}`.trimEnd();
    })
    .join("\n");
}
/** Puts the cursor in a block's own words. */
function at(id: string, offset = 0) {
  const block = findBlock(editor.state.doc, id)!;
  const inside = block.node.firstChild?.type.name === "blockText" ? 2 : 1;
  editor.view.dispatch(
    editor.state.tr.setSelection(TextSelection.create(editor.state.doc, block.pos + inside + offset)),
  );
}
const run = (command: BlockCommand) => {
  const done = command(editor.state, editor.view.dispatch);
  editor.state.doc.check();
  return done;
};
function type(text: string) {
  for (const letter of text) {
    const { from, to } = editor.state.selection;
    const handled = editor.view.someProp("handleTextInput", (handle) =>
      handle(editor.view, from, to, letter, () => editor.state.tr.insertText(letter, from, to)),
    );
    if (!handled) editor.view.dispatch(editor.state.tr.insertText(letter, from, to));
  }
  editor.state.doc.check();
}

describe("nesting and moving", () => {
  it("nests under the item above, and back out again", () => {
    open("* a\n* b\n* c");
    at("b", 1);
    expect(run(nestBlock)).toBe(true);
    expect(outline()).toBe("* a\n  * b\n* c");
    expect(editor.state.selection.$from.parent.textContent).toBe("b");
    run(unnestBlock);
    expect(outline()).toBe("* a\n* b\n* c");
  });

  it("does not nest under plain text, or the first block", () => {
    open("p a\np b");
    at("a");
    expect(run(nestBlock)).toBe(false);
    at("b");
    expect(run(nestBlock)).toBe(false);
  });

  it("keeps the reading order when an item with others after it un-nests", () => {
    open("* a\n  * b\n  * c");
    at("b");
    run(unnestBlock);
    expect(outline()).toBe("* a\n* b\n  * c");
  });

  it("opens a closed toggle when a block goes into it", () => {
    open("t a\np b");
    editor.view.dispatch(editor.state.tr.setNodeAttribute(0, "open", false));
    at("b");
    run(nestBlock);
    expect(blocks()[0].props.open).toBe(true);
  });

  it("moves a block with what is inside it", () => {
    open("* a\n  p x\np b");
    at("b");
    run(moveBlock(-1));
    expect(outline()).toBe("p b\n* a\n  p x");
    run(moveBlock(1));
    expect(outline()).toBe("* a\n  p x\np b");
  });

  it("moves out of the parent at either end", () => {
    open("* a\n  p x\n  p y");
    at("x");
    run(moveBlock(-1));
    expect(outline()).toBe("p x\n* a\n  p y");
    at("y");
    run(moveBlock(1));
    expect(outline()).toBe("p x\n* a\np y");
    expect(run(moveBlock(1))).toBe(false);
  });

  it("drops a dragged block before, after or inside another", () => {
    open("* a\n  * b\nt c\np d");
    run(moveBlockTo("d", "a", "before"));
    expect(outline()).toBe("p d\n* a\n  * b\nt c");
    run(moveBlockTo("b", "c", "after"));
    expect(outline()).toBe("p d\n* a\nt c\n* b");
    editor.view.dispatch(editor.state.tr.setNodeAttribute(findBlock(editor.state.doc, "c")!.pos, "open", false));
    run(moveBlockTo("a", "c", "inside"));
    expect(outline()).toBe("p d\nt c\n  * a\n* b");
    expect(blocks()[1]).toMatchObject({ id: "c", props: { open: true } });
    expect(blocks().map((block) => block.id)).toEqual(["d", "c", "a", "b"]);
  });

  it("does not drop a block into itself, or into plain text", () => {
    open("* a\n  * b\np c");
    expect(run(moveBlockTo("a", "b", "after"))).toBe(false);
    expect(run(moveBlockTo("a", "a", "before"))).toBe(false);
    expect(run(moveBlockTo("a", "c", "inside"))).toBe(false);
  });

  it("undoes a move in one step", () => {
    open("p a\np b");
    at("b");
    run(moveBlock(-1));
    editor.commands.undo();
    expect(outline()).toBe("p a\np b");
  });
});

describe("changing a block", () => {
  it.each(["Text", "Heading", "BulletedList", "NumberedList", "Todo", "Quote", "Toggle", "Callout"] as const)(
    "turns into %s and keeps its words, ID and nested blocks",
    (kind) => {
      open("* a\n  p x");
      at("a", 1);
      run(turnInto({ kind }));
      expect(blocks().map((block) => [block.id, block.kind])).toEqual([
        ["a", kind],
        ["x", "Text"],
      ]);
      expect(editor.state.selection.$from.parent.textContent).toBe("a");
    },
  );

  it("switches the whole run between bullets and dashes", () => {
    open("* a\n* b\np c\n* d");
    at("b");
    run(setListMarker("dash"));
    expect(blocks().map((block) => block.props.marker)).toEqual(["dash", "dash", undefined, "bullet"]);
  });

  it("leaves an empty text block when the only block is deleted", () => {
    open("h a");
    at("a");
    run(deleteBlock);
    expect(outline()).toBe("p");
  });

  it("adds a block below, once", () => {
    open("p a\np b");
    at("a");
    run(addBlockBelow);
    run(addBlockBelow);
    expect(outline()).toBe("p a\np\np b");
  });
});

describe("Enter", () => {
  it("splits a list item and keeps nested blocks with the second half", () => {
    open("* onetwo\n  p x");
    at("onetwo", 3);
    run(splitBlockText);
    expect(outline()).toBe("* one\n* two\n  p x");
  });

  it("starts a nested item after an item that has some", () => {
    open("* a\n  * b");
    at("a", 1);
    run(splitBlockText);
    expect(outline()).toBe("* a\n  *\n  * b");
  });

  it("keeps the ID with the words when a line is added above", () => {
    open("* a");
    at("a", 0);
    run(splitBlockText);
    expect(outline()).toBe("*\n* a");
    expect(blocks()[1].id).toBe("a");
  });

  it("steps out of an empty item, then ends the list", () => {
    open("* a\n  *");
    at("empty-1");
    run(splitBlockText);
    expect(outline()).toBe("* a\n*");
    run(splitBlockText);
    expect(outline()).toBe("* a\np");
  });

  it("goes into a quote's contents, and below an image", () => {
    open("> a\ni b");
    at("a", 1);
    run(splitBlockText);
    expect(outline()).toBe("> a\n  p\ni b");
    at("b", 1);
    run(splitBlockText);
    expect(outline()).toBe("> a\n  p\ni b\np");
  });

  it("starts a new to-do unticked", () => {
    open("[] a");
    editor.view.dispatch(editor.state.tr.setNodeAttribute(0, "checked", true));
    at("a", 1);
    run(splitBlockText);
    expect(blocks().map((block) => block.props.checked)).toEqual([true, false]);
  });
});

describe("Backspace and Delete", () => {
  it("turns a styled block into text first, then joins it", () => {
    open("p a\n* b");
    at("b");
    run(backspaceAtStart);
    expect(outline()).toBe("p a\np b");
    run(backspaceAtStart);
    expect(outline()).toBe("p ab");
    expect(editor.state.selection.$from.parentOffset).toBe(1);
  });

  it("joins the first nested block with its parent's words", () => {
    open("* a\n  p b");
    at("b");
    run(backspaceAtStart);
    expect(outline()).toBe("* ab");
  });

  it("joins with the deepest block above", () => {
    open("* a\n  * b\np c");
    at("c");
    run(backspaceAtStart);
    expect(outline()).toBe("* a\n  * bc");
  });

  it("selects a divider before removing it", () => {
    open("-\np b");
    at("b");
    run(backspaceAtStart);
    expect(outline()).toBe("-\np b");
    editor.commands.deleteSelection();
    expect(outline()).toBe("p b");
  });

  it("joins the next item's words and keeps what is inside it", () => {
    open("p a\n* b\n  p x");
    at("a", 1);
    run(deleteAtEnd);
    expect(outline()).toBe("p ab\np x");
  });
});

describe("typing shortcuts", () => {
  it.each([
    ["# ", "Heading", { level: 1 }],
    ["## ", "Heading", { level: 2 }],
    ["### ", "Heading", { level: 3 }],
    ["* ", "BulletedList", { marker: "bullet" }],
    ["- ", "BulletedList", { marker: "dash" }],
    ["1. ", "NumberedList", {}],
    ["> ", "Quote", {}],
    ["[] ", "Todo", { checked: false }],
  ])("%s starts a %s", (keys, kind, props) => {
    open("p");
    at("empty-0");
    type(`${keys}Words`);
    expect(blocks()).toMatchObject([{ kind, props, content: { text: "Words" } }]);
  });

  it("--- adds a divider and a line to write on", () => {
    open("p");
    at("empty-0");
    type("---After");
    expect(outline()).toBe("-\np After");
  });
});

describe("pasting", () => {
  it("gives a copied block a new ID", () => {
    open("p a");
    const copy = editor.state.doc.firstChild!;
    editor.view.dispatch(editor.state.tr.insert(editor.state.doc.content.size, copy));
    const [first, second] = blocks();
    expect(first.id).toBe("a");
    expect(second.id).not.toBe("a");
  });

  it("reads lists, quotes and headings from other apps", () => {
    open("p");
    at("empty-0");
    editor.commands.setContent(
      cleanPastedHTML(
        "<h1>Title</h1><ul><li><p>One</p><ol><li>Two</li></ol></li></ul><blockquote><p>Said</p></blockquote><p>End</p>",
      ),
    );
    editor.state.doc.check();
    expect(outline()).toBe("h Title\n* One\n  1 Two\n> Said\np End");
  });

  it("keeps only web and mail links, whatever hides the address", () => {
    for (const href of [
      " javascript:alert(1)",
      "java\nscript:alert(1)",
      "\u0001javascript:alert(1)",
      "example.com/x",
    ]) {
      open("p");
      at("empty-0");
      const link = document.createElement("a");
      link.setAttribute("href", href);
      link.textContent = "words";
      editor.view.pasteHTML(cleanPastedHTML(`<p>${link.outerHTML}</p>`));
      expect(editor.view.dom.querySelector("a")).toBeNull();
      editor.view.pasteHTML(`<p>${link.outerHTML}</p>`);
      expect(editor.view.dom.querySelector("a")?.protocol).not.toBe("javascript:");
      expect(editor.getText()).toContain("words");
      editor.destroy();
    }
  });

  it("cuts and pastes a block it can't write, with everything in it", () => {
    editor = new Editor({
      element: document.createElement("div"),
      extensions: editorExtensions({ readFile: () => new Promise(() => undefined) }),
      content: blocksToDoc([
        { id: "v", parentID: null, kind: "View", content: {}, props: { filter: 1 }, extra: { viewID: "V1" } },
        { id: "in", parentID: "v", kind: "Text", content: { text: "inside" }, props: {} },
        { id: "z", parentID: null, kind: "Text", content: { text: "z" }, props: {} },
      ]),
    });
    const before = blocks();
    const { dom } = editor.view.serializeForClipboard(editor.state.doc.slice(0, editor.state.doc.firstChild!.nodeSize));
    editor.view.dispatch(editor.state.tr.delete(0, editor.state.doc.firstChild!.nodeSize));
    expect(outline()).toBe("p z");
    editor.commands.focus("end");
    editor.view.pasteHTML(cleanPastedHTML(dom.innerHTML));
    expect(blocks().filter((block) => block.id !== "z" && block.content.text !== "")).toEqual(before.slice(0, 2));
  });
});
