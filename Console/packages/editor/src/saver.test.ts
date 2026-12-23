import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryAdapter, EditorConflictError } from "./adapter";
import { BlockSaver, type SaveStatus } from "./saver";
import type { EditorBlock } from "./model";

const block = (id: string, text = id): EditorBlock => ({
  id,
  parentID: null,
  kind: "Text",
  content: { text },
  props: {},
});

function setUp(saved: EditorBlock[]) {
  const adapter = createMemoryAdapter(saved);
  const page = { blocks: saved };
  const states: SaveStatus["state"][] = [];
  const saver = new BlockSaver(
    adapter,
    saved,
    () => page.blocks,
    (status) => states.push(status.state),
  );
  const edit = (blocks: EditorBlock[]) => {
    page.blocks = blocks;
    saver.changed();
  };
  return { adapter, saver, states, edit };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("BlockSaver", () => {
  it("saves once, after typing stops", async () => {
    const { adapter, edit, states } = setUp([block("a")]);
    edit([block("a", "on")]);
    await vi.advanceTimersByTimeAsync(500);
    edit([block("a", "one")]);
    await vi.advanceTimersByTimeAsync(700);
    expect(adapter.steps).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(100);
    expect(adapter.steps).toHaveLength(1);
    expect(adapter.blocks()).toEqual([block("a", "one")]);
    expect(states.at(-1)).toBe("saved");
  });

  it("saves what was typed while it was saving", async () => {
    const { adapter, edit, saver } = setUp([]);
    const apply = adapter.apply;
    vi.spyOn(adapter, "apply").mockImplementation(async (step) => {
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      return apply(step);
    });
    edit([block("a")]);
    void saver.flush();
    edit([block("a", "later")]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(adapter.blocks()).toEqual([block("a", "later")]);
    expect(saver.hasUnsavedChanges).toBe(false);
  });

  it("continues after a failure without repeating a step", async () => {
    const { adapter, edit, saver } = setUp([]);
    const apply = adapter.apply;
    vi.spyOn(adapter, "apply").mockImplementationOnce(apply).mockRejectedValueOnce(new Error("Offline"));
    edit([block("a"), block("b")]);
    await saver.flush();
    expect(saver.status).toEqual({ state: "error", message: "Offline" });
    await saver.flush();
    expect(adapter.steps.map((step) => step.type === "create" && step.block.id)).toEqual(["a", "b"]);
  });

  it("stops at a conflict until a version is chosen", async () => {
    const { adapter, edit, saver } = setUp([block("a")]);
    vi.spyOn(adapter, "apply").mockRejectedValueOnce(new EditorConflictError());
    edit([block("a", "mine")]);
    await saver.flush();
    edit([block("a", "mine too")]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(adapter.steps).toHaveLength(0);
    expect(saver.status.state).toBe("conflict");
    await saver.keepMine([block("a", "theirs"), block("b")]);
    expect(adapter.blocks()).toEqual([block("a", "mine too")]);
    expect(saver.status.state).toBe("saved");
  });

  it("saves on closing, and keeps a draft when that fails", async () => {
    const { adapter, edit, saver } = setUp([block("a")]);
    adapter.keepDraft = vi.fn();
    adapter.whileSaving = vi.fn();
    vi.spyOn(adapter, "apply").mockRejectedValue(new Error("Offline"));
    edit([block("a", "last")]);
    saver.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(adapter.whileSaving).toHaveBeenCalledOnce();
    expect(adapter.keepDraft).toHaveBeenCalledWith([block("a", "last")]);
  });

  it("finds out whether a step was saved before it reports the page as saved", async () => {
    const { adapter, edit, saver } = setUp([block("a"), block("b")]);
    const apply = adapter.apply;
    vi.spyOn(adapter, "apply").mockImplementationOnce(async (step) => {
      await apply(step);
      throw new Error("No answer");
    });
    adapter.wasSaved = vi.fn().mockResolvedValue(true);
    edit([block("a")]);
    await saver.flush();
    edit([block("a"), block("b")]);
    await saver.flush();
    expect(adapter.wasSaved).toHaveBeenCalledWith({ type: "delete", id: "b" });
    expect(adapter.blocks()).toEqual([block("a"), block("b")]);
    expect(saver.status.state).toBe("saved");
  });
});
