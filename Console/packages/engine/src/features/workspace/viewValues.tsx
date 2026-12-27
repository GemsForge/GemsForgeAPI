import type { ReactNode } from "react";
import type { ViewField, ViewRow, ViewRows } from "../../api";
import { decodeMultiSelectValue } from "@gemsforge/ui-tamagui";
import { formatRecordNumber, type LayoutRecord } from "../../table-kit";
import { builtInCollection, isPlacesTable, placesPath } from "./workspaceTargets";
import { fileIDs, formatRecordTime, phoneHref } from "./propertyDefinitions";

const numberFormats = { Currency: "currency", Percent: "percent" } as const;
const isTrue = (raw: string) => ["1", "true"].includes(raw.toLowerCase());

/** A field's value as text, in the field's own format (#665). Undefined when it is empty. */
export function viewFieldText(field: ViewField, raw: string | null | undefined, label?: string): string | undefined {
  if (raw === null || raw === undefined || raw === "") return undefined;
  if (label) return label;
  switch (field.type) {
    case "Number": {
      const number = Number(raw);
      if (!Number.isFinite(number)) return raw;
      return formatRecordNumber(number, field.displayFormat ? numberFormats[field.displayFormat] : "decimal");
    }
    case "Checkbox":
      return isTrue(raw) ? "Yes" : "No";
    case "Date":
    case "CreatedTime":
    case "LastEditedTime":
      return formatRecordTime(raw, field.dateFormat, field.includesTime ?? field.type !== "Date");
    case "MultiSelect":
      return decodeMultiSelectValue(raw).join(", ") || undefined;
    case "Files": {
      const count = fileIDs(raw).length;
      return count ? `${count} ${count === 1 ? "file" : "files"}` : undefined;
    }
    default:
      return raw;
  }
}

function href(field: ViewField, raw: string): string | undefined {
  const value = raw.trim();
  if (field.type === "Email") return `mailto:${value}`;
  if (field.type === "Phone") return phoneHref(value);
  // Only web addresses become links, so a stored `javascript:` address is never one.
  return field.type === "URL" && /^https?:\/\//i.test(value) ? value : undefined;
}

/** A field's value to show: a link, coloured options or formatted text. Undefined when it is empty. */
export function viewFieldValue(field: ViewField, row: ViewRow): ReactNode {
  const raw = row.fields[field.key];
  const text = viewFieldText(field, raw, row.labels[field.key]);
  if (text === undefined || !raw) return undefined;
  const link = href(field, raw);
  if (link)
    return (
      <a
        className="primitive-value-link"
        href={link}
        {...(field.type === "URL" ? { target: "_blank", rel: "noreferrer" } : {})}
        onClick={(event) => event.stopPropagation()}
      >
        {text}
      </a>
    );
  if (field.options.length && ["Select", "Status", "MultiSelect"].includes(field.type)) {
    const values = field.type === "MultiSelect" ? decodeMultiSelectValue(raw) : [raw];
    return (
      <span className="multi-select-pills">
        {values.map((value) => {
          const color = field.options.find((option) => option.value === value)?.color;
          return (
            <span key={value} className={`multi-select-pill${color ? ` multi-select-pill--${color}` : ""}`}>
              {value}
            </span>
          );
        })}
      </span>
    );
  }
  return text;
}

/** The address of a record's page in its own table, whichever view it was opened from. */
export function recordPath(row: Pick<ViewRow, "tableName" | "recordID">): string {
  if (isPlacesTable(row.tableName)) return `${placesPath}/${encodeURIComponent(row.recordID)}`;
  const table = builtInCollection(row.tableName)?.path ?? `/schema/${encodeURIComponent(row.tableName)}`;
  return `${table}/record/${encodeURIComponent(row.recordID)}`;
}

const cardFacts = 4;

/** A row as a card, a day's chip or a timeline entry. The group and date a layout already shows are left out. */
export function layoutRecord(row: ViewRow, view: ViewRows): LayoutRecord {
  const title = row.title?.trim() || "Untitled";
  const source = view.sources.find((item) => (item.sourceID ?? null) === (row.sourceID ?? null));
  return {
    id: `${row.sourceID ?? row.tableName}:${row.recordID}`,
    title,
    href: recordPath(row),
    source: view.sources.length > 1 ? (source?.title ?? row.tableName) : undefined,
    day: row.date,
    facts: view.fields
      .filter((field) => field.isVisible && field.key !== view.groupByField)
      .flatMap((field) => {
        const value = viewFieldValue(field, row);
        return value === undefined || value === title ? [] : [{ id: field.key, label: field.name, value }];
      })
      .slice(0, cardFacts),
  };
}

/** A board column's or timeline lane's name. */
export function groupLabel(view: ViewRows, group: ViewRows["groups"][number]): string {
  const field = view.fields.find((item) => item.key === view.groupByField);
  if (!field || group.value === null || group.value === undefined) return `No ${field?.name.toLowerCase() ?? "value"}`;
  return viewFieldText(field, group.value, group.label ?? undefined) ?? group.value;
}
