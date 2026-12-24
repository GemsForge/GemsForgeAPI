import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { applyStep, EditorConflictError, saveSteps, type EditorAdapter, type EditorBlock } from "@gemsforge/editor";
import { api, APIError, type WorkspaceBlock, type WorkspaceBlockWrite } from "../../api";
import { pageEditorAdapter } from "./gemLifeEditor";

/** A stand-in for the block routes: IDs, versions, order and nested deletes as the API does them. */
let rows: WorkspaceBlock[];
let nextID: number;
let adapter: EditorAdapter;

const row = (blockID: string, parentBlockID: string | null = null, text = blockID): WorkspaceBlock => ({
  blockID,
  parentBlockID,
  kind: "Toggle",
  content: { text },
  props: {},
  viewID: null,
  notebookID: null,
  version: 1,
});
const place = (item: WorkspaceBlock, { afterID, beforeID }: WorkspaceBlockWrite) => {
  const others = rows.filter((other) => other.blockID !== item.blockID);
  const anchor = others.findIndex((other) => other.blockID === (afterID ?? beforeID));
  if ((afterID ?? beforeID) && others[anchor]?.parentBlockID !== item.parentBlockID)
    throw new APIError("No place", 422);
  const at = afterID ? anchor + 1 : beforeID ? anchor : others.length;
  rows = [...others.slice(0, at), item, ...others.slice(at)];
};
const block = (id: string, parentID: string | null = null, text = id): EditorBlock => ({
  id,
  parentID,
  kind: "Toggle",
  content: { text },
  props: {},
  extra: { viewID: null, notebookID: null },
});
async function save(saved: EditorBlock[], next: EditorBlock[]) {
  let current = saved;
  for (const step of saveSteps(saved, next)) {
    await adapter.apply(step);
    current = applyStep(current, step);
  }
  return current;
}

/** Saves a step whose answer gets lost, then the rest, as the editor does. */
async function saveAfterLostAnswer(saved: EditorBlock[], next: EditorBlock[]) {
  const [step] = saveSteps(saved, next);
  await expect(adapter.apply(step)).rejects.toThrow("Cannot reach Gem Life.");
  expect(await adapter.wasSaved!(step)).toBe(true);
  return save(applyStep(saved, step), next);
}

beforeEach(() => {
  rows = [row("A"), row("B"), row("C", "A")];
  nextID = 1;
  adapter = pageEditorAdapter(new QueryClient(), "P1");
  vi.spyOn(api, "listPageBlocks").mockImplementation(async () => rows);
  vi.spyOn(api, "createPageBlock").mockImplementation(async (_pageID, input) => {
    const made = { ...row(`S${nextID}`), kind: input.kind, content: input.content!, props: input.props! };
    nextID += 1;
    made.parentBlockID = input.parentBlockID || null;
    place(made, input);
    return made;
  });
  vi.spyOn(api, "updateBlock").mockImplementation(async (blockID, input, version) => {
    const old = rows.find((item) => item.blockID === blockID);
    if (!old) throw new APIError("Not found", 404);
    if (old.version !== version) throw new APIError("Stale", 409);
    const { afterID, beforeID, parentBlockID, ...changes } = input;
    const made = { ...old, ...changes, version: version + 1 } as WorkspaceBlock;
    if (parentBlockID !== undefined) made.parentBlockID = parentBlockID || null;
    if (afterID || beforeID || parentBlockID !== undefined) place(made, input);
    else rows = rows.map((item) => (item === old ? made : item));
    return made;
  });
  vi.spyOn(api, "deleteBlock").mockImplementation(async (blockID) => {
    const gone = new Set([blockID]);
    for (const item of rows) if (item.parentBlockID && gone.has(item.parentBlockID)) gone.add(item.blockID);
    rows = rows.filter((item) => !gone.has(item.blockID));
    return null;
  });
});
afterEach(() => vi.restoreAllMocks());

describe("pageEditorAdapter", () => {
  it("creates, moves, edits and deletes with the API's own IDs, and reloads the same page", async () => {
    const saved = await adapter.load();
    const next = [block("new", null, "Fresh"), block("inner", "new"), block("B", "new"), block("A", null, "Edited")];
    await save(saved, next);
    expect(rows.map((item) => item.blockID).sort()).toEqual(["A", "B", "S1", "S2"]);
    const again = await adapter.load();
    const ordered = saveSteps(again, next);
    expect(ordered).toEqual([]);
  });

  it("keeps saving a block it made, through the version it got back", async () => {
    let saved = await adapter.load();
    saved = await save(saved, [...saved, block("new")]);
    await save(saved, [...saved.slice(0, -1), block("new", null, "More")]);
    expect(rows.find((item) => item.blockID === "S1")).toMatchObject({ version: 2, content: { text: "More" } });
  });

  it("saves the view a block shows, and clears it", async () => {
    const saved = await adapter.load();
    const [first, ...rest] = saved;
    const shown = [{ ...first, extra: { ...first.extra, viewID: "V1" } }, ...rest];
    const current = await save(saved, shown);
    expect(rows.find((item) => item.blockID === "A")).toMatchObject({ viewID: "V1", content: { text: "A" } });
    await save(current, saved);
    expect(api.updateBlock).toHaveBeenLastCalledWith("A", { viewID: "" }, 2);
  });

  it("reports a conflict when the block changed or went somewhere else", async () => {
    const saved = await adapter.load();
    rows = rows.map((item) => (item.blockID === "B" ? { ...item, version: 2 } : item));
    await expect(save(saved, [saved[0], block("B", null, "Mine"), saved[2]])).rejects.toThrow(EditorConflictError);
    rows = rows.filter((item) => item.blockID !== "B");
    await expect(save(saved, [saved[0], block("B", null, "Mine"), saved[2]])).rejects.toThrow(EditorConflictError);
  });

  it("reports a conflict when a neighbour was moved away", async () => {
    const saved = await adapter.load();
    rows = rows.map((item) => (item.blockID === "B" ? { ...item, parentBlockID: "A", version: 2 } : item));
    await expect(
      adapter.apply({ type: "create", block: block("new"), place: { parentID: null, afterID: "B" } }),
    ).rejects.toThrow(EditorConflictError);
    expect(saved).toHaveLength(3);
  });

  it("does not delete a block that someone added to elsewhere", async () => {
    await adapter.load();
    rows = [...rows, row("Theirs", "C")];
    await expect(adapter.apply({ type: "delete", id: "A" })).rejects.toThrow(EditorConflictError);
    expect(rows).toHaveLength(4);
  });

  it("does not add a block twice when the answer to the first try was lost", async () => {
    const saved = await adapter.load();
    const create = vi.mocked(api.createPageBlock);
    const real = create.getMockImplementation()!;
    create.mockImplementationOnce(async (...input) => {
      await real(...input);
      throw new APIError("Cannot reach Gem Life.", 0);
    });
    const next = [...saved, block("new")];
    await saveAfterLostAnswer(saved, next);
    expect(rows.filter((item) => item.blockID.startsWith("S"))).toHaveLength(1);
    expect(saveSteps(await adapter.load(), next)).toEqual([]);
  });

  it("does not see a conflict when the answer to an edit was lost", async () => {
    const saved = await adapter.load();
    const update = vi.mocked(api.updateBlock);
    const real = update.getMockImplementation()!;
    update.mockImplementationOnce(async (...input) => {
      await real(...input);
      throw new APIError("Cannot reach Gem Life.", 0);
    });
    const next = [saved[0], block("B", null, "Mine"), saved[2]];
    await saveAfterLostAnswer(saved, next);
    expect(rows.find((item) => item.blockID === "B")!.content).toEqual({ text: "Mine" });
  });

  it("waits for the last save before it loads the page again, and offers a draft once", async () => {
    await adapter.load();
    let finish = () => undefined as void;
    adapter.whileSaving!(new Promise<void>((resolve) => (finish = resolve)));
    const loading = adapter.load();
    rows = [row("Late")];
    finish();
    expect((await loading).map((item) => item.id)).toEqual(["Late"]);
    adapter.keepDraft!([block("draft")]);
    expect(adapter.takeDraft!()).toEqual([block("draft")]);
    expect(adapter.takeDraft!()).toBeUndefined();
  });

  it("knows a delete went through when only its answer was lost, and makes the block again after an undo", async () => {
    const saved = await adapter.load();
    const remove = vi.mocked(api.deleteBlock);
    const real = remove.getMockImplementation()!;
    remove.mockImplementationOnce(async (...input) => {
      await real(...input);
      throw new APIError("Cannot reach Gem Life.", 0);
    });
    const step = { type: "delete", id: "A" } as const;
    await expect(adapter.apply(step)).rejects.toThrow("Cannot reach Gem Life.");
    expect(await adapter.wasSaved!(step)).toBe(true);
    await save(applyStep(saved, step), saved);
    expect(rows).toHaveLength(3);
    expect(saveSteps(await adapter.load(), saved)).toEqual([]);
  });

  it("asks before leaving while a closed page has unsaved words", async () => {
    const asks = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(asks()).toBe(false);
    let finish = () => undefined as void;
    const saving = new Promise<void>((resolve) => (finish = resolve));
    adapter.whileSaving!(saving);
    expect(asks()).toBe(true);
    adapter.keepDraft!([block("draft")]);
    finish();
    await saving;
    await Promise.resolve();
    expect(asks()).toBe(true);
    adapter.takeDraft!();
    expect(asks()).toBe(false);
  });

  it("names a block that is too long to save", async () => {
    await adapter.load();
    vi.mocked(api.updateBlock).mockRejectedValueOnce(new APIError("Too large", 413));
    await expect(
      adapter.apply({ type: "update", id: "B", changes: { content: { text: "Long words" } } }),
    ).rejects.toThrow("The block that starts “Long words” is too long.");
  });

  it("does not add a block twice when the answer was cut off", async () => {
    const saved = await adapter.load();
    const create = vi.mocked(api.createPageBlock);
    const real = create.getMockImplementation()!;
    create.mockImplementationOnce(async (...input) => {
      await real(...input);
      throw new SyntaxError("Cannot reach Gem Life.");
    });
    await saveAfterLostAnswer(saved, [...saved, block("new")]);
    expect(rows.filter((item) => item.blockID.startsWith("S"))).toHaveLength(1);
  });
});
