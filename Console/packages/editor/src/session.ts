import { Editor, Extension } from "@tiptap/core";
import { Fragment, Slice, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, NodeSelection, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorAdapter } from "./adapter";
import { AppBlockHost, type AppBlocks } from "./appBlocks";
import {
  addItem,
  CanvasLayout,
  currentArrow,
  currentItem,
  drawnArrows,
  endOfItems,
  isItemSelected,
  shownBoxes,
} from "./canvas";
import { boundsOf, tidyPlace, type CanvasBox, type CanvasCamera, type CanvasPoint } from "./canvasPlace";
import { CodeKeys, setCodeLanguage } from "./codeBlock";
import {
  addBlockBelow,
  BlockKeys,
  currentBlock,
  findBlock,
  moveBlockTo,
  placesOf,
  type BlockCommand,
  type DropSide,
  moveArrows,
} from "./commands";
import { blocksToDoc, docToBlocks, keepLockedBlocks, type IsAppBlock } from "./convert";
import { gridColumns, type GridMeasures } from "./gridSize";
import { canResizeOnGrid, columnRange, gridSizeOf } from "./layout";
import type { MentionChoice, PageMentions } from "./mentions";
import { newBlockID, safeLink, stableJSON, type EditorBlock } from "./model";
import { BlockSaver, type SaveStatus } from "./saver";
import { hasHugeTable, maxPastedCells, readCells, tidyTables } from "./pastedTables";
import { editorExtensions } from "./schema";
import { createTable, isTooLarge, TableKeys } from "./simpleTable";

/** The open menu under the cursor: `/` lists blocks and `@` lists pages. */
export interface TypedMenu {
  sign: "/" | "@";
  from: number;
  to: number;
  query: string;
  /** Where the menu goes, in window coordinates: under the line it was typed in, which is this tall. */
  left: number;
  top: number;
  lineHeight: number;
}

/** The open list of code languages, under the button of the block it is for. */
export interface LanguageMenu extends Pick<TypedMenu, "left" | "top" | "lineHeight"> {
  id: string;
  language: string;
}

/** Where a dragged block would land, with the line that shows it in window coordinates. */
export interface DropPlace {
  id: string;
  side: DropSide;
  left: number;
  top: number;
  width: number;
  height: number;
}

/** What can be dragged to resize near the pointer, in window coordinates. */
export type ResizeHandle =
  | {
      /** The corner of a block on a grid page. */
      kind: "grid";
      id: string;
      box: { left: number; top: number; width: number; height: number };
      size: { width: number; height?: number };
      grid: GridMeasures;
    }
  | {
      /** The space after a column. */
      kind: "column";
      id: string;
      index: number;
      left: number;
      top: number;
      height: number;
      /** The column's width in twelfths, with what it can become and how many pixels one is. */
      width: number;
      min: number;
      max: number;
      step: number;
    };

export interface SessionState {
  status: SaveStatus;
  menu: TypedMenu | null;
  languages: LanguageMenu | null;
  notice: { text: string; problem: boolean } | null;
  drop: DropPlace | null;
}

/** What the session asks of the window onto a canvas page. */
export interface CanvasWindow {
  /** Where the canvas is now, or nothing before the page was first shown. */
  camera(): CanvasCamera | undefined;
  /** Puts the canvas on screen when its list is shown instead. */
  show: () => void;
  /** Where a new item goes, in canvas units. */
  center(): CanvasPoint;
  /** Moves the canvas just enough to show the cursor or the selected item. */
  reveal(): void;
}

const messageOf = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

/** What a menu's words look like after its sign. A page's name can have spaces in it, and slashes. */
const menuWords = {
  "/": /(?:^|\s)\/((?:[^\s/][^/\n]{0,24})?)$/,
  "@": /(?:^|[\s(])@((?:[^\s@][^@\n]{0,60})?)$/,
} as const;

/** The words after a `/` or `@` typed at the start of a line or after a space. */
function typedQuery(editor: Editor, sign: TypedMenu["sign"]): Omit<TypedMenu, "left" | "top" | "lineHeight"> | null {
  const { selection } = editor.state;
  if (!(selection instanceof TextSelection) || !selection.empty || !selection.$from.parent.isTextblock) return null;
  const { $from } = selection;
  // In code, these signs are part of the code.
  if ($from.parent.type.spec.code) return null;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\n");
  const match = menuWords[sign].exec(before);
  return match ? { sign, from: $from.pos - match[1].length - 1, to: $from.pos, query: match[1] } : null;
}

/**
 * Word processors put a paragraph inside each list item; its words belong to the item itself. A link that
 * could not be saved becomes plain words, and a table becomes a plain grid.
 */
export function cleanPastedHTML(html: string): string {
  const page = new DOMParser().parseFromString(html, "text/html");
  for (const link of page.querySelectorAll("a[href]")) {
    const href = safeLink(link.getAttribute("href"));
    if (href) link.setAttribute("href", href);
    else link.replaceWith(...link.childNodes);
  }
  for (const item of page.querySelectorAll("li, blockquote")) {
    const first = Array.from(item.childNodes).find((child) => child.textContent?.trim());
    if (first instanceof Element && first.nodeName === "P") first.replaceWith(...first.childNodes);
  }
  tidyTables(page);
  return page.body.innerHTML;
}

/** The block at a point. Under the last block of a column, that block with `below` set. */
const blockUnder = (page: Element, x: number, y: number) => {
  const found = document.elementFromPoint(x, y)?.closest("[data-id], [data-column]") ?? null;
  if (!found || !page.contains(found)) return null;
  if (!found.matches("[data-column]")) return { over: found, below: false };
  const last = found.lastElementChild;
  return last ? { over: last, below: y > last.getBoundingClientRect().top } : null;
};

/** On a grid page, the last block of the row at this height, when the point is in the empty space after it. */
const blockBefore = (page: Element, x: number, y: number) => {
  const over = Array.from(page.children)
    .filter((child) => {
      const box = child.getBoundingClientRect();
      return y >= box.top && y <= box.bottom && box.right <= x;
    })
    .at(-1);
  return over ? { over, below: true } : null;
};

const pixels = (value: string) => Number.parseFloat(value) || 0;

function gridMeasures(page: Element): GridMeasures | null {
  const style = getComputedStyle(page);
  const columns = style.display === "grid" ? style.gridTemplateColumns.split(" ").length : 1;
  if (columns < 2) return null;
  const gap = pixels(style.columnGap);
  const step = (page.getBoundingClientRect().width + gap) / columns;
  // `editor.css` gives a row of a block's height 3rem.
  return { columns, gap, step, row: 3 * pixels(getComputedStyle(document.documentElement).fontSize) };
}

/** One open page: the writing area, its saving and its uploads. React only draws around it. */
export class PageSession {
  readonly editor: Editor;
  /** Where the app's own blocks are on the page now. */
  readonly appBlocks = new AppBlockHost();
  /** Set while the page is shown as a canvas. */
  canvas: CanvasWindow | null = null;
  private readonly isAppBlock: IsAppBlock;
  state: SessionState = { status: { state: "idle" }, menu: null, languages: null, notice: null, drop: null };
  private readonly saver: BlockSaver;
  private previous: ReadonlyMap<string, EditorBlock>;
  private dragged: string | null = null;
  private dismissedAt: number | null = null;
  private closed = false;
  /** Set while the page shows a kept draft, whose starting version isn't known any more. */
  private fromDraft: boolean;
  private menuKey: ((key: string) => boolean) | null = null;

  constructor(
    element: HTMLElement,
    private readonly adapter: EditorAdapter,
    saved: EditorBlock[],
    attributes: Record<string, string>,
    private readonly onChange: (state: SessionState) => void,
    private readonly app?: AppBlocks,
    private readonly mentions?: PageMentions,
    private readonly isCanvas = false,
  ) {
    this.isAppBlock = (block) => app?.matches(block) ?? false;
    const draft = adapter.takeDraft?.();
    this.fromDraft = draft !== undefined;
    const shown = draft ?? saved;
    this.previous = new Map(shown.map((block) => [block.id, block]));
    this.editor = new Editor({
      element,
      extensions: [
        ...editorExtensions(
          { readFile: (fileID) => adapter.readFile(fileID) },
          { app, host: this.appBlocks, mentions, onPickLanguage: (id, button) => this.openLanguages(id, button) },
        ),
        ...(isCanvas ? [CanvasLayout.configure({ app })] : []),
        CodeKeys.configure({ isCanvas }),
        TableKeys.configure({ isCanvas }),
        BlockKeys.configure({ isCanvas }),
        Extension.create({ name: "pageEvents", priority: 1000, addProseMirrorPlugins: () => [this.events()] }),
      ],
      content: blocksToDoc(shown, this.isAppBlock),
      editorProps: { attributes: { ...attributes, class: "block-editor-page" } },
    });
    this.saver = new BlockSaver(
      adapter,
      saved,
      () => docToBlocks(this.editor.getJSON(), this.previous),
      (status) => this.set({ status }),
    );
    this.editor.on("update", () => this.saver.changed());
    this.editor.on("blur", () => void this.saver.flush());
    this.editor.on("transaction", () => this.set({ menu: this.findMenu() }));
    if (draft) this.saver.hold();
  }

  /** Sends keys to the open menu, which answers true when it used one. Returns how to stop. */
  listenForMenuKeys(handler: (key: string) => boolean) {
    this.menuKey = handler;
    return () => {
      this.menuKey = null;
    };
  }

  get hasUnsavedChanges() {
    return this.saver.hasUnsavedChanges;
  }

  save() {
    return this.saver.flush();
  }

  close() {
    if (this.closed) return;
    this.saver.close();
    this.closed = true;
    this.editor.destroy();
  }

  run(command: BlockCommand) {
    this.apply(command);
    this.editor.view.focus();
  }

  /** Runs a command and leaves the focus where it is, such as on a button that will be pressed again. */
  apply(command: BlockCommand) {
    command(this.editor.state, this.editor.view.dispatch);
  }

  can(command: BlockCommand) {
    return command(this.editor.state);
  }

  dismissNotice() {
    this.set({ notice: null });
  }

  /** Adds an empty line and types `/`, so the button and the keyboard open the same menu. */
  openBlockMenu() {
    if (this.isCanvas) this.addToCanvas("paragraph");
    else this.run(addBlockBelow);
    this.editor.view.dispatch(this.editor.state.tr.insertText("/"));
  }

  /** Adds an item in the middle of what the canvas shows, so the canvas has to be on screen first. */
  addToCanvas(kind: Parameters<typeof addItem>[0]) {
    this.canvas?.show();
    this.run(addItem(kind, this.canvas?.center() ?? { x: 0, y: 0 }));
  }

  /** Removes the typed `/words`, ready for the chosen block. */
  clearMenu() {
    const { menu } = this.state;
    if (menu) this.editor.view.dispatch(this.editor.state.tr.delete(menu.from, menu.to));
  }

  /** Types `@` in place of the typed `/words`, so the choice and the keyboard open the same menu. */
  openMentionMenu() {
    this.clearMenu();
    this.editor.view.dispatch(this.editor.state.tr.insertText("@"));
    this.editor.view.focus();
  }

  /** Puts a page's mention in place of the typed `@words`, with a space to write on after it. */
  mention({ id, label }: MentionChoice) {
    const { menu } = this.state;
    if (!menu) return;
    const { tr, schema } = this.editor.state;
    const node = schema.nodes.mention.create({ pageId: id, label });
    tr.replaceWith(menu.from, menu.to, [node, schema.text(" ")]);
    this.editor.view.dispatch(tr.scrollIntoView());
    this.editor.view.focus();
  }

  private openLanguages(id: string, button: HTMLElement) {
    const block = findBlock(this.editor.state.doc, id);
    if (!block || !this.editor.isEditable) return;
    const { left, bottom, height } = button.getBoundingClientRect();
    const language = String(block.node.attrs.language);
    this.set({ languages: { id, language, left, top: bottom, lineHeight: height } });
  }

  /** Opens the list for the code the cursor is in, for the keyboard. */
  pickLanguage() {
    const block = currentBlock(this.editor.state);
    const shown = block && this.editor.view.nodeDOM(block.pos);
    const button = shown instanceof HTMLElement && shown.querySelector<HTMLElement>("[aria-haspopup='listbox']");
    if (button) this.openLanguages(String(block!.node.attrs.id), button);
  }

  /** Closes the list of languages and leaves the focus where it went. */
  dismissLanguages() {
    if (this.state.languages) this.set({ languages: null });
  }

  /** Closes the list of languages, with the one chosen from it, and goes on in the code. */
  closeLanguages(chosen?: string) {
    const { languages } = this.state;
    if (!languages) return;
    this.set({ languages: null });
    if (currentBlock(this.editor.state)?.node.attrs.id !== languages.id) this.selectBlock(languages.id);
    if (chosen !== undefined && chosen !== languages.language) this.apply(setCodeLanguage(chosen));
    this.editor.view.focus();
  }

  /** Starts a new line under the last block, or goes to the empty one already there. */
  writeBelow() {
    const { doc, tr, schema } = this.editor.state;
    const end = endOfItems(doc);
    const last = doc.resolve(end).nodeBefore!;
    const isEmpty = last.type.name === "paragraph" && last.content.size === 0;
    if (!isEmpty) tr.insert(end, schema.nodes.paragraph.create());
    this.editor.view.dispatch(tr.setSelection(TextSelection.create(tr.doc, isEmpty ? end - 1 : end + 1)));
    this.editor.view.focus();
  }

  selectBlock(id: string) {
    const block = findBlock(this.editor.state.doc, id);
    if (!block) return;
    const { tr } = this.editor.state;
    const selection =
      block.node.isAtom || block.node.type.name === "columns"
        ? NodeSelection.create(tr.doc, block.pos)
        : TextSelection.near(tr.doc.resolve(block.pos + 1));
    this.editor.view.dispatch(tr.setSelection(selection));
  }

  startDrag(id: string, data: DataTransfer) {
    const block = findBlock(this.editor.state.doc, id);
    if (!block) return;
    this.dragged = id;
    // Dropped in another app, the block arrives as its words.
    const words = (node: ProseMirrorNode) => node.type.spec.leafText?.(node) ?? "\n";
    data.setData("text/plain", block.node.textBetween(0, block.node.content.size, "\n", words));
    data.effectAllowed = "move";
    const shown = this.editor.view.nodeDOM(block.pos);
    if (shown instanceof Element) data.setDragImage(shown, 0, 0);
  }

  /** Shows where the dragged block would go. Answers false when no block is being dragged. */
  dragOver(x: number, y: number) {
    if (this.dragged === null) return false;
    this.set({ drop: this.dropAt(x, y) });
    return true;
  }

  drop() {
    const { drop } = this.state;
    if (this.dragged === null) return false;
    if (drop) this.run(moveBlockTo(this.dragged, drop.id, drop.side));
    this.endDrag();
    return true;
  }

  endDrag() {
    this.dragged = null;
    if (this.state.drop) this.set({ drop: null });
  }

  /** Where the cursor or the selection is, in window coordinates. */
  selectionBox(camera: CanvasCamera): CanvasBox | null {
    const { view, state } = this.editor;
    const arrow = currentArrow(state);
    if (!arrow && !isItemSelected(state)) {
      try {
        const { left, top, bottom } = view.coordsAtPos(state.selection.head);
        return { x: left, y: top, width: 2, height: bottom - top };
      } catch {
        return null; // No layout, as in tests.
      }
    }
    const boxes = shownBoxes(state);
    const drawn = arrow && drawnArrows(state.doc, boxes).find(({ id }) => id === arrow.id);
    const ends = drawn ? [boxes.get(drawn.from!.id)!, boxes.get(drawn.to!.id)!] : [];
    const own = boxes.get(currentItem(state)?.id ?? "");
    const box = boundsOf(own ? [own] : ends);
    const area = view.dom.closest(".block-editor-canvas")?.getBoundingClientRect();
    if (!box || !area) return null;
    return {
      x: area.left + camera.x + box.x * camera.zoom,
      y: area.top + camera.y + box.y * camera.zoom,
      width: box.width * camera.zoom,
      height: box.height * camera.zoom,
    };
  }

  /** Connects the window onto the canvas. Returns how to stop. */
  showCanvas(canvas: CanvasWindow) {
    this.canvas = canvas;
    return () => {
      this.canvas = null;
    };
  }

  /** Puts the open menu under the cursor again after the canvas moved. */
  placeMenu() {
    if (this.state.menu && !this.closed) this.set({ menu: this.findMenu() });
  }

  /** Adds files after the current block, or at a point of a canvas. */
  async upload(files: readonly File[], kind?: "Image" | "File", at?: CanvasPoint) {
    let target = at ? undefined : (currentBlock(this.editor.state)?.node.attrs.id as string | undefined);
    let place = at && tidyPlace(at);
    for (const file of files) {
      const type = kind ?? (file.type.startsWith("image/") ? "Image" : "File");
      this.set({ notice: { text: `Uploading ${file.name}…`, problem: false } });
      try {
        const { fileID, name, size } = await this.adapter.upload(file, type);
        if (this.closed) return;
        // Writing may have gone on meanwhile, so find the block again.
        const { state, view } = this.editor;
        const block = target ? findBlock(state.doc, target) : null;
        const end = block ? block.pos + block.node.nodeSize : endOfItems(state.doc);
        const empty = block?.node.type.name === "paragraph" && block.node.content.size === 0;
        const start = block && empty ? block.pos : end;
        const id = newBlockID();
        const own = { id, ...(block && empty ? placesOf(block.node) : { canvas: place ?? null }) };
        place = undefined;
        const node =
          type === "Image"
            ? state.schema.nodes.image.create({ ...own, fileId: fileID, name })
            : state.schema.nodes.file.create({ ...own, fileId: fileID, name, size });
        const transaction = state.tr.replaceWith(start, end, node);
        if (block && empty) moveArrows(transaction, block.node.attrs.id, id);
        view.dispatch(transaction.setSelection(NodeSelection.create(transaction.doc, start)).scrollIntoView());
        // The next file goes under this one.
        target = currentBlock(this.editor.state)?.node.attrs.id as string | undefined;
        this.set({ notice: null });
      } catch (error) {
        const reason = messageOf(error, "The file could not be uploaded.");
        this.set({ notice: { text: `${file.name}: ${reason}`, problem: true } });
        return;
      }
    }
  }

  /** Settles a conflict: takes the saved page, or saves this one over it. */
  async chooseVersion(version: "saved" | "mine") {
    this.set({ notice: null });
    try {
      const saved = await this.adapter.load();
      if (this.closed) return;
      if (version === "mine") {
        const mine = docToBlocks(this.editor.getJSON(), this.previous);
        const kept = keepLockedBlocks(mine, this.fromDraft ? [] : this.saver.lastSaved, saved, this.isAppBlock);
        if (stableJSON(kept) !== stableJSON(mine)) this.showBlocks(kept);
        this.fromDraft = false;
        return await this.saver.keepMine(saved);
      }
      this.fromDraft = false;
      this.previous = new Map(saved.map((block) => [block.id, block]));
      this.showBlocks(saved);
      this.saver.useSaved(saved);
    } catch (error) {
      this.set({ notice: { text: messageOf(error, "The saved page could not be loaded."), problem: true } });
    }
  }

  /** Shows other blocks and forgets the undo steps, which would bring back the version not chosen. */
  private showBlocks(blocks: EditorBlock[]) {
    this.editor.commands.setContent(blocksToDoc(blocks, this.isAppBlock), { emitUpdate: false });
    const { doc, selection, plugins } = this.editor.state;
    this.editor.view.updateState(EditorState.create({ doc, selection, plugins }));
  }

  private set(change: Partial<SessionState>) {
    this.state = { ...this.state, ...change };
    if (!this.closed) this.onChange(this.state);
  }

  /** What can be resized around an element of the page: its columns, and its block when the page is a grid. */
  resizeHandles(under: Element): ResizeHandle[] {
    const page = this.editor.view.dom;
    const { doc } = this.editor.state;
    const handles: ResizeHandle[] = [];
    const row = under.closest('[data-kind="Columns"]');
    const rowNode = row && findBlock(doc, row.getAttribute("data-id") ?? "")?.node;
    if (row && rowNode) {
      const boxes = Array.from(row.firstElementChild?.children ?? [], (column) => column.getBoundingClientRect());
      const gaps = boxes.slice(1).reduce((total, box, at) => total + box.left - boxes[at].right, 0);
      const { top, height, width: rowWidth } = row.getBoundingClientRect();
      boxes.slice(0, -1).forEach((box, index) => {
        const next = boxes[index + 1];
        // Stacked columns have no widths to change.
        if (next.left < box.right) return;
        const { width, min, max } = columnRange(rowNode, index);
        const left = (box.right + next.left) / 2;
        const step = (rowWidth - gaps) / gridColumns;
        handles.push({ kind: "column", id: String(rowNode.attrs.id), index, left, top, height, width, min, max, step });
      });
    }
    const grid = gridMeasures(page);
    const top = Array.from(page.children).find((child) => child.contains(under));
    const found = grid && top ? findBlock(doc, top.getAttribute("data-id") ?? "") : null;
    if (grid && top && found && canResizeOnGrid(found.node)) {
      const { left, top: y, width, height } = top.getBoundingClientRect();
      const size = gridSizeOf(found.node, this.app);
      handles.push({ kind: "grid", id: String(found.node.attrs.id), box: { left, top: y, width, height }, size, grid });
    }
    return handles;
  }

  private dropAt(x: number, y: number): DropPlace | null {
    const page = this.editor.view.dom;
    const box = page.getBoundingClientRect();
    // The pointer is often in the margin beside the handle, so look across the page at its height.
    const inside = Math.min(Math.max(x, box.left + 40), box.right - 4);
    const last = Array.from(page.children)
      .filter((child) => child.hasAttribute("data-id"))
      .at(-1);
    const found =
      blockUnder(page, x, y) ??
      blockBefore(page, x, y) ??
      blockUnder(page, inside, y) ??
      (y > box.bottom && last ? { over: last, below: true } : null);
    const id = found?.over.getAttribute("data-id");
    if (!found || !id) return null;
    const { over, below } = found;
    const beside = this.dropBeside(over, x, below);
    if (beside) return moveBlockTo(this.dragged!, id, beside.side)(this.editor.state) ? { id, ...beside } : null;
    const words = over.querySelector("[data-block-text]");
    const row = (words ?? over).getBoundingClientRect();
    const before = !below && y < row.top + row.height / 2;
    const hasVisibleBlocks = words !== null && over.getAttribute("data-open") !== "false" && words.nextElementSibling;
    const goesInside = !below && words && (hasVisibleBlocks || x > row.left + 32);
    const side = before ? "before" : goesInside ? "inside" : "after";
    if (!moveBlockTo(this.dragged!, id, side)(this.editor.state)) return null;
    const left = side === "inside" ? row.left + 16 : over.getBoundingClientRect().left;
    return {
      id,
      side,
      left,
      top: before ? row.top - 2 : row.bottom + 1,
      width: over.getBoundingClientRect().right - left,
      height: 2,
    };
  }

  /** On a grid page a block narrower than the page has neighbours left and right, not above and below. */
  private dropBeside(over: Element, x: number, below: boolean): Omit<DropPlace, "id"> | null {
    const page = this.editor.view.dom;
    const { left, right, top, width, height } = over.getBoundingClientRect();
    if (over.parentElement !== page || width > page.getBoundingClientRect().width - 2 || !gridMeasures(page))
      return null;
    // The middle of a block that holds others is for dropping inside it.
    const edge = over.querySelector("[data-block-text], [data-column]") ? width / 4 : width / 2;
    if (!below && x >= left + edge && x < right - edge) return null;
    const before = !below && x < left + edge;
    return { side: before ? "before" : "after", left: before ? left - 7 : right + 5, top, width: 2, height };
  }

  private findMenu(): TypedMenu | null {
    const block = typedQuery(this.editor, "/");
    const page = this.mentions ? typedQuery(this.editor, "@") : null;
    // The sign typed last wins.
    const found = block && page ? (page.from > block.from ? page : block) : (page ?? block);
    if (!found) this.dismissedAt = null;
    if (!found || this.dismissedAt === found.from) return null;
    try {
      const caret = this.editor.view.coordsAtPos(found.from);
      return { ...found, left: caret.left, top: caret.bottom, lineHeight: caret.bottom - caret.top };
    } catch {
      // Without a layout (tests) the menu sits at the top.
      return { ...found, left: 0, top: 0, lineHeight: 0 };
    }
  }

  /** Enter opens the selected mention's page. */
  private openMention(event: KeyboardEvent) {
    const { selection } = this.editor.state;
    if (event.key !== "Enter" || !(selection instanceof NodeSelection) || selection.node.type.name !== "mention")
      return false;
    const pageID = String(selection.node.attrs.pageId);
    if (this.mentions && this.mentions.title(pageID) !== null) this.mentions.open(pageID);
    return true;
  }

  /** Refuses a table that a page can't keep, and says so, instead of a page that can't be saved. */
  private refuses(data: DataTransfer | null, slice: Slice) {
    const { state } = this.editor;
    if (currentBlock(state)?.node.type.spec.code) return false;
    if (!hasHugeTable(data?.getData("text/html") ?? "") && !isTooLarge(state, slice)) return false;
    const text = `That table is too large for a page, which takes up to ${maxPastedCells.toLocaleString("en")} cells, or fewer with many words. Paste a smaller part of it.`;
    this.set({ notice: { text, problem: true } });
    return true;
  }

  private events() {
    return new Plugin({
      key: new PluginKey("pageEvents"),
      props: {
        // The canvas moves to the cursor itself; scrolling it would shift everything drawn over it.
        handleScrollToSelection: () => {
          if (!this.isCanvas) return false;
          this.canvas?.reveal();
          return true;
        },
        handleKeyDown: (_view, event) => {
          const { menu } = this.state;
          if (!menu) return this.openMention(event);
          if (event.key === "Escape") {
            this.dismissedAt = menu.from;
            this.set({ menu: null });
            return true;
          }
          return this.menuKey?.(event.key) ?? false;
        },
        handlePaste: (_view, event, slice) => {
          if (this.refuses(event.clipboardData, slice)) return true;
          const files = Array.from(event.clipboardData?.files ?? []);
          // Copied text can carry a picture of itself; the words win.
          if (files.length === 0 || event.clipboardData?.getData("text/plain")) return false;
          void this.upload(files);
          return true;
        },
        handleDrop: (view, event, slice, moved) => {
          if (!moved && this.refuses(event.dataTransfer, slice)) {
            event.preventDefault();
            return true;
          }
          const files = Array.from(event.dataTransfer?.files ?? []);
          if (files.length === 0) return false;
          event.preventDefault();
          const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
          if (at) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at.pos))));
          void this.upload(files);
          return true;
        },
        transformPastedHTML: cleanPastedHTML,
        // Only plain text comes here. When it isn't cells, the answer is nothing and it is pasted as usual.
        clipboardTextParser: (text, _context, isPlain) => {
          const cells = isPlain ? null : readCells(text);
          if (!cells) return null as unknown as Slice;
          return new Slice(Fragment.from(createTable(this.editor.schema, {}, cells)), 0, 0);
        },
      },
    });
  }
}
