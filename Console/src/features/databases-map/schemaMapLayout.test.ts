import { describe, expect, it } from "vitest";
import type { SchemaMapLink, SchemaMapTable } from "@gemsforge/engine/types";
import { BOX, defaultPositions, FILES_ID, linkPaths, onCanvas, parsePositions } from "./schemaMapLayout";
import { isStoredTableName, linksOf, reviewItems, storedName, visibleMap } from "./schemaMapModel";

const table = (tableID: string, spaceID: string | null = "s1"): SchemaMapTable => ({
  tableID,
  physicalName: tableID,
  title: tableID,
  spaceID,
  isBuiltIn: false,
  canAddFields: true,
  fields: [],
});
const link = (
  sourceTableID: string,
  targetTableID: string | null,
  kind: SchemaMapLink["kind"] = "Relation",
  id = `${sourceTableID}-${targetTableID}-${kind}`,
): SchemaMapLink => ({ id, kind, name: id, sourceTableID, targetTableID });

describe("defaultPositions", () => {
  it("never puts two boxes on top of each other, even with many tables and a loop of links", () => {
    const tables = Array.from({ length: 24 }, (_, index) => table(`t${index}`, index % 2 ? "s1" : "s2"));
    const links = [
      ...Array.from({ length: 9 }, (_, index) => link("t0", `t${index + 1}`)),
      link("t1", "t0"),
      link("t10", "t11"),
      link("t12", "t12"),
    ];
    const boxes = Object.values(defaultPositions(tables, links, ["s1", "s2"]));
    expect(boxes).toHaveLength(25);
    for (const [index, box] of boxes.entries())
      for (const other of boxes.slice(index + 1))
        expect(Math.abs(box.x - other.x) >= BOX.width || Math.abs(box.y - other.y) >= BOX.height).toBe(true);
  });

  it("puts linked tables beside the one they share and unlinked tables below", () => {
    const at = defaultPositions(
      [table("a"), table("b"), table("hub"), table("alone")],
      [link("a", "hub"), link("hub", "b")],
      [],
    );
    expect(at.a.x).toBe(at.b.x);
    expect(at.a.x).toBeGreaterThan(at.hub.x);
    expect(at.alone.y).toBeGreaterThan(Math.max(at.a.y, at.b.y));
    expect(at[FILES_ID].y).toBeGreaterThan(at.alone.y);
  });

  it("ignores a link to a table that isn't shown", () => {
    expect(defaultPositions([table("a")], [link("a", "gone")], []).a).toEqual({ x: 24, y: 24 });
  });
});

describe("linkPaths", () => {
  it("draws every link apart, including two between the same tables and one to itself", () => {
    const links = [link("a", "b"), link("b", "a"), link("a", "a"), link("a", null, "File")];
    const paths = linkPaths(links, { a: { x: 0, y: 0 }, b: { x: 300, y: 0 }, [FILES_ID]: { x: 0, y: 200 } });
    expect(new Set(paths.map(({ path }) => path)).size).toBe(4);
    expect(paths.some(({ path }) => path.includes("NaN"))).toBe(false);
  });
});

describe("stored positions", () => {
  it("drops anything that isn't a pair of numbers", () => {
    expect(parsePositions({ a: { x: 1, y: 2 }, b: { x: "1", y: 2 }, c: null })).toEqual({ a: { x: 1, y: 2 } });
    expect(parsePositions(["a"])).toBeUndefined();
    expect(onCanvas({ x: -5, y: 3.6 })).toEqual({ x: 0, y: 4 });
  });
});

describe("the map's links", () => {
  const map = {
    tables: [table("a"), table("b", "s2"), table("c"), table("d")],
    links: [link("a", "b", "Database"), link("c", null, "File"), link("d", "d")],
  };

  it("hides file links until they are asked for, and links to a Space that isn't chosen", () => {
    expect(visibleMap(map, "", false).links.map((item) => item.kind)).toEqual(["Database", "Relation"]);
    expect(visibleMap(map, "", true).links).toHaveLength(3);
    expect(visibleMap(map, "s1", true).links.map((item) => item.kind)).toEqual(["File", "Relation"]);
  });

  it("reviews database links and tables linked to no other table", () => {
    const summary = (spaceID: string) => reviewItems(map, spaceID).map((item) => [item.kind, item.table.tableID]);
    expect(summary("")).toEqual([
      ["Link only", "a"],
      ["Not linked", "c"],
      ["Not linked", "d"],
    ]);
    // `b` is linked from another Space, so it isn't "Not linked".
    expect(summary("s2")).toEqual([["Link only", "a"]]);
  });

  it("lists a table linked to itself once", () => {
    expect(linksOf("d", map).map(({ other }) => other?.tableID)).toEqual(["d"]);
  });
});

describe("storedName", () => {
  it("joins words the way the API names a column", () => {
    expect(storedName(" reading list 2 ")).toBe("ReadingList2");
    expect(isStoredTableName(storedName("2 lists"))).toBe(false);
    expect(isStoredTableName(storedName("Café"))).toBe(false);
  });
});
