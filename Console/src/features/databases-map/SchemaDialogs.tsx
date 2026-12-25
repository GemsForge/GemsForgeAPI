import { useState, type FormEvent, type ReactNode } from "react";
import { GSelectField, GemButton, GemTextField } from "@gemsforge/ui-tamagui";
import type { WorkspaceSpace } from "@gemsforge/engine/api";
import {
  useCreateNewTableMutation,
  useCreateTableFieldMutation,
  usePreviewNewTableMutation,
  usePreviewTableFieldMutation,
} from "@gemsforge/engine/data/schemaMapQueries";
import type { SchemaMapTable, TableColumnPropertyType, TableFieldInput } from "@gemsforge/engine/types";
import { consoleTypes } from "@gemsforge/engine/features/workspace/propertyDefinitions";
import { DialogError, useStepFocus } from "../workspace/RelationDialogs";
import { relationErrorMessage } from "../workspace/relationText";
import { WorkspaceDialog } from "@gemsforge/engine/features/workspace/WorkspaceDialog";
import { isStoredTableName, storedName } from "./schemaMapModel";

/** The types a new field can start with. Mirrors the API's `UserTableFieldService.storage`. */
const fieldTypes: readonly TableColumnPropertyType[] = [
  "Text",
  "Number",
  "Checkbox",
  "Date",
  "Select",
  "MultiSelect",
  "Status",
  "URL",
  "Email",
  "Phone",
];

/** The preview both dialogs show: what will happen, then Back or the one button that changes the database. */
function PreviewStep({
  changes,
  error,
  pending,
  confirmLabel,
  onBack,
  onConfirm,
}: {
  changes: ReactNode[];
  error: unknown;
  pending: boolean;
  confirmLabel: string;
  onBack: () => void;
  onConfirm: () => void;
}) {
  return (
    <>
      <div className="wireframe-property-details-preview">
        <strong>Preview: nothing has changed yet</strong>
        <ul className="relation-preview-list">
          {changes.map((change, index) => (
            <li key={index}>{change}</li>
          ))}
          <li>A verified backup of the database is made first.</li>
        </ul>
      </div>
      <DialogError error={error} />
      <div className="wireframe-property-details-actions">
        <GemButton type="button" variant="outlined" tone="secondary" disabled={pending} onClick={onBack}>
          Back
        </GemButton>
        {/* An approval works once, so after a failure the way on is Back and a new preview. */}
        <GemButton type="button" disabled={pending || Boolean(error)} onClick={onConfirm}>
          {pending ? "Adding…" : confirmLabel}
        </GemButton>
      </div>
    </>
  );
}

function FormActions({ onCancel, disabled, checking }: { onCancel: () => void; disabled: boolean; checking: boolean }) {
  return (
    <div className="wireframe-property-details-actions">
      <GemButton type="button" variant="outlined" tone="secondary" onClick={onCancel}>
        Cancel
      </GemButton>
      <GemButton type="submit" disabled={disabled || checking}>
        {checking ? "Checking…" : "Preview"}
      </GemButton>
    </div>
  );
}

function CreatedStep({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <>
      {children}
      <div className="wireframe-property-details-actions">
        <GemButton type="button" onClick={onClose}>
          Done
        </GemButton>
      </div>
    </>
  );
}

/** "+ Field" (#673): choose a table, a name and a type, check the preview, then add the column. */
export function AddFieldDialog({
  tables,
  tableID: initialTableID,
  onClose,
}: {
  tables: readonly SchemaMapTable[];
  tableID?: string;
  onClose: () => void;
}) {
  const choices = tables.filter((table) => table.canAddFields);
  const preview = usePreviewTableFieldMutation();
  const create = useCreateTableFieldMutation();
  const [input, setInput] = useState<TableFieldInput>({
    tableID: choices.some((table) => table.tableID === initialTableID) ? (initialTableID ?? "") : "",
    name: "",
    propertyType: "Text",
  });
  const step = create.isSuccess ? "created" : preview.data ? "preview" : "form";
  const stepRef = useStepFocus<HTMLDivElement>(step);
  const isReady = Boolean(input.tableID && input.name.trim());
  const checkField = (event: FormEvent) => {
    event.preventDefault();
    if (isReady && !preview.isPending) preview.mutate(input);
  };

  return (
    <WorkspaceDialog
      title="Add a field"
      description="Add a field to a table you created. Built-in tables keep the fields they have."
      onClose={onClose}
    >
      <div ref={stepRef} tabIndex={-1} className="relation-dialog-step">
        {step === "created" ? (
          <CreatedStep onClose={onClose}>
            <p role="status">
              {preview.data?.name} was added to {preview.data?.tableTitle}.
            </p>
          </CreatedStep>
        ) : preview.data ? (
          <PreviewStep
            changes={[
              `${preview.data.tableTitle} gets ${preview.data.name}, a ${consoleTypes[preview.data.propertyType]} field.`,
              `The database stores it as ${preview.data.columnName}.`,
              "Existing records start with it empty.",
            ]}
            error={create.error}
            pending={create.isPending}
            confirmLabel="Add field"
            onBack={() => {
              create.reset();
              preview.reset();
            }}
            onConfirm={() => create.mutate(preview.data.confirmationToken)}
          />
        ) : choices.length === 0 ? (
          <CreatedStep onClose={onClose}>
            <p>You have no tables of your own yet. Add one with + Table first.</p>
          </CreatedStep>
        ) : (
          <form className="relation-dialog-step" onSubmit={checkField}>
            <GSelectField
              id="map-field-table"
              label="Table"
              value={input.tableID}
              options={choices.map((table) => ({ value: table.tableID, label: table.title }))}
              onChange={(tableID) => setInput((current) => ({ ...current, tableID }))}
              wireframe
            />
            <GemTextField
              id="map-field-name"
              label="Field name"
              value={input.name}
              maxLength={100}
              onChange={(event) => {
                const name = event.currentTarget.value;
                setInput((current) => ({ ...current, name }));
              }}
            />
            <GSelectField
              id="map-field-type"
              label="Type"
              value={input.propertyType}
              options={fieldTypes.map((type) => ({ value: type, label: consoleTypes[type] }))}
              onChange={(type) =>
                setInput((current) => ({ ...current, propertyType: type as TableColumnPropertyType }))
              }
              wireframe
            />
            <DialogError error={preview.error} />
            <FormActions onCancel={onClose} disabled={!isReady} checking={preview.isPending} />
          </form>
        )}
      </div>
    </WorkspaceDialog>
  );
}

/** GSelectField can't hold an empty value, so "no Space" uses this. */
const noSpace = "none";

/** "+ Table" (#673): name a table and choose its Space, check the preview, then create it. */
export function AddTableDialog({
  spaces,
  spaceID: initialSpaceID,
  onClose,
}: {
  spaces: readonly WorkspaceSpace[];
  spaceID?: string;
  onClose: () => void;
}) {
  const preview = usePreviewNewTableMutation();
  const create = useCreateNewTableMutation();
  const [title, setTitle] = useState("");
  const [spaceID, setSpaceID] = useState(initialSpaceID || spaces[0]?.spaceID || noSpace);
  const name = title.trim();
  const physicalName = storedName(name);
  const isValid = isStoredTableName(physicalName);
  const step = create.data ? "created" : preview.data ? "preview" : "form";
  const stepRef = useStepFocus<HTMLDivElement>(step);
  const spaceName = spaces.find((space) => space.spaceID === spaceID)?.name;
  const checkTable = (event: FormEvent) => {
    event.preventDefault();
    if (isValid && !preview.isPending) preview.mutate(physicalName);
  };

  return (
    <WorkspaceDialog
      title="Add a table"
      description="Create an empty table. You can add its fields next."
      onClose={onClose}
    >
      <div ref={stepRef} tabIndex={-1} className="relation-dialog-step">
        {create.data ? (
          <CreatedStep onClose={onClose}>
            <p role="status">{name} was created. Use + Field to add its first field.</p>
            {create.data.unfinished ? (
              <p className="wireframe-value-save-error" role="alert">
                Its name or Space could not be saved, so it shows as {physicalName}:{" "}
                {relationErrorMessage(create.data.unfinished)}
              </p>
            ) : null}
          </CreatedStep>
        ) : preview.data ? (
          <PreviewStep
            changes={[
              `A new table, ${name}, is created${spaceName ? ` in ${spaceName}` : ""}.`,
              `The database stores it as ${preview.data.definition.tableName}.`,
              "It starts with a title and no records.",
            ]}
            error={create.error}
            pending={create.isPending}
            confirmLabel="Add table"
            onBack={() => {
              create.reset();
              preview.reset();
            }}
            onConfirm={() =>
              create.mutate({
                confirmationToken: preview.data.confirmationToken,
                physicalName,
                title: name,
                spaceID: spaceID === noSpace ? "" : spaceID,
              })
            }
          />
        ) : (
          <form className="relation-dialog-step" onSubmit={checkTable}>
            <GemTextField
              id="map-table-name"
              label="Table name"
              value={title}
              maxLength={60}
              onChange={(event) => setTitle(event.currentTarget.value)}
            />
            {name && !isValid ? (
              <p className="relation-dialog-note" role="status">
                Start with a letter, and use only the letters A to Z, numbers and spaces.
              </p>
            ) : null}
            <GSelectField
              id="map-table-space"
              label="Space"
              value={spaceID}
              options={[
                ...spaces.map((space) => ({ value: space.spaceID, label: space.name })),
                { value: noSpace, label: "No Space" },
              ]}
              onChange={setSpaceID}
              wireframe
            />
            <DialogError error={preview.error} />
            <FormActions onCancel={onClose} disabled={!isValid} checking={preview.isPending} />
          </form>
        )}
      </div>
    </WorkspaceDialog>
  );
}
