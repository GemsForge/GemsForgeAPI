import { Extension, Node, mergeAttributes, type Editor, type Mark, type NodeViewRenderer } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import StarterKit from "@tiptap/starter-kit";
import type { AppBlockChanges, AppBlockHost, AppBlocks } from "./appBlocks";
import { ArrowEnds, arrowText, canvasArrows } from "./canvas";
import { withCanvasPlace } from "./canvasPlace";
import { CodeColours, codeBlock, type CodeOptions } from "./codeBlock";
import { colourAttributes, Highlight, showColours, TextColour } from "./colours";
import { findBlock, isArrow, isEmptyColumn } from "./commands";
import { defaultCalloutIcon } from "./convert";
import { gridColumns, gridStyle, readGridSize, withGridSize, type GridSize } from "./gridSize";
import { columnWidths, gridSizeOf } from "./layout";
import type { PageMentions } from "./mentions";
import { simpleTableNodes } from "./simpleTable";
import { colourNames, newBlockID, type EditorBlock } from "./model";

const calloutIcons = [
  ["💡", "Idea"],
  ["📌", "Pin"],
  ["✅", "Done"],
  ["⚠️", "Warning"],
  ["❓", "Question"],
  ["💚", "Heart"],
] as const;

const blockAttributes = {
  id: {
    default: null,
    parseHTML: (element: HTMLElement) => element.getAttribute("data-id"),
    renderHTML: ({ id }: Record<string, unknown>) => (id ? { "data-id": id } : {}),
    // Splitting a block leaves its ID on the first half; `BlockIDs` names the second.
    keepOnSplit: false,
  },
  /** Its size on a grid page. A new line after the block starts at the full width. */
  grid: {
    default: null,
    parseHTML: (element: HTMLElement) => {
      const [width, height] = (element.getAttribute("data-grid") ?? "").split("x").map(Number);
      return readGridSize({ width, height });
    },
    renderHTML: ({ grid }: Record<string, unknown>) => {
      const size = grid as GridSize | null;
      return size ? { "data-grid": `${size.width ?? ""}x${size.height ?? ""}` } : {};
    },
    keepOnSplit: false,
  },
  /** Its place on a canvas page. A copy has none, so it doesn't land on top of the first. */
  canvas: { default: null, rendered: false, keepOnSplit: false },
  ...colourAttributes,
};

/** Arrows are always last, so the blocks they join are saved before them. */
const Page = Node.create({ name: "doc", topNode: true, content: "block+ arrow*" });

const Paragraph = Node.create({
  name: "paragraph",
  priority: 1000,
  group: "block",
  content: "inline*",
  addAttributes: () => blockAttributes,
  parseHTML: () => [{ tag: "p" }],
  renderHTML: ({ HTMLAttributes }) => ["p", HTMLAttributes, 0],
});

const Heading = Node.create({
  name: "heading",
  group: "block",
  content: "inline*",
  defining: true,
  addAttributes: () => ({ ...blockAttributes, level: { default: 1, rendered: false } }),
  // The page's title is the h1, so a page's headings start at h2.
  parseHTML: () =>
    [1, 2, 3, 4, 5, 6].map((tag) => ({
      tag: `h${tag}`,
      getAttrs: (element: HTMLElement) => ({
        level: Number(element.dataset.level) || Math.min(tag, 3),
      }),
    })),
  renderHTML: ({ node, HTMLAttributes }) => [
    `h${Number(node.attrs.level) + 1}`,
    mergeAttributes(HTMLAttributes, { "data-level": node.attrs.level as number }),
    0,
  ],
});

/** The words of a block that also holds other blocks. */
const BlockText = Node.create({
  name: "blockText",
  content: "inline*",
  parseHTML: () => [{ tag: "div[data-block-text]", priority: 60 }],
  renderHTML: () => ["div", { "data-block-text": "" }, 0],
});

const container = { group: "block", content: "blockText block*", defining: true } as const;

const BulletedList = Node.create({
  name: "bulletedList",
  ...container,
  addAttributes: () => ({
    ...blockAttributes,
    marker: {
      default: "bullet",
      parseHTML: (element: HTMLElement) =>
        element.parentElement?.getAttribute("data-marker") === "dash" ? "dash" : "bullet",
      rendered: false,
    },
  }),
  parseHTML: () => [{ tag: "li" }],
  renderHTML: ({ node, HTMLAttributes }) => [
    "ul",
    mergeAttributes(HTMLAttributes, { "data-kind": "BulletedList", "data-marker": node.attrs.marker as string }),
    ["li", 0],
  ],
});

const NumberedList = Node.create({
  name: "numberedList",
  ...container,
  addAttributes: () => blockAttributes,
  parseHTML: () => [
    { tag: "li", priority: 60, getAttrs: (element) => (element.parentElement?.nodeName === "OL" ? {} : false) },
  ],
  renderHTML: ({ HTMLAttributes }) => [
    "ol",
    mergeAttributes(HTMLAttributes, { "data-kind": "NumberedList" }),
    ["li", 0],
  ],
});

/** Builds a block whose controls sit beside its text. `update` refreshes them when settings change. */
function controlledView(
  kind: string,
  build: (
    editor: Editor,
    set: (attrs: Record<string, unknown>) => void,
  ) => { control: HTMLElement; update(node: ProseMirrorNode, dom: HTMLElement): void },
): NodeViewRenderer {
  return ({ node, getPos, editor }) => {
    const dom = document.createElement("div");
    dom.dataset.kind = kind;
    const contentDOM = document.createElement("div");
    contentDOM.className = "block-editor-body";
    const { control, update } = build(editor, (attrs) => {
      const pos = getPos();
      const current = pos === undefined ? null : editor.state.doc.nodeAt(pos);
      // On a page that is only shown, a toggle still opens and a to-do can still be ticked.
      if (pos === undefined || !current || (!editor.isEditable && kind === "Callout")) return;
      editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, ...attrs }));
    });
    control.contentEditable = "false";
    dom.append(control, contentDOM);
    const refresh = (current: ProseMirrorNode) => {
      dom.dataset.id = String(current.attrs.id ?? "");
      showColours(dom, current);
      update(current, dom);
    };
    refresh(node);
    return {
      dom,
      contentDOM,
      update: (next) => {
        if (next.type !== node.type) return false;
        refresh(next);
        return true;
      },
      ignoreMutation: (mutation) => !contentDOM.contains(mutation.target),
      stopEvent: (event) => control.contains(event.target as globalThis.Node),
    };
  };
}

const labelText = (node: ProseMirrorNode, fallback: string) => node.firstChild?.textContent.trim() || fallback;

const Todo = Node.create({
  name: "todo",
  ...container,
  addAttributes: () => ({
    ...blockAttributes,
    checked: {
      default: false,
      parseHTML: (element: HTMLElement) => element.dataset.checked === "true",
      renderHTML: ({ checked }: Record<string, unknown>) => ({ "data-checked": String(checked === true) }),
    },
  }),
  parseHTML: () => [{ tag: 'div[data-kind="Todo"]' }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-kind": "Todo" }), 0],
  addNodeView: () =>
    controlledView("Todo", (_editor, set) => {
      const control = document.createElement("label");
      control.className = "block-editor-check";
      const box = document.createElement("input");
      box.type = "checkbox";
      box.addEventListener("change", () => set({ checked: box.checked }));
      control.append(box);
      return {
        control,
        update: (node, dom) => {
          box.checked = node.attrs.checked === true;
          box.setAttribute("aria-label", labelText(node, "To-do"));
          dom.dataset.checked = String(box.checked);
        },
      };
    }),
});

const Quote = Node.create({
  name: "quote",
  ...container,
  addAttributes: () => blockAttributes,
  parseHTML: () => [{ tag: "blockquote" }],
  renderHTML: ({ HTMLAttributes }) => ["blockquote", mergeAttributes(HTMLAttributes, { "data-kind": "Quote" }), 0],
});

const Toggle = Node.create({
  name: "toggle",
  ...container,
  addAttributes: () => ({
    ...blockAttributes,
    open: {
      default: true,
      parseHTML: (element: HTMLElement) => element.dataset.open !== "false",
      renderHTML: ({ open }: Record<string, unknown>) => ({ "data-open": String(open !== false) }),
    },
  }),
  parseHTML: () => [{ tag: 'div[data-kind="Toggle"]' }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-kind": "Toggle" }), 0],
  addNodeView: () =>
    controlledView("Toggle", (_editor, set) => {
      const control = document.createElement("button");
      control.type = "button";
      control.className = "block-editor-disclosure";
      let open = true;
      control.addEventListener("click", () => set({ open: !open }));
      return {
        control,
        update: (node, dom) => {
          open = node.attrs.open !== false;
          control.setAttribute("aria-expanded", String(open));
          control.setAttribute("aria-label", `Contents of ${labelText(node, "toggle")}`);
          dom.dataset.open = String(open);
        },
      };
    }),
});

const Callout = Node.create({
  name: "callout",
  ...container,
  addAttributes: () => ({
    ...blockAttributes,
    icon: {
      default: defaultCalloutIcon,
      parseHTML: (element: HTMLElement) => element.dataset.icon || defaultCalloutIcon,
      renderHTML: ({ icon }: Record<string, unknown>) => ({ "data-icon": icon }),
    },
  }),
  parseHTML: () => [{ tag: 'div[data-kind="Callout"]' }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-kind": "Callout" }), 0],
  addNodeView: () =>
    controlledView("Callout", (_editor, set) => {
      const control = document.createElement("button");
      control.type = "button";
      control.className = "block-editor-icon";
      let icon: string = defaultCalloutIcon;
      control.addEventListener("click", () => {
        const at = calloutIcons.findIndex(([symbol]) => symbol === icon);
        set({ icon: calloutIcons[(at + 1) % calloutIcons.length][0] });
      });
      return {
        control,
        update: (node) => {
          icon = String(node.attrs.icon);
          control.textContent = icon;
          const name = calloutIcons.find(([symbol]) => symbol === icon)?.[1] ?? "Custom";
          control.setAttribute("aria-label", `Callout icon: ${name}. Change it`);
        },
      };
    }),
});

/** Words on a coloured card. The colour is saved by its name. */
const Note = Node.create({
  name: "note",
  ...container,
  addAttributes: () => ({
    ...blockAttributes,
    color: {
      default: colourNames[0],
      parseHTML: (element: HTMLElement) => element.dataset.color || colourNames[0],
      renderHTML: ({ color }: Record<string, unknown>) => ({ "data-color": color }),
    },
  }),
  parseHTML: () => [{ tag: 'div[data-kind="Note"]' }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-kind": "Note" }), 0],
});

/** An arrow between two blocks of the page. A canvas draws it; any other page says it in words. */
const Arrow = Node.create<Pick<AppBlockOptions, "app">>({
  name: "arrow",
  atom: true,
  addOptions: () => ({}),
  addAttributes: () => ({
    id: { default: null, parseHTML: (element: HTMLElement) => element.dataset.id, rendered: false },
    ...Object.fromEntries(
      ["from", "to", "label"].map((name) => [
        name,
        {
          default: "",
          parseHTML: (element: HTMLElement) => element.getAttribute(`data-${name}`) ?? "",
          renderHTML: (attrs: Record<string, unknown>) => ({ [`data-${name}`]: attrs[name] }),
        },
      ]),
    ),
  }),
  parseHTML: () => [{ tag: 'div[data-kind="Arrow"]' }],
  renderHTML: ({ node, HTMLAttributes }) => [
    "div",
    mergeAttributes(HTMLAttributes, { "data-kind": "Arrow" }),
    String(node.attrs.label || "→"),
  ],
  addNodeView() {
    const { app } = this.options;
    return ({ node, getPos, editor }) => {
      const dom = document.createElement("div");
      dom.dataset.kind = "Arrow";
      dom.contentEditable = "false";
      const show = () => {
        const pos = getPos();
        const arrow = canvasArrows(editor.state.doc).find((item) => item.pos === pos);
        const text = arrow ? arrowText(arrow, app) : "";
        if (dom.textContent !== text) dom.textContent = text;
      };
      // The names in it are the words of other blocks, which change on their own.
      editor.on("transaction", show);
      queueMicrotask(show);
      return {
        dom,
        update: (next) => next.type === node.type,
        ignoreMutation: () => true,
        destroy: () => editor.off("transaction", show),
      };
    };
  },
});

const Divider = Node.create({
  name: "divider",
  group: "block",
  atom: true,
  addAttributes: () => blockAttributes,
  parseHTML: () => [{ tag: "hr" }],
  renderHTML: ({ HTMLAttributes }) => ["hr", HTMLAttributes],
});

/** Blocks side by side. The outer element is what `editor.css` measures to decide if they fit. */
const Columns = Node.create({
  name: "columns",
  group: "block",
  content: "column+",
  isolating: true,
  addAttributes: () => blockAttributes,
  parseHTML: () => [{ tag: 'div[data-kind="Columns"]' }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-kind": "Columns" }), 0],
  addNodeView:
    () =>
    ({ node }) => {
      const dom = document.createElement("div");
      dom.dataset.kind = "Columns";
      const contentDOM = document.createElement("div");
      contentDOM.className = "block-editor-columns";
      dom.append(contentDOM);
      const show = (current: ProseMirrorNode) => {
        dom.dataset.id = String(current.attrs.id ?? "");
        dom.dataset.count = String(current.childCount);
        contentDOM.style.setProperty(
          "--_columns",
          columnWidths(current)
            .map((width) => `minmax(0, ${width}fr)`)
            .join(" "),
        );
      };
      show(node);
      return {
        dom,
        contentDOM,
        update: (next) => {
          if (next.type !== node.type) return false;
          show(next);
          return true;
        },
        ignoreMutation: (mutation) =>
          !contentDOM.contains(mutation.target) || (mutation.type === "attributes" && mutation.target === contentDOM),
      };
    },
});

/** One column. It isn't a block to pick up on its own: the blocks in it are, and so are all the columns. */
const Column = Node.create({
  name: "column",
  content: "block+",
  isolating: true,
  selectable: false,
  addAttributes: () => ({
    id: { default: null, rendered: false },
    width: {
      default: null,
      parseHTML: (element: HTMLElement) => Number(element.dataset.width) || null,
      renderHTML: ({ width }: Record<string, unknown>) => (width ? { "data-width": width } : {}),
    },
  }),
  parseHTML: () => [{ tag: "div[data-column]" }],
  renderHTML: ({ HTMLAttributes }) => ["div", mergeAttributes(HTMLAttributes, { "data-column": "" }), 0],
});

export interface FileOptions {
  readFile: (fileID: string) => Promise<Blob>;
}

const fileAttributes = (names: readonly string[]) =>
  Object.fromEntries(
    names.map((name) => [
      name,
      {
        default: null,
        parseHTML: (element: HTMLElement) => {
          const value = element.getAttribute(`data-${name.toLowerCase()}`);
          return name === "size" && value !== null ? Number(value) : value;
        },
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs[name] === null ? {} : { [`data-${name.toLowerCase()}`]: attrs[name] },
      },
    ]),
  );

const Image = Node.create<FileOptions>({
  name: "image",
  group: "block",
  content: "inline*",
  isolating: true,
  addOptions: () => ({ readFile: () => Promise.reject(new Error("No files here.")) }),
  addAttributes: () => ({ ...blockAttributes, ...fileAttributes(["fileId", "name"]) }),
  parseHTML: () => [{ tag: 'figure[data-kind="Image"]', contentElement: "figcaption" }],
  renderHTML: ({ HTMLAttributes }) => [
    "figure",
    mergeAttributes(HTMLAttributes, { "data-kind": "Image" }),
    ["figcaption", 0],
  ],
  addNodeView() {
    const { readFile } = this.options;
    return ({ node }) => {
      const dom = document.createElement("figure");
      dom.dataset.kind = "Image";
      const frame = document.createElement("div");
      frame.className = "block-editor-image";
      frame.contentEditable = "false";
      const contentDOM = document.createElement("figcaption");
      dom.append(frame, contentDOM);
      let url: string | undefined;
      let shown: unknown;
      let destroyed = false;
      const show = (current: ProseMirrorNode) => {
        dom.dataset.id = String(current.attrs.id ?? "");
        contentDOM.dataset.empty = String(current.content.size === 0);
        const { fileId, name } = current.attrs as { fileId: string | null; name: string };
        const picture = frame.querySelector("img");
        if (picture) picture.alt = name || "Image";
        if (fileId === shown) return;
        shown = fileId;
        frame.textContent = fileId ? "Loading image…" : "No image";
        if (!fileId) return;
        readFile(fileId).then(
          (blob) => {
            if (destroyed || shown !== fileId) return;
            if (url) URL.revokeObjectURL(url);
            url = URL.createObjectURL(blob);
            const image = document.createElement("img");
            image.src = url;
            image.alt = name || "Image";
            image.draggable = false;
            frame.replaceChildren(image);
          },
          () => {
            if (!destroyed) frame.textContent = `${name || "This image"} could not be loaded.`;
          },
        );
      };
      show(node);
      return {
        dom,
        contentDOM,
        update: (next) => {
          if (next.type !== node.type) return false;
          show(next);
          return true;
        },
        ignoreMutation: (mutation) => !contentDOM.contains(mutation.target),
        destroy: () => {
          destroyed = true;
          if (url) URL.revokeObjectURL(url);
        },
      };
    };
  },
});

export function fileSize(bytes: unknown): string {
  if (typeof bytes !== "number") return "";
  if (bytes < 1000) return `${bytes} bytes`;
  return bytes < 1_000_000 ? `${Math.round(bytes / 1000)} KB` : `${(bytes / 1_000_000).toFixed(1)} MB`;
}

const File = Node.create<FileOptions>({
  name: "file",
  group: "block",
  atom: true,
  addOptions: () => ({ readFile: () => Promise.reject(new Error("No files here.")) }),
  addAttributes: () => ({ ...blockAttributes, ...fileAttributes(["fileId", "name", "size"]) }),
  parseHTML: () => [{ tag: 'div[data-kind="File"]' }],
  renderHTML: ({ node, HTMLAttributes }) => [
    "div",
    mergeAttributes(HTMLAttributes, { "data-kind": "File" }),
    String(node.attrs.name ?? "File"),
  ],
  addNodeView() {
    const { readFile } = this.options;
    return ({ node }) => {
      const { id, fileId, name, size } = node.attrs as { id: string; fileId: string; name: string; size: number };
      const dom = document.createElement("div");
      dom.dataset.kind = "File";
      dom.dataset.id = id;
      const button = document.createElement("button");
      button.type = "button";
      const title = document.createElement("span");
      title.textContent = name || "File";
      const detail = document.createElement("small");
      detail.textContent = fileSize(size);
      // The space keeps the name and size apart for screen readers.
      button.append(title, " ", detail);
      button.title = "Download";
      button.addEventListener("click", () => {
        readFile(fileId).then(
          (blob) => {
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = name || "file";
            link.click();
            setTimeout(() => URL.revokeObjectURL(url), 10_000);
          },
          () => {
            detail.textContent = "Could not be downloaded";
            detail.setAttribute("role", "alert");
          },
        );
      });
      dom.append(button);
      return {
        dom,
        stopEvent: (event) => button.contains(event.target as globalThis.Node) && !/^drag|drop/.test(event.type),
        ignoreMutation: () => true,
      };
    };
  },
});

/** The locked blocks shown since the app opened, so one that is cut or copied can be pasted whole. */
const shownLocked = new Map<string, Record<string, unknown>>();

/** A block from a newer or different app. It is shown, can be moved or deleted, and is never changed. */
const UnknownBlock = Node.create({
  name: "unknownBlock",
  group: "block",
  atom: true,
  addAttributes: () => ({
    ...blockAttributes,
    kind: { default: "", rendered: false },
    blocks: { default: [], rendered: false },
  }),
  // The copied HTML only names the block; one from another window arrives as plain words.
  parseHTML: () => [
    {
      tag: 'div[data-kind="Unknown"]',
      getAttrs: (element) => shownLocked.get(element.getAttribute("data-id") ?? "") ?? false,
    },
  ],
  renderHTML: ({ node, HTMLAttributes }) => {
    const { id, kind, blocks } = node.attrs;
    if (id) shownLocked.set(String(id), { kind, blocks });
    const [first] = node.attrs.blocks as { content?: { text?: unknown } }[];
    const text = typeof first?.content?.text === "string" ? first.content.text : "";
    return [
      "div",
      mergeAttributes(HTMLAttributes, { "data-kind": "Unknown" }),
      `${String(node.attrs.kind)} block, kept as it is${text ? `: ${text}` : ""}`,
    ];
  },
});

export interface AppBlockOptions {
  app?: AppBlocks;
  host?: AppBlockHost;
}

/** The app's blocks shown since it opened, so one that is cut or copied can be pasted whole. */
const shownAppBlocks = new Map<string, EditorBlock>();

/** A block the app draws. The editor holds its data whole and gives React the element to draw it in. */
const AppBlock = Node.create<AppBlockOptions>({
  name: "appBlock",
  group: "block",
  atom: true,
  addOptions: () => ({}),
  addAttributes: () => ({ ...blockAttributes, block: { default: null, rendered: false } }),
  parseHTML: () => [
    {
      tag: 'div[data-kind="App"]',
      getAttrs: (element) => {
        const block = shownAppBlocks.get(element.getAttribute("data-id") ?? "");
        return block ? { block: { ...block, props: withCanvasPlace(block.props, null) } } : false;
      },
    },
  ],
  renderHTML({ node, HTMLAttributes }) {
    const { id, block } = node.attrs as { id: string | null; block: EditorBlock };
    if (id) shownAppBlocks.set(id, block);
    return ["div", mergeAttributes(HTMLAttributes, { "data-kind": "App" }), this.options.app?.text(block) ?? ""];
  },
  addNodeView() {
    const { app, host } = this.options;
    if (!app || !host) return null;
    return ({ node, getPos, editor }) => {
      const dom = document.createElement("div");
      dom.dataset.kind = "App";
      dom.contentEditable = "false";
      const read = (current: ProseMirrorNode): EditorBlock => ({
        ...(current.attrs.block as EditorBlock),
        id: String(current.attrs.id ?? ""),
        parentID: null,
      });
      const mark = (block: EditorBlock) => {
        dom.dataset.id = block.id;
        dom.dataset.size = app.size(block);
      };
      const change = (changes: AppBlockChanges) => {
        const pos = getPos();
        const current = pos === undefined ? null : editor.state.doc.nodeAt(pos);
        if (pos === undefined || current?.type !== node.type || !editor.isEditable) return;
        const old = read(current);
        const block = { ...(current.attrs.block as EditorBlock), ...changes };
        // The place and the size on the page are the editor's to keep, until the app gives the block another size of its own.
        const size = readGridSize(old.props.grid);
        const resized = app.size({ ...old, ...changes }) !== app.size(old);
        block.props = withGridSize(
          {
            ...block.props,
            ...(old.props.grid === undefined ? {} : { grid: old.props.grid }),
            ...(old.props.canvas === undefined ? {} : { canvas: old.props.canvas }),
          },
          resized ? readGridSize({ height: size?.height }) : size,
        );
        editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "block", block));
      };
      const first = read(node);
      mark(first);
      const key = host.add({ element: dom, block: first, change });
      return {
        dom,
        update: (next) => {
          if (next.type !== node.type) return false;
          const block = read(next);
          mark(block);
          host.update(key, block);
          return true;
        },
        // Its buttons, links and fields work as they do anywhere else; a click beside them selects the block.
        stopEvent: (event) =>
          event.target instanceof Element &&
          event.target !== dom &&
          event.target.closest("a, button, input, select, textarea, [tabindex]") !== null &&
          !/^drag|drop/.test(event.type),
        ignoreMutation: () => true,
        destroy: () => host.remove(key),
      };
    };
  },
});

export interface MentionOptions {
  mentions?: PageMentions;
}

/** Another page named inside a line. It is saved with the page's ID, and shows the page's name now. */
const Mention = Node.create<MentionOptions>({
  name: "mention",
  group: "inline",
  inline: true,
  atom: true,
  marks: "",
  addOptions: () => ({}),
  addAttributes: () => ({
    pageId: {
      default: "",
      parseHTML: (element: HTMLElement) => element.dataset.mention,
      renderHTML: ({ pageId }: Record<string, unknown>) => ({ "data-mention": pageId }),
    },
    label: { default: "", parseHTML: (element: HTMLElement) => element.textContent, rendered: false },
  }),
  parseHTML: () => [{ tag: 'span[data-mention]:not([data-mention=""])' }],
  renderHTML: ({ node, HTMLAttributes }) => ["span", HTMLAttributes, String(node.attrs.label)],
  renderText: ({ node }) => String(node.attrs.label),
  extendNodeSchema: () => ({ leafText: (node: ProseMirrorNode) => String(node.attrs.label ?? "") }),
  addNodeView() {
    const { mentions } = this.options;
    return ({ node }) => {
      const { pageId, label } = node.attrs as { pageId: string; label: string };
      const dom = document.createElement(mentions ? "a" : "span");
      dom.className = "block-editor-mention";
      dom.draggable = false;
      const show = () => {
        const title = mentions?.title(pageId);
        const gone = title === null;
        dom.textContent = gone ? `${label || "Page"} (not found)` : title || label || "Page";
        dom.classList.toggle("is-gone", gone);
        if (!mentions) return;
        if (gone) dom.removeAttribute("href");
        else dom.setAttribute("href", mentions.href(pageId));
      };
      show();
      dom.addEventListener("click", (event) => {
        event.preventDefault();
        if (mentions && mentions.title(pageId) !== null) mentions.open(pageId);
      });
      const stop = mentions?.subscribe(show);
      return {
        dom,
        update: (next) => next.type === node.type && next.attrs.pageId === pageId && next.attrs.label === label,
        ignoreMutation: () => true,
        destroy: () => stop?.(),
      };
    };
  },
});

/** Gives every block an ID, and a new one to a copy, wherever the copy was put. */
const BlockIDs = Extension.create({
  name: "blockIDs",
  addProseMirrorPlugins: () => [
    new Plugin({
      key: new PluginKey("blockIDs"),
      appendTransaction: (transactions, before, state) => {
        if (!transactions.some((transaction) => transaction.docChanged)) return null;
        /** Whether the block that had this ID before the change is another one, further on. */
        const isCopy = (id: string, pos: number) => {
          const old = findBlock(before.doc, id);
          if (!old) return false;
          const now = transactions.reduce((at, { mapping }) => mapping.map(at), old.pos);
          return now > pos && state.doc.nodeAt(now)?.attrs.id === id;
        };
        const seen = new Set<string>();
        const transaction = state.tr;
        state.doc.descendants((node, pos) => {
          if (!node.type.isInGroup("block") && !["column", "arrow"].includes(node.type.name)) return false;
          const id = node.attrs.id as string | null;
          if (!id || seen.has(id) || isCopy(id, pos)) {
            const fresh = newBlockID();
            transaction.setNodeAttribute(pos, "id", fresh);
            seen.add(fresh);
          } else seen.add(id);
          return true;
        });
        return transaction.docChanged ? transaction.setMeta("addToHistory", false) : null;
      },
    }),
  ],
});

/** Tells `editor.css` how large each block is on a grid page. */
const GridSizes = Extension.create<Pick<AppBlockOptions, "app">>({
  name: "gridSizes",
  addOptions: () => ({}),
  addProseMirrorPlugins() {
    const { app } = this.options;
    return [
      new Plugin({
        key: new PluginKey("gridSizes"),
        props: {
          decorations: ({ doc }) => {
            const sizes: Decoration[] = [];
            doc.forEach((node, pos) => {
              if (isArrow(node)) return;
              const { width, height } = gridSizeOf(node, app);
              if (width < gridColumns || height)
                sizes.push(Decoration.node(pos, pos + node.nodeSize, { style: gridStyle(width, height) }));
            });
            return DecorationSet.create(doc, sizes);
          },
        },
      }),
    ];
  },
});

/** Shows a hint in the empty block being written in, and in a column with nothing in it. */
const Hint = Extension.create({
  name: "hint",
  addProseMirrorPlugins() {
    const { editor } = this;
    return [
      new Plugin({
        key: new PluginKey("hint"),
        props: {
          decorations: ({ doc, selection }) => {
            if (!editor.isEditable) return null;
            const hints: Decoration[] = [];
            const hint = (from: number, to: number, text: string) =>
              hints.push(Decoration.node(from, to, { "data-hint": text }));
            const { $from, empty } = selection;
            const writing = empty && $from.parent.type.name === "paragraph" && $from.parent.content.size === 0;
            if (writing) hint($from.before(), $from.after(), "Write, or type / for blocks");
            doc.descendants((node, pos) => {
              if (isEmptyColumn(node) && !(writing && $from.before() === pos + 1))
                hint(pos + 1, pos + node.nodeSize - 1, "Empty column");
              return !node.isTextblock;
            });
            return DecorationSet.create(doc, hints);
          },
        },
      }),
    ];
  },
});

/** Inline code can take a colour, unlike in Tiptap, where code shuts out every other format. */
const Formats = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map((extension) =>
      extension.name === "code"
        ? (extension as Mark).extend({ excludes: "code bold italic underline strike link" })
        : extension,
    );
  },
});

export function editorExtensions(files: FileOptions, app: AppBlockOptions & MentionOptions & CodeOptions = {}) {
  return [
    Formats.configure({
      document: false,
      paragraph: false,
      heading: false,
      blockquote: false,
      bulletList: false,
      orderedList: false,
      listItem: false,
      listKeymap: false,
      codeBlock: false,
      horizontalRule: false,
      trailingNode: false,
      // Dragged blocks have their own line (`PageSession.dragOver`).
      dropcursor: false,
      link: {
        openOnClick: false,
        autolink: true,
        defaultProtocol: "https",
        HTMLAttributes: { rel: "noopener noreferrer nofollow", target: "_blank" },
        // An address typed without a scheme gets https. Any scheme but these is refused, and so are the
        // spaces and control characters that can hide one.
        isAllowedUri: (url) =>
          !/[^!-\uffff]/.test(url) &&
          (/^(https?:\/\/|mailto:)/i.test(url) || !/^([a-z][a-z0-9+.-]*:|[/\\#?])/i.test(url)),
      },
    }),
    Page,
    Paragraph,
    Heading,
    BlockText,
    BulletedList,
    NumberedList,
    Todo,
    Quote,
    Toggle,
    Callout,
    Note,
    Arrow.configure({ app: app.app }),
    ArrowEnds,
    codeBlock(blockAttributes).configure({ onPickLanguage: app.onPickLanguage }),
    CodeColours,
    ...simpleTableNodes(blockAttributes),
    TextColour,
    Highlight,
    Divider,
    Columns,
    Column,
    Image.configure(files),
    File.configure(files),
    UnknownBlock,
    AppBlock.configure({ app: app.app, host: app.host }),
    Mention.configure({ mentions: app.mentions }),
    BlockIDs,
    GridSizes.configure({ app: app.app }),
    Hint,
  ];
}
