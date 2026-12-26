import { Mark, mergeAttributes } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { currentBlock, isContainer, type BlockCommand } from "./commands";
import { colourKinds, readColour, type ColourKind } from "./model";

const dataNames = { textColor: "data-text-color", highlight: "data-highlight" } as const;

/** The colours of a whole block, for its node's attributes. */
export const colourAttributes = Object.fromEntries(
  colourKinds.map((kind) => [
    kind,
    {
      default: null,
      parseHTML: (element: HTMLElement) => readColour(element.getAttribute(dataNames[kind])),
      renderHTML: (attrs: Record<string, unknown>) =>
        readColour(attrs[kind]) ? { [dataNames[kind]]: attrs[kind] } : {},
    },
  ]),
);

/** Shows a block's colours on an element the editor made itself. */
export function showColours(dom: HTMLElement, { attrs }: ProseMirrorNode) {
  for (const kind of colourKinds) {
    const colour = readColour(attrs[kind]);
    if (colour) dom.setAttribute(dataNames[kind], colour);
    else dom.removeAttribute(dataNames[kind]);
  }
}

const colourMark = (kind: ColourKind, tag: "span" | "mark") =>
  Mark.create({
    name: kind,
    addAttributes: () => ({
      color: {
        default: null,
        parseHTML: (element: HTMLElement) => element.getAttribute(dataNames[kind]),
        renderHTML: ({ color }: Record<string, unknown>) => ({ [dataNames[kind]]: color }),
      },
    }),
    parseHTML: () => [{ tag: `${tag}[${dataNames[kind]}]:not([${dataNames[kind]}=""])` }],
    renderHTML: ({ HTMLAttributes }) => [tag, mergeAttributes(HTMLAttributes), 0],
  });

export const TextColour = colourMark("textColor", "span");
export const Highlight = colourMark("highlight", "mark");

/** Code has the theme's own colours, and a sticky note's background is the note's colour. */
export const canColour = (node: ProseMirrorNode, kind: ColourKind) =>
  (node.isTextblock || isContainer(node)) &&
  !["image", "codeBlock"].includes(node.type.name) &&
  !(kind === "highlight" && node.type.name === "note");

/** Colours the whole block, or takes its colour away. */
export const colourBlock =
  (kind: ColourKind, colour: string | null): BlockCommand =>
  (state, dispatch) => {
    const block = currentBlock(state);
    if (!block || !canColour(block.node, kind)) return false;
    dispatch?.(state.tr.setNodeAttribute(block.pos, kind, colour));
    return true;
  };
