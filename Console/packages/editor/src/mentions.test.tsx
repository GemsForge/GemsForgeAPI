import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { createMemoryAdapter } from "./adapter";
import { BlockEditor } from "./BlockEditor";
import { blocksToDoc, docToBlocks } from "./convert";
import type { PageMentions } from "./mentions";
import type { EditorBlock } from "./model";
import { PageSession } from "./session";

configure({ asyncUtilTimeout: 4_000 });

const mention = { type: "mention", pageId: "p1", label: "Garden diary" };
const line: EditorBlock = {
  id: "a",
  parentID: null,
  kind: "Text",
  content: {
    text: "See Garden diary today",
    rich: [{ type: "text", text: "See " }, mention, { type: "text", text: " today" }],
  },
  props: {},
};
const words = (text: string): EditorBlock => ({ id: "a", parentID: null, kind: "Text", content: { text }, props: {} });

function somePages(names: Record<string, string | null> = { p1: "Garden diary", p2: "Seed box" }) {
  const listeners = new Set<() => void>();
  const open = vi.fn();
  const mentions: PageMentions = {
    search: (query) =>
      Object.entries(names).flatMap(([id, label]) =>
        label?.toLowerCase().includes(query.toLowerCase()) ? [{ id, label }] : [],
      ),
    title: (id) => names[id],
    href: (id) => `/p/${id}`,
    open,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  const rename = (id: string, name: string | null) => {
    names[id] = name;
    for (const listener of listeners) listener();
  };
  return { mentions, open, rename, listeners };
}

let session: PageSession | undefined;
function openSession(blocks: EditorBlock[], mentions?: PageMentions) {
  const adapter = createMemoryAdapter(blocks);
  const element = document.body.appendChild(document.createElement("div"));
  session = new PageSession(element, adapter, blocks, {}, () => undefined, undefined, mentions);
  return { adapter, element, session };
}
const write = (page: PageSession, text: string) => page.editor.view.dispatch(page.editor.state.tr.insertText(text));
const press = (page: PageSession, key: string) =>
  page.editor.view.someProp("handleKeyDown", (handle) =>
    handle(page.editor.view, new KeyboardEvent("keydown", { key })),
  ) === true;

beforeEach(() => {
  // jsdom has no layout.
  document.elementFromPoint = () => null;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
afterEach(() => {
  cleanup();
  session?.close();
  session = undefined;
  document.body.replaceChildren();
});

describe("a mention in a block", () => {
  it("is kept exactly, and never locks its block", () => {
    const doc = blocksToDoc([line]);
    expect(doc.content?.[0].type).toBe("paragraph");
    expect(docToBlocks(doc)).toEqual([line]);
  });

  it("gives way to newer plain words saved by something else", () => {
    const rewritten = { ...line, content: { ...line.content, text: "Rewritten" } };
    expect(docToBlocks(blocksToDoc([rewritten]))[0].content).toEqual({ text: "Rewritten" });
  });

  it("keeps no formatting of its own", () => {
    const { adapter, session: page } = openSession([line]);
    page.editor.commands.selectAll();
    page.editor.commands.toggleBold();
    page.close();
    return waitFor(() => expect((adapter.blocks()[0].content.rich as unknown[])[1]).toEqual(mention));
  });

  it("shows the page's name now without saving the page again", () => {
    const { mentions, rename, listeners } = somePages();
    const { adapter, element, session: page } = openSession([line], mentions);
    const link = element.querySelector("a.block-editor-mention")!;
    expect(link.getAttribute("href")).toBe("/p/p1");
    rename("p1", "Plot diary");
    expect(link.textContent).toBe("Plot diary");
    rename("p1", null);
    expect(link.textContent).toBe("Garden diary (not found)");
    expect(link.hasAttribute("href")).toBe(false);
    expect(page.hasUnsavedChanges).toBe(false);
    page.close();
    expect(adapter.steps).toEqual([]);
    expect(listeners.size).toBe(0);
  });

  it("opens its page on a click, and with Enter once it's selected", () => {
    const { mentions, open, rename } = somePages();
    const { element, session: page } = openSession([line], mentions);
    fireEvent.click(element.querySelector("a.block-editor-mention")!);
    expect(open).toHaveBeenCalledExactlyOnceWith("p1");
    const { state, view } = page.editor;
    view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, 5)));
    expect(press(page, "Enter")).toBe(true);
    expect(open).toHaveBeenCalledTimes(2);
    rename("p1", null);
    expect(press(page, "Enter")).toBe(true);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("is plain words in an app without pages", () => {
    const { element, session: page } = openSession([line]);
    expect(element.querySelector("a")).toBeNull();
    expect(element.textContent).toBe("See Garden diary today");
    write(page, " @Gar");
    expect(page.state.menu).toBeNull();
  });

  it("is its page's name when the line is copied or dragged out", () => {
    const { session: page } = openSession([line], somePages().mentions);
    expect(page.editor.getText()).toBe("See Garden diary today");
    const setData = vi.fn();
    page.startDrag("a", { setData, setDragImage: vi.fn() } as unknown as DataTransfer);
    expect(setData).toHaveBeenCalledWith("text/plain", "See Garden diary today");
  });
});

describe("the @ menu", () => {
  const typed = (text: string) => {
    const { session: page } = openSession([words("")], somePages().mentions);
    write(page, text);
    const { menu } = page.state;
    return menu && `${menu.sign}${menu.query}`;
  };

  it.each([
    ["@", "@"],
    ["See @gar", "@gar"],
    ["(@Seed box", "@Seed box"],
    ["mail@home", null],
    ["at @ noon", null],
    ["/head", "/head"],
    ["/x @y", "@y"],
    ["@y /x", "/x"],
  ])("after %j", (text, expected) => expect(typed(text)).toBe(expected));

  it("puts the page in place of the typed words, and saves its ID", async () => {
    const { adapter, session: page } = openSession([words("")], somePages().mentions);
    write(page, "See @gar");
    page.mention({ id: "p1", label: "Garden diary" });
    write(page, "today");
    expect(page.state.menu).toBeNull();
    page.close();
    await waitFor(() => expect(adapter.blocks()[0].content).toEqual(line.content));
  });

  it("closes with Escape until another @ is typed", () => {
    const { session: page } = openSession([words("")], somePages().mentions);
    write(page, "@g");
    expect(press(page, "Escape")).toBe(true);
    write(page, "a");
    expect(page.state.menu).toBeNull();
    write(page, " @s");
    expect(page.state.menu?.query).toBe("s");
    page.editor.view.dispatch(page.editor.state.tr.setSelection(TextSelection.create(page.editor.state.doc, 1)));
    expect(page.state.menu).toBeNull();
  });

  it("opens from Add block, and takes a choice from the keyboard", async () => {
    const { mentions } = somePages();
    const adapter = createMemoryAdapter([words("First")]);
    const view = render(<BlockEditor adapter={adapter} label="Page content" mentions={mentions} />);
    const page = await screen.findByRole("textbox", { name: "Page content" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Block actions" })).toHaveProperty("disabled", false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Add block" }));
    fireEvent.click(await screen.findByRole("option", { name: /Mention a page/ }));
    const menu = await screen.findByRole("listbox", { name: "Pages" });
    expect(
      within(menu)
        .getAllByRole("option")
        .map((item) => item.textContent),
    ).toEqual(["Garden diary", "Seed box"]);
    act(() => void fireEvent.keyDown(page, { key: "ArrowDown" }));
    await waitFor(() => expect(screen.getByRole("option", { selected: true }).textContent).toBe("Seed box"));
    act(() => void fireEvent.keyDown(page, { key: "Enter" }));
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    view.unmount();
    await waitFor(() =>
      expect(adapter.blocks()[1].content.rich).toEqual([
        { type: "mention", pageId: "p2", label: "Seed box" },
        { type: "text", text: " " },
      ]),
    );
  });
});
