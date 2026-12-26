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
 * each cell holds only words. A table that lays out other tables is taken apart, and a single cell copied
 * from a spreadsheet is just its words.
 */
export function tidyTables(page: Document) {
  const isCopiedHere = page.querySelector("[data-pm-slice]") !== null;
  for (const table of Array.from(page.querySelectorAll("table"))) {
    if (table.querySelector("table") || table.getAttribute("role") === "presentation") {
      const cells = Array.from(table.rows).flatMap((row) => Array.from(row.cells));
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
    rows.forEach((row, top) => {
      let left = 0;
      for (const cell of Array.from(row.cells)) {
        while (grid[top][left]) left += 1;
        const isHeader = cell.nodeName === "TH" || row.parentElement?.nodeName === "THEAD";
        flatten(cell);
        const height = Math.min(cell.rowSpan || rows.length, rows.length - top);
        // An untidy sheet can merge a title over thousands of empty columns.
        const width = Math.min(cell.colSpan, 100);
        for (let down = 0; down < height; down += 1)
          for (let across = 0; across < width; across += 1) {
            const part = page.createElement(isHeader ? "th" : "td");
            if (down === 0 && across === 0) part.append(...Array.from(cell.childNodes));
            grid[top + down][left + across] = part;
          }
        left += width;
      }
    });
    const width = Math.max(0, ...grid.map((cells) => cells.length));
    const { caption } = table;
    if (caption?.textContent?.trim()) {
      const words = page.createElement("p");
      words.append(...Array.from(caption.childNodes));
      table.before(words);
    }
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

/** How many cells the largest table in some copied HTML has. */
export const countCells = (html: string) =>
  html.includes("<t")
    ? Math.max(
        0,
        ...Array.from(new DOMParser().parseFromString(html, "text/html").querySelectorAll("table"), ({ rows }) =>
          Array.from(rows)
            .flatMap((row) => Array.from(row.cells))
            .reduce((total, { colSpan }) => total + Math.min(colSpan, 100), 0),
        ),
      )
    : 0;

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
