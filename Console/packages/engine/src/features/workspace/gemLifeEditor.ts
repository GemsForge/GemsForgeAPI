import type { QueryClient } from "@tanstack/react-query";
import {
  applyStep,
  EditorConflictError,
  inReadingOrder,
  stableJSON,
  type EditorAdapter,
  type EditorBlock,
  type Placement,
  type SaveStep,
} from "@gemsforge/editor";
import { api, APIError, type WorkspaceBlock, type WorkspaceBlockWrite, type WorkspacePage } from "../../api";
import { onHubRefresh } from "../../data/hubRefresh";
import { recordBodyQueryKeys } from "../../data/recordBodyQueries";
import { workspaceQueryKeys } from "../../data/workspaceQueries";
import { markdownBlocks } from "./markdownBlocks";

/** Pages closed with words that aren't saved yet. Leaving the app then asks first. */
const unsavedPages = new Set<object>();
const askBeforeLeaving = (event: BeforeUnloadEvent) => event.preventDefault();

function markUnsaved(page: object, unsaved: boolean) {
  if (unsaved) unsavedPages.add(page);
  else unsavedPages.delete(page);
  if (unsavedPages.size > 0) window.addEventListener("beforeunload", askBeforeLeaving);
  else window.removeEventListener("beforeunload", askBeforeLeaving);
}

/**
 * Resolves once no closed page is still saving, or after a few seconds. Moving to the other app waits
 * for it; words that still aren't saved then make the browser ask before it leaves.
 */
export async function whenPagesSaved(patience = 5_000) {
  // A page closes, and starts its last save, in the same render that asks to leave.
  await Promise.resolve();
  const until = Date.now() + patience;
  while (unsavedPages.size > 0 && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
}

/** The start of a block's words, to name it in a message. */
const opening = (content: Record<string, unknown> | undefined) =>
  String(content?.text ?? "")
    .trim()
    .slice(0, 40);

/** The records a block points at, as the API takes them. An empty ID clears one that was set. */
const links = (extra: Record<string, unknown> | undefined) =>
  Object.fromEntries(
    (["viewID", "notebookID"] as const).flatMap((key) => {
      const value = extra?.[key];
      return value === undefined ? [] : [[key, typeof value === "string" ? value : ""]];
    }),
  ) as Pick<WorkspaceBlockWrite, "viewID" | "notebookID">;

/** An arrow names the two blocks it joins in its props, so they change with the IDs (#704). */
function withEnds(props: Record<string, unknown>, idOf: (id: string) => string) {
  const next = { ...props };
  for (const end of ["from", "to"]) if (typeof props[end] === "string") next[end] = idOf(props[end]);
  return next;
}

/**
 * Connects the block editor to a Gem Life page. The API names each new block itself, so this keeps
 * the editor's ID beside the API's, along with the version every change must name.
 */
class PageEditorAdapter implements EditorAdapter {
  private readonly serverIDs = new Map<string, string>();
  private readonly versions = new Map<string, number>();
  protected saving: Promise<void> = Promise.resolve();
  private draft: EditorBlock[] | undefined;
  /** A step sent without an answer: it may or may not have been saved. */
  private unanswered: SaveStep | undefined;

  constructor(
    protected readonly client: QueryClient,
    protected pageID: string,
  ) {}

  async load() {
    await this.saving;
    return this.loadPage();
  }

  protected async loadPage() {
    const rows = await api.listPageBlocks(this.pageID);
    this.adoptUnanswered(rows);
    const editorIDs = new Map([...this.serverIDs].map(([editorID, serverID]) => [serverID, editorID]));
    const editorID = (serverID: string) => editorIDs.get(serverID) ?? serverID;
    const saved = new Set(rows.map((row) => row.blockID));
    // An end that is gone has no ID here, so an arrow kept by this window is saved again with its block's new one.
    const endID = (serverID: string) => (saved.has(serverID) ? editorID(serverID) : "");
    this.versions.clear();
    return rows.map((row): EditorBlock => {
      const id = editorID(row.blockID);
      this.remember(id, row);
      return {
        id,
        parentID: row.parentBlockID === null ? null : editorID(row.parentBlockID),
        kind: row.kind,
        content: row.content,
        props: row.kind === "Arrow" ? withEnds(row.props, endID) : row.props,
        extra: { viewID: row.viewID, notebookID: row.notebookID },
      };
    });
  }

  async apply(step: SaveStep) {
    try {
      await this.send(step);
      this.changed("none");
    } catch (error) {
      if (error instanceof EditorConflictError) throw error;
      // No answer, a broken one or a server failure: the step may have been saved.
      if (!(error instanceof APIError) || error.status === 0 || error.status >= 500) this.unanswered = step;
      if (!(error instanceof APIError)) throw error;
      if (error.status === 413 && step.type !== "move" && step.type !== "delete") {
        const { content } = step.type === "create" ? step.block : step.changes;
        throw new Error(`The block that starts “${opening(content)}” is too long. Split it into smaller blocks.`);
      }
      if (error.status === 409 || error.status === 404) throw new EditorConflictError();
      if (error.status === 422 && "place" in step && !(await this.placeExists(step.place)))
        throw new EditorConflictError();
      throw error;
    }
  }

  async wasSaved(step: SaveStep): Promise<boolean> {
    if (this.unanswered !== step) return false;
    return this.adoptUnanswered(await api.listPageBlocks(this.pageID));
  }

  async upload(file: File, kind: "Image" | "File") {
    return this.uploadFor(file, kind, "Page", this.pageID);
  }

  protected async uploadFor(file: File, kind: "Image" | "File", ownerType: string, ownerID: string) {
    const saved = await api.uploadImage(file, kind === "Image" ? "image" : "file", ownerType, ownerID);
    return { fileID: saved.id, name: saved.fileName ?? file.name, size: saved.byteSize ?? file.size };
  }

  readFile(fileID: string) {
    return api.getFileContent(fileID, new AbortController().signal);
  }

  onChangedElsewhere(listener: () => void) {
    let stopped = false;
    const stop = onHubRefresh(() => {
      void this.isOld().then(
        (isOld) => isOld && !stopped && listener(),
        () => undefined, // No answer: the next refresh asks again.
      );
    });
    return () => {
      stopped = true;
      stop();
    };
  }

  /** Whether the saved page differs from what this editor last loaded or saved. */
  protected async isOld() {
    const saved = () => new Map([...this.versions].map(([editorID, version]) => [this.serverID(editorID), version]));
    const before = JSON.stringify([...saved()]);
    const rows = await api.listPageBlocks(this.pageID);
    const known = saved();
    // Saved from here while the answer was on its way, so the answer says nothing about other windows.
    if (JSON.stringify([...known]) !== before) return false;
    return rows.length !== known.size || rows.some((row) => known.get(row.blockID) !== row.version);
  }

  keepDraft(blocks: EditorBlock[]) {
    this.draft = blocks;
    markUnsaved(this, true);
  }

  takeDraft() {
    const { draft } = this;
    this.draft = undefined;
    markUnsaved(this, false);
    return draft;
  }

  whileSaving(saving: Promise<void>) {
    this.saving = saving;
    markUnsaved(this, true);
    void saving.finally(() => {
      markUnsaved(this, this.draft !== undefined);
      // The next screen may have asked for these before the last words were saved.
      this.changed("active");
    });
  }

  /** What other screens show of this page's text is old now. */
  protected changed(refetchType: "none" | "active") {
    void this.client.invalidateQueries({ queryKey: workspaceQueryKeys.backlinks, refetchType });
  }

  protected remember(editorID: string, row: WorkspaceBlock) {
    this.serverIDs.set(editorID, row.blockID);
    this.versions.set(editorID, row.version);
  }

  private forget(editorID: string) {
    this.versions.delete(editorID);
    this.serverIDs.delete(editorID);
  }

  protected serverID(editorID: string) {
    return this.serverIDs.get(editorID) ?? editorID;
  }

  private write(step: Exclude<SaveStep, { type: "delete" }>): WorkspaceBlockWrite {
    // Only an ID this page knows is changed, so the props of any other block go through as they are.
    const toServer = (id: string) => this.serverID(id);
    if (step.type === "update") {
      const { extra, props, ...changes } = step.changes;
      return { ...changes, ...(props ? { props: withEnds(props, toServer) } : {}), ...links(extra) };
    }
    const { parentID, afterID, beforeID } = step.place;
    const place = {
      parentBlockID: parentID === null ? "" : this.serverID(parentID),
      ...(afterID === undefined ? {} : { afterID: this.serverID(afterID) }),
      ...(beforeID === undefined ? {} : { beforeID: this.serverID(beforeID) }),
    };
    if (step.type === "move") return place;
    const { kind, content, props, extra } = step.block;
    return {
      kind,
      content,
      props: withEnds(props, toServer),
      ...(typeof extra?.viewID === "string" ? { viewID: extra.viewID } : {}),
      ...(typeof extra?.notebookID === "string" ? { notebookID: extra.notebookID } : {}),
      ...place,
    };
  }

  private async send(step: SaveStep) {
    if (step.type === "delete") return this.remove(step.id);
    if (step.type === "create" && !this.versions.has(step.block.id)) {
      const change = this.write(step);
      this.remember(step.block.id, await api.createPageBlock(this.pageID, { ...change, kind: step.block.kind }));
      return;
    }
    const id = step.type === "create" ? step.block.id : step.id;
    const version = this.versions.get(id);
    if (version === undefined) throw new EditorConflictError();
    this.remember(id, await api.updateBlock(this.serverID(id), this.write(step), version));
  }

  /** The API deletes everything nested in a block, so first check nothing in it was added or edited elsewhere. */
  private async remove(id: string) {
    const rows = await api.listPageBlocks(this.pageID);
    const known = new Map([...this.versions].map(([editorID, version]) => [this.serverID(editorID), version]));
    const going = new Set([this.serverID(id)]);
    let size = 0;
    while (size !== going.size) {
      size = going.size;
      for (const row of rows) if (row.parentBlockID !== null && going.has(row.parentBlockID)) going.add(row.blockID);
    }
    const found = rows.filter((row) => going.has(row.blockID));
    if (found.some((row) => known.get(row.blockID) !== row.version)) throw new EditorConflictError();
    const block = found.find((row) => row.blockID === this.serverID(id));
    if (block) await api.deleteBlock(block.blockID, block.version);
    for (const editorID of [...this.versions.keys()]) if (going.has(this.serverID(editorID))) this.forget(editorID);
  }

  private async placeExists({ parentID, afterID, beforeID }: Placement) {
    const parents = new Map(
      (await api.listPageBlocks(this.pageID)).map((row) => [row.blockID, row.parentBlockID] as const),
    );
    const parent = parentID === null ? null : this.serverID(parentID);
    return (
      (parent === null || parents.has(parent)) &&
      [afterID, beforeID].every((id) => id === undefined || parents.get(this.serverID(id)) === parent)
    );
  }

  /** After a lost answer, finds out from the saved page whether the step was saved, so it isn't done twice. */
  private adoptUnanswered(rows: WorkspaceBlock[]): boolean {
    const step = this.unanswered;
    this.unanswered = undefined;
    if (!step) return false;
    if (step.type === "delete") {
      const left = new Set(rows.map((row) => row.blockID));
      if (left.has(this.serverID(step.id))) return false;
      for (const id of [...this.versions.keys()]) if (!left.has(this.serverID(id))) this.forget(id);
      return true;
    }
    const sent = this.write(step);
    const matches = (row: WorkspaceBlock) =>
      (sent.kind === undefined || sent.kind === row.kind) &&
      (sent.content === undefined || stableJSON(sent.content) === stableJSON(row.content)) &&
      (sent.props === undefined || stableJSON(sent.props) === stableJSON(row.props)) &&
      (sent.viewID === undefined || (sent.viewID || null) === row.viewID) &&
      (sent.notebookID === undefined || (sent.notebookID || null) === row.notebookID) &&
      (sent.parentBlockID === undefined || (sent.parentBlockID || null) === row.parentBlockID);
    if (step.type === "create" && !this.versions.has(step.block.id)) {
      const known = new Set([...this.versions.keys()].map((id) => this.serverID(id)));
      const row = rows.find((item) => !known.has(item.blockID) && matches(item));
      if (row) this.remember(step.block.id, row);
      return row !== undefined;
    }
    const id = step.type === "create" ? step.block.id : step.id;
    const row = rows.find((item) => item.blockID === this.serverID(id));
    if (!row || row.version !== (this.versions.get(id) ?? 0) + 1 || !matches(row)) return false;
    this.remember(id, row);
    return true;
  }
}

/**
 * Connects the block editor to a record's text (#702). Until its first edit that is the record's Markdown
 * body, shown as blocks and left as it is. The first edit makes the record's own page, with every block
 * and the edit in one request; from then on it is a page like any other.
 */
export class RecordEditorAdapter extends PageEditorAdapter {
  private title = "";
  /** The Markdown body as blocks, while the record has no page. */
  private start: { baseRevision: number; blocks: EditorBlock[] } | undefined;
  /** A first edit sent without an answer: its page may or may not have been made. */
  private unansweredPage: { step: SaveStep; blocks: EditorBlock[] } | undefined;

  constructor(
    client: QueryClient,
    private readonly tableName: string,
    private readonly recordID: string,
  ) {
    super(client, "");
  }

  /** What the record is called: its page takes this name. */
  setTitle(title: string) {
    // The API takes at most 500 characters.
    this.title = title.trim().slice(0, 500);
  }

  override async load() {
    await this.saving;
    const body = await api.getRecordBody(this.tableName, this.recordID);
    if (body.pageID) {
      if (this.unansweredPage) await this.adoptPage(body.pageID);
      return this.openPage(body.pageID);
    }
    this.pageID = "";
    this.unansweredPage = undefined;
    this.start = { baseRevision: body.revision, blocks: markdownBlocks(body.markdown) };
    return this.start.blocks;
  }

  protected override async isOld() {
    if (!this.start) return super.isOld();
    const body = await api.getRecordBody(this.tableName, this.recordID);
    return Boolean(body.pageID) || body.revision !== this.start.baseRevision;
  }

  override async apply(step: SaveStep) {
    if (!this.start) return super.apply(step);
    const { baseRevision } = this.start;
    const blocks = inReadingOrder(applyStep(this.start.blocks, step));
    try {
      const made = await api.createRecordPage(this.tableName, this.recordID, {
        title: this.title || "Untitled",
        baseRevision,
        blocks: blocks.map(({ id, parentID, kind, content, props, extra }) => ({
          id,
          ...(parentID === null ? {} : { parentID }),
          kind,
          content,
          props,
          ...links(extra),
        })),
      });
      this.usePage(made.page.pageID, blocks, made.blocks);
      this.client.setQueryData<WorkspacePage[]>(workspaceQueryKeys.pages, (pages) => pages && [...pages, made.page]);
      this.changed("none");
    } catch (error) {
      if (!(error instanceof APIError) || error.status === 0 || error.status >= 500)
        this.unansweredPage = { step, blocks };
      else if (error.status === 409) throw new EditorConflictError();
      throw error;
    }
  }

  override async wasSaved(step: SaveStep) {
    if (this.unansweredPage?.step !== step) return super.wasSaved(step);
    const { pageID } = await api.getRecordBody(this.tableName, this.recordID);
    if (pageID) return this.adoptPage(pageID);
    this.unansweredPage = undefined;
    return false;
  }

  override async upload(file: File, kind: "Image" | "File") {
    // A record's files belong to the record, which has no page yet when the first one is added.
    return this.uploadFor(file, kind, `RecordBody.${this.tableName}`, this.recordID);
  }

  protected override changed(refetchType: "none" | "active") {
    super.changed(refetchType);
    void this.client.invalidateQueries({ queryKey: recordBodyQueryKeys.excerpts(this.tableName), refetchType });
  }

  private openPage(pageID: string) {
    this.pageID = pageID;
    this.start = undefined;
    return this.loadPage();
  }

  /** Goes on with the page just made: the blocks keep the editor's IDs beside the API's. */
  private usePage(pageID: string, blocks: readonly EditorBlock[], rows: readonly WorkspaceBlock[]) {
    this.pageID = pageID;
    this.start = undefined;
    this.unansweredPage = undefined;
    blocks.forEach((block, index) => this.remember(block.id, rows[index]));
  }

  /** After a lost answer, whether the record's page is the one this editor sent. */
  private async adoptPage(pageID: string) {
    const sent = this.unansweredPage?.blocks ?? [];
    this.unansweredPage = undefined;
    const rows = await api.listPageBlocks(pageID);
    const saved = inReadingOrder(
      rows.map(({ blockID, parentBlockID, kind, content, props }) => ({
        id: blockID,
        parentID: parentBlockID,
        kind,
        content,
        props,
      })),
    );
    const sentIDs = new Map(sent.map((block, index) => [block.id, saved[index]?.id]));
    const isSame =
      saved.length === sent.length &&
      sent.every((block, index) => {
        const row = saved[index];
        return (
          block.kind === row.kind &&
          stableJSON(block.content) === stableJSON(row.content) &&
          stableJSON(block.props) === stableJSON(row.props) &&
          (block.parentID === null ? null : sentIDs.get(block.parentID)) === row.parentID
        );
      });
    if (!isSame) return false;
    const byID = new Map(rows.map((row) => [row.blockID, row]));
    this.usePage(
      pageID,
      sent,
      saved.map((block) => byID.get(block.id)!),
    );
    void this.client.invalidateQueries({ queryKey: workspaceQueryKeys.pages });
    return true;
  }
}

const adapters = new WeakMap<QueryClient, Map<string, PageEditorAdapter>>();

function keptAdapter<Adapter extends PageEditorAdapter>(client: QueryClient, key: string, make: () => Adapter) {
  const kept = adapters.get(client) ?? new Map<string, PageEditorAdapter>();
  adapters.set(client, kept);
  const adapter = (kept.get(key) as Adapter | undefined) ?? make();
  kept.set(key, adapter);
  return adapter;
}

/** The page's adapter. It outlives the screen, so unsaved words are still there when the page is opened again. */
export const pageEditorAdapter = (client: QueryClient, pageID: string): EditorAdapter =>
  keptAdapter(client, `page:${pageID}`, () => new PageEditorAdapter(client, pageID));

/** The adapter for a record's text, kept in the same way. */
export const recordEditorAdapter = (client: QueryClient, tableName: string, recordID: string): RecordEditorAdapter =>
  keptAdapter(
    client,
    `record:${JSON.stringify([tableName, recordID])}`,
    () => new RecordEditorAdapter(client, tableName, recordID),
  );
