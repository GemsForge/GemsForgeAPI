import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryAdapter } from "./adapter";
import type { AppBlocks } from "./appBlocks";
import { BlockEditor } from "./BlockEditor";
import { blocksToDoc, docToBlocks, keepLockedBlocks } from "./convert";
import type { EditorBlock } from "./model";
import { applyStep, saveSteps } from "./sync";

configure({ asyncUtilTimeout: 4_000 });

const card = (id: string, props = {}, extra = {}): EditorBlock => ({
  id,
  parentID: null,
  kind: "Metric",
  content: {},
  props: { card: "Meter", ...props },
  extra,
});
const text = (id: string): EditorBlock => ({ id, parentID: null, kind: "Text", content: { text: id }, props: {} });
const isCard = (block: EditorBlock) => block.kind === "Metric" && block.props.card !== undefined;

const cards: AppBlocks = {
  matches: isCard,
  choices: [{ label: "Meter card", words: "limit", block: { kind: "Metric", props: { card: "Meter" } } }],
  size: (block) => (block.props.size === "S" ? "S" : "M"),
  text: () => "Meter card",
  render: (block, change) => (
    <button
      type="button"
      onClick={() => change({ props: { ...block.props, size: "S" }, extra: { ...block.extra, viewID: "V1" } })}
    >
      {`Card ${String(block.props.size ?? "new")}`}
    </button>
  ),
};

beforeEach(() => {
  // jsdom has no layout.
  document.elementFromPoint = () => null;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
afterEach(cleanup);

describe("blocks the app draws", () => {
  it("keeps the block's data and place through the editor", () => {
    const blocks = [text("a"), card("c", { used: "spent" }, { viewID: "V1" }), text("b")];
    const previous = new Map(blocks.map((block) => [block.id, block]));
    expect(docToBlocks(blocksToDoc(blocks, isCard), previous)).toEqual(blocks);
  });

  it("stays locked in an app that doesn't draw it", () => {
    expect(blocksToDoc([card("c")]).content?.[0].type).toBe("unknownBlock");
  });

  it("belongs to this page when the owner keeps their version", () => {
    const base = [card("c")];
    const mine = [card("c", { size: "S" })];
    const saved = [card("c", { size: "L" })];
    expect(keepLockedBlocks(mine, base, saved, isCard)).toEqual(mine);
  });

  it("saves only the links that changed", () => {
    const saved = [card("c", {}, { viewID: "V1", notebookID: null })];
    expect(saveSteps(saved, [card("c", {}, { viewID: "V1" })])).toEqual([]);
    const steps = saveSteps(saved, [card("c", {}, { viewID: "V2" })]);
    expect(steps).toEqual([{ type: "update", id: "c", changes: { extra: { viewID: "V2" } } }]);
    expect(applyStep(saved, steps[0])[0].extra).toEqual({ viewID: "V2", notebookID: null });
  });

  it("is added from the slash menu, drawn by the app and saved with its changes", async () => {
    const adapter = createMemoryAdapter([text("First")]);
    const { unmount } = render(<BlockEditor adapter={adapter} label="Page content" appBlocks={cards} layout="grid" />);
    await screen.findByRole("textbox", { name: "Page content" });
    // The writing area is on the page a moment before React has drawn the tools that work on it.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Block actions" })).toHaveProperty("disabled", false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add block" }));
    const menu = await screen.findByRole("listbox", { name: "Blocks" });
    expect(within(menu).getAllByRole("option")).toHaveLength(15);
    fireEvent.click(within(menu).getByRole("option", { name: "Meter card" }));
    const button = await screen.findByRole("button", { name: "Card new" });
    expect(button.closest("[data-kind='App']")).toHaveAttribute("data-size", "M");
    fireEvent.click(button);
    expect(await screen.findByRole("button", { name: "Card S" })).toBeInTheDocument();
    expect(button.closest("[data-kind='App']")).toHaveAttribute("data-size", "S");
    unmount();
    await waitFor(() => expect(adapter.blocks().map((item) => item.kind)).toEqual(["Text", "Metric"]));
    expect(adapter.blocks()[1]).toMatchObject({ props: { card: "Meter", size: "S" }, extra: { viewID: "V1" } });
  });

  it("moves and deletes like any other block", async () => {
    const adapter = createMemoryAdapter([text("First"), card("c")]);
    const { container, unmount } = render(<BlockEditor adapter={adapter} label="Page content" appBlocks={cards} />);
    const shown = await waitFor(() => {
      const found = container.querySelector<HTMLElement>("[data-kind='App']");
      expect(found).not.toBeNull();
      return found!;
    });
    fireEvent.mouseMove(shown);
    fireEvent.click(container.querySelector(".block-editor-grip")!);
    fireEvent.click(await screen.findByRole("menuitem", { name: /Move up/ }));
    expect(await screen.findByRole("button", { name: "Card new" })).toBeInTheDocument();
    unmount();
    await waitFor(() => expect(adapter.blocks().map((item) => item.kind)).toEqual(["Metric", "Text"]));
  });
});
