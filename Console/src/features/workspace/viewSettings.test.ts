import { describe, expect, it } from "vitest";
import type { ViewField, WorkspaceViewDetail } from "@gemsforge/engine/api";
import {
  addTable,
  fieldAbilities,
  newViewSettings,
  operatorsFor,
  readViewSettings,
  removeTable,
  settingsProblem,
  withLayoutFields,
  writeViewSettings,
  type SettingsTable,
  type ViewSettings,
} from "./viewSettings";

const field = (key: string, type: ViewField["type"], more: Partial<ViewField> = {}): ViewField => ({
  key,
  name: key.replace(/([a-z])([A-Z])/g, "$1 $2"),
  type,
  options: [],
  filterValueType: type === "Number" ? "Decimal" : type === "Date" ? "Date" : "Text",
  isMultiSelect: false,
  canFilter: true,
  canSort: true,
  canGroup: type === "Status",
  isDate: type === "Date",
  isNumber: type === "Number",
  isVisible: true,
  ...more,
});
const table = (tableID: string, physicalName: string, fields: ViewField[]): SettingsTable => ({
  tableID,
  title: physicalName,
  physicalName,
  alias: physicalName,
  fields,
});
const stages = ["To do", "Done"].map((value) => ({ value, color: "gray" as const }));
const projects = table("T-projects", "Projects", [
  field("Title", "Text"),
  field("Status", "Status", { options: stages }),
  field("DueDate", "Date"),
  field("Cost", "Number"),
]);
const trips = table("T-trips", "Trips", [
  field("Title", "Text"),
  field("Stage", "Status", { options: [stages[1], { value: "Booked", color: "blue" }] }),
  field("LeaveOn", "Date"),
  field("Seats", "Number", { filterValueType: "Integer" }),
]);
const named = (settings: ViewSettings, name: string) => settings.fields.find((item) => item.name === name)!;
/** What the API sends back for a saved configuration. */
const saved = (settings: ViewSettings): WorkspaceViewDetail => {
  const written = writeViewSettings(settings);
  return {
    view: {
      viewID: "V1",
      tableName: "Projects",
      name: written.name,
      viewType: written.viewType,
      isDefault: false,
      sortOrder: 0,
      workspaceState: null,
      updatedAt: null,
      groupByField: written.groupByField || null,
      dateField: written.dateField || null,
    },
    columns: written.columns,
    queries: written.queries.map(({ id, ...node }) => ({ ...node, viewQueryID: id })),
    sources: written.sources.map((source, index) => ({ ...source, sourceID: `S${index}` })),
  };
};
const twoTables = () => ({ ...addTable(newViewSettings(projects), trips), name: "Everything planned" });

describe("tables and fields", () => {
  it("starts with every column of one table and picks the obvious group and date", () => {
    const settings = newViewSettings(projects);
    expect(settings.fields.map((item) => item.name)).toEqual(["Title", "Status", "Due Date", "Cost"]);
    expect(withLayoutFields({ ...settings, viewType: "Board" }).groupFieldID).toBe(named(settings, "Status").id);
    expect(withLayoutFields({ ...settings, viewType: "Calendar" }).dateFieldID).toBe(named(settings, "Due Date").id);
  });

  it("matches a second table's columns by name, then by the only status and date", () => {
    const settings = twoTables();
    expect(settings.fields.map(({ name, columns }) => [name, columns["T-trips"]])).toEqual([
      ["Title", "Title"],
      ["Status", "Stage"],
      ["Due Date", "LeaveOn"],
    ]);
  });

  it("keeps a field in use when the second table has nothing for it", () => {
    const start = newViewSettings(projects);
    start.sorts = [{ id: "s", fieldID: named(start, "Cost").id, direction: "Ascending" }];
    expect(named(addTable(start, trips), "Cost").columns).toEqual({ "T-projects": "Cost" });
  });

  it("goes back to one table's own columns, hidden until asked for", () => {
    const settings = removeTable(twoTables(), "T-trips");
    expect(settings.tables).toHaveLength(1);
    expect(settings.fields.map(({ name, isVisible }) => [name, isVisible])).toEqual([
      ["Title", true],
      ["Status", true],
      ["Due Date", true],
      ["Cost", false],
    ]);
  });

  it("allows only what every mapped column allows", () => {
    const amount = { id: "a", name: "Amount", isVisible: true, columns: { "T-projects": "Cost", "T-trips": "Seats" } };
    expect(fieldAbilities(amount, [projects, trips])?.filterValueType).toBe("Integer");
    const mixed = { ...amount, columns: { "T-projects": "Status", "T-trips": "Title" } };
    const abilities = fieldAbilities(mixed, [projects, trips])!;
    expect(abilities).toMatchObject({ type: "Text", canGroup: false });
    const status = fieldAbilities(named(twoTables(), "Status"), [projects, trips])!;
    expect(status.options.map((option) => option.value)).toEqual(["To do", "Done", "Booked"]);
    expect(operatorsFor(status).map((operator) => operator.value)).toEqual([
      "Equals",
      "NotEquals",
      "IsNull",
      "IsNotNull",
    ]);
  });
});

describe("saving", () => {
  const configured = () => {
    const settings = { ...twoTables(), viewType: "Timeline" as const };
    settings.dateFieldID = named(settings, "Due Date").id;
    settings.groupFieldID = named(settings, "Status").id;
    settings.conditions = [
      { id: "1", fieldID: settings.dateFieldID, operator: "Between", value: "2026-12-01", end: "2026-12-31" },
      { id: "2", fieldID: settings.groupFieldID, operator: "IsNotNull", value: "", end: "" },
    ];
    settings.sorts = [{ id: "3", fieldID: settings.dateFieldID, direction: "Descending" }];
    return settings;
  };

  it("writes shared keys, one map for each table, and one group around the filters", () => {
    const written = writeViewSettings(configured());
    expect(written).toMatchObject({ dateField: "Due Date", groupByField: "Status" });
    expect(written.sources.map((source) => source.fieldMap)).toEqual([
      { Title: "Title", Status: "Status", "Due Date": "DueDate" },
      { Title: "Title", Status: "Stage", "Due Date": "LeaveOn" },
    ]);
    const [group, between, notEmpty, sort] = written.queries;
    expect(group).toMatchObject({ nodeType: "Group", booleanOperator: "AND" });
    expect(between).toMatchObject({
      parentQueryID: group.id,
      fieldKey: "Due Date",
      valueType: "Date",
      value: '["2026-12-01","2026-12-31"]',
    });
    expect(notEmpty).toMatchObject({ valueType: "Null", value: null });
    expect(sort).toMatchObject({ nodeType: "Sort", fieldKey: "Due Date", direction: "Descending" });
  });

  it("reads back what it wrote", () => {
    const settings = configured();
    const strip = ({ keptFilter, ...rest }: ViewSettings) => {
      const name = (id: string) => rest.fields.find((item) => item.id === id)?.name;
      return {
        ...rest,
        keptFilter,
        fields: rest.fields.map((item) => ({ ...item, id: "" })),
        conditions: rest.conditions.map((item) => ({ ...item, id: "", fieldID: name(item.fieldID) })),
        sorts: rest.sorts.map((item) => ({ ...item, id: "", fieldID: name(item.fieldID) })),
        groupFieldID: name(rest.groupFieldID),
        dateFieldID: name(rest.dateFieldID),
      };
    };
    expect(strip(readViewSettings(saved(settings), [projects, trips]))).toEqual(strip(settings));
  });

  it("keeps a filter it can't draw, under the field's new name", () => {
    const detail = saved(configured());
    const [group, between] = detail.queries;
    detail.queries.push({ nodeType: "Group", viewQueryID: "G2", parentQueryID: group.viewQueryID, sortOrder: 5 });
    between.parentQueryID = "G2";
    const settings = readViewSettings(detail, [projects, trips]);
    expect(settings.conditions).toEqual([]);
    named(settings, "Due Date").name = "When";
    const nodes = writeViewSettings(settings, detail).queries;
    expect(nodes.filter((node) => node.nodeType === "Group")).toHaveLength(2);
    expect(nodes.find((node) => node.comparisonOperator === "Between")).toMatchObject({
      parentQueryID: "G2",
      fieldKey: "When",
    });
  });

  it("names a single table's fields by their columns", () => {
    const written = writeViewSettings({ ...newViewSettings(projects), name: "Costs" });
    expect(written.columns.map((column) => column.fieldKey)).toEqual(["Title", "Status", "DueDate", "Cost"]);
  });
});

describe("what is missing", () => {
  it.each<[string, (settings: ViewSettings) => void]>([
    ["Give the view a name.", (settings) => (settings.name = " ")],
    ["Choose the field the board groups by.", (settings) => (settings.viewType = "Board")],
    ["Choose the date field that places records.", (settings) => (settings.viewType = "Calendar")],
    ["Two fields are called Title. Give each its own name.", (settings) => (named(settings, "Status").name = "Title")],
    [
      "The filter on Due Date ends before it starts.",
      (settings) =>
        settings.conditions.push({
          id: "1",
          fieldID: named(settings, "Due Date").id,
          operator: "Between",
          value: "2026-12-31",
          end: "2026-12-01",
        }),
    ],
  ])("says: %s", (problem, change) => {
    const settings = twoTables();
    expect(settingsProblem(settings)).toBeUndefined();
    change(settings);
    expect(settingsProblem(settings)).toBe(problem);
  });

  it("asks for a number where a field holds one", () => {
    const settings = { ...newViewSettings(projects), name: "Costs" };
    settings.conditions = [
      { id: "1", fieldID: named(settings, "Cost").id, operator: "GreaterThan", value: "lots", end: "" },
    ];
    expect(settingsProblem(settings)).toBe("The filter on Cost takes a number.");
    settings.conditions[0].value = "12.5";
    expect(settingsProblem(settings)).toBeUndefined();
  });
});
