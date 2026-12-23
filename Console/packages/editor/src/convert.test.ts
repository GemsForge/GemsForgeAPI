import { describe, expect, it } from "vitest";
import { getSchema } from "@tiptap/core";
import { blocksToDoc, docToBlocks } from "./convert";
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

const samples: Record<(typeof blockKinds)[number], EditorBlock> = {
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
  File: make("11", "File", { fileId: "F2", name: "plan.pdf", size: 1200 }, "plan.pdf"),
};

describe("a page's blocks in the editor", () => {
  it.each(blockKinds)("keeps a %s block exactly", (kind) => {
    expect(roundTrip([samples[kind]])).toEqual([samples[kind]]);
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
});
