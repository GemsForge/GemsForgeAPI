import { describe, expect, it } from "vitest";
import type { WorkspaceTable } from "../../api";
import type { LifeArea } from "../../types";
import { areaForTable, groupByArea, lifeAreaHue, noAreaLabel } from "./lifeAreaGroups";

// Made-up domains, areas and tables (#699).
const domains = [
  { id: "D1", title: "First domain", description: "" },
  { id: "D2", title: "Second domain", description: "" },
];
const area = (areaID: string, domainID: string, sortOrder: number, extra: Partial<LifeArea> = {}): LifeArea => ({
  areaID,
  domainID,
  name: `Area ${areaID}`,
  icon: null,
  hueToken: null,
  sortOrder,
  archivedAt: null,
  createdAt: null,
  updatedAt: null,
  ...extra,
});
const table = (physicalName: string, areaID: string | null): WorkspaceTable => ({
  tableID: `T-${physicalName}`,
  physicalName,
  title: physicalName,
  icon: null,
  spaceID: null,
  areaID,
  isBuiltIn: true,
});

describe("life area groups", () => {
  const areas = [
    area("B", "D2", 0, { hueToken: "peridot" }),
    area("A2", "D1", 2),
    area("A1", "D1", 1),
    area("X", "D1", 3, { archivedAt: "2026-12-20T00:00:00Z" }),
  ];
  const tables = [
    table("Education", "A2"),
    table("Employment", "A1"),
    table("Addresses", "B"),
    table("Transactions", "B"),
    table("GemHues", "X"),
    table("Services", null),
  ];
  const catalog = { domains, areas, tables };

  it("orders sections by domain, then area order, with no area last", () => {
    const items = ["Services", "Education", "ExpenseTransaction", "Employment", "Addresses", "GemHues", "Custom"].map(
      (tableName) => ({ tableName }),
    );
    const sections = groupByArea(items, catalog);
    expect(
      sections.map((section) => [section.label, section.domainTitle, section.items.map((item) => item.tableName)]),
    ).toEqual([
      ["Area A1", "First domain", ["Employment"]],
      ["Area A2", "First domain", ["Education"]],
      ["Area B", "Second domain", ["ExpenseTransaction", "Addresses"]],
      [noAreaLabel, undefined, ["Services", "GemHues", "Custom"]],
    ]);
    expect(sections[2].hue).toBe("var(--gem-area-peridot)");
  });

  it("puts every table under no area when there are no areas yet", () => {
    const sections = groupByArea([{ tableName: "Education" }, { tableName: "Custom" }], { domains, areas: [], tables });
    expect(sections).toHaveLength(1);
    expect(sections[0].label).toBe(noAreaLabel);
    expect(sections[0].items).toHaveLength(2);
  });

  it("ignores archived areas and unknown hues", () => {
    expect(areaForTable("GemHues", catalog)).toBeUndefined();
    expect(areaForTable("ExpenseTransaction", catalog)?.areaID).toBe("B");
    expect(lifeAreaHue("not-a-hue")).toBeUndefined();
    expect(lifeAreaHue(null)).toBeUndefined();
  });
});
