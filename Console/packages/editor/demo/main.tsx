// The editor on its own: no Gem Life code, no API, no database. Nothing written here is kept.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BlockEditor, createMemoryAdapter, type EditorBlock, type PageMentions } from "../src";
import "../src/editor.css";

const block = (
  id: string,
  kind: string,
  text: string,
  props: Record<string, unknown> = {},
  parentID: string | null = null,
): EditorBlock => ({ id, parentID, kind, content: { text }, props });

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
  block("line", "Divider", ""),
  block("future", "Timeline", "A block kind this editor doesn't know"),
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <h1>Block editor demo</h1>
    <BlockEditor adapter={adapter} label="Demo page" mentions={mentions} />
  </StrictMode>,
);
