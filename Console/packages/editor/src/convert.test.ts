import { describe, expect, it } from "vitest";
import { Editor, getSchema } from "@tiptap/core";
import { blocksToDoc, docToBlocks, keepLockedBlocks } from "./convert";
import { blockKinds, safeLink, type EditorBlock } from "./model";
import { editorExtensions } from "./schema";

const schema = getSchema(editorExtensions({ readFile: () => Promise.reject(new Error("unused")) }));

/** Loads blocks into a real editor document and reads them back, as opening and saving a page does. */
function roundTrip(blocks: EditorBlock[]) {
  const doc = schema.nodeFromJSON(blocksToDoc(blocks));
  doc.check();
  return docToBlocks(doc.toJSON(), new Map(blocks.map((block) => [block.id, block])));
}

const make = (id: string, kind: string, props = {}, text = "Words", parentID: string | null = null): EditorBlock => ({
  id,
  parentID,
  kind,
  content: kind === "Divider" ? {} : { text },
  props,
});

/** Columns are more than one block; `layout.test.tsx` covers them. */
const singleKinds = blockKinds.filter((kind) => kind !== "Columns");
const samples: Record<(typeof singleKinds)[number], EditorBlock> = {
  Text: make("1", "Text"),
  Heading: make("2", "Heading", { level: 3 }),
  BulletedList: make("3", "BulletedList", { marker: "dash" }),
  NumberedList: make("4", "NumberedList"),
  Todo: make("5", "Todo", { checked: true }),
  Quote: make("6", "Quote"),
  Toggle: make("7", "Toggle", { open: false }),
  Callout: make("8", "Callout", { icon: "📌" }),
  Divider: make("9", "Divider"),
  Image: make("10", "Image", { fileId: "F1", name: "bean.png" }, "A bean"),
  Note: make("12", "Note", { color: "blue", canvas: { x: 20, y: -40, width: 220, height: 160 } }),
  Arrow: make("13", "Arrow", { from: "1", to: "2" }, "leads to"),
  Code: make("14", "Code", { language: "swift", lineNumbers: true }, "let gem = 1\n\n  print(gem)\n"),
  SimpleTable: {
    ...make("15", "SimpleTable", { headerRow: true, headerColumn: false }),
    content: {
      text: "Seed\tDays\nBean\t60",
      rows: [
        [{ text: "Seed" }, { text: "Days" }],
        [{ text: "Bean" }, { text: "60" }],
      ],
    },
  },
  File: make("11", "File", { fileId: "F2", name: "plan.pdf", size: 1200 }, "plan.pdf"),
};

describe("a page's blocks in the editor", () => {
  it.each(singleKinds)("keeps a %s block exactly", (kind) => {
    // A page of only arrows gets an empty line, so an arrow is checked with a block before it.
    const blocks = kind === "Arrow" ? [samples.Text, samples.Arrow] : [samples[kind]];
    expect(roundTrip(blocks)).toEqual(blocks);
  });

  it("keeps formatting, links and line breaks", () => {
    const rich = [
      { type: "text", text: "Sow " },
      { type: "text", text: "beans", marks: [{ type: "bold" }, { type: "italic" }] },
      { type: "hardBreak" },
      { type: "text", text: "Guide", marks: [{ type: "link", attrs: { href: "https://example.com/" } }] },
    ];
    const block = { ...samples.Text, content: { text: "Sow beans\nGuide", rich } };
    expect(roundTrip([block])[0].content.text).toBe("Sow beans\nGuide");
    expect(roundTrip(roundTrip([block]))).toEqual(roundTrip([block]));
    expect(JSON.stringify(roundTrip([block]))).toContain("https://example.com/");
  });

  it("keeps blocks nested in blocks", () => {
    const blocks = [
      make("a", "BulletedList", { marker: "bullet" }),
      make("b", "Todo", { checked: false }, "In a", "a"),
      make("c", "Text", {}, "In b", "b"),
      make("d", "Toggle", { open: true }),
      make("e", "Quote", {}, "In d", "d"),
    ];
    expect(roundTrip(blocks)).toEqual(blocks);
  });

  it("reads plain words saved before the editor existed", () => {
    expect(roundTrip([make("a", "Text", {}, "First\nSecond")])[0].content).toEqual({ text: "First\nSecond" });
  });

  it("prefers newer plain words over older formatting", () => {
    const content = { text: "New", rich: [{ type: "text", text: "Old", marks: [{ type: "bold" }] }] };
    expect(roundTrip([{ ...samples.Text, content }])[0].content).toEqual({ text: "New" });
  });

  it("hands back a block it doesn't know, with everything inside it", () => {
    const blocks = [
      { ...make("a", "View", { filter: [1] }), content: { odd: { deep: true } }, extra: { viewID: "V1" } },
      make("b", "Mystery", {}, "Inside", "a"),
      make("c", "Text", {}, "Inside too", "b"),
      { ...samples.Text, content: { text: "x", rich: [{ type: "mention", attrs: { id: "P" } }] } },
    ];
    expect(roundTrip(blocks)).toEqual(blocks);
  });

  it("keeps settings and fields that belong to the app", () => {
    const block = { ...make("a", "Text", { grid: { column: 2 } }), extra: { viewID: null } };
    block.content = { ...block.content, source: "import" } as never;
    expect(roundTrip([block])).toEqual([block]);
  });

  it("shows blocks saved inside a text block right after it", () => {
    const result = roundTrip([make("a", "Text"), make("b", "Text", {}, "Child", "a"), make("c", "Text")]);
    expect(result.map(({ id, parentID }) => [id, parentID])).toEqual([
      ["a", null],
      ["b", null],
      ["c", null],
    ]);
  });

  it("drops the link but keeps the words when a link isn't web or mail", () => {
    const rich = [{ type: "text", text: "Hi", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }] }];
    expect(roundTrip([{ ...samples.Text, content: { text: "Hi", rich } }])[0].content).toEqual({ text: "Hi" });
  });
});

describe("safeLink", () => {
  it.each(["javascript:alert(1)", "data:text/html,x", "file:///etc", "//evil.example", "/local", "", null])(
    "refuses %s",
    (link) => expect(safeLink(link)).toBeNull(),
  );
  it("accepts web and mail links", () => {
    expect(safeLink("https://example.com/a")).toBe("https://example.com/a");
    expect(safeLink("mailto:a@example.com")).toBe("mailto:a@example.com");
  });

  describe("line breaks and settings", () => {
    const page = (block: EditorBlock) =>
      new Editor({
        extensions: editorExtensions({ readFile: () => Promise.reject(new Error()) }),
        content: blocksToDoc([block]),
      });

    it("keeps a line break that was formatted with the words around it", () => {
      const editor = page({ id: "a", parentID: null, kind: "Text", content: { text: "one\ntwo" }, props: {} });
      editor.commands.selectAll();
      editor.commands.toggleBold();
      const [saved] = docToBlocks(editor.getJSON());
      expect(saved.content.text).toBe("one\ntwo");
      expect(blocksToDoc([saved]).content![0].type).toBe("paragraph");
      expect(docToBlocks(blocksToDoc([saved]))).toEqual([saved]);
      editor.destroy();
    });

    it("drops only the settings of the block's own kinds", () => {
      const old: EditorBlock = {
        id: "a",
        parentID: null,
        kind: "Heading",
        content: { text: "x" },
        props: { level: 2, size: 2, name: "n", grid: 1 },
      };
      const doc = blocksToDoc([{ ...old, kind: "Text" }]);
      expect(docToBlocks(doc, new Map([["a", old]]))[0].props).toEqual({ size: 2, name: "n", grid: 1 });
    });
  });

  describe("keepLockedBlocks", () => {
    const block = (id: string, kind = "Text", parentID: string | null = null, props = {}): EditorBlock => ({
      id,
      parentID,
      kind,
      content: { text: id },
      props,
    });

    it("takes the saved version of a block it can't write, and brings along a new one", () => {
      const base = [block("a"), block("v", "View"), block("t", "Toggle")];
      const mine = [block("t", "Toggle"), block("v", "View"), block("a", "Quote")];
      const saved = [
        block("a", "Todo"),
        block("w", "View"),
        block("in", "Text", "w"),
        block("v", "View", null, { filter: 1 }),
        block("t", "Toggle"),
        block("x", "View", "t"),
      ];
      expect(keepLockedBlocks(mine, base, saved)).toEqual([
        block("t", "Toggle"),
        block("x", "View", "t"),
        block("v", "View", null, { filter: 1 }),
        block("a", "Quote"),
        block("w", "View"),
        block("in", "Text", "w"),
      ]);
    });

    it("keeps a block that was moved out of a locked one elsewhere", () => {
      const base = [block("col", "Embed"), block("c", "Text", "col"), block("z")];
      const saved = [block("col", "Embed"), block("c"), block("z")];
      expect(
        keepLockedBlocks([block("col", "Embed"), block("c", "Text", "col"), block("z", "Quote")], base, saved),
      ).toEqual([block("col", "Embed"), block("c"), block("z", "Quote")]);
    });

    it("leaves out a block that was deleted here", () => {
      const base = [block("a"), block("v", "View")];
      expect(keepLockedBlocks([block("a")], base, base)).toEqual([block("a")]);
    });
  });
});
