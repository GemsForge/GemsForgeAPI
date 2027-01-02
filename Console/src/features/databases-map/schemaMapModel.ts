import type { SchemaMap, SchemaMapLink, SchemaMapTable } from "@gemsforge/engine/types";

/** What each kind of link is called wherever the map names it. */
export const linkKindLabels: Readonly<Record<SchemaMapLink["kind"], string>> = {
  Relation: "Relation",
  Database: "Database link",
  File: "File link",
};

/** Where each page that looks after its own table opens. */
export const managedPaths: Readonly<Record<string, string>> = { Budget: "/budget", Accounts: "/accounts" };

/** The map narrowed to one Space, or to all when `spaceID` is empty. A link shows only when both its tables do. */
export function visibleMap(map: SchemaMap, spaceID: string, showsFiles: boolean): SchemaMap {
  const tables = map.tables.filter((table) => !spaceID || table.spaceID === spaceID);
  const shown = new Set(tables.map((table) => table.tableID));
  return {
    tables,
    links: map.links.filter(
      (link) =>
        shown.has(link.sourceTableID) &&
        (link.kind === "File" ? showsFiles : link.targetTableID != null && shown.has(link.targetTableID)),
    ),
  };
}

export type ReviewItem =
  | { kind: "Link only"; table: SchemaMapTable; target: SchemaMapTable; link: SchemaMapLink }
  | { kind: "Not linked"; table: SchemaMapTable };

/**
 * Relationships to review: links the database has but views don't show, then tables linked to no other
 * table. Always worked out from the whole map, so a link to another Space still counts. File links
 * don't, because they join no two tables. A table its own page looks after has nothing to review.
 */
export function reviewItems(map: SchemaMap, spaceID: string): ReviewItem[] {
  const byID = new Map(map.tables.map((table) => [table.tableID, table]));
  const inSpace = (table: SchemaMapTable) => !spaceID || table.spaceID === spaceID;
  const linked = new Set<string>();
  const items: ReviewItem[] = [];
  for (const link of map.links) {
    const table = byID.get(link.sourceTableID);
    const target = link.targetTableID ? byID.get(link.targetTableID) : undefined;
    if (!table || !target) continue;
    if (table !== target) linked.add(table.tableID).add(target.tableID);
    if (link.kind === "Database" && !table.managedBy && (inSpace(table) || inSpace(target)))
      items.push({ kind: "Link only", table, target, link });
  }
  for (const table of map.tables)
    if (inSpace(table) && !table.managedBy && !linked.has(table.tableID)) items.push({ kind: "Not linked", table });
  return items;
}

/** A table's links in both directions, each with the table at the other end. File links have none. */
export function linksOf(tableID: string, map: SchemaMap) {
  const byID = new Map(map.tables.map((table) => [table.tableID, table]));
  return map.links
    .filter((link) => link.sourceTableID === tableID || link.targetTableID === tableID)
    .map((link) => ({
      link,
      other: byID.get((link.sourceTableID === tableID ? link.targetTableID : link.sourceTableID) ?? ""),
    }));
}

/** `Due date` → `DueDate`: the name a table is stored under, made the way the API names a field's column. */
export function storedName(name: string) {
  return name
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join("");
}

/** The table builder's rule for a table's stored name. */
export const isStoredTableName = (name: string) => /^[A-Z][A-Za-z0-9]*$/.test(name);
