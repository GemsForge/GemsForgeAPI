// Markdown to Gem Life blocks, and back (#868). The shapes are the ones the page editor saves
// (docs/Workspace.md). It reads the Markdown that AI tools write, not all of CommonMark: what it
// doesn't know stays on the page as plain words. The Chat page uses the same rules in Swift
// (Sources/Services/PageMarkdown.swift); test/markdown-cases.json keeps the two alike.

// MARK: Words with formatting

const plain = (nodes) => nodes.map((node) => (node.type === "hardBreak" ? "\n" : node.text)).join("");
const isSafeLink = (href) => /^(https?:\/\/|mailto:)[^\s]+$/i.test(href);

// Each finds its formatting at the start of the text, and gives the words inside it.
const MARKS = [
  { type: "bold", pattern: /^(\*\*|__)(?=\S)([\s\S]*?\S)\1(?!\*)/ },
  { type: "strike", pattern: /^(~~)(?=\S)([\s\S]*?\S)\1/ },
  { type: "italic", pattern: /^(\*)(?=[^\s*])((?:[^*]|\*\*[^*]+\*\*)+)(?<!\s)\1(?!\*)/ },
  { type: "italic", pattern: /^(_)(?=[^\s_])([^_]*?[^\s_])\1(?![A-Za-z0-9])/ },
];
const LINK = /^!?\[((?:\\.|[^\]\\])*)\]\(\s*<?((?:[^\s()<>]|\([^\s()]*\))+)>?(?:\s+"[^"]*")?\s*\)/;

// Looking no further for where formatting ends keeps a very long text quick.
const LONGEST_MARK = 5_000;

function inline(text, marks = []) {
  const nodes = [];
  let words = "";
  const node = (value, more = marks) => ({ type: "text", text: value, ...(more.length ? { marks: more } : {}) });
  const flush = () => {
    if (words) nodes.push(node(words));
    words = "";
  };
  const inside = (type) => marks.some((mark) => mark.type === type);
  let at = 0;
  while (at < text.length) {
    const rest = text.slice(at, at + LONGEST_MARK);
    const before = text[at - 1] ?? " ";
    let match;
    if (rest[0] === "\n") {
      flush();
      nodes.push({ type: "hardBreak" });
      at += 1;
    } else if ((match = /^\\([\\`*_~[\](){}#+\-.!|>])/.exec(rest))) {
      words += match[1];
      at += 2;
    } else if ((match = /^(`+)(?!`)([\s\S]*?[^`])\1(?!`)/.exec(rest))) {
      flush();
      nodes.push(node(match[2].replace(/\n/g, " ").replace(/^ (.*[^ ].*) $/, "$1"), [...marks, { type: "code" }]));
      at += match[0].length;
    } else if (!inside("link") && (match = LINK.exec(rest))) {
      const [whole, label, href] = match;
      if (isSafeLink(href)) {
        flush();
        nodes.push(...inline(label || href, [...marks, { type: "link", attrs: { href } }]));
      } else words += plain(inline(label));
      at += whole.length;
    } else if ((match = MARKS.filter(({ type }) => !inside(type)).map(({ type, pattern }) => ({ type, found: pattern.exec(rest) }))
      .find(({ found }) => found && !(found[1][0] === "_" && /[A-Za-z0-9]/.test(before))))) {
      flush();
      nodes.push(...inline(match.found[2], [...marks, { type: match.type }]));
      at += match.found[0].length;
    } else {
      words += rest[0];
      at += 1;
    }
  }
  flush();
  return nodes;
}

/** A block's words: `text` always, and `rich` when they are formatted. */
function content(text) {
  const nodes = inline(text);
  return { text: plain(nodes), ...(nodes.some((node) => node.marks) ? { rich: nodes } : {}) };
}

/** Joins the lines of one paragraph. Two spaces or a backslash at the end of a line keep the break. */
const joined = (lines) => lines.map((line, index) => {
  if (index === lines.length - 1) return line.trim();
  return /( {2,}|\\)$/.test(line) ? `${line.trim().replace(/\\$/, "")}\n` : `${line.trim()} `;
}).join("");

// MARK: Markdown to blocks

const FENCE = /^(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/;
const HEADING = /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/;
const DIVIDER = /^([-*_])(?:\s*\1){2,}\s*$/;
const ITEM = /^([-*+]|\d{1,9}[.)])(?:\s+(.*))?$/;
const TABLE_LINE = /^\s*:?-+:?\s*$/;
const CALLOUT = /^\[!(\w+)\]\s*(.*)$/;
const ICONS = { note: "💡", tip: "💡", info: "ℹ️", important: "❗", warning: "⚠️", caution: "⚠️" };

const width = (line) => line.replace(/\t/g, "    ").match(/^ */)[0].length;
const cells = (line) => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
const isTable = (line, next) => line.includes("|") && next !== undefined && next.includes("-")
  && cells(next).every((cell) => TABLE_LINE.test(cell)) && cells(next).length === cells(line).length;

/** The blocks of a page, parents first. IDs count up and only name a block inside the request. */
export function markdownToBlocks(markdown) {
  const blocks = [];
  const add = (parentID, kind, blockContent = {}, props = {}) => {
    const id = String(blocks.length + 1);
    blocks.push({ id, ...(parentID ? { parentID } : {}), kind, content: blockContent, props });
    return id;
  };

  const read = (lines, top) => {
    // List items that text further to the right belongs to.
    let items = [];
    let at = 0;
    while (at < lines.length) {
      const line = lines[at];
      if (!line.trim()) {
        at += 1;
        continue;
      }
      const indent = width(line);
      const words = line.trim();
      const item = ITEM.exec(words);
      items = items.filter((open) => (item && !DIVIDER.test(words) ? indent > open.indent : indent >= open.inner));
      const parent = items.at(-1)?.id ?? top;
      let match;

      if ((match = FENCE.exec(words))) {
        const end = new RegExp(`^${match[1][0]}{${match[1].length},}\\s*$`);
        const code = [];
        at += 1;
        while (at < lines.length && !end.test(lines[at].trim())) {
          code.push(lines[at].slice(Math.min(indent, lines[at].match(/^\s*/)[0].length)));
          at += 1;
        }
        at += 1;
        add(parent, "Code", { text: code.join("\n") }, { language: match[2].toLowerCase() });
      } else if ((match = HEADING.exec(words))) {
        add(parent, "Heading", content(match[2]), { level: Math.min(match[1].length, 3) });
        at += 1;
      } else if (DIVIDER.test(words)) {
        add(parent, "Divider");
        at += 1;
      } else if (words[0] === ">") {
        const quoted = [];
        while (at < lines.length && lines[at].trim()[0] === ">") {
          quoted.push(lines[at].trim().replace(/^> ?/, ""));
          at += 1;
        }
        const callout = CALLOUT.exec(quoted[0].trim());
        if (callout) quoted[0] = callout[2];
        while (quoted.length && !quoted[0].trim()) quoted.shift();
        // Its first paragraph is the quote's own words. The rest goes inside it.
        let own = quoted.findIndex((text, index) => !text.trim() || startsBlock(text, quoted[index + 1]));
        if (own < 0) own = quoted.length;
        const icon = callout && (ICONS[callout[1].toLowerCase()] ?? ICONS.note);
        const id = add(parent, callout ? "Callout" : "Quote", content(joined(quoted.slice(0, own))), callout ? { icon } : {});
        read(quoted.slice(own), id);
      } else if (item) {
        const [, marker, rest = ""] = item;
        const todo = /^\[([ xX])\](?:\s+(.*))?$/.exec(rest);
        const own = [todo ? todo[2] ?? "" : rest];
        at += 1;
        // Lines right below that start nothing else go on with the item's words.
        while (at < lines.length && lines[at].trim() && !startsBlock(lines[at], lines[at + 1])) {
          own.push(lines[at]);
          at += 1;
        }
        const numbered = /\d/.test(marker);
        const [kind, props] = todo ? ["Todo", { checked: todo[1] !== " " }]
          : numbered ? ["NumberedList", {}] : ["BulletedList", { marker: "bullet" }];
        items.push({ id: add(parent, kind, content(joined(own)), props), indent, inner: indent + 2 });
      } else if (isTable(line, lines[at + 1])) {
        const rows = [cells(line)];
        at += 2;
        while (at < lines.length && lines[at].trim() && lines[at].includes("|")) {
          rows.push(cells(lines[at]));
          at += 1;
        }
        const size = Math.max(...rows.map((row) => row.length));
        const filled = rows.map((row) => Array.from({ length: size }, (_, index) => content(row[index] ?? "")));
        const text = filled.map((row) => row.map((cell) => cell.text.replace(/\s+/g, " ")).join("\t")).join("\n");
        add(parent, "SimpleTable", { text, rows: filled }, { headerRow: true, headerColumn: false });
      } else {
        const own = [line];
        at += 1;
        while (at < lines.length && lines[at].trim() && !startsBlock(lines[at], lines[at + 1])) {
          own.push(lines[at]);
          at += 1;
        }
        add(parent, "Text", content(joined(own)));
      }
    }
  };
  read(String(markdown).replace(/\r\n?/g, "\n").split("\n"), undefined);
  return blocks;
}

function startsBlock(line, next) {
  const words = line.trim();
  return words[0] === ">" || [FENCE, HEADING, DIVIDER, ITEM].some((pattern) => pattern.test(words)) || isTable(line, next);
}

// MARK: Blocks to Markdown

const WRAPS = { code: "`", strike: "~~", italic: "*", bold: "**" };

function words(content = {}) {
  const text = typeof content.text === "string" ? content.text : "";
  if (!Array.isArray(content.rich)) return text;
  return content.rich.map((node) => {
    if (node.type === "hardBreak") return "\n";
    if (node.type === "mention") return `@${node.label ?? ""}`;
    let value = node.text ?? "";
    // Formatting can't start or end with a space in Markdown.
    const [, start, middle, end] = /^(\s*)([\s\S]*?)(\s*)$/.exec(value);
    if (!middle) return value;
    value = middle;
    const marks = node.marks ?? [];
    for (const [type, wrap] of Object.entries(WRAPS)) if (marks.some((mark) => mark.type === type)) value = `${wrap}${value}${wrap}`;
    const href = marks.find((mark) => mark.type === "link")?.attrs?.href;
    return `${start}${href ? `[${value}](${href})` : value}${end}`;
  }).join("");
}

const APP_BLOCKS = { View: "table or board", Metric: "dashboard number", Notebook: "project notebook", PageLink: "link to a page", Arrow: "arrow" };

/** A page as Markdown, for reading. What Markdown can't hold is named in [brackets]. */
export function blocksToMarkdown(blocks) {
  const inside = new Map();
  for (const block of blocks) {
    const parent = block.parentBlockID ?? null;
    inside.set(parent, [...(inside.get(parent) ?? []), block]);
  }
  const indented = (text, by) => text.split("\n").map((line) => (line ? by + line : line)).join("\n");
  const isItem = ({ kind }) => ["BulletedList", "NumberedList", "Todo", "Toggle"].includes(kind);

  const write = (parent) => {
    let number = 0;
    let previous;
    let result = "";
    for (const block of inside.get(parent) ?? []) {
      number = block.kind === "NumberedList" ? number + 1 : 0;
      const text = one(block, number);
      if (previous) result += isItem(previous) && isItem(block) ? "\n" : "\n\n";
      result += text;
      previous = block;
    }
    return result;
  };
  const one = (block, number) => {
    const { kind, content: own = {}, props = {} } = block;
    const nested = write(block.blockID);
    const first = inside.get(block.blockID)?.[0];
    // Without an empty line, a paragraph would go on with the item's own words.
    const gap = first && (isItem(first) || first.kind === "Code") ? "\n" : "\n\n";
    const below = (by) => (nested ? `${gap}${indented(nested, by)}` : "");
    const after = nested ? `\n\n${nested}` : "";
    const text = words(own);
    switch (kind) {
      case "Text": return text + after;
      case "Heading": return `${"#".repeat([1, 2, 3].includes(props.level) ? props.level : 1)} ${text}${after}`;
      case "BulletedList": return `- ${indented(text, "  ").trimStart()}${below("  ")}`;
      case "NumberedList": return `${number}. ${indented(text, "   ").trimStart()}${below("   ")}`;
      case "Todo": return `- [${props.checked === true ? "x" : " "}] ${indented(text, "  ").trimStart()}${below("  ")}`;
      case "Toggle": return `- ${indented(text, "  ").trimStart()}${below("  ")}`;
      case "Quote":
      case "Note": return `${text}${after}`.split("\n").map((line) => `> ${line}`.trimEnd()).join("\n");
      case "Callout": return `> [!NOTE]\n${`${text}${after}`.split("\n").map((line) => `> ${line}`.trimEnd()).join("\n")}`;
      case "Divider": return `---${after}`;
      case "Columns": return nested;
      case "Code": {
        const fence = "`".repeat(Math.max(3, ...[...String(own.text ?? "").matchAll(/`+/g)].map(([ticks]) => ticks.length + 1)));
        return `${fence}${props.language ?? ""}\n${own.text ?? ""}\n${fence}${after}`;
      }
      case "SimpleTable": {
        const rows = (Array.isArray(own.rows) ? own.rows : []).map((row) => row.map((cell) => words(cell).replace(/\n/g, " ").replace(/(\\*)\|/g, "$1$1\\|")));
        if (!rows.length) return text + after;
        const line = (row) => `| ${row.join(" | ")} |`;
        return [line(rows[0]), line(rows[0].map(() => "---")), ...rows.slice(1).map(line)].join("\n") + after;
      }
      case "Image": return `[Picture: ${text || props.name || "no name"}]${after}`;
      case "File": return `[File: ${props.name || text || "no name"}]${after}`;
      default: return `[A ${APP_BLOCKS[kind] ?? "block"} from the app${text ? `: ${text}` : ""}]${after}`;
    }
  };
  return write(null);
}
