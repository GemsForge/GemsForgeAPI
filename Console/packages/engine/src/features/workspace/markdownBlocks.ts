import type { BlockContent, DefinitionContent, Definition, ListItem, PhrasingContent, Root, RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import type { EditorBlock } from "@gemsforge/editor";

type Mark = { type: string; attrs?: Record<string, string> };
type Inline = { type: "text"; text: string; marks?: Mark[] } | { type: "hardBreak" };
/** One of Gem Life's own images. */
type StoredImage = { type: "image"; fileId: string; name: string };
type Piece = Inline | StoredImage;
type Nodes = ReadonlyArray<RootContent | BlockContent | DefinitionContent>;

const parser = unified().use(remarkParse).use(remarkGfm);
const maximumLines = 200;
const maximumCharacters = 20_000;
const storedFile = /^\/file-metadata\/([A-Za-z0-9_-]+)\/content$/;

/** The address when a page may link to it, or null. */
function webAddress(url: string): string | null {
  if (!/^(https?:\/\/|mailto:)/i.test(url.trim())) return null;
  try {
    return new URL(url.trim()).href;
  } catch {
    return null;
  }
}

/** The editor keeps marks in this order. In another one, the first edit would save every marked block again. */
const markOrder = ["link", "bold", "italic", "strike"];
function withMark(marks: readonly Mark[], mark: Mark): Mark[] {
  return [...marks.filter(({ type }) => type !== mark.type), mark].sort(
    (left, right) => markOrder.indexOf(left.type) - markOrder.indexOf(right.type),
  );
}

/** Words with their line breaks. */
function words(text: string, marks: readonly Mark[]): Inline[] {
  return text
    .split("\n")
    .flatMap((line, index): Inline[] => [
      ...(index > 0 ? [{ type: "hardBreak" } as const] : []),
      ...(line ? [{ type: "text" as const, text: line, ...(marks.length > 0 ? { marks: [...marks] } : {}) }] : []),
    ]);
}

/** Neighbouring words with the same marks become one piece, as the editor writes them. */
function joined(nodes: readonly Inline[]): Inline[] {
  const result: Inline[] = [];
  for (const node of nodes) {
    const last = result.at(-1);
    if (node.type === "text" && last?.type === "text" && JSON.stringify(last.marks) === JSON.stringify(node.marks))
      result[result.length - 1] = { ...last, text: last.text + node.text };
    else result.push(node);
  }
  return result;
}

function contentOf(nodes: readonly Inline[]): Record<string, unknown> {
  const rich = joined(nodes);
  const text = rich.map((node) => (node.type === "text" ? node.text : "\n")).join("");
  return rich.some((node) => node.type === "text" && node.marks) ? { text, rich } : { text };
}

/**
 * A record's Markdown body as the editor's blocks (#702). What a page has no block for yet, such as a
 * table or raw HTML, keeps every character as plain words, so nothing written goes missing. The same
 * Markdown always gives the same blocks with the same IDs.
 */
export function markdownBlocks(markdown: string): EditorBlock[] {
  const source = markdown.replace(/\r\n?/g, "\n");
  const tree: Root = parser.parse(source);
  const blocks: EditorBlock[] = [];
  const definitions = new Map<string, Definition>();
  const usedDefinitions = new Set<string>();

  const add = (kind: string, content: Record<string, unknown>, parentID: string | null, props = {}) => {
    const id = `markdown-${blocks.length + 1}`;
    blocks.push({ id, parentID, kind, content, props });
    return id;
  };
  const written = (node: { position?: { start: { offset?: number }; end: { offset?: number } } }) =>
    source.slice(node.position?.start.offset ?? 0, node.position?.end.offset ?? 0);

  const collect = (nodes: Nodes) => {
    for (const node of nodes) {
      if (node.type === "definition" && !definitions.has(node.identifier)) definitions.set(node.identifier, node);
      if ("children" in node) collect(node.children as Nodes);
    }
  };
  collect(tree.children);

  const link = (url: string, label: Inline[], marks: readonly Mark[]): Inline[] => {
    const href = webAddress(url);
    const text = label.map((node) => (node.type === "text" ? node.text : " ")).join("");
    // An address the page may not open is written out beside its words.
    if (!href) return [...label, ...(text === url ? [] : words(text ? ` (${url})` : url, marks))];
    const mark = { type: "link", attrs: { href } };
    if (!text) return words(url, withMark(marks, mark));
    return label.map((node) =>
      node.type === "text"
        ? // Code can't also be a link, and where a link goes matters more.
          {
            ...node,
            marks: withMark(
              (node.marks ?? []).filter(({ type }) => type !== "code"),
              mark,
            ),
          }
        : node,
    );
  };

  const inline = (nodes: readonly PhrasingContent[], marks: readonly Mark[] = []): Piece[] =>
    nodes.flatMap((node): Piece[] => {
      switch (node.type) {
        case "text":
          return words(node.value, marks);
        case "strong":
          return inline(node.children, withMark(marks, { type: "bold" }));
        case "emphasis":
          return inline(node.children, withMark(marks, { type: "italic" }));
        case "delete":
          return inline(node.children, withMark(marks, { type: "strike" }));
        case "inlineCode":
          return words(node.value, [{ type: "code" }]);
        case "break":
          return [{ type: "hardBreak" }];
        case "link":
          return linked(node.url, inline(node.children, marks), marks);
        case "image":
          return image(node.url, node.alt ?? "", marks);
        case "linkReference":
        case "imageReference": {
          const target = definitions.get(node.identifier);
          if (!target) return words(written(node), marks);
          usedDefinitions.add(node.identifier);
          return node.type === "imageReference"
            ? image(target.url, node.alt ?? "", marks)
            : linked(target.url, inline(node.children, marks), marks);
        }
        default:
          return words(written(node), marks);
      }
    });
  const image = (url: string, alt: string, marks: readonly Mark[]): Piece[] => {
    const fileId = storedFile.exec(url.trim())?.[1];
    // A picture on another site isn't loaded: opening a page shouldn't tell that site.
    return fileId ? [{ type: "image", fileId, name: alt }] : link(url, words(alt, marks), marks);
  };
  const linked = (url: string, children: Piece[], marks: readonly Mark[]): Piece[] => {
    const images = children.filter((piece) => piece.type === "image");
    const label = children.filter((piece) => piece.type !== "image");
    return [
      ...images,
      ...(images.length > 0 && label.length === 0 ? link(url, words(url, marks), marks) : link(url, label, marks)),
    ];
  };

  /** A paragraph's words, cut where an image stood: each image is a block of its own. */
  const pieces = (nodes: readonly PhrasingContent[]) => {
    const parts: Array<Inline[] | StoredImage> = [[]];
    for (const piece of inline(nodes)) {
      const last = parts.at(-1);
      if (piece.type === "image") parts.push(piece);
      else if (Array.isArray(last)) last.push(piece);
      else parts.push([piece]);
    }
    return parts.map((part) => {
      if (!Array.isArray(part)) return part;
      const isBreak = (node: Inline | undefined) => node?.type === "hardBreak";
      while (isBreak(part[0])) part.shift();
      while (isBreak(part.at(-1))) part.pop();
      return part;
    });
  };
  const addPieces = (parts: ReadonlyArray<Inline[] | StoredImage>, parentID: string | null) => {
    for (const part of parts)
      if (!Array.isArray(part)) add("Image", { text: "" }, parentID, { fileId: part.fileId, name: part.name });
      else if (part.length > 0) add("Text", contentOf(part), parentID);
  };

  /** A block that holds others: the words its first paragraph starts with are its own. */
  const container = (kind: string, children: Nodes, parentID: string | null, props = {}) => {
    const [head, ...rest] = children;
    const [own, ...after] = head?.type === "paragraph" ? pieces(head.children) : [];
    const id = add(kind, contentOf(Array.isArray(own) ? own : []), parentID, props);
    addPieces(after, id);
    visit(head?.type === "paragraph" ? rest : children, id);
  };

  const item = (node: ListItem, isOrdered: boolean, parentID: string | null) => {
    if (typeof node.checked === "boolean") return container("Todo", node.children, parentID, { checked: node.checked });
    if (isOrdered) return container("NumberedList", node.children, parentID);
    const marker = written(node).startsWith("-") ? "dash" : "bullet";
    container("BulletedList", node.children, parentID, { marker });
  };

  /** Long text is cut into several blocks between lines: the API refuses a block over 200 KB. */
  const code = (text: string, parentID: string | null) => {
    let lines: string[] = [];
    const flush = () => {
      if (lines.length > 0) add("Text", contentOf(words(lines.join("\n"), [{ type: "code" }])), parentID);
      lines = [];
    };
    let length = 0;
    for (const line of text.split("\n")) {
      if (lines.length >= maximumLines || length + line.length > maximumCharacters) {
        flush();
        length = 0;
      }
      lines.push(line);
      length += line.length + 1;
    }
    flush();
  };

  const visit = (nodes: Nodes, parentID: string | null) => {
    for (const node of nodes) {
      switch (node.type) {
        case "paragraph":
          addPieces(pieces(node.children), parentID);
          break;
        case "heading": {
          const [own, ...after] = pieces(node.children);
          if (Array.isArray(own) && own.length > 0)
            add("Heading", contentOf(own), parentID, { level: Math.min(node.depth, 3) });
          addPieces(after, parentID);
          break;
        }
        case "blockquote":
          container("Quote", node.children, parentID);
          break;
        case "list":
          for (const child of node.children) item(child, node.ordered === true, parentID);
          break;
        case "thematicBreak":
          add("Divider", {}, parentID);
          break;
        case "code":
          // The language after the fence has nowhere else to go.
          code(node.lang ? written(node) : node.value, parentID);
          break;
        case "definition":
          break;
        default:
          code(written(node), parentID);
      }
    }
  };
  visit(tree.children, null);
  // An address nothing links to would otherwise go missing.
  for (const [identifier, node] of definitions)
    if (!usedDefinitions.has(identifier)) add("Text", { text: written(node) }, null);
  return blocks;
}
