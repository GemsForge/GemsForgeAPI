import type { SchemaPageTable, TableBuilderRequest, TableColumnDefinitionInput } from "../../types";

/**
 * Health and Wellness keeps its log and its targets in one Schema Builder table (#633). `Title` is what was
 * measured. The number is `Quantity`, not `Amount`, because the Workspace shows "amount" columns as money.
 */
export const wellnessTable = "WellnessLog";

const column = (name: string, dataType: "TEXT" | "REAL") => ({
  name,
  dataType,
  nullable: true, // a row added in the Workspace starts with a title only
  defaultValue: null,
  primaryKey: false,
  unique: false,
});

export const wellnessDefinition: TableBuilderRequest = {
  tableName: wellnessTable,
  columns: [column("EntryDate", "TEXT"), column("Quantity", "REAL"), column("Unit", "TEXT"), column("Source", "TEXT")],
};

export const sourceLabels = { measured: "measured", "you-logged": "you logged", "your-target": "your target" } as const;
export type WellnessSource = keyof typeof sourceLabels;

/** Gives the Workspace a picker for Source, so a row edited there keeps a source this page can read. */
export const sourceColumnDefinition: TableColumnDefinitionInput = {
  propertyType: "Select",
  options: [
    { value: "measured", color: "blue" },
    { value: "you-logged", color: "green" },
    { value: "your-target", color: "gold" },
  ],
};

/** Suggestions for the forms. Only these add up over a day: a second weight or heart rate is a new reading. */
export const suggestedMeasures = [
  { name: "Water", unit: "cups" },
  { name: "Steps", unit: "steps" },
  { name: "Movement", unit: "minutes" },
  { name: "Sleep", unit: "hours" },
] as const;

export interface WellnessEntry {
  id: string;
  name: string;
  date: string;
  quantity: number;
  unit: string;
  source: WellnessSource;
}

type Row = Record<string, string | null>;

/** Reads one row. Null when a part is missing, since a number without its unit or source can't be shown. */
export function parseWellnessRow(row: Row): WellnessEntry | null {
  const [name, date, quantity, unit, source] = ["Title", "EntryDate", "Quantity", "Unit", "Source"].map((key) =>
    (row[key] ?? "").trim(),
  );
  if (!row.ID || !name || !unit || !quantity || !Number.isFinite(Number(quantity))) return null;
  if (!/^\d{4}-\d{2}-\d{2}/.test(date) || !Object.hasOwn(sourceLabels, source)) return null;
  return {
    id: row.ID,
    name,
    date: date.slice(0, 10),
    quantity: Number(quantity),
    unit,
    source: source as WellnessSource,
  };
}

export const hasWellnessColumns = (table: SchemaPageTable) =>
  wellnessDefinition.columns.every(({ name }) => table.columns.some((item) => item.name === name));

const same = (left: string, right: string) => left.trim().toLowerCase() === right.trim().toLowerCase();

/** The target in force: the newest one for this measure that isn't dated after today. */
export const currentTarget = (targets: WellnessEntry[], name: string, today: string) =>
  targets
    .filter((target) => same(target.name, name) && target.date <= today)
    .reduce<WellnessEntry | undefined>((best, next) => (!best || next.date > best.date ? next : best), undefined);

export interface TodayMeasure {
  name: string;
  /** The entries behind each number. More than one only where they were added up. */
  numbers: { quantity: number; unit: string; source: WellnessSource; entries: number }[];
  target: WellnessEntry | undefined;
}

/**
 * Today's numbers by measure. What you logged for a suggested measure adds up when the unit matches. Everything
 * else keeps its own line: device readings may already be running totals, and units are never converted.
 */
export function todayMeasures(entries: WellnessEntry[], targets: WellnessEntry[], today: string): TodayMeasure[] {
  const measures: TodayMeasure[] = [];
  const measure = (name: string) => {
    const known = measures.find((item) => same(item.name, name));
    if (known) return known;
    const added: TodayMeasure = { name, numbers: [], target: currentTarget(targets, name, today) };
    measures.push(added);
    return added;
  };
  for (const { name, quantity, unit, source } of entries) {
    if (source === "your-target") continue;
    const { numbers } = measure(name);
    const addsUp = source === "you-logged" && suggestedMeasures.some((item) => same(item.name, name));
    const running = addsUp && numbers.find((item) => item.source === source && same(item.unit, unit));
    if (running) {
      running.quantity += quantity;
      running.entries += 1;
    } else numbers.push({ quantity, unit, source, entries: 1 });
  }
  for (const { name, date } of targets) if (date <= today) measure(name);
  return measures.sort((left, right) => left.name.localeCompare(right.name));
}

export const sameUnit = same;
