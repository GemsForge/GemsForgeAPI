import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BlockEditor } from "./BlockEditor";
import { createMemoryAdapter, EditorConflictError } from "./adapter";
import type { EditorBlock } from "./model";

// Finding by role is slow in jsdom, and slower still while other tests run.
configure({ asyncUtilTimeout: 4_000 });

const block = (id: string, kind = "Text", props = {}): EditorBlock => ({
  id,
  parentID: null,
  kind,
  content: { text: id },
  props,
});
/** The writing area is on the page a moment before React has drawn the tools that work on it. */
const toolsReady = () =>
  waitFor(() => expect(screen.getByRole("button", { name: "Block actions" })).toHaveProperty("disabled", false));
async function open(blocks: EditorBlock[]) {
  const adapter = createMemoryAdapter(blocks);
  const view = render(<BlockEditor adapter={adapter} label="Page content" />);
  const page = await screen.findByRole("textbox", { name: "Page content" });
  await toolsReady();
  return { adapter, page, ...view };
}

beforeEach(() => {
  // jsdom has no layout.
  document.elementFromPoint = () => null;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("BlockEditor", () => {
  it("adds a block from the menu and saves it when the editor closes", async () => {
    const { adapter, page, unmount } = await open([block("First")]);
    fireEvent.click(screen.getByRole("button", { name: "Add block" }));
    const menu = await screen.findByRole("listbox", { name: "Blocks" });
    expect(within(menu).getAllByRole("option")).toHaveLength(19);
    expect(page.getAttribute("aria-activedescendant")).toBe(within(menu).getAllByRole("option")[0].id);
    fireEvent.click(within(menu).getByRole("option", { name: /To-do/ }));
    expect(await screen.findByRole("checkbox", { name: "To-do" })).toBeTruthy();
    unmount();
    await waitFor(() => expect(adapter.blocks().map((item) => item.kind)).toEqual(["Text", "Todo"]));
  });

  it("keeps every page tool off until the editor can use it", async () => {
    const firstDrawn = new Promise<HTMLElement>((resolve) => {
      const watcher = new MutationObserver(() => {
        const tools = screen.queryByRole("group", { name: "Page tools" });
        if (!tools) return;
        watcher.disconnect();
        // Read now: a moment later the editor is there.
        resolve(tools.cloneNode(true) as HTMLElement);
      });
      watcher.observe(document.body, { childList: true, subtree: true });
    });
    render(<BlockEditor adapter={createMemoryAdapter([block("First")])} label="Page content" />);
    const early = within(await firstDrawn).getAllByRole("button");
    expect(early.map((tool) => tool.textContent)).toContain("+ Add block");
    expect(early.filter((tool) => !(tool as HTMLButtonElement).disabled)).toEqual([]);
    await toolsReady();
    for (const name of ["Add block", "Bold", "Italic", "Underline", "Strikethrough", "Inline code"])
      expect(screen.getByRole("button", { name })).toHaveProperty("disabled", false);
  });

  it("chooses a block with the keyboard, and Escape closes the menu", async () => {
    const { page } = await open([block("First")]);
    fireEvent.click(screen.getByRole("button", { name: "Add block" }));
    await screen.findByRole("listbox");
    fireEvent.keyDown(page, { key: "ArrowDown" });
    await waitFor(() => expect(screen.getByRole("option", { selected: true }).textContent).toContain("Heading 1"));
    fireEvent.keyDown(page, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
  });

  it("moves a block from Block actions", async () => {
    const { adapter, unmount } = await open([block("a"), block("b")]);
    fireEvent.click(screen.getByRole("button", { name: "Block actions" }));
    const menu = screen.getByRole("menu", { name: "Block actions" });
    expect(within(menu).getByRole("menuitem", { name: "Move up" })).toHaveProperty("disabled", true);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Move down" }));
    unmount();
    await waitFor(() => expect(adapter.blocks().map((item) => item.id)).toEqual(["b", "a"]));
  });

  it("ticks a to-do", async () => {
    const { adapter, unmount } = await open([block("Water", "Todo", { checked: false })]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Water" }));
    unmount();
    await waitFor(() => expect(adapter.blocks()[0].props.checked).toBe(true));
  });

  it("does not save a page that was only opened", async () => {
    const { adapter, unmount } = await open([block("Old", "Mystery"), block("Text")]);
    unmount();
    await Promise.resolve();
    expect(adapter.steps).toEqual([]);
  });

  it("shows a read-only page without its tools, where to-dos can still be ticked", async () => {
    const adapter = createMemoryAdapter([block("First"), block("Water", "Todo", { checked: false })]);
    const view = render(<BlockEditor adapter={adapter} label="Page content" isReadOnly />);
    const page = await screen.findByRole("group", { name: "Page content" });
    expect(page.getAttribute("contenteditable")).toBe("false");
    expect(screen.queryByRole("button", { name: "Add block" })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Water" }));
    view.rerender(<BlockEditor adapter={adapter} label="Page content" />);
    expect(await screen.findByRole("textbox", { name: "Page content" })).toBeTruthy();
    expect(screen.getByRole("checkbox", { name: "Water" })).toHaveProperty("checked", true);
    expect(adapter.blocks()[1].props.checked).toBe(true);
  });

  it("loads a page again when it changed elsewhere, but never over unsaved words", async () => {
    let changed = () => undefined as void;
    let blocks = [block("Mine", "Todo", { checked: false })];
    const adapter = {
      ...createMemoryAdapter(),
      load: () => Promise.resolve(blocks),
      apply: () => new Promise<void>(() => undefined),
      onChangedElsewhere: (listener: () => void) => {
        changed = listener;
        return () => undefined;
      },
    };
    render(<BlockEditor adapter={adapter} label="Page content" />);
    await screen.findByRole("checkbox", { name: "Mine" });
    // The page listens for changes from the same moment.
    await toolsReady();
    blocks = [block("Theirs", "Todo", { checked: false })];
    act(() => changed());
    const theirs = await screen.findByRole("checkbox", { name: "Theirs" });
    await toolsReady();
    fireEvent.click(theirs);
    blocks = [block("Later", "Todo", { checked: false })];
    act(() => changed());
    await act(() => Promise.resolve());
    expect(screen.getByRole("checkbox", { name: "Theirs" })).toHaveProperty("checked", true);
  });

  it("asks which version to keep when the page changed somewhere else", async () => {
    const { adapter } = await open([block("Water", "Todo", { checked: false })]);
    vi.spyOn(adapter, "apply").mockRejectedValueOnce(new EditorConflictError());
    vi.spyOn(adapter, "load").mockResolvedValue([block("Theirs")]);
    fireEvent.click(screen.getByRole("checkbox"));
    const notice = await screen.findByRole("alert", {}, { timeout: 3_000 });
    fireEvent.click(within(notice).getByRole("button", { name: "Use saved" }));
    expect(await screen.findByText("Theirs")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(adapter.steps).toEqual([]);
  });

  it("offers to try again when the page can't be loaded", async () => {
    const adapter = createMemoryAdapter([block("Here")]);
    vi.spyOn(adapter, "load").mockRejectedValueOnce(new Error("Offline"));
    render(<BlockEditor adapter={adapter} label="Page content" />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Here")).toBeTruthy();
  });

  it("uploads a file and says why when one is refused", async () => {
    const { adapter, container, unmount } = await open([block("a")]);
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const upload = vi.spyOn(adapter, "upload").mockRejectedValueOnce(new Error("Too large"));
    fireEvent.change(input, { target: { files: [new File(["x"], "bean.png", { type: "image/png" })] } });
    expect((await screen.findByRole("alert")).textContent).toContain("bean.png: Too large");
    upload.mockRestore();
    fireEvent.change(input, { target: { files: [new File(["x"], "bean.png", { type: "image/png" })] } });
    await waitFor(() => expect(container.querySelector('[data-kind="Image"]')).toBeTruthy());
    unmount();
    await waitFor(() => expect(adapter.blocks()[1]).toMatchObject({ kind: "Image", props: { name: "bean.png" } }));
  });

  it("offers the app's file action on a block that has a file, and on no other", async () => {
    const run = vi.fn();
    const image = { ...block(""), kind: "Image" as const, props: { fileId: "file-1", name: "bean.png" } };
    const { rerender } = render(
      <BlockEditor
        adapter={createMemoryAdapter([image])}
        label="Page content"
        fileAction={{ label: "Original…", run }}
      />,
    );
    await screen.findByRole("textbox");
    await toolsReady();
    fireEvent.click(screen.getByRole("button", { name: "Block actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Original…" }));
    expect(run).toHaveBeenCalledWith({ fileID: "file-1", name: "bean.png" });
    rerender(
      <BlockEditor
        adapter={createMemoryAdapter([block("words")])}
        label="Page content"
        fileAction={{ label: "Original…", run }}
      />,
    );
    await screen.findByText("words");
    await toolsReady();
    fireEvent.click(screen.getByRole("button", { name: "Block actions" }));
    const menu = screen.getByRole("menu", { name: "Block actions" });
    expect(within(menu).queryByRole("menuitem", { name: "Original…" })).toBeNull();
  });

  it("loads a page again when coming back to it", async () => {
    const first = createMemoryAdapter([block("old")]);
    const second = createMemoryAdapter();
    second.load = () => new Promise(() => {});
    const { rerender } = render(<BlockEditor adapter={first} label="Page content" />);
    await screen.findByRole("textbox");
    rerender(<BlockEditor adapter={second} label="Page content" />);
    await first.apply({ type: "update", id: "old", changes: { content: { text: "newer" } } });
    rerender(<BlockEditor adapter={first} label="Page content" />);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect((await screen.findByRole("textbox")).textContent).toBe("newer");
  });

  it("keeps a view added elsewhere when this page's words are kept", async () => {
    const { adapter, page } = await open([block("a", "Todo", { checked: false })]);
    const apply = adapter.apply;
    vi.spyOn(adapter, "apply").mockRejectedValueOnce(new EditorConflictError());
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.blur(page);
    const keep = await screen.findByRole("button", { name: "Keep mine" });
    await apply({ type: "create", block: block("v", "View"), place: { parentID: null, afterID: "a" } });
    fireEvent.click(keep);
    await waitFor(() => expect(adapter.blocks()).toEqual([block("a", "Todo", { checked: true }), block("v", "View")]));
    expect(page.textContent).toContain("View block, kept as it is");
  });

  it.each(["Keep mine", "Use saved"])("can't undo back to the other version after %s", async (choice) => {
    const { adapter, page } = await open([block("a", "Todo", { checked: false })]);
    const apply = adapter.apply;
    vi.spyOn(adapter, "apply").mockRejectedValueOnce(new EditorConflictError());
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.blur(page);
    const button = await screen.findByRole("button", { name: choice });
    await apply({ type: "create", block: block("v", "View"), place: { parentID: null, afterID: "a" } });
    fireEvent.click(button);
    await waitFor(() => expect(page.textContent).toContain("View block, kept as it is"));
    await waitFor(() => expect(screen.queryByRole("button", { name: choice })).toBeNull());
    fireEvent.keyDown(page, { key: "z", ctrlKey: true });
    fireEvent.keyDown(page, { key: "z", metaKey: true });
    fireEvent.blur(page);
    expect(page.textContent).toContain("View block, kept as it is");
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.blur(page);
    const checked = choice === "Use saved";
    await waitFor(() => expect(adapter.blocks()).toEqual([block("a", "Todo", { checked }), block("v", "View")]));
  });
});
