import { createContext } from "react";
import { physicalTableName } from "../../data/tableRegistryQueries";
import {
  formatRecordNumber,
  inferRecordNumberFormat,
  normalizeStorageType,
  type RecordNumberFormat,
  type RecordPropertyDefinition,
  type RecordPropertyKind,
  type RecordPropertyValue,
} from "../../table-kit";
import type {
  LiveSchemaColumn,
  TableColumnDefinition,
  TableColumnDefinitionInput,
  TableColumnDisplayFormat,
  TableColumnPropertyType,
} from "../../types";
import { inferWireframePropertyMetadata } from "./propertyMetadata";

/** A property's stored definition, and what is needed to find it, for one table (#564). */
export type PropertyDefinitionSource = {
  tableName: string;
  columns: readonly Pick<LiveSchemaColumn, "name" | "dataType" | "primaryKey">[];
  definitions: readonly TableColumnDefinition[];
};

/** Lets the record inspector read the same definitions as the views around it. */
export const PropertyDefinitionContext = createContext<PropertyDefinitionSource | null>(null);

type AnyProperty = Pick<RecordPropertyDefinition<never>, "id" | "sourceField" | "columnName">;

/** Property ids the built-in pages use where they aren't the column's own name. Mirrors `builtInPropertyIDs` in the API. */
const builtInColumns: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  Education: { institution: "InstitutionName" },
  Employment: { employer: "EmployerName", position: "PositionTitle", status: "EmploymentStatus" },
  Services: { group: "ExpenseGroup" },
  Transactions: { category: "CategoryID", subcategory: "SubcategoryID", date: "TransactionDate" },
};

export const consoleTypes: Readonly<Record<TableColumnPropertyType, string>> = {
  Title: "Title",
  Text: "Text",
  URL: "URL",
  Email: "Email",
  Phone: "Phone",
  Number: "Number",
  Checkbox: "Checkbox",
  Date: "Date",
  Select: "Select",
  MultiSelect: "Multi-select",
  Status: "Status",
  Files: "Files",
  CreatedTime: "Created time",
  LastEditedTime: "Last edited time",
  Relation: "Relation",
  Rollup: "Lookup",
};

const kinds: Readonly<Record<TableColumnPropertyType, RecordPropertyKind>> = {
  // A title is edited as text. The "title" kind would hide it from lists.
  Title: "text",
  Text: "text",
  URL: "url",
  Email: "email",
  Phone: "phone",
  Number: "number",
  Checkbox: "checkbox",
  Date: "date",
  Select: "select",
  MultiSelect: "multiSelect",
  Status: "status",
  Files: "files",
  CreatedTime: "date",
  LastEditedTime: "date",
  Relation: "relation",
  Rollup: "lookup",
};

/** The type to store for a type name shown in the Console, or undefined when it has none. */
export function toStoredType(
  consoleType: string,
): { propertyType: TableColumnPropertyType; displayFormat?: TableColumnDisplayFormat } | undefined {
  switch (consoleType) {
    case "Currency":
    case "Percent":
      return { propertyType: "Number", displayFormat: consoleType };
    case "Name":
    case "Notes":
    case "ID":
      return { propertyType: "Text" };
    case "Tags":
    case "MultiSelect":
      return { propertyType: "MultiSelect" };
    case "Image":
    case "Media":
      return { propertyType: "Files" };
    default: {
      const match = Object.entries(consoleTypes).find(([, name]) => name === consoleType);
      return match ? { propertyType: match[0] as TableColumnPropertyType } : undefined;
    }
  }
}

/** The type name the Console shows for a stored definition. */
export function toConsoleType(definition: Pick<TableColumnDefinition, "propertyType" | "displayFormat">): string {
  return definition.propertyType === "Number" && definition.displayFormat
    ? definition.displayFormat
    : consoleTypes[definition.propertyType];
}

const matchKey = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** The physical column (or lookup id) a property shows, or undefined when it has none. */
export function propertyColumnName(property: AnyProperty, source: PropertyDefinitionSource): string | undefined {
  if (property.columnName) return property.columnName;
  if (source.definitions.some((definition) => definition.columnName === property.id)) return property.id;
  const aliases = builtInColumns[physicalTableName(source.tableName)];
  // Definitions can arrive before the live schema, so their column names count too.
  const columnNames = [
    ...source.columns.map((column) => column.name),
    ...source.definitions.map((definition) => definition.columnName),
  ];
  for (const candidate of [property.sourceField, property.id]) {
    if (!candidate) continue;
    const alias = aliases?.[candidate];
    if (alias) return alias;
    const wanted = matchKey(candidate);
    const exact =
      columnNames.find((name) => name === candidate) ?? columnNames.find((name) => matchKey(name) === wanted);
    if (exact) return exact;
    if (wanted === "id") return source.columns.find((column) => column.primaryKey)?.name;
    if (wanted === "updatedat") return columnNames.find((name) => matchKey(name) === "dateupdated");
  }
  return undefined;
}

export function findPropertyDefinition(
  property: AnyProperty,
  source: PropertyDefinitionSource,
): TableColumnDefinition | undefined {
  const columnName = propertyColumnName(property, source);
  return columnName ? source.definitions.find((definition) => definition.columnName === columnName) : undefined;
}

/** The kind that decides a property's type: its own, or the one its editor implies. */
export function propertyMetadataKind(property: Pick<RecordPropertyDefinition<never>, "kind" | "edit">) {
  if (property.kind && property.kind !== "text") return property.kind;
  const inputType = property.edit?.inputType;
  return inputType === "select" || inputType === "date" || inputType === "number" ? inputType : property.kind;
}

/** Shows a created or last edited time as a readable date, keeping text that isn't a date as it is. */
export function formatRecordTime(raw: unknown, format: string | null | undefined, includesTime = true): string {
  if (raw === null || raw === undefined || raw === "") return "—";
  // A date without a time is that day here, not midnight UTC, which is the day before in the Americas.
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(String(raw).trim());
  const date = new Date(dateOnly ? `${String(raw).trim()}T00:00:00` : String(raw));
  if (Number.isNaN(date.getTime())) return String(raw);
  const pad = (value: number) => String(value).padStart(2, "0");
  const day =
    format === "iso"
      ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
      : date.toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
          ...(format === "relative" ? {} : { year: "numeric" }),
        });
  return includesTime && !dateOnly
    ? `${day}, ${date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`
    : day;
}

/** A `tel:` link with only the characters a phone number dials. */
export function phoneHref(value: string): string {
  return `tel:${value.replace(/[^\d+*#,;]/g, "")}`;
}

function linkFor(type: TableColumnPropertyType, raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  if (type === "Email") return `mailto:${raw.trim()}`;
  if (type === "Phone") return phoneHref(raw);
  return /^https?:\/\//i.test(raw.trim()) ? raw.trim() : undefined;
}

/** Shows a value the way its stored type says, where the property's own display doesn't already. */
function typedValue(
  value: RecordPropertyValue,
  definition: TableColumnDefinition,
  shown: { kind?: RecordPropertyKind; numberFormat: RecordNumberFormat },
): RecordPropertyValue {
  const { raw } = value;
  switch (definition.propertyType) {
    case "Number": {
      const format = numberFormatOf(definition);
      const number = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() ? Number(raw) : NaN;
      if (!Number.isFinite(number)) return value;
      // A number a page already formats, such as "$12.00" or the year 2020, keeps that text until its type changes.
      const formatted =
        typeof raw === "number" ? shown.kind === "number" && shown.numberFormat === format : format === "decimal";
      return formatted ? value : { ...value, display: formatRecordNumber(number, format) };
    }
    case "Checkbox": {
      const checked = ["1", "true"].includes(String(raw ?? "").toLowerCase());
      return { ...value, checked, ...(shown.kind === "checkbox" ? {} : { display: checked ? "Yes" : "No" }) };
    }
    case "URL":
    case "Email":
    case "Phone":
      return value.href ? value : { ...value, href: linkFor(definition.propertyType, raw) };
    case "CreatedTime":
    case "LastEditedTime":
      return {
        ...value,
        display: formatRecordTime(raw, definition.dateFormat, definition.includesTime ?? true),
      };
    case "Files": {
      if (shown.kind === "image" || shown.kind === "media") return value;
      const count = fileIDs(raw).length;
      return { ...value, display: count === 0 ? "—" : `${count} ${count === 1 ? "file" : "files"}` };
    }
    default:
      return value;
  }
}

function numberFormatOf(definition: TableColumnDefinition): RecordNumberFormat {
  return definition.displayFormat === "Currency"
    ? "currency"
    : definition.displayFormat === "Percent"
      ? "percent"
      : "decimal";
}

/** The `FileMetadata` ids in a files value. An import can store several, separated by semicolons. */
export function fileIDs(raw: unknown): string[] {
  return typeof raw === "string"
    ? raw
        .split(";")
        .map((id) => id.trim())
        .filter(Boolean)
    : [];
}

/**
 * Gives a property its stored name, icon and type (#564). A property without a definition comes back
 * unchanged, so its type is still worked out from the column.
 */
export function applyPropertyDefinition<Row>(
  property: RecordPropertyDefinition<Row>,
  source: PropertyDefinitionSource,
): RecordPropertyDefinition<Row> {
  if (property.columnName) return property;
  const columnName = propertyColumnName(property as AnyProperty, source);
  const column = source.columns.find((item) => item.name === columnName);
  const storageType = property.storageType ?? (column ? normalizeStorageType(column.dataType) : undefined);
  const definition = source.definitions.find((item) => item.columnName === columnName);
  if (!definition) return storageType === property.storageType ? property : { ...property, storageType };

  const label = definition.displayName?.trim() || property.label;
  const isStructural = property.kind === "relation" || property.kind === "lookup";
  const base = { ...property, label, columnName: definition.columnName, storageType };
  const inferredKind = propertyMetadataKind(property as Pick<RecordPropertyDefinition<never>, "kind" | "edit">);
  const inferred = inferWireframePropertyMetadata({
    label: property.label,
    kind: inferredKind,
    numberFormat: property.numberFormat,
    propertyType: property.propertyType,
    iconName: property.iconName,
  });
  // A page that resolves its relations keeps doing so. One that doesn't shows the column as it always has.
  if (isStructural || definition.propertyType === "Relation" || definition.propertyType === "Rollup") {
    return {
      ...base,
      propertyType: isStructural ? property.propertyType : inferred.type,
      iconName: definition.icon ?? inferred.iconName,
    };
  }

  const inferredStored = toStoredType(inferred.type);
  const isInferredType =
    inferredStored?.propertyType === (definition.propertyType === "Title" ? "Text" : definition.propertyType) &&
    (inferredStored.displayFormat ?? null) === (definition.displayFormat ?? null);
  const isMedia = definition.propertyType === "Files" && (property.kind === "image" || property.kind === "media");
  const type = isMedia ? inferred.type : toConsoleType(definition);
  const shown = {
    kind: inferredKind,
    numberFormat: property.numberFormat ?? inferRecordNumberFormat(property.id, property.label),
  };
  const isTime = definition.propertyType === "CreatedTime" || definition.propertyType === "LastEditedTime";
  const ownOptions = property.edit?.options;
  const options = definition.options.map(({ value, color }) => ({
    value,
    label: ownOptions?.find((option) => option.value === value)?.label ?? value,
    colorToken: color ?? undefined,
  }));
  const usesOptions = ["Select", "MultiSelect", "Status"].includes(definition.propertyType);

  return {
    ...base,
    kind: isMedia ? property.kind : kinds[definition.propertyType],
    propertyType: type,
    iconName:
      definition.icon ??
      (isInferredType || isMedia
        ? inferred.iconName
        : inferWireframePropertyMetadata({ label: property.label, propertyType: type }).iconName),
    numberFormat: definition.propertyType === "Number" ? numberFormatOf(definition) : property.numberFormat,
    dateFormat: definition.dateFormat ?? property.dateFormat,
    includesTime: definition.includesTime ?? property.includesTime,
    selectOptions: options.length > 0 ? definition.options : property.selectOptions,
    getValue: (record) => typedValue(property.getValue(record), definition, shown),
    edit:
      // The API keeps created and last edited times, so nobody types them.
      isTime || !property.edit
        ? undefined
        : {
            ...property.edit,
            ...(definition.propertyType === "Text" && inferred.type === "Notes"
              ? { inputType: "longText" as const }
              : {}),
            ...(usesOptions && options.length > 0 ? { options } : {}),
          },
  };
}

export type PropertySettings = {
  /** Left out when unchanged; empty to go back to the column's own name. */
  name?: string;
  icon?: string;
  type: string;
  /** False keeps the stored type, even one this page shows another way, such as a relation shown as a select. */
  typeChanged: boolean;
  options: readonly string[];
  /** Colors every option. Left out, each option keeps its own color. */
  color?: TableColumnDefinition["options"][number]["color"];
};

/** The request that saves a property's settings, keeping the option colors and formats it already has. */
export function propertySettingsInput(
  settings: PropertySettings,
  existing: TableColumnDefinition | undefined,
): TableColumnDefinitionInput {
  const stored =
    existing && !settings.typeChanged
      ? { propertyType: existing.propertyType, displayFormat: existing.displayFormat ?? undefined }
      : toStoredType(settings.type);
  if (!stored) throw new Error(`"${settings.type}" can't be saved as a property type.`);
  const usesOptions = ["Select", "MultiSelect", "Status"].includes(stored.propertyType);
  return {
    propertyType: stored.propertyType,
    ...(stored.displayFormat ? { displayFormat: stored.displayFormat } : {}),
    options: usesOptions
      ? settings.options.map((value) => ({
          value,
          color: settings.color ?? existing?.options.find((option) => option.value === value)?.color ?? null,
        }))
      : [],
    ...(settings.name === undefined ? {} : { displayName: settings.name.trim() }),
    ...(settings.icon === undefined ? {} : { icon: settings.icon }),
  };
}
