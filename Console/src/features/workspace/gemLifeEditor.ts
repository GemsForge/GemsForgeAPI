import type { QueryClient } from "@tanstack/react-query";
import {
  EditorConflictError,
  stableJSON,
  type EditorAdapter,
  type EditorBlock,
  type Placement,
  type SaveStep,
} from "@gemsforge/editor";
import { api, APIError, type WorkspaceBlock, type WorkspaceBlockWrite } from "../../api";

/**
 * Connects the block editor to a Gem Life page. The API names each new block itself, so this keeps
 * the editor's ID beside the API's, along with the version every change must name.
 */
class PageEditorAdapter implements EditorAdapter {
  private readonly serverIDs = new Map<string, string>();
  private readonly versions = new Map<string, number>();
  private saving: Promise<void> = Promise.resolve();
  private draft: EditorBlock[] | undefined;
  /** A step sent without an answer: it may or may not have been saved. */
  private unanswered: SaveStep | undefined;

  constructor(private readonly pageID: string) {}

  async load() {
    await this.saving;
    const rows = await api.listPageBlocks(this.pageID);
    this.adoptUnanswered(rows);
    const editorIDs = new Map([...this.serverIDs].map(([editorID, serverID]) => [serverID, editorID]));
    const editorID = (serverID: string) => editorIDs.get(serverID) ?? serverID;
    this.versions.clear();
    return rows.map((row): EditorBlock => {
      const id = editorID(row.blockID);
      this.remember(id, row);
      return {
        id,
        parentID: row.parentBlockID === null ? null : editorID(row.parentBlockID),
        kind: row.kind,
        content: row.content,
        props: row.props,
        extra: { viewID: row.viewID, notebookID: row.notebookID },
      };
    });
  }

  async apply(step: SaveStep) {
    if (this.unanswered) this.adoptUnanswered(await api.listPageBlocks(this.pageID));
    try {
      await this.send(step);
    } catch (error) {
      if (!(error instanceof APIError)) throw error;
      if (error.status === 0) this.unanswered = step;
      if (error.status === 409 || error.status === 404) throw new EditorConflictError();
      if (error.status === 422 && "place" in step && !(await this.placeExists(step.place)))
        throw new EditorConflictError();
      throw error;
    }
  }

  async upload(file: File, kind: "Image" | "File") {
    const saved = await api.uploadImage(file, kind === "Image" ? "image" : "file", "Page", this.pageID);
    return { fileID: saved.id, name: saved.fileName ?? file.name, size: saved.byteSize ?? file.size };
  }

  readFile(fileID: string) {
    return api.getFileContent(fileID, new AbortController().signal);
  }

  keepDraft(blocks: EditorBlock[]) {
    this.draft = blocks;
  }

  takeDraft() {
    const { draft } = this;
    this.draft = undefined;
    return draft;
  }

  whileSaving(saving: Promise<void>) {
    this.saving = saving;
  }

  private remember(editorID: string, row: WorkspaceBlock) {
    this.serverIDs.set(editorID, row.blockID);
    this.versions.set(editorID, row.version);
  }

  private serverID(editorID: string) {
    return this.serverIDs.get(editorID) ?? editorID;
  }

  private write(step: Exclude<SaveStep, { type: "delete" }>): WorkspaceBlockWrite {
    if (step.type === "update") return step.changes;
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
      props,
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
    for (const editorID of [...this.versions.keys()])
      if (going.has(this.serverID(editorID))) {
        this.versions.delete(editorID);
        this.serverIDs.delete(editorID);
      }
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
  private adoptUnanswered(rows: WorkspaceBlock[]) {
    const step = this.unanswered;
    this.unanswered = undefined;
    if (!step || step.type === "delete") return;
    const sent = this.write(step);
    const matches = (row: WorkspaceBlock) =>
      (sent.kind === undefined || sent.kind === row.kind) &&
      (sent.content === undefined || stableJSON(sent.content) === stableJSON(row.content)) &&
      (sent.props === undefined || stableJSON(sent.props) === stableJSON(row.props)) &&
      (sent.parentBlockID === undefined || (sent.parentBlockID || null) === row.parentBlockID);
    if (step.type === "create" && !this.versions.has(step.block.id)) {
      const known = new Set([...this.versions.keys()].map((id) => this.serverID(id)));
      const row = rows.find((item) => !known.has(item.blockID) && matches(item));
      if (row) this.remember(step.block.id, row);
      return;
    }
    const id = step.type === "create" ? step.block.id : step.id;
    const row = rows.find((item) => item.blockID === this.serverID(id));
    if (row && row.version === (this.versions.get(id) ?? 0) + 1 && matches(row)) this.remember(id, row);
  }
}

const adapters = new WeakMap<QueryClient, Map<string, PageEditorAdapter>>();

/** The page's adapter. It outlives the screen, so unsaved words are still there when the page is opened again. */
export function pageEditorAdapter(client: QueryClient, pageID: string): EditorAdapter {
  const pages = adapters.get(client) ?? new Map<string, PageEditorAdapter>();
  adapters.set(client, pages);
  const adapter = pages.get(pageID) ?? new PageEditorAdapter(pageID);
  pages.set(pageID, adapter);
  return adapter;
}
