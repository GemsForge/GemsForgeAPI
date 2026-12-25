import { applyStep, type SaveStep } from "./sync";
import type { EditorBlock } from "./model";

export interface UploadedFile {
  fileID: string;
  name: string;
  size: number;
}

/** Everything the editor needs from the app around it. Each app writes its own. */
export interface EditorAdapter {
  load(): Promise<EditorBlock[]>;
  /** Saves one step. Throws `EditorConflictError` when the page changed somewhere else. */
  apply(step: SaveStep): Promise<void>;
  /** Asked before saving again after a step failed: was it saved after all, with only its answer lost? */
  wasSaved?(step: SaveStep): Promise<boolean>;
  upload(file: File, kind: "Image" | "File"): Promise<UploadedFile>;
  readFile(fileID: string): Promise<Blob>;
  /**
   * Calls back when the saved page is no longer the one shown, because another window or app changed it.
   * Returns how to stop. The editor then loads the page again, unless there are unsaved words in it.
   */
  onChangedElsewhere?(listener: () => void): () => void;
  /** Called when the editor closes with changes that couldn't be saved, so reopening can offer them. */
  keepDraft?(blocks: EditorBlock[]): void;
  /** Returns the kept draft once, then forgets it. */
  takeDraft?(): EditorBlock[] | undefined;
  /** Called when the editor closes while saving, so the app can wait before it loads the page again. */
  whileSaving?(saving: Promise<void>): void;
}

export class EditorConflictError extends Error {
  constructor(message = "This page changed somewhere else.") {
    super(message);
    this.name = "EditorConflictError";
  }
}

/** Keeps the page in memory only: for demos and tests. */
export function createMemoryAdapter(
  initial: EditorBlock[] = [],
): EditorAdapter & { blocks(): EditorBlock[]; steps: SaveStep[] } {
  let blocks = initial;
  const files = new Map<string, File>();
  const steps: SaveStep[] = [];
  return {
    steps,
    blocks: () => blocks,
    load: () => Promise.resolve(blocks),
    apply: (step) => {
      steps.push(step);
      blocks = applyStep(blocks, step);
      return Promise.resolve();
    },
    upload: (file) => {
      const fileID = `memory-${files.size + 1}`;
      files.set(fileID, file);
      return Promise.resolve({ fileID, name: file.name, size: file.size });
    },
    readFile: (fileID) => {
      const file = files.get(fileID);
      return file ? Promise.resolve(file) : Promise.reject(new Error("This file isn't available."));
    },
  };
}
