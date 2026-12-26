// The editor on its own: no Gem Life code, no API, no database. Nothing written here is kept.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BlockEditor, createMemoryAdapter, type EditorBlock, type PageMentions } from "../src";
import "../src/editor.css";
import "./night.css";

const block = (
  id: string,
  kind: string,
  text: string,
  props: Record<string, unknown> = {},
  parentID: string | null = null,
): EditorBlock => ({ id, parentID, kind, content: { text }, props });

/** A simple table. `content.text` is the same words, with a tab between cells. */
const table = (id: string, rows: string[][], props: Record<string, unknown>): EditorBlock => ({
  ...block(id, "SimpleTable", rows.map((row) => row.join("\t")).join("\n"), props),
  content: {
    text: rows.map((row) => row.join("\t")).join("\n"),
    rows: rows.map((row) => row.map((text) => ({ text }))),
  },
});

// Made-up pages. A real app looks them up and opens them.
const pages = new Map([
  ["garden", "Garden diary"],
  ["seeds", "Seed box"],
]);
const mentions: PageMentions = {
  search: (query) =>
    [...pages]
      .filter(([, label]) => label.toLowerCase().includes(query.toLowerCase()))
      .map(([id, label]) => ({ id, label })),
  title: (id) => pages.get(id) ?? null,
  href: (id) => `#${id}`,
  open: (id) => {
    location.hash = id;
  },
  subscribe: () => () => undefined,
};

const adapter = createMemoryAdapter([
  block("intro", "Text", "This page uses only the editor package. Reload and it starts again."),
  {
    ...block("diary", "Text", ""),
    content: {
      text: "Last year is in Garden diary.",
      rich: [
        { type: "text", text: "Last year is in " },
        { type: "mention", pageId: "garden", label: "Garden diary" },
        { type: "text", text: "." },
      ],
    },
  },
  block("plan", "Heading", "Planting plan", { level: 1 }),
  block("beans", "BulletedList", "Beans", { marker: "bullet" }),
  block("runner", "BulletedList", "Runner beans, by the fence", { marker: "bullet" }, "beans"),
  block("peas", "BulletedList", "Peas", { marker: "bullet" }),
  block("one", "NumberedList", "Dig the bed"),
  block("two", "NumberedList", "Water it"),
  block("seeds", "Todo", "Order seeds", { checked: true }),
  block("quote", "Quote", "Sow in May, not before."),
  block("toggle", "Toggle", "What went wrong last year", { open: false }),
  block("slugs", "Text", "Slugs.", {}, "toggle"),
  block("tip", "Callout", "Water in the evening.", { icon: "💡" }),
  {
    ...block("colours", "Text", ""),
    content: {
      text: "Water the beans, never the leaves.",
      rich: [
        { type: "text", text: "Water the beans", marks: [{ type: "highlight", attrs: { color: "blue" } }] },
        { type: "text", text: ", " },
        { type: "text", text: "never", marks: [{ type: "bold" }, { type: "textColor", attrs: { color: "red" } }] },
        { type: "text", text: " the leaves." },
      ],
    },
  },
  block("frost", "Text", "Cover the peas before a frost.", { textColor: "purple", highlight: "purple" }),
  block(
    "code",
    "Code",
    '// How much water a bed needs\nfunc litres(for area: Double, dry: Bool) -> Double {\n    let perMetre = dry ? 12.5 : 8\n    return area * perMetre\n}\n\nprint("Water: \\(litres(for: 4, dry: true)) l")',
    { language: "swift", lineNumbers: true },
  ),
  table(
    "beds",
    [
      ["Bed", "Seed", "Sow", "Days", "Water", "Notes"],
      ["North", "Runner beans", "May", "60", "Every day", "By the fence"],
      ["South", "Peas", "March", "70", "Twice a week", "Net them early"],
      ["East", "Carrots", "April", "80", "Once a week", "Thin them in June"],
    ],
    { headerRow: true, headerColumn: true },
  ),
  block("line", "Divider", ""),
  block("future", "Timeline", "A block kind this editor doesn't know"),
]);

// The same kinds of blocks under a second theme: the saved names stay, and the colours change.
const night = createMemoryAdapter([
  {
    ...block("night-text", "Text", ""),
    content: {
      text: "The same names in a dark theme: gold, mint and a link.",
      rich: [
        { type: "text", text: "The same names in a dark theme: " },
        { type: "text", text: "gold", marks: [{ type: "textColor", attrs: { color: "gold" } }] },
        { type: "text", text: ", " },
        { type: "text", text: "mint", marks: [{ type: "highlight", attrs: { color: "mint" } }] },
        { type: "text", text: " and " },
        { type: "text", text: "a link", marks: [{ type: "link", attrs: { href: "https://example.com/" } }] },
        { type: "text", text: "." },
      ],
    },
  },
  block("night-block", "Callout", "A whole block in a colour.", { icon: "📌", highlight: "blue" }),
  block(
    "night-code",
    "Code",
    "interface Bed {\n  name: string;\n  litres: number;\n}\n\nconst dry = (beds: Bed[]) => beds.filter(({ litres }) => litres < 8); // too little",
    { language: "typescript" },
  ),
  table(
    "night-table",
    [
      ["Bed", "Litres"],
      ["North", "50"],
    ],
    { headerRow: true },
  ),
  block("night-old", "Code", "A language this editor doesn't know is plain text.", { language: "gemscript" }),
]);

// The same editor as a dashboard: blocks on a grid, each with its own size.
const dashboard = createMemoryAdapter([
  block("week", "Heading", "This week", { level: 1, grid: { width: 12 } }),
  block("sow", "Callout", "Sow the beans", { icon: "📌", grid: { width: 4, height: 3 } }),
  block("water", "Callout", "Water twice a day", { icon: "💡", grid: { width: 4, height: 3 } }),
  block("frost", "Callout", "Cover the peas if it freezes", { icon: "⚠️", grid: { width: 4, height: 3 } }),
  { id: "beds", parentID: null, kind: "Columns", content: {}, props: {} },
  { id: "beds-1", parentID: "beds", kind: "Columns", content: {}, props: { width: 8 } },
  block("north", "Heading", "North bed", { level: 2 }, "beds-1"),
  block("north-text", "Text", "Beans and peas, with the runner beans by the fence.", {}, "beds-1"),
  { id: "beds-2", parentID: "beds", kind: "Columns", content: {}, props: { width: 4 } },
  block("south", "Heading", "South bed", { level: 2 }, "beds-2"),
  block("south-todo", "Todo", "Dig it over", { checked: false }, "beds-2"),
  table(
    "jobs",
    [
      ["Job", "Who", "When"],
      ["Dig", "Ana", "Monday"],
      ["Sow", "Ben", "Friday"],
    ],
    { headerRow: true, grid: { width: 6 } },
  ),
]);

// And as a canvas: blocks anywhere, with arrows between them. The last two have no place yet.
const at = (x: number, y: number, width: number, height?: number) => ({
  canvas: { x, y, width, ...(height ? { height } : {}) },
});
const canvas = createMemoryAdapter([
  block("move", "Heading", "Moving the greenhouse", { level: 1, ...at(0, 0, 420) }),
  block("measure", "Note", "Measure the new spot", { color: "gold", ...at(0, 100, 220, 120) }),
  block("base", "Note", "Lay the base", { color: "mint", ...at(340, 100, 220, 120) }),
  block("glass", "Note", "Move the glass last", { color: "blue", ...at(340, 330, 220, 120) }),
  block("sand", "Todo", "Order sand and slabs", { checked: false }),
  block("help", "Todo", "Ask for two helpers", { checked: true }),
  table(
    "slabs",
    [
      ["Part", "Count"],
      ["Slabs", "12"],
      ["Sand, bags", "6"],
    ],
    { headerRow: true, ...at(640, 100, 300) },
  ),
  { ...block("a1", "Arrow", "if it is level"), props: { from: "measure", to: "base" } },
  { ...block("a2", "Arrow", ""), props: { from: "base", to: "glass" } },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <h1>Block editor demo</h1>
    <BlockEditor adapter={adapter} label="Demo page" mentions={mentions} />
    <h1>Second theme demo</h1>
    <div className="demo-night">
      <BlockEditor adapter={night} label="Demo night page" />
    </div>
    <h1>Dashboard demo</h1>
    <BlockEditor adapter={dashboard} label="Demo dashboard" layout="grid" />
    <h1>Canvas demo</h1>
    <BlockEditor adapter={canvas} label="Demo canvas" layout="canvas" />
  </StrictMode>,
);
