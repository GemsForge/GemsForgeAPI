import type { SchemaMapLink, SchemaMapTable } from "@gemsforge/engine/types";

/** The size of a box on the Databases map, in pixels. The CSS reads the same numbers from here. */
export const BOX = { width: 176, height: 60 } as const;
const GAP = { x: 56, y: 32 } as const;
const MARGIN = 24;
/** Groups of linked tables wrap to a new row past this width, so the map stays readable on a laptop. */
const ROW_WIDTH = 960;
/** How many unlinked tables sit side by side below the linked ones. */
const UNLINKED_COLUMNS = 4;

/** The box that file links lead to. Files aren't a table on the map. */
export const FILES_ID = "files";

export type Point = { x: number; y: number };
export type Positions = Record<string, Point>;

const linkEnd = (link: SchemaMapLink) => link.targetTableID ?? FILES_ID;

/**
 * Where each table sits until the owner moves it. Linked tables form one group: the table with the
 * most links comes first and the tables it reaches sit in the columns to its right. Groups follow
 * `spaceOrder`, and tables with no links come last.
 */
export function defaultPositions(
  tables: readonly SchemaMapTable[],
  links: readonly SchemaMapLink[],
  spaceOrder: readonly string[],
): Positions {
  const neighbours = new Map(tables.map((table) => [table.tableID, new Set<string>()]));
  for (const link of links) {
    const target = link.targetTableID;
    if (!target || target === link.sourceTableID) continue;
    if (!neighbours.has(target) || !neighbours.has(link.sourceTableID)) continue;
    neighbours.get(target)?.add(link.sourceTableID);
    neighbours.get(link.sourceTableID)?.add(target);
  }
  const degree = (table: SchemaMapTable) => neighbours.get(table.tableID)?.size ?? 0;
  const spaceRank = (table: SchemaMapTable) => {
    const rank = spaceOrder.indexOf(table.spaceID ?? "");
    return rank < 0 ? spaceOrder.length : rank;
  };
  const ranked = [...tables].sort(
    (left, right) =>
      spaceRank(left) - spaceRank(right) || degree(right) - degree(left) || left.title.localeCompare(right.title),
  );

  const positions: Positions = {};
  const placed = new Set<string>();
  let left = MARGIN;
  let top = MARGIN;
  let rowHeight = 0;
  for (const first of ranked) {
    if (placed.has(first.tableID) || degree(first) === 0) continue;
    // Start from the group's best-connected table, whichever Space brought the group here.
    const members = reach(first.tableID, neighbours).flat();
    const root = members.reduce((best, id) =>
      (neighbours.get(id)?.size ?? 0) > (neighbours.get(best)?.size ?? 0) ? id : best,
    );
    const columns = reach(root, neighbours);
    const width = columns.length * (BOX.width + GAP.x);
    const height = Math.max(...columns.map((column) => column.length)) * (BOX.height + GAP.y);
    if (left > MARGIN && left + width > ROW_WIDTH) {
      left = MARGIN;
      top += rowHeight;
      rowHeight = 0;
    }
    columns.forEach((column, columnIndex) => {
      const offset = (height - column.length * (BOX.height + GAP.y)) / 2;
      column.forEach((id, rowIndex) => {
        placed.add(id);
        positions[id] = {
          x: left + columnIndex * (BOX.width + GAP.x),
          y: Math.round(top + offset + rowIndex * (BOX.height + GAP.y)),
        };
      });
    });
    left += width;
    rowHeight = Math.max(rowHeight, height);
  }
  const unlinkedTop = top + rowHeight;
  ranked
    .filter((table) => !placed.has(table.tableID))
    .forEach((table, index) => {
      positions[table.tableID] = {
        x: MARGIN + (index % UNLINKED_COLUMNS) * (BOX.width + GAP.x),
        y: unlinkedTop + Math.floor(index / UNLINKED_COLUMNS) * (BOX.height + GAP.y),
      };
    });
  // Below everything else, so showing file links moves no table.
  positions[FILES_ID] = { x: MARGIN, y: canvasSize(Object.values(positions)).height - MARGIN + GAP.y };
  return positions;
}

/** The tables reached from one table, one list per step away from it. */
function reach(start: string, neighbours: ReadonlyMap<string, ReadonlySet<string>>): string[][] {
  const seen = new Set([start]);
  const steps = [[start]];
  for (let step = steps[0]; step.length;) {
    const next: string[] = [];
    for (const id of step)
      for (const other of neighbours.get(id) ?? []) {
        if (seen.has(other)) continue;
        seen.add(other);
        next.push(other);
      }
    if (next.length) steps.push(next);
    step = next;
  }
  return steps;
}

/** The space the boxes take, with a margin on every side. */
export function canvasSize(points: readonly Point[]) {
  return {
    width: Math.max(0, ...points.map((point) => point.x + BOX.width)) + MARGIN,
    height: Math.max(0, ...points.map((point) => point.y + BOX.height)) + MARGIN,
  };
}

/** Keeps a moved box on the map: it can go as far right and down as the owner likes, but never off the start. */
export const onCanvas = (point: Point): Point => ({
  x: Math.max(0, Math.round(point.x)),
  y: Math.max(0, Math.round(point.y)),
});

/** Checks positions read from storage and drops any that aren't two numbers. */
export function parsePositions(stored: unknown): Positions | undefined {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return undefined;
  return Object.fromEntries(
    Object.entries(stored).filter(
      (entry): entry is [string, Point] => Number.isFinite(entry[1]?.x) && Number.isFinite(entry[1]?.y),
    ),
  );
}

/** Each link with its place among the links between the same two boxes, so they don't draw on top of each other. */
export function linkPaths(links: readonly SchemaMapLink[], positions: Positions) {
  const pairKey = (link: SchemaMapLink) => [link.sourceTableID, linkEnd(link)].sort().join("|");
  const pairs = new Map<string, SchemaMapLink[]>();
  for (const link of links) pairs.set(pairKey(link), [...(pairs.get(pairKey(link)) ?? []), link]);
  return links.flatMap((link) => {
    const from = positions[link.sourceTableID];
    const to = positions[linkEnd(link)];
    if (!from || !to) return [];
    const pair = pairs.get(pairKey(link)) ?? [link];
    const offset = (pair.indexOf(link) - (pair.length - 1) / 2) * 12;
    return [{ link, path: linkPath(from, to, offset) }];
  });
}

/** A curve between the facing sides of two boxes, or a loop on the right of one box linked to itself. */
function linkPath(from: Point, to: Point, offset: number) {
  const startY = from.y + BOX.height / 2 + offset;
  const endY = to.y + BOX.height / 2 + offset;
  if (from.x === to.x && from.y === to.y) {
    const x = from.x + BOX.width;
    return `M ${x} ${startY - 12} c 36 -8 36 32 0 24`;
  }
  // Boxes above one another have no facing sides, so the line leaves and arrives on the right.
  const apart = to.x - from.x;
  if (Math.abs(apart) < BOX.width) {
    const right = Math.max(from.x, to.x) + BOX.width + 40;
    return `M ${from.x + BOX.width} ${startY} C ${right} ${startY} ${right} ${endY} ${to.x + BOX.width} ${endY}`;
  }
  const startX = apart > 0 ? from.x + BOX.width : from.x;
  const endX = apart > 0 ? to.x : to.x + BOX.width;
  const middle = (startX + endX) / 2;
  return `M ${startX} ${startY} C ${middle} ${startY} ${middle} ${endY} ${endX} ${endY}`;
}
