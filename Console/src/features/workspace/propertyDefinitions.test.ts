import { describe, expect, it, vi } from "vitest";
import { createLiveSchemaProperties, type RecordPropertyDefinition } from "../../table-kit";
import type { TableColumnDefinition } from "../../types";
import cases from "./property-type-inference.json";
import {
  applyPropertyDefinition,
  formatRecordTime,
  phoneHref,
  propertyMetadataKind,
  propertySettingsInput,
  toConsoleType,
  toStoredType,
  type PropertyDefinitionSource,
} from "./propertyDefinitions";
import { inferWireframePropertyMetadata, isWireframePropertyTypeAvailable } from "./propertyMetadata";

type Row = Record<string, string | null>;
const column = (name: string, dataType = "TEXT", primaryKey = false) => ({
  name,
  dataType,
  nullable: true,
  primaryKey,
  defaultValue: null,
});
const definition = (over: Partial<TableColumnDefinition>): TableColumnDefinition => ({
  id: "d1",
  tableName: "Things",
  columnName: "Value",
  propertyType: "Text",
  options: [],
  ...over,
});
function apply(over: Partial<TableColumnDefinition>, name = "Value", dataType = "TEXT") {
  const columns = [column("ID", "TEXT", true), column(name, dataType)];
  const property = createLiveSchemaProperties<Row>({ columns }, async () => undefined)[1];
  const source = { tableName: "Things", columns, definitions: [definition({ columnName: name, ...over })] };
  return applyPropertyDefinition(property, source);
}

describe("stored property types", () => {
  it.each(cases)("stores $name as the type it shows without a definition", ({ name, dataType, type, numberFormat }) => {
    const [property] = createLiveSchemaProperties<Row>({ columns: [column(name, dataType)] }, async () => undefined);
    const shown = inferWireframePropertyMetadata({ label: property.label, kind: propertyMetadataKind(property) });
    // The Console had no Email type: email columns showed as Text with an email control.
    const stored = property.kind === "email" ? { propertyType: "Email" } : toStoredType(shown.type);
    expect(stored).toEqual({ propertyType: type, ...(numberFormat ? { displayFormat: numberFormat } : {}) });
  });

  it.each(cases)("keeps $name's icon once its type is stored", ({ name, dataType, type, numberFormat }) => {
    const [property] = createLiveSchemaProperties<Row>({ columns: [column(name, dataType)] }, async () => undefined);
    const before = inferWireframePropertyMetadata({ label: property.label, kind: propertyMetadataKind(property) });
    const after = apply({ propertyType: type as never, displayFormat: numberFormat as never }, name, dataType);
    expect(after.iconName).toBe(before.iconName);
  });

  it("maps every stored type to a name and back", () => {
    for (const [propertyType, displayFormat] of [
      ["Title"],
      ["Text"],
      ["URL"],
      ["Email"],
      ["Phone"],
      ["Number"],
      ["Number", "Currency"],
      ["Number", "Percent"],
      ["Checkbox"],
      ["Date"],
      ["Select"],
      ["MultiSelect"],
      ["Status"],
      ["Files"],
      ["CreatedTime"],
      ["LastEditedTime"],
      ["Relation"],
      ["Rollup"],
    ] as const) {
      const stored = { propertyType, ...(displayFormat ? { displayFormat } : {}) };
      expect(toStoredType(toConsoleType(stored))).toEqual(stored);
    }
  });

  it("leaves a property without a definition on its inferred type", () => {
    const columns = [column("DueDate")];
    const [property] = createLiveSchemaProperties<Row>({ columns });
    expect(applyPropertyDefinition(property, { tableName: "Things", columns, definitions: [] })).toBe(property);
  });

  it("shows the stored name and icon, and keeps reading the physical column", () => {
    const property = apply({ displayName: "Deadline", icon: "Clock", propertyType: "Date" });
    expect(property).toMatchObject({ id: "Value", label: "Deadline", iconName: "Clock", kind: "date" });
    expect(property.getValue({ Value: "2026-12-01" }).raw).toBe("2026-12-01");
  });

  it("formats a changed value type", () => {
    expect(apply({ propertyType: "Number", displayFormat: "Currency" }).getValue({ Value: "12.5" }).display).toBe(
      "$12.50",
    );
    expect(apply({ propertyType: "Number", displayFormat: "Percent" }).getValue({ Value: "4" }).display).toBe("4%");
    expect(apply({ propertyType: "Number" }).getValue({ Value: "007" }).display).toBe("007");
    expect(apply({ propertyType: "Checkbox" }).getValue({ Value: "0" })).toMatchObject({
      checked: false,
      display: "No",
    });
    expect(apply({ propertyType: "Phone" }).getValue({ Value: "+1 (555) 010-0100" }).href).toBe("tel:+15550100100");
    expect(apply({ propertyType: "URL" }).getValue({ Value: "javascript:alert(1)" }).href).toBeUndefined();
    expect(apply({ propertyType: "Files" }).getValue({ Value: "a;b" }).display).toBe("2 files");
  });

  it("keeps a number a page already formats until its type changes", () => {
    const year: RecordPropertyDefinition<{ year: number }> = {
      id: "year",
      label: "Year",
      kind: "number",
      getValue: (record) => ({ raw: record.year, display: String(record.year) }),
    };
    const source = (over: Partial<TableColumnDefinition>): PropertyDefinitionSource => ({
      tableName: "Things",
      columns: [],
      definitions: [definition({ columnName: "Year", propertyType: "Number", ...over })],
    });
    expect(applyPropertyDefinition(year, source({})).getValue({ year: 2020 }).display).toBe("2020");
    expect(applyPropertyDefinition(year, source({ displayFormat: "Currency" })).getValue({ year: 2020 }).display).toBe(
      "$2,020.00",
    );
  });

  it("makes created and last edited times read-only", () => {
    const property = apply({ propertyType: "CreatedTime" }, "CreatedAt");
    expect(property.edit).toBeUndefined();
    expect(property.getValue({ CreatedAt: "2026-12-01T10:30:00" }).display).toMatch(/Dec 1, 2026, 10:30/);
    expect(formatRecordTime("2026-12-01T10:30:00", "iso", false)).toBe("2026-12-01");
    expect(formatRecordTime("not a date", "iso")).toBe("not a date");
    // West of UTC, midnight UTC is the day before.
    vi.stubEnv("TZ", "America/New_York");
    expect(formatRecordTime("2026-05-01", "iso")).toBe("2026-05-01");
    vi.unstubAllEnvs();
  });

  it("finds columns behind the built-in pages' own property names", () => {
    const category: RecordPropertyDefinition<Row> = {
      id: "category",
      sourceField: "categoryID",
      label: "Category",
      kind: "relation",
      getValue: () => ({ raw: "1", display: "Food" }),
    };
    const applied = applyPropertyDefinition(category, {
      tableName: "ExpenseTransaction",
      columns: [column("CategoryID", "INTEGER")],
      definitions: [definition({ columnName: "CategoryID", propertyType: "Relation", displayName: "Budget" })],
    });
    expect(applied).toMatchObject({ label: "Budget", kind: "relation", columnName: "CategoryID" });
  });
});

describe("saving property settings", () => {
  const existing = definition({ propertyType: "Select", options: [{ value: "Home", color: "mint" }] });

  it("keeps each option's color and leaves out what didn't change", () => {
    expect(
      propertySettingsInput({ type: "Multi-select", typeChanged: true, options: ["Home", "Work"] }, existing),
    ).toEqual({
      propertyType: "MultiSelect",
      options: [
        { value: "Home", color: "mint" },
        { value: "Work", color: null },
      ],
    });
  });

  it("keeps a stored relation when a page shows it as a select", () => {
    const relation = definition({ propertyType: "Relation" });
    expect(propertySettingsInput({ type: "Select", typeChanged: false, options: [], name: "Home" }, relation)).toEqual({
      propertyType: "Relation",
      options: [],
      displayName: "Home",
    });
  });

  it("offers only the types a column can store", () => {
    const offered = (storage: Parameters<typeof isWireframePropertyTypeAvailable>[3]) =>
      ["Title", "Select", "Number", "Checkbox", "Date", "Relation"].filter((type) =>
        isWireframePropertyTypeAvailable(type, "text", "Text", storage),
      );
    expect(offered("text")).toEqual(["Title", "Select", "Number", "Checkbox", "Date"]);
    expect(offered("integer")).toEqual(["Number", "Checkbox"]);
    expect(offered("real")).toEqual(["Number"]);
    expect(offered("date")).toEqual(["Date"]);
    // The API would write the time over the record's ID.
    const offersTime = (isIdentity: boolean) =>
      isWireframePropertyTypeAvailable("Last edited time", "text", "Text", "text", isIdentity);
    expect([offersTime(false), offersTime(true)]).toEqual([true, false]);
  });

  it("dials only a phone number's own characters", () => {
    expect(phoneHref("555.010.0100")).toBe("tel:5550100100");
  });
});
