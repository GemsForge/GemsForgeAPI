import type { RecordNumberFormat, RecordPropertyKind, RecordStorageType } from "../../table-kit/recordContracts";
import { getPropertyIconByName, getPropertyIconDefinition, inferWireframePropertyType } from "./propertyIcons";

export type WireframePropertyMetadataInput = {
  label: string;
  kind?: RecordPropertyKind | string;
  numberFormat?: RecordNumberFormat;
  propertyType?: string;
  iconName?: string;
};

export type WireframePropertyMetadata = {
  type: string;
  iconName: string;
};

/** The types a property can be saved as, by the name the Console shows (#564). */
export const WIREFRAME_PROPERTY_TYPES = [
  "Title",
  "Text",
  "Select",
  "Multi-select",
  "Status",
  "Checkbox",
  "Number",
  "Currency",
  "Percent",
  "Date",
  "Created time",
  "Last edited time",
  "URL",
  "Email",
  "Phone",
  "Files",
  "Relation",
  "Lookup",
] as const;

/**
 * Whether a property can change to a type. Relations need a saved relation definition. Otherwise the
 * column's storage decides, as `ColumnTypeInference.canStore` does in the API; without it, the kind does.
 */
export function isWireframePropertyTypeAvailable(
  type: string,
  kind?: string,
  currentType?: string,
  storageType?: RecordStorageType,
  isIdentity = false,
): boolean {
  if (type === currentType) return true;
  // The API writes these times itself, which would replace the record's ID.
  if (isIdentity && ["Created time", "Last edited time"].includes(type)) return false;
  if (kind === "relation" || kind === "lookup") return type.toLowerCase() === kind;
  if (type === "Relation" || type === "Lookup") return false;
  const isNumber = ["Number", "Currency", "Percent"].includes(type);
  switch (storageType) {
    case "text":
      return true;
    case "unknown":
      return !["Select", "Multi-select", "Status"].includes(type);
    case "integer":
      return isNumber || type === "Checkbox";
    case "real":
      return isNumber;
    case "boolean":
      return type === "Checkbox";
    case "date":
      return ["Date", "Created time", "Last edited time"].includes(type);
    case "blob":
      return type === "Text";
    case undefined:
      break;
  }
  if (type === "Multi-select") {
    return !["number", "date", "url", "email", "checkbox", "image", "media"].includes(kind ?? "");
  }
  if (kind === "number") return isNumber || type === "Select";
  if (["date", "url", "email", "checkbox", "image", "media"].includes(kind ?? "")) {
    return type === inferWireframePropertyType("", kind);
  }
  return true;
}

/** Resolve inspector type and icon once for every schema-driven wireframe. */
export function inferWireframePropertyMetadata({
  label,
  kind,
  numberFormat,
  propertyType,
  iconName,
}: WireframePropertyMetadataInput): WireframePropertyMetadata {
  const type = propertyType?.trim() || inferWireframePropertyType(label, kind, numberFormat);
  const icon = iconName?.trim()
    ? getPropertyIconByName(iconName)
    : /^(id|item id|record id|primary key)$/i.test(label.trim())
      ? getPropertyIconByName("Lock")
      : getPropertyIconDefinition(label, kind, propertyType?.trim() || (type === "Text" ? undefined : type));
  return { type, iconName: icon.name };
}
