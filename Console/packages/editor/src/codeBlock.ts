import { Extension, InputRule, Node, mergeAttributes } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, TextSelection, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { colourCode, isLanguageReady, loadLanguage, type ColouredRange } from "./codeColours";
import { currentBlock, isArrow, turnInto, type BlockCommand } from "./commands";
import { findLanguage, languageLabel } from "./languages";

export const isCode = (node: ProseMirrorNode) => node.type.name === "codeBlock";

export interface CodeOptions {
  /** Opens the list of languages under the button that was pressed. */
  onPickLanguage?: (blockID: string, button: HTMLElement) => void;
}

const lineCount = (node: ProseMirrorNode) => node.textContent.split("\n").length;

/** Where nothing can be typed there is no cursor to scroll with, so a long line or a wide table takes the focus. */
export function scrollByKey(frame: HTMLElement, isEditable: boolean) {
  if (isEditable) frame.removeAttribute("tabindex");
  else frame.tabIndex = 0;
}

async function copyText(text: string) {
  try {
    return await navigator.clipboard.writeText(text);
  } catch {
    // An app on a plain http address has no clipboard, and a browser may refuse it: it copies a selection instead.
  }
  const field = document.createElement("textarea");
  field.value = text;
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.append(field);
  const before = document.activeElement;
  field.focus();
  field.select();
  const copied = document.execCommand("copy");
  field.remove();
  if (before instanceof HTMLElement) before.focus();
  if (!copied) throw new Error("The browser refused to copy.");
}

/** The block's node, which knows nothing about colours: those are drawn over it (`CodeColours`). */
export const codeBlock = (blockAttributes: Record<string, object>) =>
  Node.create<CodeOptions>({
    name: "codeBlock",
    group: "block",
    content: "text*",
    marks: "",
    code: true,
    defining: true,
    addOptions: () => ({}),
    addAttributes: () => ({
      ...blockAttributes,
      language: {
        default: "",
        parseHTML: (element: HTMLElement) =>
          element.dataset.language ??
          /(?:^|\s)lang(?:uage)?-(\S+)/.exec(
            `${element.className} ${element.firstElementChild?.className ?? ""}`,
          )?.[1] ??
          "",
        renderHTML: ({ language }: Record<string, unknown>) => (language ? { "data-language": language } : {}),
      },
      lineNumbers: {
        default: false,
        parseHTML: (element: HTMLElement) => element.dataset.lineNumbers === "true",
        renderHTML: ({ lineNumbers }: Record<string, unknown>) => (lineNumbers ? { "data-line-numbers": "true" } : {}),
      },
    }),
    parseHTML: () => [{ tag: "pre", preserveWhitespace: "full" }],
    renderHTML: ({ HTMLAttributes }) => ["pre", mergeAttributes(HTMLAttributes, { "data-kind": "Code" }), ["code", 0]],
    addNodeView() {
      const { onPickLanguage } = this.options;
      return ({ node, getPos, editor }) => {
        let current = node;
        const make = <Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className: string) => {
          const element = document.createElement(tag);
          element.className = className;
          return element;
        };
        const button = (className: string, run: () => void) => {
          const element = make("button", className);
          element.type = "button";
          element.addEventListener("click", run);
          return element;
        };
        const dom = make("div", "");
        dom.dataset.kind = "Code";
        const bar = make("div", "block-editor-code-bar");
        bar.contentEditable = "false";
        // A page that is only shown names the language without the button that changes it.
        const name = make("span", "block-editor-code-name");
        const language = button("block-editor-code-setting", () =>
          onPickLanguage?.(String(current.attrs.id ?? ""), language),
        );
        language.setAttribute("aria-haspopup", "listbox");
        const numbers = button("block-editor-code-setting", () => {
          const pos = getPos();
          if (pos === undefined || !editor.isEditable) return;
          editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, "lineNumbers", !current.attrs.lineNumbers));
        });
        numbers.textContent = "Line numbers";
        let timer: ReturnType<typeof setTimeout> | undefined;
        const copy = button("block-editor-code-copy", () => {
          const say = (text: string) => {
            said.textContent = text;
            clearTimeout(timer);
            timer = setTimeout(() => (said.textContent = ""), 2_500);
          };
          copyText(current.textContent).then(
            () => say("Copied"),
            () => say("Could not be copied"),
          );
        });
        copy.textContent = "Copy";
        copy.setAttribute("aria-label", "Copy code");
        const said = make("span", "block-editor-code-said");
        said.setAttribute("role", "status");
        bar.append(name, language, numbers, said, copy);
        const frame = make("div", "block-editor-code-frame");
        const gutter = make("div", "block-editor-code-lines");
        gutter.contentEditable = "false";
        gutter.setAttribute("aria-hidden", "true");
        const pre = make("pre", "");
        const contentDOM = make("code", "");
        contentDOM.spellcheck = false;
        pre.append(contentDOM);
        frame.append(gutter, pre);
        dom.append(bar, frame);
        const show = (next: ProseMirrorNode) => {
          current = next;
          scrollByKey(pre, editor.isEditable);
          dom.dataset.id = String(next.attrs.id ?? "");
          const label = languageLabel(String(next.attrs.language));
          name.textContent = label;
          language.textContent = label;
          language.setAttribute("aria-label", `Language: ${label}. Change it`);
          const isNumbered = next.attrs.lineNumbers === true;
          numbers.setAttribute("aria-pressed", String(isNumbered));
          gutter.hidden = !isNumbered;
          const lines = isNumbered ? Array.from({ length: lineCount(next) }, (_, at) => at + 1).join("\n") : "";
          if (gutter.textContent !== lines) gutter.textContent = lines;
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
          stopEvent: (event) => bar.contains(event.target as globalThis.Node),
          ignoreMutation: (mutation) => mutation.type !== "selection" && !contentDOM.contains(mutation.target),
          destroy: () => clearTimeout(timer),
        };
      };
    },
    addInputRules: () => [
      new InputRule({
        find: /^```([a-z0-9+#.-]*)\s$/i,
        handler: ({ state, range, match }) => {
          if (state.selection.$from.parent.type.name !== "paragraph") return null;
          state.tr.delete(range.from, range.to);
          // Reading `tr` again brings the chainable state up to date with the deletion.
          void state.tr;
          turnInto({ kind: "Code", attrs: { language: findLanguage(match[1])?.id ?? match[1] } })(
            state,
            () => undefined,
          );
          return undefined;
        },
      }),
    ],
  });

const colourKey = new PluginKey<DecorationSet>("codeColours");
/** A block's node never changes, so its colours are worked out once, unless its language wasn't ready. */
const known = new WeakMap<ProseMirrorNode, ColouredRange[]>();

function rangesOf(node: ProseMirrorNode): ColouredRange[] {
  const language = String(node.attrs.language);
  if (!isLanguageReady(language)) return [];
  const found = known.get(node) ?? colourCode(language, node.textContent);
  known.set(node, found);
  return found;
}

function codeLanguagesIn(doc: ProseMirrorNode) {
  const names = new Set<string>();
  doc.descendants((node) => {
    if (isCode(node)) names.add(String(node.attrs.language));
    return !node.isTextblock;
  });
  return names;
}

function coloured(doc: ProseMirrorNode) {
  const pieces: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (isCode(node))
      for (const { from, to, token } of rangesOf(node))
        pieces.push(Decoration.inline(pos + 1 + from, pos + 1 + to, { class: `block-editor-code-${token}` }));
    return !node.isTextblock;
  });
  return pieces.length > 0 ? DecorationSet.create(doc, pieces) : DecorationSet.empty;
}

/** Draws the colours over the code, and gets each language's rules the first time a page uses it. */
export const CodeColours = Extension.create({
  name: "codeColours",
  addProseMirrorPlugins: () => [
    new Plugin<DecorationSet>({
      key: colourKey,
      state: {
        init: (_config, { doc }) => coloured(doc),
        apply: (transaction, shown) =>
          transaction.docChanged || transaction.getMeta(colourKey) ? coloured(transaction.doc) : shown,
      },
      props: { decorations: (state) => colourKey.getState(state) },
      view: (view) => {
        let isOpen = true;
        let wasEditable = view.editable;
        const asked = new Set<string>();
        const get = (doc: ProseMirrorNode) => {
          for (const name of codeLanguagesIn(doc)) {
            if (asked.has(name)) continue;
            asked.add(name);
            if (isLanguageReady(name)) continue;
            void loadLanguage(name).then((isReady) => {
              if (isReady && isOpen)
                view.dispatch(view.state.tr.setMeta(colourKey, true).setMeta("addToHistory", false));
            });
          }
        };
        get(view.state.doc);
        return {
          update: ({ state, editable, dom }, before) => {
            if (editable !== wasEditable) {
              // A page becomes read-only after its blocks are drawn, which draws none of them again.
              wasEditable = editable;
              dom.querySelectorAll<HTMLElement>("[data-kind='Code'] pre").forEach((pre) => scrollByKey(pre, editable));
            }
            if (state.doc !== before.doc) get(state.doc);
          },
          destroy: () => {
            isOpen = false;
          },
        };
      },
    }),
  ],
});

/** The code block the whole selection is in, with where its words start. */
function codeAround({ selection }: EditorState) {
  const { $from, $to } = selection;
  if (!(selection instanceof TextSelection) || !$from.sameParent($to) || !isCode($from.parent)) return null;
  return { text: $from.parent.textContent, start: $from.start(), from: $from.parentOffset, to: $to.parentOffset };
}

const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;

/** Enter: a new line that starts as far in as this one. */
export const newLineInCode: BlockCommand = (state, dispatch) => {
  const code = codeAround(state);
  if (!code) return false;
  const line = code.text.slice(lineStart(code.text, code.from), code.from);
  dispatch?.(state.tr.insertText(`\n${/^[ \t]*/.exec(line)![0]}`).scrollIntoView());
  return true;
};

/** Tab and Shift+Tab: moves the chosen lines in or out by one step. */
export const indentCode =
  (direction: 1 | -1): BlockCommand =>
  (state, dispatch) => {
    const code = codeAround(state);
    if (!code) return false;
    const { text, start, from, to } = code;
    const step = /^\t/m.test(text) ? "\t" : "  ";
    const transaction = state.tr;
    if (direction > 0 && from === to) transaction.insertText(step);
    else {
      const starts = [lineStart(text, from)];
      for (let at = text.indexOf("\n", from); at >= 0 && at + 1 < to; at = text.indexOf("\n", at + 1))
        starts.push(at + 1);
      // From the last line up, so the places of the lines before it stay right.
      for (const at of starts.reverse()) {
        if (direction > 0) transaction.insertText(step, start + at);
        else {
          const extra = /^(\t| {1,2})/.exec(text.slice(at, at + 2))?.[0].length ?? 0;
          if (extra > 0) transaction.delete(start + at, start + at + extra);
        }
      }
    }
    if (transaction.docChanged) dispatch?.(transaction.scrollIntoView());
    return true;
  };

/** Goes on in a new line of text under the code. */
export const leaveCode: BlockCommand = (state, dispatch) => {
  if (!codeAround(state)) return false;
  const { pos, node } = currentBlock(state)!;
  if (dispatch) {
    const at = pos + node.nodeSize;
    const transaction = state.tr.insert(at, state.schema.nodes.paragraph.create());
    dispatch(transaction.setSelection(TextSelection.create(transaction.doc, at + 1)).scrollIntoView());
  }
  return true;
};

/** Arrow down on the last line, when there is nothing under the code to go to. */
const leaveBelow: BlockCommand = (state, dispatch) => {
  const code = codeAround(state);
  if (!code || code.from !== code.to || code.text.includes("\n", code.from)) return false;
  const { parent, index } = currentBlock(state)!;
  for (let at = index + 1; at < parent.childCount; at += 1) if (!isArrow(parent.child(at))) return false;
  return leaveCode(state, dispatch);
};

/** Changes a code block's language, saved by its name. */
export const setCodeLanguage =
  (language: string): BlockCommand =>
  (state, dispatch) => {
    const block = currentBlock(state);
    if (!block || !isCode(block.node)) return false;
    dispatch?.(state.tr.setNodeAttribute(block.pos, "language", language));
    return true;
  };

export const CodeKeys = Extension.create<{ isCanvas: boolean }>({
  name: "codeKeys",
  // Before `BlockKeys`, whose Tab nests a block.
  priority: 300,
  addOptions: () => ({ isCanvas: false }),
  addStorage: () => ({ isLeaving: false }),
  onTransaction({ transaction }) {
    if (transaction.docChanged || transaction.selectionSet) this.storage.isLeaving = false;
  },
  addKeyboardShortcuts() {
    const run = (command: BlockCommand) => () => command(this.editor.state, this.editor.view.dispatch);
    // After Escape, Tab goes on to the next control, so the keyboard is never trapped in the code.
    const unlessLeaving = (command: BlockCommand) => () => {
      const { isLeaving } = this.storage;
      this.storage.isLeaving = false;
      return !isLeaving && run(command)();
    };
    return {
      Enter: run(newLineInCode),
      "Shift-Enter": run(newLineInCode),
      "Mod-Enter": run(leaveCode),
      Tab: unlessLeaving(indentCode(1)),
      "Shift-Tab": unlessLeaving(indentCode(-1)),
      ...(this.options.isCanvas ? {} : { ArrowDown: run(leaveBelow) }),
      Escape: () => {
        this.storage.isLeaving = true;
        return false;
      },
    };
  },
});
