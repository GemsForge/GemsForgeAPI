import { describe, expect, it } from "vitest";
import { createMemoryAdapter, inReadingOrder, type EditorBlock } from "@gemsforge/editor";
import { markdownBlocks } from "./markdownBlocks";

/** Blocks as an outline: kind, words, then what is nested. */
const outline = (blocks: EditorBlock[], parentID: string | null = null): unknown[] =>
  blocks
    .filter((block) => block.parentID === parentID)
    .map((block) => {
      const nested = outline(blocks, block.id);
      return [block.kind, block.content.text ?? "", ...(nested.length > 0 ? [nested] : [])];
    });
const only = (markdown: string) => {
  const blocks = markdownBlocks(markdown);
  expect(blocks).toHaveLength(1);
  return blocks[0];
};

describe("markdownBlocks", () => {
  it("turns headings, words, quotes and lines into their blocks", () => {
    const blocks = markdownBlocks("# Camp\n\n##### Small\n\nBring *water*.\n\n---\n\n> Keep warm\n>\n> Stay dry");
    expect(outline(blocks)).toEqual([
      ["Heading", "Camp"],
      ["Heading", "Small"],
      ["Text", "Bring water."],
      ["Divider", ""],
      ["Quote", "Keep warm", [["Text", "Stay dry"]]],
    ]);
    expect(blocks.slice(0, 2).map((block) => block.props)).toEqual([{ level: 1 }, { level: 3 }]);
    expect(inReadingOrder(blocks)).toEqual(blocks);
  });

  it("keeps lists nested, with their dashes and ticks", () => {
    const blocks = markdownBlocks("- Pack\n  - Boots\n  - [x] Map\n\n* Cook\n\n3. Leave\n\n   Lock the door");
    expect(outline(blocks)).toEqual([
      [
        "BulletedList",
        "Pack",
        [
          ["BulletedList", "Boots"],
          ["Todo", "Map"],
        ],
      ],
      ["BulletedList", "Cook"],
      ["NumberedList", "Leave", [["Text", "Lock the door"]]],
    ]);
    expect(blocks.map((block) => block.props)).toEqual([
      { marker: "dash" },
      { marker: "dash" },
      { checked: true },
      { marker: "bullet" },
      {},
      {},
    ]);
  });

  it("keeps formatting, links and line breaks", () => {
    expect(only("Go **now, *fast*** ~~or~~ `later`\n[here](https://example.com/a)").content).toEqual({
      text: "Go now, fast or later\nhere",
      rich: [
        { type: "text", text: "Go " },
        { type: "text", text: "now, ", marks: [{ type: "bold" }] },
        { type: "text", text: "fast", marks: [{ type: "bold" }, { type: "italic" }] },
        { type: "text", text: " " },
        { type: "text", text: "or", marks: [{ type: "strike" }] },
        { type: "text", text: " " },
        { type: "text", text: "later", marks: [{ type: "code" }] },
        { type: "hardBreak" },
        { type: "text", text: "here", marks: [{ type: "link", attrs: { href: "https://example.com/a" } }] },
      ],
    });
    expect(only("[the map][m]\n\n[m]: https://example.com/m").content).toMatchObject({
      rich: [{ text: "the map", marks: [{ type: "link", attrs: { href: "https://example.com/m" } }] }],
    });
  });

  it("never links to an unsafe address, and writes it out instead", () => {
    for (const address of ["javascript:alert%281%29", "data:text/html,x", "/other/path", "//example.com/x"])
      expect(only(`[jump](${address})`).content).toEqual({ text: `jump (${address})` });
  });

  it("makes stored images blocks and leaves other sites' images as links", () => {
    const blocks = markdownBlocks(
      "Before ![Tent](/file-metadata/IMG_1/content) after\n\n![Far](https://example.com/far.png)",
    );
    expect(outline(blocks)).toEqual([
      ["Text", "Before "],
      ["Image", ""],
      ["Text", " after"],
      ["Text", "Far"],
    ]);
    expect(blocks[1].props).toEqual({ fileId: "IMG_1", name: "Tent" });
    expect(blocks[3].content.rich).toEqual([
      { type: "text", text: "Far", marks: [{ type: "link", attrs: { href: "https://example.com/far.png" } }] },
    ]);
  });

  it("keeps every character of what it has no block for", () => {
    const table = "| A | B |\n| - | - |\n| 1 | 2 |";
    const html = "<script>alert(1)</script>";
    expect(outline(markdownBlocks(`${table}\n\n${html}\n\n\`\`\`\nlet a = 1\n\n  b\n\`\`\``))).toEqual([
      ["Text", table],
      ["Text", html],
      ["Text", "let a = 1\n\n  b"],
    ]);
    expect(only("a <b>c</b>").content).toEqual({ text: "a <b>c</b>" });
    expect(only("[unused]: https://example.com/u").content).toEqual({ text: "[unused]: https://example.com/u" });
  });

  it("gives the same blocks each time, and none for an empty body", async () => {
    const markdown = "# One\r\n\r\n- two\r\n- three";
    expect(markdownBlocks(markdown)).toEqual(markdownBlocks(markdown.replaceAll("\r\n", "\n")));
    expect(markdownBlocks("")).toEqual([]);
    expect(await createMemoryAdapter(markdownBlocks(markdown)).load()).toHaveLength(3);
  });

  it("cuts long code and tables into blocks the API accepts, with every line", () => {
    const lines = Array.from({ length: 4000 }, (_, index) => `line ${index}`);
    const blocks = markdownBlocks("```\n" + lines.join("\n") + "\n```");
    expect(blocks.map((block) => block.content.text).join("\n")).toBe(lines.join("\n"));
    const table = markdownBlocks(["| a |", "|---|", ...lines.map((line) => `| ${line} |`)].join("\n"));
    for (const block of [...blocks, ...table])
      expect(new Blob([JSON.stringify(block.content)]).size).toBeLessThan(200_000);
  });

  it("keeps the language of a code fence", () => {
    expect(only("```sh\nls\n```").content.text).toBe("```sh\nls\n```");
  });
});
