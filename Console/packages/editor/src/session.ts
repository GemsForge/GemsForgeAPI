import { Editor, Extension } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { EditorState, NodeSelection, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import type { EditorAdapter } from "./adapter";
import { AppBlockHost, type AppBlocks } from "./appBlocks";
import {
  addBlockBelow,
  BlockKeys,
  currentBlock,
  findBlock,
  moveBlockTo,
  type BlockCommand,
  type DropSide,
} from "./commands";
import { blocksToDoc, docToBlocks, keepLockedBlocks, type IsAppBlock } from "./convert";
import type { MentionChoice, PageMentions } from "./mentions";
import { safeLink, stableJSON, type EditorBlock } from "./model";
import { BlockSaver, type SaveStatus } from "./saver";
import { editorExtensions } from "./schema";

/** The open menu under the cursor: `/` lists blocks and `@` lists pages. */
export interface TypedMenu {
  sign: "/" | "@";
  from: number;
  to: number;
  query: string;
  /** Where the menu goes, in window coordinates. */
  left: number;
  top: number;
}

/** Where a dragged block would land, with the line that shows it in window coordinates. */
export interface DropPlace {
  id: string;
  side: DropSide;
  left: number;
  top: number;
  width: number;
}

export interface SessionState {
  status: SaveStatus;
  menu: TypedMenu | null;
  notice: { text: string; problem: boolean } | null;
  drop: DropPlace | null;
}

const messageOf = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

/** What a menu's words look like after its sign. A page's name can have spaces in it, and slashes. */
const menuWords = {
  "/": /(?:^|\s)\/((?:[^\s/][^/\n]{0,24})?)$/,
  "@": /(?:^|[\s(])@((?:[^\s@][^@\n]{0,60})?)$/,
} as const;

/** The words after a `/` or `@` typed at the start of a line or after a space. */
function typedQuery(editor: Editor, sign: TypedMenu["sign"]): Omit<TypedMenu, "left" | "top"> | null {
  const { selection } = editor.state;
  if (!(selection instanceof TextSelection) || !selection.empty || !selection.$from.parent.isTextblock) return null;
  const { $from } = selection;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\n");
  const match = menuWords[sign].exec(before);
  return match ? { sign, from: $from.pos - match[1].length - 1, to: $from.pos, query: match[1] } : null;
}

/**
 * Word processors put a paragraph inside each list item; its words belong to the item itself. A link that
 * could not be saved becomes plain words.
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
  return page.body.innerHTML;
}

const blockUnder = (page: Element, x: number, y: number) => {
  const block = document.elementFromPoint(x, y)?.closest("[data-id]") ?? null;
  return block && page.contains(block) ? block : null;
};

/** One open page: the writing area, its saving and its uploads. React only draws around it. */
export class PageSession {
  readonly editor: Editor;
  /** Where the app's own blocks are on the page now. */
  readonly appBlocks = new AppBlockHost();
  private readonly isAppBlock: IsAppBlock;
  state: SessionState = { status: { state: "idle" }, menu: null, notice: null, drop: null };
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
    app?: AppBlocks,
    private readonly mentions?: PageMentions,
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
          { app, host: this.appBlocks, mentions },
        ),
        BlockKeys,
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
    command(this.editor.state, this.editor.view.dispatch);
    this.editor.view.focus();
  }

  can(command: BlockCommand) {
    return command(this.editor.state);
  }

  dismissNotice() {
    this.set({ notice: null });
  }

  /** Adds an empty line and types `/`, so the button and the keyboard open the same menu. */
  openBlockMenu() {
    this.run(addBlockBelow);
    this.editor.view.dispatch(this.editor.state.tr.insertText("/"));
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

  /** Starts a new line under the last block, or goes to the empty one already there. */
  writeBelow() {
    const { doc, tr, schema } = this.editor.state;
    const last = doc.lastChild!;
    if (last.type.name !== "paragraph" || last.content.size > 0) {
      tr.insert(doc.content.size, schema.nodes.paragraph.create());
    }
    this.editor.view.dispatch(tr.setSelection(TextSelection.atEnd(tr.doc)));
    this.editor.view.focus();
  }

  selectBlock(id: string) {
    const block = findBlock(this.editor.state.doc, id);
    if (!block) return;
    const { tr } = this.editor.state;
    const selection = block.node.isAtom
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

  async upload(files: readonly File[], kind?: "Image" | "File") {
    let target = currentBlock(this.editor.state)?.node.attrs.id as string | undefined;
    for (const file of files) {
      const type = kind ?? (file.type.startsWith("image/") ? "Image" : "File");
      this.set({ notice: { text: `Uploading ${file.name}…`, problem: false } });
      try {
        const { fileID, name, size } = await this.adapter.upload(file, type);
        if (this.closed) return;
        // Writing may have gone on meanwhile, so find the block again.
        const { state, view } = this.editor;
        const block = target ? findBlock(state.doc, target) : null;
        const end = block ? block.pos + block.node.nodeSize : state.doc.content.size;
        const empty = block?.node.type.name === "paragraph" && block.node.content.size === 0;
        const start = block && empty ? block.pos : end;
        const node =
          type === "Image"
            ? state.schema.nodes.image.create({ fileId: fileID, name })
            : state.schema.nodes.file.create({ fileId: fileID, name, size });
        const transaction = state.tr.replaceWith(start, end, node);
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

  private dropAt(x: number, y: number): DropPlace | null {
    const page = this.editor.view.dom;
    const box = page.getBoundingClientRect();
    // The pointer is often in the margin beside the handle, so look across the page at its height.
    const inside = Math.min(Math.max(x, box.left + 40), box.right - 4);
    const over =
      blockUnder(page, x, y) ?? blockUnder(page, inside, y) ?? (y > box.bottom ? page.lastElementChild : null);
    const id = over?.getAttribute("data-id");
    if (!over || !id) return null;
    const words = over.querySelector("[data-block-text]");
    const row = (words ?? over).getBoundingClientRect();
    const before = y < row.top + row.height / 2;
    const hasVisibleBlocks = words !== null && over.getAttribute("data-open") !== "false" && words.nextElementSibling;
    const side = before ? "before" : words && (hasVisibleBlocks || x > row.left + 32) ? "inside" : "after";
    if (!moveBlockTo(this.dragged!, id, side)(this.editor.state)) return null;
    const left = side === "inside" ? row.left + 16 : over.getBoundingClientRect().left;
    return {
      id,
      side,
      left,
      top: before ? row.top - 2 : row.bottom + 1,
      width: over.getBoundingClientRect().right - left,
    };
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
      return { ...found, left: caret.left, top: caret.bottom };
    } catch {
      // Without a layout (tests) the menu sits at the top.
      return { ...found, left: 0, top: 0 };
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

  private events() {
    return new Plugin({
      key: new PluginKey("pageEvents"),
      props: {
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
        handlePaste: (_view, event) => {
          const files = Array.from(event.clipboardData?.files ?? []);
          // Copied text can carry a picture of itself; the words win.
          if (files.length === 0 || event.clipboardData?.getData("text/plain")) return false;
          void this.upload(files);
          return true;
        },
        handleDrop: (view, event) => {
          const files = Array.from(event.dataTransfer?.files ?? []);
          if (files.length === 0) return false;
          event.preventDefault();
          const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
          if (at) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at.pos))));
          void this.upload(files);
          return true;
        },
        transformPastedHTML: cleanPastedHTML,
      },
    });
  }
}
