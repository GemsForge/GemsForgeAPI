import {
  formatRecordNumber,
  inferRecordNumberFormat,
  type RecordPropertyDefinition,
} from "@gemsforge/engine/table-kit";
import { WireframeRecordInspector, type WireframeInspectorField } from "./WireframeRecordInspector";
import { inferWireframePropertyMetadata } from "@gemsforge/engine/features/workspace/propertyMetadata";
import { useContext } from "react";
import {
  WireframeDateConfigurationContext,
  WireframePropertySelectOptionsContext,
  WireframePropertyTypeContext,
} from "@gemsforge/engine/features/workspace/WireframePropertyEditor";
import { decodeMultiSelectValue } from "@gemsforge/ui-tamagui";
import { AttachmentControl } from "../../components/AttachmentControl";
import { FilePresentation } from "../../components/FilePresentation";
import { FilesControl } from "../../components/FilesControl";
import {
  applyPropertyDefinition,
  fileIDs,
  findPropertyDefinition,
  formatRecordTime,
  PropertyDefinitionContext,
  propertyMetadataKind,
} from "@gemsforge/engine/features/workspace/propertyDefinitions";

function editorKind(
  kind: RecordPropertyDefinition<unknown>["kind"],
  inputType?: string,
): WireframeInspectorField["kind"] {
  if (inputType === "longText") return "textarea";
  if (kind === "select" || kind === "status") return kind;
  if (kind === "checkbox") return "checkbox";
  if (kind === "relation") return "relation";
  if (kind === "lookup") return "lookup";
  if (kind === "date" || inputType === "date") return "date";
  if (kind === "number" || inputType === "number") return "number";
  if (kind === "url") return "url";
  if (kind === "email") return "email";
  if (kind === "phone") return "phone";
  if (kind === "multiSelect") return "multiselect";
  if (inputType === "select") return "select";
  return "text";
}

export function WireframeSchemaInspector<Record extends object>({
  record,
  properties,
  attachmentOwnerType,
  onAttachmentChange,
}: {
  record: Record;
  properties: readonly RecordPropertyDefinition<Record>[];
  attachmentOwnerType?: string;
  onAttachmentChange?: (record: Record, propertyID: string, fileMetadataID: string | null) => Promise<void>;
}) {
  const propertyTypes = useContext(WireframePropertyTypeContext);
  const propertySelectOptions = useContext(WireframePropertySelectOptionsContext);
  const dateConfigurationContext = useContext(WireframeDateConfigurationContext);
  const definitionSource = useContext(PropertyDefinitionContext);
  const seen = new Set<string>();
  const seenSourceFields = new Set<string>();
  const fields = properties
    .filter((property) => {
      const sourceField = property.sourceField ?? property.id;
      if (seen.has(property.id) || seenSourceFields.has(sourceField)) return false;
      seen.add(property.id);
      seenSourceFields.add(sourceField);
      return true;
    })
    .sort((left, right) => (left.id === "id" ? -1 : right.id === "id" ? 1 : 0))
    .map((ownProperty) => {
      const property = definitionSource ? applyPropertyDefinition(ownProperty, definitionSource) : ownProperty;
      const definition = definitionSource ? findPropertyDefinition(property, definitionSource) : undefined;
      const value = property.getValue(record);
      const edit = property.edit;
      const kind = editorKind(property.kind, edit?.inputType);
      const metadataKind = propertyMetadataKind(property) ?? kind;
      // A stored definition wins over a type that only one view remembers.
      const savedPropertyType = definition
        ? property.propertyType
        : (propertyTypes[property.id] ?? property.propertyType);
      const propertyType =
        (savedPropertyType === "Relation" || savedPropertyType === "Lookup") &&
        property.kind !== savedPropertyType.toLowerCase()
          ? undefined
          : savedPropertyType;
      const metadata = inferWireframePropertyMetadata({
        label: property.label,
        kind: metadataKind,
        numberFormat: property.numberFormat,
        propertyType,
        iconName: property.iconName,
      });
      const typeKind: Partial<{ [typeName: string]: WireframeInspectorField["kind"] }> = {
        Title: "text",
        Text: edit?.inputType === "longText" && definition ? "textarea" : "text",
        Name: "text",
        Notes: "textarea",
        Select: "select",
        "Multi-select": "multiselect",
        Tags: "multiselect",
        Status: "status",
        Checkbox: "checkbox",
        Number: "number",
        Currency: "number",
        Percent: "number",
        Date: "date",
        "Created time": "date",
        "Last edited time": "date",
        URL: "url",
        Email: "email",
        Phone: "phone",
        Relation: property.kind === "relation" ? "relation" : undefined,
        Lookup: property.kind === "lookup" ? "lookup" : undefined,
      };
      const resolvedKind: WireframeInspectorField["kind"] = typeKind[metadata.type] ?? kind;
      const files = fileIDs(value.raw);
      // One file uses the attachment flow, which checks the file and cleans up the one it replaces.
      const isFileList = metadata.type === "Files" && files.length > 1;
      const isImage = metadata.type === "Image" || (metadata.type === "Files" && !isFileList);
      const isNonTextMedia =
        metadata.type === "Media" ||
        (isImage && (!attachmentOwnerType || !onAttachmentChange)) ||
        (isFileList && !attachmentOwnerType);
      const options =
        (definition ? undefined : propertySelectOptions[property.id])?.map((option) => ({
          value: option,
          label: option,
        })) ??
        edit?.options?.map((option) => ({ value: option.value, label: option.label })) ??
        [];
      const displayValue = property.getValue(record).display;
      const propertyValue = property.getValue(record);
      const viewDateConfiguration = dateConfigurationContext.configurations[property.id];
      const dateFormat = property.dateFormat ?? viewDateConfiguration?.displayFormat ?? "iso";
      const includesTime = property.includesTime ?? viewDateConfiguration?.includeTime ?? false;
      const multiSelectDisplay =
        resolvedKind === "multiselect" ? (
          <span className="multi-select-pills" aria-label={`${property.label}: ${String(value.raw ?? "")}`}>
            {decodeMultiSelectValue(String(value.raw ?? "")).map((selected) => {
              const option = options.find((candidate) => candidate.value === selected);
              const token = property.selectOptions?.find((candidate) => candidate.value === selected)?.color;
              return (
                <span key={selected} className={`multi-select-pill${token ? ` multi-select-pill--${token}` : ""}`}>
                  {option?.label ?? selected}
                </span>
              );
            })}
          </span>
        ) : undefined;
      const checkboxDisplay =
        property.kind === "checkbox"
          ? ["1", "true"].includes(String(value.raw ?? "").toLowerCase())
            ? "Yes"
            : "No"
          : undefined;
      const linkedDisplayValue =
        ["url", "email", "phone", "relation"].includes(property.kind ?? "") && propertyValue.href ? (
          <a
            className="primitive-value-link"
            href={propertyValue.href}
            target={property.kind === "url" ? "_blank" : undefined}
            rel={property.kind === "url" ? "noreferrer" : undefined}
            onClick={(event) => event.stopPropagation()}
          >
            {typeof displayValue === "string" ? displayValue : propertyValue.href}
          </a>
        ) : (
          displayValue
        );
      return {
        id: property.id,
        label: property.label,
        value:
          typeof value.raw === "string" || typeof value.raw === "number" || typeof value.raw === "boolean"
            ? String(value.raw)
            : "",
        displayValue:
          resolvedKind === "date" ? (
            // The date control reads whole dates only, so a stored date and time is written out here.
            /^\d{4}-\d{2}-\d{2}[T ]\d/.test(String(value.raw ?? "")) ? (
              formatRecordTime(value.raw, dateFormat, includesTime)
            ) : undefined
          ) : isFileList ? (
            <>
              {files.map((id, index) => (
                <FilePresentation
                  key={id}
                  fileMetadataID={id}
                  label={`${property.label} ${index + 1}`}
                  showsOriginal={false}
                />
              ))}
            </>
          ) : isImage && typeof value.raw === "string" && value.raw ? (
            <FilePresentation fileMetadataID={value.raw} label={property.label} showsOriginal={false} />
          ) : property.kind === "relation" ? (
            value.display
          ) : property.kind === "number" && typeof value.raw === "number" ? (
            formatRecordNumber(value.raw, property.numberFormat ?? inferRecordNumberFormat(property.id, property.label))
          ) : (property.kind === "url" || property.kind === "email" || property.kind === "phone") &&
            propertyValue.href ? (
            // Plain text: WireframeEditableValue renders the link, so an anchor here would nest <a> in <a>.
            typeof displayValue === "string" ? (
              displayValue
            ) : (
              propertyValue.href
            )
          ) : (
            (multiSelectDisplay ?? checkboxDisplay ?? value.display)
          ),
        display: linkedDisplayValue,
        action: propertyValue.action,
        relatedHref: property.kind === "relation" ? propertyValue.href : undefined,
        kind: resolvedKind,
        propertyKind: property.kind,
        propertyType: metadata.type,
        iconName: metadata.iconName,
        numberFormat: property.numberFormat,
        storageType: property.storageType,
        savedOptions: definition?.options.map((option) => option.value),
        dateFormat,
        includeTime: includesTime,
        onDateConfigChange:
          resolvedKind === "date" && dateConfigurationContext.onChange
            ? (configuration) => dateConfigurationContext.onChange?.(property.id, configuration)
            : undefined,
        onCommit:
          edit && !isNonTextMedia
            ? async (next: string) => {
                if (isImage && onAttachmentChange) {
                  await onAttachmentChange(record, property.id, next || null);
                  return;
                }
                const savedValue =
                  next === "" && edit.nullable ? null : resolvedKind === "number" && next !== "" ? Number(next) : next;
                await edit.onSave(record, savedValue);
              }
            : undefined,
        options,
        nullable: edit?.nullable,
        renderEditor:
          isFileList && edit && attachmentOwnerType && "id" in record
            ? ({ onCommit }) => (
                <FilesControl
                  fileIDs={files}
                  ownerType={attachmentOwnerType}
                  ownerID={String((record as { id: unknown }).id)}
                  label={property.label}
                  onChange={async (next) => onCommit(next.join(";"))}
                />
              )
            : isImage && edit && attachmentOwnerType && onAttachmentChange && "id" in record
              ? ({ value: currentValue, onCommit }) => (
                  <AttachmentControl
                    fileMetadataID={currentValue || null}
                    ownerType={attachmentOwnerType}
                    ownerID={String((record as { id: unknown }).id)}
                    label={property.label}
                    onAttach={async (metadata) => onCommit(metadata?.id ?? "")}
                  />
                )
              : isNonTextMedia
                ? undefined
                : edit?.renderEditor,
      } satisfies WireframeInspectorField;
    });

  const recordID = "id" in record ? String((record as { id: unknown }).id) : "";
  return <WireframeRecordInspector key={recordID} fields={fields} />;
}
