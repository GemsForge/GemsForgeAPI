import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { blocksToMarkdown, markdownToBlocks } from "../lib/markdown.mjs";

const one = (markdown) => {
  const blocks = markdownToBlocks(markdown);
  assert.equal(blocks.length, 1, JSON.stringify(blocks));
  return blocks[0];
};
const words = (markdown) => one(markdown).content;
const stored = (blocks) => blocks.map(({ id, parentID, ...block }) => ({ ...block, blockID: id, parentBlockID: parentID }));
const outline = (markdown) => markdownToBlocks(markdown).map(({ id, parentID, kind, content }) => [id, parentID, kind, content.text]);

describe("Markdown to blocks", () => {
  test("makes each kind with the editor's own settings", () => {
    assert.deepEqual(one("## Week one ##"), { id: "1", kind: "Heading", content: { text: "Week one" }, props: { level: 2 } });
    assert.equal(one("##### Deep").props.level, 3);
    assert.deepEqual(one("* Sow"), { id: "1", kind: "BulletedList", content: { text: "Sow" }, props: { marker: "bullet" } });
    assert.deepEqual(one("3) Water"), { id: "1", kind: "NumberedList", content: { text: "Water" }, props: {} });
    assert.deepEqual(one("- [X] Buy seed").props, { checked: true });
    assert.deepEqual(one("- [ ] Buy seed").props, { checked: false });
    assert.deepEqual(one("> Dig\n> deep"), { id: "1", kind: "Quote", content: { text: "Dig deep" }, props: {} });
    assert.deepEqual(one("> [!WARNING]\n> Frost"), { id: "1", kind: "Callout", content: { text: "Frost" }, props: { icon: "⚠️" } });
    assert.deepEqual(one("* * *"), { id: "1", kind: "Divider", content: {}, props: {} });
    assert.deepEqual(one("```Swift\nlet beds = 4\n\n  # not a heading\n```"), {
      id: "1", kind: "Code", content: { text: "let beds = 4\n\n  # not a heading" }, props: { language: "swift" },
    });
  });

  test("makes a simple table, with the plain words beside the cells", () => {
    assert.deepEqual(one("| Seed | Days |\n|:---|---:|\n| **Bean** | 60 |\n| A\\|B |"), {
      id: "1",
      kind: "SimpleTable",
      content: {
        text: "Seed\tDays\nBean\t60\nA|B\t",
        rows: [
          [{ text: "Seed" }, { text: "Days" }],
          [{ text: "Bean", rich: [{ type: "text", text: "Bean", marks: [{ type: "bold" }] }] }, { text: "60" }],
          [{ text: "A|B" }, { text: "" }],
        ],
      },
      props: { headerRow: true, headerColumn: false },
    });
    assert.equal(one("Beans | peas, either is fine").kind, "Text");
  });

  test("nests what is indented, and parents come first", () => {
    assert.deepEqual(outline("- One\n  - Two\n    1. Three\n- Four\n\n  A paragraph in four\n\nAfter"), [
      ["1", undefined, "BulletedList", "One"], ["2", "1", "BulletedList", "Two"], ["3", "2", "NumberedList", "Three"],
      ["4", undefined, "BulletedList", "Four"], ["5", "4", "Text", "A paragraph in four"], ["6", undefined, "Text", "After"],
    ]);
    assert.deepEqual(outline("> Plan\n> - Dig"), [["1", undefined, "Quote", "Plan"], ["2", "1", "BulletedList", "Dig"]]);
  });

  test("keeps formatting, links and chosen line breaks", () => {
    assert.deepEqual(words("Sow **beans *now***  \nsee [the guide](https://example.com/a_(b)) `x*y`"), {
      text: "Sow beans now\nsee the guide x*y",
      rich: [
        { type: "text", text: "Sow " },
        { type: "text", text: "beans ", marks: [{ type: "bold" }] },
        { type: "text", text: "now", marks: [{ type: "bold" }, { type: "italic" }] },
        { type: "hardBreak" },
        { type: "text", text: "see " },
        { type: "text", text: "the guide", marks: [{ type: "link", attrs: { href: "https://example.com/a_(b)" } }] },
        { type: "text", text: " " },
        { type: "text", text: "x*y", marks: [{ type: "code" }] },
      ],
    });
  });

  test("keeps bold inside italic", () => {
    assert.deepEqual(words("*a **b***").rich, [
      { type: "text", text: "a ", marks: [{ type: "italic" }] },
      { type: "text", text: "b", marks: [{ type: "italic" }, { type: "bold" }] },
    ]);
  });

  test("leaves what isn't formatting alone", () => {
    for (const text of ["snake_case_word", "2 * 3 * 4", "a ** b", "<b>html</b>", "[not a link] (here)", "Costs $5 - $6", "#hashtag"]) {
      assert.deepEqual(words(text), { text }, text);
    }
    assert.deepEqual(words("\\*plain\\* \\# x"), { text: "*plain* # x" });
  });

  test("never makes a link that could run something", () => {
    for (const href of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "/app"]) assert.deepEqual(words(`[Press](${href})`), { text: "Press" });
  });

  test("the plain words are always those of the formatted ones", () => {
    const sample = "A **b** _c_ ~~d~~ `e` [f](https://example.com)\\\ng ***h*** ![i](https://example.com/i.png)";
    const { text, rich } = words(sample);
    assert.equal(rich.map((node) => (node.type === "hardBreak" ? "\n" : node.text)).join(""), text);
  });

  test("nothing makes nothing, and a long text is quick", () => {
    assert.deepEqual(markdownToBlocks(" \n\n"), []);
    const start = performance.now();
    markdownToBlocks("**a _b [c](d `e ".repeat(20_000).slice(0, 300_000));
    markdownToBlocks("- x\n".repeat(20_000));
    for (const part of ["**b**", "****", "`", "``a", "*a **b", "_a", "[a](", "[a", "~~a", "\\", "| a "]) markdownToBlocks(`*a${part.repeat(5_000)}`);
    assert.ok(performance.now() - start < 3000);
  });
});

describe("Blocks to Markdown", () => {
  test("gives back what was written", () => {
    const markdown = "# Plan\n\nSow **beans** and ***peas*** by [the fence](https://example.com/f).\n\n- One\n  - Two\n- [x] Done\n\n1. First\n   ```js\n   let a = 1\n\n     b\n   ```\n2. Second\n\n   In second\n\n> Quote\n>\n> - In it\n\n| Seed | Days |\n| --- | --- |\n| A\\|B | 60 |\n\n---\n\nEnd";
    const blocks = markdownToBlocks(markdown);
    const again = markdownToBlocks(blocksToMarkdown(stored(blocks)));
    assert.deepEqual(again, blocks);
  });

  test("keeps a backslash before a pipe inside its table cell", () => {
    const row = (...cells) => cells.map((text) => ({ text }));
    const table = { kind: "SimpleTable", blockID: "1", content: { text: "", rows: [row("Path", "Use"), row("a\\|b", "C:\\")] }, props: {} };
    assert.deepEqual(one(blocksToMarkdown([table])).content.rows, table.content.rows);
  });

  test("names what Markdown can't hold", () => {
    const blocks = [
      { kind: "Image", content: { text: "" }, props: { name: "bean.png" } }, { kind: "File", content: { text: "plan.pdf" }, props: {} },
      { kind: "View", content: {}, props: {} }, { kind: "Hologram", content: { text: "x" }, props: {} },
      { kind: "Text", content: { text: "See Plan", rich: [{ type: "text", text: "See " }, { type: "mention", pageId: "P", label: "Plan" }] }, props: {} },
    ].map((block, index) => ({ ...block, blockID: String(index) }));
    assert.equal(blocksToMarkdown(blocks), "[Picture: bean.png]\n\n[File: plan.pdf]\n\n[A table or board from the app]\n\n[A block from the app: x]\n\nSee @Plan");
  });
});

// The Chat page has the same converter in Swift (Sources/Services/PageMarkdown.swift, #869). Its tests read this file too.
describe("The cases shared with the app", () => {
  const cases = JSON.parse(readFileSync(new URL("markdown-cases.json", import.meta.url), "utf8"));

  test("make the same blocks, and the same Markdown again", () => {
    for (const { markdown, blocks, again } of cases.toBlocks) {
      assert.deepEqual(markdownToBlocks(markdown), blocks, markdown);
      assert.equal(blocksToMarkdown(stored(blocks)), again, markdown);
    }
  });

  test("read the same", () => {
    for (const { blocks, markdown } of cases.toMarkdown) assert.equal(blocksToMarkdown(blocks), markdown);
  });
});
