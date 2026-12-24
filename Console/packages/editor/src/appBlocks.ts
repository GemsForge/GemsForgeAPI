import type { ReactNode } from "react";
import type { EditorBlock } from "./model";

/** What an app's block may change about itself. */
export type AppBlockChanges = Partial<Pick<EditorBlock, "content" | "props" | "extra">>;

/** How many columns a block takes on a grid page: a quarter, half or all of the width. */
export type AppBlockSize = "S" | "M" | "L";

export interface AppBlockChoice {
  label: string;
  /** Other words that find it in the slash menu. */
  words: string;
  block: Pick<EditorBlock, "kind" | "props"> & AppBlockChanges;
}

/**
 * Blocks the app draws itself, such as a dashboard card. The editor places, moves, copies, deletes and
 * saves them; it never reads what is inside. Pass a stable object: a new one opens the page again.
 */
export interface AppBlocks {
  /** Whether a saved block is one of the app's own. Any other unknown kind stays locked. */
  matches: (block: EditorBlock) => boolean;
  /** What the slash menu offers after the editor's own blocks. */
  choices: readonly AppBlockChoice[];
  render: (block: EditorBlock, change: (changes: AppBlockChanges) => void) => ReactNode;
  size: (block: EditorBlock) => AppBlockSize;
  /** The words that stand for the block where it can't be drawn, such as text pasted in another app. */
  text: (block: EditorBlock) => string;
}

/** One of the app's blocks on the open page, and the element it is drawn in. */
export interface MountedAppBlock {
  key: number;
  element: HTMLElement;
  block: EditorBlock;
  change: (changes: AppBlockChanges) => void;
}

/** The app's blocks on the page now. React draws them; the editor says where. */
export class AppBlockHost {
  private mounted: readonly MountedAppBlock[] = [];
  private nextKey = 0;
  private readonly listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  readonly current = () => this.mounted;

  add(shown: Omit<MountedAppBlock, "key">): number {
    this.nextKey += 1;
    this.set([...this.mounted, { ...shown, key: this.nextKey }]);
    return this.nextKey;
  }

  update(key: number, block: EditorBlock) {
    this.set(this.mounted.map((item) => (item.key === key ? { ...item, block } : item)));
  }

  remove(key: number) {
    this.set(this.mounted.filter((item) => item.key !== key));
  }

  private set(mounted: readonly MountedAppBlock[]) {
    this.mounted = mounted;
    for (const listener of this.listeners) listener();
  }
}
