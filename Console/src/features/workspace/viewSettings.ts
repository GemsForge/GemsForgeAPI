import type {
  ViewField,
  ViewQueryNode,
  ViewQueryValueType,
  WorkspaceTable,
  WorkspaceViewDetail,
  WorkspaceViewType,
  WorkspaceViewWrite,
} from "@gemsforge/engine/api";

/** What View settings edits: a view's configuration with local IDs, so renaming a field moves nothing else (#667). */
export interface ViewSettings {
  name: string;
  viewType: WorkspaceViewType;
  /** The tables the view reads, in order. */
  tables: SettingsTable[];
  fields: SettingsField[];
  matchAll: boolean;
  conditions: SettingsCondition[];
  sorts: SettingsSort[];
  groupFieldID: string;
  dateFieldID: string;
  /** A filter this panel can't draw, such as one with groups inside groups. It is kept as it is. */
  keptFilter: ViewQueryNode[] | null;
}

export interface SettingsTable {
  tableID: string;
  title: string;
  physicalName: string;
  /** The name the saved source goes by; keeping it keeps the source's ID. */
  alias: string;
  fields: readonly ViewField[];
}

export interface SettingsField {
  id: string;
  name: string;
  /** The column that fills the field, by table ID. A table without one leaves it empty. */
  columns: Record<string, string>;
  isVisible: boolean;
}

export interface SettingsCondition {
  id: string;
  fieldID: string;
  operator: string;
  value: string;
  /** The end of a "between" range. */
  end: string;
}

export interface SettingsSort {
  id: string;
  fieldID: string;
  direction: "Ascending" | "Descending";
}

let nextID = 0;
export const localID = () => `local-${(nextID += 1)}`;

export const viewLayouts: ReadonlyArray<{ value: WorkspaceViewType; label: string }> = [
  { value: "Table", label: "Table" },
  { value: "List", label: "List" },
  { value: "Gallery", label: "Gallery" },
  { value: "Board", label: "Board" },
  { value: "Calendar", label: "Calendar" },
  { value: "Timeline", label: "Timeline" },
];

export const usesGroup = (viewType: WorkspaceViewType) => viewType === "Board" || viewType === "Timeline";
export const usesDate = (viewType: WorkspaceViewType) => viewType === "Calendar" || viewType === "Timeline";

/** The API's own limits. */
export const viewLimits = { tables: 20, conditions: 50, sorts: 10, fieldName: 64 };

// ── Fields ─────────────────────────────────────────────────────────────

export type FieldAbilities = Pick<
  ViewField,
  "type" | "options" | "isMultiSelect" | "canFilter" | "canSort" | "canGroup" | "isDate"
> & { filterValueType: ViewQueryValueType | null; choices: Array<{ value: string; label: string }> | null };

/** What a field allows once every table's column is taken together: only what all of them allow, as in the API. */
export function fieldAbilities(field: SettingsField, tables: readonly SettingsTable[]): FieldAbilities | undefined {
  const columns = tables.flatMap(
    (table) => table.fields.find((column) => column.key === field.columns[table.tableID]) ?? [],
  );
  const [first] = columns;
  if (!first) return undefined;
  const options = columns
    .flatMap((column) => column.options)
    .filter((option, index, all) => all.findIndex((other) => other.value === option.value) === index);
  const numbers = columns.every((column) => ["Integer", "Decimal"].includes(column.filterValueType ?? ""));
  const sameChoices = columns.every((column) => JSON.stringify(column.choices) === JSON.stringify(first.choices));
  return {
    type: columns.every((column) => column.type === first.type) ? first.type : "Text",
    options,
    isMultiSelect: columns.some((column) => column.isMultiSelect),
    canFilter: columns.every((column) => column.canFilter),
    canSort: columns.every((column) => column.canSort),
    canGroup: columns.every((column) => column.canGroup) && sameChoices,
    isDate: columns.every((column) => column.isDate),
    // A whole number is a valid value for a decimal column, but not the other way round.
    filterValueType: columns.every((column) => column.filterValueType === first.filterValueType)
      ? (first.filterValueType ?? null)
      : numbers
        ? "Integer"
        : null,
    choices: sameChoices ? (first.choices ?? null) : null,
  };
}

const matchKey = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** The column of a table that most likely means the same as a field: the same name, or the only status or date. */
function matchingColumn(field: SettingsField, tables: readonly SettingsTable[], added: SettingsTable) {
  const names = new Set([matchKey(field.name), ...Object.values(field.columns).map(matchKey)]);
  const byName = added.fields.find((column) => names.has(matchKey(column.name)) || names.has(matchKey(column.key)));
  if (byName) return byName;
  const kinds: Array<(column: Pick<ViewField, "type" | "isDate">) => boolean> = [
    (column) => column.type === "Status",
    (column) => column.type === "Date",
  ];
  const own = fieldAbilities(field, tables);
  const kind = own && kinds.find((is) => is(own));
  if (!kind) return undefined;
  const inTable = (table: SettingsTable) => table.fields.filter(kind);
  return tables.every((table) => inTable(table).length === 1) && inTable(added).length === 1
    ? inTable(added)[0]
    : undefined;
}

/** One table offers every column, so a view of one table never has to be mapped. */
function completeFields(settings: ViewSettings, isVisible: boolean): ViewSettings {
  const [table] = settings.tables;
  if (settings.tables.length !== 1) return settings;
  const column = (field: SettingsField) => table.fields.find((item) => item.key === field.columns[table.tableID]);
  const kept = settings.fields.filter((field, index, all) => {
    const own = column(field);
    return own && all.findIndex((other) => column(other)?.key === own.key) === index;
  });
  const missing = table.fields.filter((item) => !kept.some((field) => column(field)?.key === item.key));
  return dropMissingFields({
    ...settings,
    fields: [
      ...kept.map((field) => ({
        ...field,
        name: column(field)?.name ?? field.name,
        columns: { [table.tableID]: field.columns[table.tableID] },
      })),
      ...missing.map((item) => ({
        id: localID(),
        name: item.name,
        columns: { [table.tableID]: item.key },
        isVisible,
      })),
    ],
  });
}

/** Takes filters, sorts, grouping and dates off fields that are gone. */
function dropMissingFields(settings: ViewSettings): ViewSettings {
  const known = (fieldID: string) => settings.fields.some((field) => field.id === fieldID);
  return {
    ...settings,
    conditions: settings.conditions.filter((condition) => known(condition.fieldID)),
    sorts: settings.sorts.filter((sort) => known(sort.fieldID)),
    groupFieldID: known(settings.groupFieldID) ? settings.groupFieldID : "",
    dateFieldID: known(settings.dateFieldID) ? settings.dateFieldID : "",
  };
}

export function settingsTable(table: WorkspaceTable, fields: readonly ViewField[], alias?: string): SettingsTable {
  return {
    tableID: table.tableID,
    title: table.title,
    physicalName: table.physicalName,
    alias: alias ?? table.physicalName,
    fields,
  };
}

export function newViewSettings(table: SettingsTable): ViewSettings {
  return completeFields(
    {
      name: "",
      viewType: "Table",
      tables: [table],
      fields: [],
      matchAll: true,
      conditions: [],
      sorts: [],
      groupFieldID: "",
      dateFieldID: "",
      keptFilter: null,
    },
    true,
  );
}

/** Picks the obvious field when a layout needs one and none is chosen: a status or list to group by, a date to place by. */
export function withLayoutFields(settings: ViewSettings): ViewSettings {
  const all = settings.fields.map((field) => ({ id: field.id, abilities: fieldAbilities(field, settings.tables) }));
  const group =
    all.find(({ abilities }) => abilities?.canGroup && abilities.type === "Status") ??
    all.find(({ abilities }) => abilities?.canGroup && abilities.options.length > 0);
  const date =
    all.find(({ abilities }) => abilities?.isDate && abilities.type === "Date") ??
    all.find(({ abilities }) => abilities?.isDate);
  return {
    ...settings,
    groupFieldID: settings.groupFieldID || (settings.viewType === "Board" ? (group?.id ?? "") : ""),
    dateFieldID: settings.dateFieldID || (usesDate(settings.viewType) ? (date?.id ?? "") : ""),
  };
}

/** Adds a table and fills in the columns that match. The first time, fields that nothing uses or matches are left out. */
export function addTable(settings: ViewSettings, added: SettingsTable): ViewSettings {
  const taken = new Set<string>();
  const used = usedFieldIDs(settings);
  const alias = uniqueName(
    added.alias,
    settings.tables.map((table) => table.alias),
  );
  const fields = settings.fields.flatMap((field) => {
    const match = matchingColumn(field, settings.tables, added);
    if (match && !taken.has(match.key)) {
      taken.add(match.key);
      return [{ ...field, columns: { ...field.columns, [added.tableID]: match.key } }];
    }
    return settings.tables.length > 1 || used.has(field.id) ? [field] : [];
  });
  return { ...settings, tables: [...settings.tables, { ...added, alias }], fields };
}

export function removeTable(settings: ViewSettings, tableID: string): ViewSettings {
  const tables = settings.tables.filter((table) => table.tableID !== tableID);
  const fields = settings.fields
    .map((field) => ({
      ...field,
      columns: Object.fromEntries(Object.entries(field.columns).filter(([id]) => id !== tableID)),
    }))
    .filter((field) => Object.keys(field.columns).length > 0);
  return completeFields(dropMissingFields({ ...settings, tables, fields }), false);
}

export function removeField(settings: ViewSettings, fieldID: string): ViewSettings {
  return dropMissingFields({ ...settings, fields: settings.fields.filter((field) => field.id !== fieldID) });
}

function usedFieldIDs(settings: ViewSettings) {
  return new Set([
    ...settings.conditions.map((condition) => condition.fieldID),
    ...settings.sorts.map((sort) => sort.fieldID),
    settings.groupFieldID,
    settings.dateFieldID,
  ]);
}

function uniqueName(name: string, taken: readonly string[]) {
  let candidate = name;
  for (let count = 2; taken.includes(candidate); count += 1) candidate = `${name} ${count}`;
  return candidate;
}

// ── Filters ────────────────────────────────────────────────────────────

export interface OperatorChoice {
  value: string;
  label: string;
  operands: 0 | 1 | 2;
}

const empty: OperatorChoice[] = [
  { value: "IsNull", label: "is empty", operands: 0 },
  { value: "IsNotNull", label: "is not empty", operands: 0 },
];
const is: OperatorChoice = { value: "Equals", label: "is", operands: 1 };
const isNot: OperatorChoice = { value: "NotEquals", label: "is not", operands: 1 };
const contains: OperatorChoice = { value: "Contains", label: "contains", operands: 1 };

/** The conditions a field takes. */
export function operatorsFor(abilities: FieldAbilities): OperatorChoice[] {
  if (abilities.isMultiSelect) return [is, isNot, contains, ...empty];
  if (valueChoices(abilities)) return [is, isNot, ...empty];
  switch (abilities.filterValueType) {
    case "Text":
      return [is, isNot, contains, { value: "StartsWith", label: "starts with", operands: 1 }, ...empty];
    case "Integer":
    case "Decimal":
      return [
        is,
        isNot,
        { value: "GreaterThan", label: "is more than", operands: 1 },
        { value: "GreaterThanOrEqual", label: "is at least", operands: 1 },
        { value: "LessThan", label: "is less than", operands: 1 },
        { value: "LessThanOrEqual", label: "is at most", operands: 1 },
        ...empty,
      ];
    case "Boolean":
      return [is, ...empty];
    case "Date":
      return [
        is,
        { value: "LessThan", label: "is before", operands: 1 },
        { value: "GreaterThan", label: "is after", operands: 1 },
        { value: "Between", label: "is between", operands: 2 },
        ...empty,
      ];
    default:
      return empty;
  }
}

/** The values to pick from, or undefined when a value is typed. */
export function valueChoices(abilities: FieldAbilities): Array<{ value: string; label: string }> | undefined {
  if (abilities.filterValueType === "Boolean")
    return [
      { value: "true", label: "Checked" },
      { value: "false", label: "Not checked" },
    ];
  if (abilities.choices?.length) return abilities.choices;
  if (abilities.options.length) return abilities.options.map(({ value }) => ({ value, label: value }));
  return undefined;
}

// ── Reading and writing ────────────────────────────────────────────────

const nodeKey = (node: Pick<ViewQueryNode, "fieldKey" | "columnName">) => node.fieldKey ?? node.columnName ?? "";

/** A saved view as the panel edits it. Sources whose table is gone are left out. */
export function readViewSettings(detail: WorkspaceViewDetail, tables: readonly SettingsTable[]): ViewSettings {
  const { view, sources } = detail;
  const fieldMap = (table: SettingsTable) => {
    const saved = sources.find((source) => source.tableID === table.tableID)?.fieldMap ?? {};
    // Without a map, a source offers every column under its own name.
    return Object.keys(saved).length > 0 ? saved : Object.fromEntries(table.fields.map(({ key }) => [key, key]));
  };
  const saved = new Map(detail.columns.map((column) => [column.fieldKey ?? column.columnName, column]));
  const byKey = new Map<string, SettingsField>();
  for (const table of tables) {
    for (const [key, column] of Object.entries(fieldMap(table))) {
      if (!table.fields.some((field) => field.key === column)) continue;
      const field = byKey.get(key) ?? {
        id: localID(),
        name: key,
        columns: {},
        isVisible: saved.get(key)?.isVisible ?? true,
      };
      field.columns[table.tableID] = column;
      byKey.set(key, field);
    }
  }
  const order = (key: string) => saved.get(key)?.sortOrder ?? Number.MAX_SAFE_INTEGER;
  const fields = [...byKey].sort(([left], [right]) => order(left) - order(right)).map(([, field]) => field);
  const fieldID = (key: string | null | undefined) => (key ? byKey.get(key)?.id : undefined) ?? "";

  const nodes = detail.queries.map(({ viewQueryID, ...node }) => ({ ...node, id: viewQueryID }));
  const sorted = [...nodes].sort((left, right) => left.sortOrder - right.sortOrder);
  const root = nodes.find((node) => node.nodeType === "Group" && !node.parentQueryID);
  const conditions = sorted
    .filter((node) => node.nodeType === "Condition")
    .map((node) => readCondition(node, fieldID(nodeKey(node))));
  const abilities = (id: string) => {
    const field = fields.find((item) => item.id === id);
    return field && fieldAbilities(field, tables);
  };
  const isPlain =
    nodes.filter((node) => node.nodeType === "Group").length <= 1 &&
    sorted.every((node) => node.nodeType !== "Condition" || !node.sourceID) &&
    conditions.every((condition) => {
      const own = condition && abilities(condition.fieldID);
      return own && operatorsFor(own).some((operator) => operator.value === condition.operator);
    });
  const recordGroup = nodes.find((node) => node.nodeType === "RecordGroup");
  const settings: ViewSettings = {
    name: view.name,
    viewType: view.viewType === "Grid" ? "Table" : view.viewType,
    tables: [...tables],
    fields,
    matchAll: root?.booleanOperator !== "OR",
    conditions: isPlain ? conditions.flatMap((condition) => condition ?? []) : [],
    sorts: sorted.flatMap((node) =>
      node.nodeType === "Sort" && fieldID(nodeKey(node))
        ? [{ id: localID(), fieldID: fieldID(nodeKey(node)), direction: node.direction ?? ("Ascending" as const) }]
        : [],
    ),
    groupFieldID: fieldID(view.groupByField ?? (recordGroup && nodeKey(recordGroup))),
    dateFieldID: fieldID(view.dateField),
    keptFilter: isPlain ? null : nodes.filter((node) => node.nodeType === "Group" || node.nodeType === "Condition"),
  };
  // A column added since the view was saved is offered, not shown.
  return completeFields(settings, false);
}

function readCondition(node: ViewQueryNode, fieldID: string): SettingsCondition | undefined {
  const condition = {
    id: localID(),
    fieldID,
    operator: node.comparisonOperator ?? "",
    value: node.value ?? "",
    end: "",
  };
  if (condition.operator !== "Between") return condition;
  try {
    const [value, end] = JSON.parse(condition.value) as unknown[];
    return { ...condition, value: String(value), end: String(end) };
  } catch {
    return undefined;
  }
}

/** What still has to be filled in before the view can be saved, or undefined when it is ready. */
export function settingsProblem(settings: ViewSettings): string | undefined {
  if (!settings.name.trim()) return "Give the view a name.";
  if (settings.tables.length === 0) return "Choose a table.";
  if (settings.fields.length === 0) return "Add at least one field the tables share.";
  if (settings.tables.length > 1) {
    const names = settings.fields.map((field) => field.name.trim());
    if (names.includes("")) return "Give every field a name.";
    const repeated = names.find((name, index) => names.indexOf(name) !== index);
    if (repeated) return `Two fields are called ${repeated}. Give each its own name.`;
    const unmapped = settings.fields.find((field) => !Object.values(field.columns).some(Boolean));
    if (unmapped) return `Choose a column for ${unmapped.name.trim()}.`;
  }
  if (settings.viewType === "Board" && !settings.groupFieldID) return "Choose the field the board groups by.";
  if (usesDate(settings.viewType) && !settings.dateFieldID) return "Choose the date field that places records.";
  for (const condition of settings.conditions) {
    const field = settings.fields.find((item) => item.id === condition.fieldID);
    const abilities = field && fieldAbilities(field, settings.tables);
    if (!field || !abilities) return "Choose a field for every filter.";
    const operands = operatorsFor(abilities).find((operator) => operator.value === condition.operator)?.operands ?? 0;
    if (operands > 0 && !condition.value.trim()) return `Fill in the filter on ${field.name}.`;
    if (operands > 1 && !condition.end) return `Fill in the filter on ${field.name}.`;
    if (operands > 1 && condition.end < condition.value) return `The filter on ${field.name} ends before it starts.`;
    const isWhole = abilities.filterValueType === "Integer";
    if (operands > 0 && (isWhole || abilities.filterValueType === "Decimal")) {
      const number = Number(condition.value);
      if (!Number.isFinite(number) || (isWhole && !valueChoices(abilities) && !Number.isSafeInteger(number)))
        return `The filter on ${field.name} takes a ${isWhole ? "whole " : ""}number.`;
    }
  }
  return undefined;
}

/** The configuration to save. Call it only when `settingsProblem` finds nothing. */
export function writeViewSettings(settings: ViewSettings, saved?: WorkspaceViewDetail): WorkspaceViewWrite {
  const [only] = settings.tables.length === 1 ? settings.tables : [];
  // One table's fields keep their column names, so their own titles and icons still apply.
  const key = (field: SettingsField) => (only ? field.columns[only.tableID] : field.name.trim());
  const keyOf = (fieldID: string) => {
    const field = settings.fields.find((item) => item.id === fieldID);
    return field ? key(field) : "";
  };
  const queries: ViewQueryNode[] = [];
  const rootID = crypto.randomUUID();
  if (settings.keptFilter) {
    queries.push(...keptNodes(settings, saved, key));
  } else if (settings.conditions.length || settings.sorts.length) {
    queries.push({ id: rootID, nodeType: "Group", booleanOperator: settings.matchAll ? "AND" : "OR", sortOrder: 0 });
    settings.conditions.forEach((condition, index) => {
      const field = settings.fields.find((item) => item.id === condition.fieldID);
      const abilities = field && fieldAbilities(field, settings.tables);
      if (!abilities) return;
      const operands = operatorsFor(abilities).find((operator) => operator.value === condition.operator)?.operands;
      const type = abilities.filterValueType ?? "Null";
      const isNumber = (type === "Integer" || type === "Decimal") && !valueChoices(abilities);
      const text = isNumber ? String(Number(condition.value)) : condition.value;
      queries.push({
        id: crypto.randomUUID(),
        parentQueryID: rootID,
        nodeType: "Condition",
        fieldKey: keyOf(condition.fieldID),
        comparisonOperator: condition.operator,
        valueType: operands ? type : "Null",
        value: operands === 2 ? JSON.stringify([condition.value, condition.end]) : operands ? text : null,
        sortOrder: index,
      });
    });
  }
  settings.sorts.forEach((sort, index) =>
    queries.push({
      id: crypto.randomUUID(),
      nodeType: "Sort",
      fieldKey: keyOf(sort.fieldID),
      direction: sort.direction,
      sortOrder: index,
    }),
  );
  return {
    name: settings.name.trim(),
    viewType: settings.viewType,
    columns: settings.fields.map((field, index) => ({
      columnName: key(field),
      fieldKey: key(field),
      isVisible: field.isVisible,
      sortOrder: index,
    })),
    queries,
    groupByField: usesGroup(settings.viewType) ? keyOf(settings.groupFieldID) : "",
    dateField: usesDate(settings.viewType) ? keyOf(settings.dateFieldID) : "",
    sources: settings.tables.map((table) => ({
      tableID: table.tableID,
      alias: table.alias,
      fieldMap: Object.fromEntries(
        settings.fields.flatMap((field) => {
          const column = field.columns[table.tableID];
          return column ? [[key(field), column]] : [];
        }),
      ),
    })),
  };
}

/** A filter the panel can't draw, with the fields it names under their present keys. */
function keptNodes(
  settings: ViewSettings,
  saved: WorkspaceViewDetail | undefined,
  key: (field: SettingsField) => string,
): ViewQueryNode[] {
  return (settings.keptFilter ?? []).map((node) => {
    if (node.nodeType !== "Condition" || node.sourceID) return node;
    const name = nodeKey(node);
    // The saved maps say which columns the old key stood for; the field that has them now is the same field.
    const columns = Object.fromEntries(
      (saved?.sources ?? []).flatMap((source) => {
        const column = Object.keys(source.fieldMap).length ? source.fieldMap[name] : name;
        return column ? [[source.tableID, column]] : [];
      }),
    );
    const field = settings.fields.find((item) =>
      Object.entries(item.columns).some(([tableID, column]) => column && columns[tableID] === column),
    );
    return field ? { ...node, columnName: null, fieldKey: key(field) } : node;
  });
}
