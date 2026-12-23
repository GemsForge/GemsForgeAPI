import { EditorConflictError, type EditorAdapter } from "./adapter";
import { applyStep, saveSteps, type SaveStep } from "./sync";
import type { EditorBlock } from "./model";

export type SaveStatus =
  { state: "idle" | "unsaved" | "saving" | "saved" | "conflict" } | { state: "error"; message: string };

/** Saves a page's changes one step at a time, shortly after typing stops. */
export class BlockSaver {
  private saved: EditorBlock[];
  private latest: () => EditorBlock[];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;
  private dirty = false;
  private closed = false;
  /** The step that failed last. It may have been saved without an answer. */
  private failed: SaveStep | undefined;
  status: SaveStatus = { state: "idle" };

  constructor(
    private readonly adapter: EditorAdapter,
    saved: EditorBlock[],
    latest: () => EditorBlock[],
    private readonly onStatus: (status: SaveStatus) => void,
    private readonly delay = 800,
  ) {
    this.saved = saved;
    this.latest = latest;
  }

  get hasUnsavedChanges() {
    return this.dirty || this.running !== null;
  }

  changed() {
    this.dirty = true;
    // After a conflict nothing is saved until the owner chooses a version.
    if (this.status.state === "conflict") return;
    if (!this.running) this.report({ state: "unsaved" });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delay);
  }

  /** Marks the page as conflicting, such as when a kept draft is reopened. */
  hold() {
    this.dirty = true;
    this.report({ state: "conflict" });
  }

  flush(): Promise<void> {
    clearTimeout(this.timer);
    if (!this.dirty || this.status.state === "conflict") return this.running ?? Promise.resolve();
    this.running ??= this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** The page as last saved, as far as this editor knows. */
  get lastSaved(): readonly EditorBlock[] {
    return this.saved;
  }

  /** Starts again from the version that is saved now; the editor's blocks replace it on the next save. */
  keepMine(saved: EditorBlock[]) {
    this.saved = saved;
    this.failed = undefined;
    this.dirty = true;
    this.status = { state: "unsaved" };
    return this.flush();
  }

  useSaved(saved: EditorBlock[]) {
    this.saved = saved;
    this.failed = undefined;
    this.dirty = false;
    clearTimeout(this.timer);
    this.report({ state: "idle" });
  }

  /** Saves what is left after the editor is gone. */
  close() {
    const last = this.latest();
    this.latest = () => last;
    this.closed = true;
    if (!this.hasUnsavedChanges) return;
    if (this.status.state === "conflict") {
      this.adapter.keepDraft?.(last);
      return;
    }
    const finished = this.flush().then(() => {
      if (this.dirty) this.adapter.keepDraft?.(last);
    });
    this.adapter.whileSaving?.(finished);
  }

  private async run() {
    this.report({ state: "saving" });
    try {
      if (this.failed) {
        if (await this.adapter.wasSaved?.(this.failed)) this.saved = applyStep(this.saved, this.failed);
        this.failed = undefined;
      }
      while (this.dirty) {
        this.dirty = false;
        for (const step of saveSteps(this.saved, this.latest())) {
          this.failed = step;
          await this.adapter.apply(step);
          this.failed = undefined;
          // Remember each step as it lands, so a retry never repeats one.
          this.saved = applyStep(this.saved, step);
        }
      }
      this.report({ state: "saved" });
    } catch (error) {
      this.dirty = true;
      this.report(
        error instanceof EditorConflictError
          ? { state: "conflict" }
          : { state: "error", message: error instanceof Error ? error.message : "The page could not be saved." },
      );
    }
  }

  private report(status: SaveStatus) {
    this.status = status;
    if (!this.closed) this.onStatus(status);
  }
}
