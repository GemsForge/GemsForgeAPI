/** A larger table than this belongs in the app's own data, and would be too much to save in one block. */
export const maxPastedCells = 2_000;

const blockTags =
  "address, article, aside, blockquote, center, dd, div, dl, dt, figcaption, figure, footer, h1, h2, h3, h4, h5, h6, header, hr, li, main, ol, p, pre, section, ul";

/** Turns the blocks in a cell into lines, because a cell holds only words. */
function flatten(cell: Element) {
  const breaks = new Set<Element>();
  const lineBreak = () => {
    const line = document.createElement("br");
    breaks.add(line);
    return line;
  };
  // Code keeps its lines, which would otherwise become spaces.
  for (const code of Array.from(cell.querySelectorAll("pre"))) {
    const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    while (walker.nextNode()) texts.push(walker.currentNode as Text);
    for (const text of texts)
      text.replaceWith(...text.data.split("\n").flatMap((line, at) => (at > 0 ? [lineBreak(), line] : [line])));
  }
  for (const block of Array.from(cell.querySelectorAll(blockTags)))
    block.replaceWith(lineBreak(), ...Array.from(block.childNodes), lineBreak());
  // Of the breaks added here, only one between two pieces of content stays.
  const pieces: Node[] = [];
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.nodeName === "BR" || (node.nodeType === Node.TEXT_NODE && node.textContent?.trim())) pieces.push(node);
  }
  const isAdded = (node: Node | undefined) => node instanceof Element && breaks.has(node);
  pieces.forEach((node, at) => {
    const hasWordsAfter = pieces.slice(at + 1).some((next) => !isAdded(next));
    if (isAdded(node) && (at === 0 || isAdded(pieces[at - 1]) || !hasWordsAfter)) node.parentNode?.removeChild(node);
  });
}

/**
 * Makes every pasted table a plain grid: merged cells are split, with the words in the first of them, and
 * each cell holds only words. A table that lays out other tables or a single cell of blocks is taken apart,
 * and a single cell copied from a spreadsheet is just its words.
 */
export function tidyTables(page: Document) {
  const isCopiedHere = page.querySelector("[data-pm-slice]") !== null;
  for (const table of Array.from(page.querySelectorAll("table"))) {
    // The paste is refused (`hasHugeTable`), so there is no need to spend seconds on reading it.
    if (countIn(table) > maxPastedCells) {
      table.remove();
      continue;
    }
    const { caption } = table;
    if (caption?.textContent?.trim()) {
      const words = page.createElement("p");
      words.append(...Array.from(caption.childNodes));
      table.before(words);
    }
    const cells = Array.from(table.rows).flatMap((row) => Array.from(row.cells));
    const isWrapper = !isCopiedHere && cells.length === 1 && cells[0].querySelector(blockTags) !== null;
    if (isWrapper || table.querySelector("table") || table.getAttribute("role") === "presentation") {
      table.replaceWith(
        ...cells.map((cell) => {
          const block = page.createElement("div");
          block.append(...Array.from(cell.childNodes));
          return block;
        }),
      );
      continue;
    }
    const rows = Array.from(table.rows);
    const grid: Element[][] = rows.map(() => []);
    // Up to the last column where a cell starts. A title can be merged over thousands of empty ones.
    let width = 0;
    rows.forEach((row, top) => {
      let left = 0;
      for (const cell of Array.from(row.cells)) {
        while (grid[top][left]) left += 1;
        const isHeader = cell.nodeName === "TH" || row.parentElement?.nodeName === "THEAD";
        flatten(cell);
        const height = Math.min(cell.rowSpan || rows.length, rows.length - top);
        const span = Math.min(cell.colSpan, 100);
        width = Math.max(width, left + 1);
        for (let down = 0; down < height; down += 1)
          for (let across = 0; across < span; across += 1) {
            const part = page.createElement(isHeader ? "th" : "td");
            if (down === 0 && across === 0) part.append(...Array.from(cell.childNodes));
            grid[top + down][left + across] = part;
          }
        left += span;
      }
    });
    if (width === 0 || (!isCopiedHere && width * grid.length === 1)) {
      const words = page.createElement("span");
      words.append(...Array.from(grid[0]?.[0]?.childNodes ?? []));
      table.replaceWith(words);
      continue;
    }
    const body = page.createElement("tbody");
    for (const cells of grid) {
      const row = page.createElement("tr");
      for (let at = 0; at < width; at += 1) row.append(cells[at] ?? page.createElement("td"));
      body.append(row);
    }
    table.replaceChildren(body);
  }
}

const countIn = ({ rows }: HTMLTableElement) => Array.from(rows).reduce((total, { cells }) => total + cells.length, 0);

/** Whether copied HTML has a table with more cells than a page can take. */
export const hasHugeTable = (html: string) =>
  html.includes("<t") &&
  Array.from(new DOMParser().parseFromString(html, "text/html").querySelectorAll("table")).some(
    (table) => countIn(table) > maxPastedCells,
  );

/**
 * The cells in text copied from a spreadsheet: tabs between columns, and quotes around a cell that has a
 * line break in it. Answers null for any other text, such as code that starts its lines with tabs.
 */
export function readCells(text: string): string[][] | null {
  if (!text.includes("\t")) return null;
  const rows: string[][] = [[""]];
  const source = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  for (let at = 0; at < source.length; at += 1) {
    const row = rows[rows.length - 1];
    const isStart = at === 0 || source[at - 1] === "\t" || source[at - 1] === "\n";
    const quoted = isStart && source[at] === '"' ? /^"((?:[^"]|"")*)"(?=\t|\n|$)/.exec(source.slice(at)) : null;
    // A quoted cell without a tab or a line break in it was typed with its quotes.
    if (quoted && /[\t\n]/.test(quoted[1])) {
      row[row.length - 1] = quoted[1].replace(/""/g, '"');
      at += quoted[0].length - 1;
    } else if (source[at] === "\t") row.push("");
    else if (source[at] === "\n") rows.push([""]);
    else row[row.length - 1] += source[at];
  }
  const isEven = rows.every((row) => row.length === rows[0].length);
  return isEven && rows[0].length > 1 && rows.some((row) => row[0].trim()) ? rows : null;
}
