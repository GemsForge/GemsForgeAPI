import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import type { TamaguiElement } from "tamagui";
import { GSelectField, GemButton, GemTextField } from "@gemsforge/ui-tamagui";
import type {
  WorkspaceTable,
  WorkspaceViewDetail,
  WorkspaceViewSummary,
  WorkspaceViewType,
} from "@gemsforge/engine/api";
import { findRegistryTable, useTablesQuery } from "@gemsforge/engine/data/tableRegistryQueries";
import {
  tableFieldsOptions,
  useDeleteViewMutation,
  useSaveViewMutation,
  useViewDetailQuery,
} from "@gemsforge/engine/data/viewQueries";
import { DialogCheckbox, WorkspaceDialog } from "@gemsforge/engine/features/workspace/WorkspaceDialog";
import {
  addTable,
  fieldAbilities,
  localID,
  newViewSettings,
  operatorsFor,
  readViewSettings,
  removeField,
  removeTable,
  settingsProblem,
  settingsTable,
  usesDate,
  usesGroup,
  valueChoices,
  viewLayouts,
  viewLimits,
  withLayoutFields,
  writeViewSettings,
  type SettingsCondition,
  type SettingsField,
  type SettingsSort,
  type ViewSettings,
} from "./viewSettings";

const none = "none";

function Problem({ children }: { children: ReactNode }) {
  return (
    <p className="wireframe-value-save-error" role="alert">
      {children}
    </p>
  );
}

/**
 * Sets up a new view, or changes a saved one: its tables, shared fields, filters, sorts, grouping and
 * date (#667). Everything a view can do is set here, so nobody edits a configuration file.
 */
export function ViewSettingsDialog({
  view,
  tableID: startTableID = "",
  onClose,
  onSaved,
  onDeleted,
  fallbackFocus,
}: {
  /** The view to change. Left out, the dialog makes a new one. */
  view?: WorkspaceViewSummary;
  /** The table a new view starts from. */
  tableID?: string;
  onClose: () => void;
  onSaved: (view: WorkspaceViewSummary) => void;
  onDeleted?: () => void;
  /** Where focus goes when what opened the dialog is gone. */
  fallbackFocus?: () => HTMLElement | null;
}) {
  const [firstTableID, setFirstTableID] = useState(startTableID);
  const registry = useTablesQuery();
  const detail = useViewDetailQuery(view?.viewID ?? "", Boolean(view));
  const tableIDs = view ? viewTableIDs(view, detail.data, registry.data) : [firstTableID].filter(Boolean);
  const known = tableIDs.flatMap((id) => registry.data?.find((table) => table.tableID === id) ?? []);
  const fields = useQueries({ queries: known.map((table) => tableFieldsOptions(table.tableID)) });
  const failed = [registry, ...(view ? [detail] : []), ...fields].find((query) => query.isError && !query.data);
  const isReady = Boolean(registry.data && (!view || detail.data)) && fields.every((query) => query.data);

  let content: ReactNode;
  if (failed)
    content = (
      <>
        <Problem>Couldn't load the view's settings: {failed.error?.message}</Problem>
        <GemButton type="button" variant="outlined" tone="secondary" onClick={() => void failed.refetch()}>
          Try again
        </GemButton>
      </>
    );
  else if (!isReady) content = <p role="status">Loading settings…</p>;
  else if (known.length === 0)
    content = view ? (
      <LostView view={view} onClose={onClose} onDeleted={onDeleted} />
    ) : (
      <GSelectField
        id="view-first-table"
        label="Table to start from"
        value={firstTableID}
        options={(registry.data ?? []).map((table) => ({ value: table.tableID, label: table.title }))}
        onChange={setFirstTableID}
        wireframe
      />
    );
  else {
    const tables = known.map((table, index) =>
      settingsTable(
        table,
        fields[index].data ?? [],
        detail.data?.sources.find((source) => source.tableID === table.tableID)?.alias,
      ),
    );
    content = (
      <SettingsForm
        initial={detail.data ? readViewSettings(detail.data, tables) : newViewSettings(tables[0])}
        saved={detail.data}
        registry={registry.data ?? []}
        missingTables={tableIDs.length - known.length}
        onClose={onClose}
        onSaved={onSaved}
        onDeleted={onDeleted}
      />
    );
  }

  return (
    <WorkspaceDialog
      title={view ? "View settings" : "New view"}
      description="Choose the tables and fields this view shows. Records stay in their own tables."
      onClose={onClose}
      fallbackFocus={fallbackFocus}
      className="view-settings"
    >
      {content}
    </WorkspaceDialog>
  );
}

/** The tables a view reads. A view saved before views had sources reads its own table, as in the API. */
function viewTableIDs(
  view: WorkspaceViewSummary,
  detail: WorkspaceViewDetail | undefined,
  registry: readonly WorkspaceTable[] | undefined,
) {
  if (!detail) return [];
  if (detail.sources.length > 0) return detail.sources.map((source) => source.tableID);
  const own = findRegistryTable(registry, view.tableName);
  return own ? [own.tableID] : [];
}

/** All that is left for a view whose tables are gone is to delete it. */
function LostView({
  view,
  onClose,
  onDeleted,
}: {
  view: WorkspaceViewSummary;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  return (
    <>
      <Problem>None of the tables this view reads exists any more.</Problem>
      <DeleteView view={view} onKeep={onClose} onDeleted={onDeleted} />
    </>
  );
}

function DeleteView({
  view,
  onKeep,
  onDeleted,
}: {
  view: WorkspaceViewSummary;
  onKeep: () => void;
  onDeleted?: () => void;
}) {
  const remove = useDeleteViewMutation(onDeleted);
  const question = useRef<HTMLDivElement>(null);
  // The button that asked is gone, so the question takes the focus.
  useEffect(() => question.current?.focus(), []);
  return (
    <div ref={question} className="relation-dialog-step" tabIndex={-1}>
      <p>
        Delete the view <strong>{view.name}</strong>? Its settings go; no record is deleted.
      </p>
      {remove.error ? <Problem>{remove.error.message}</Problem> : null}
      <div className="wireframe-property-details-actions">
        <GemButton type="button" variant="outlined" tone="secondary" onClick={onKeep}>
          Keep the view
        </GemButton>
        <GemButton type="button" disabled={remove.isPending} onClick={() => remove.mutate(view.viewID)}>
          {remove.isPending ? "Deleting…" : "Delete the view"}
        </GemButton>
      </div>
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    // Takes the focus when a row inside it is removed.
    <fieldset className="view-settings-section" tabIndex={-1}>
      <legend>{title}</legend>
      {hint ? <p className="relation-dialog-note">{hint}</p> : null}
      {children}
    </fieldset>
  );
}

/** Keeps focus in the section when the button that had it goes away with its row. */
const keepFocus = (event: MouseEvent<HTMLElement>) => event.currentTarget.closest("fieldset")?.focus();

function RemoveButton({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <button
      type="button"
      className="view-settings-remove"
      aria-label={label}
      title={label}
      onClick={(event) => {
        keepFocus(event);
        onRemove();
      }}
    >
      ×
    </button>
  );
}

function SettingsForm({
  initial,
  saved,
  registry,
  missingTables,
  onClose,
  onSaved,
  onDeleted,
}: {
  initial: ViewSettings;
  saved?: WorkspaceViewDetail;
  registry: readonly WorkspaceTable[];
  missingTables: number;
  onClose: () => void;
  onSaved: (view: WorkspaceViewSummary) => void;
  onDeleted?: () => void;
}) {
  const client = useQueryClient();
  const save = useSaveViewMutation();
  const [settings, setSettings] = useState(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const deleteButton = useRef<TamaguiElement>(null);
  const { tables, fields } = settings;
  const isShared = tables.length > 1;
  const isSaving = save.isPending;

  const change = (update: (current: ViewSettings) => ViewSettings) => {
    setProblem(null);
    save.reset();
    setSettings(update);
  };
  const changeField = (id: string, patch: Partial<SettingsField>) =>
    change((current) => ({
      ...current,
      fields: current.fields.map((field) => (field.id === id ? { ...field, ...patch } : field)),
    }));
  const changeCondition = (id: string, patch: Partial<SettingsCondition>) =>
    change((current) => ({
      ...current,
      conditions: current.conditions.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));
  const changeSort = (id: string, patch: Partial<SettingsSort>) =>
    change((current) => ({
      ...current,
      sorts: current.sorts.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    }));

  const addTableByID = async (tableID: string) => {
    const table = registry.find((item) => item.tableID === tableID);
    if (!table || isAdding) return;
    setIsAdding(true);
    setProblem(null);
    try {
      const columns = await client.fetchQuery(tableFieldsOptions(tableID));
      change((current) => withLayoutFields(addTable(current, settingsTable(table, columns))));
    } catch (error) {
      setProblem(`Couldn't add ${table.title}: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setIsAdding(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (isSaving || isAdding) return;
    const found = settingsProblem(settings);
    setProblem(found ?? null);
    if (found) return;
    save.mutate(
      {
        viewID: saved?.view.viewID,
        tableName: tables[0].physicalName,
        configuration: writeViewSettings(settings, saved),
      },
      { onSuccess: (result) => onSaved(result.view) },
    );
  };

  const abilities = new Map(fields.map((field) => [field.id, fieldAbilities(field, tables)]));
  const options = (allows: "canFilter" | "canSort" | "canGroup" | "isDate") =>
    fields
      .filter((field) => abilities.get(field.id)?.[allows])
      .map((field) => ({ value: field.id, label: field.name.trim() || "Unnamed field" }));
  const filterable = options("canFilter");
  const sortable = options("canSort");
  const available = registry.filter((table) => !tables.some((item) => item.tableID === table.tableID));

  if (isDeleting && saved)
    return (
      <DeleteView
        view={saved.view}
        onKeep={() => {
          setIsDeleting(false);
          requestAnimationFrame(() => deleteButton.current?.focus());
        }}
        onDeleted={onDeleted}
      />
    );

  return (
    <form className="relation-dialog-step" onSubmit={submit} noValidate>
      <div className="view-settings-pair">
        <GemTextField
          id="view-name"
          label="View name"
          value={settings.name}
          maxLength={120}
          onChange={(event) => {
            const name = event.currentTarget.value;
            change((current) => ({ ...current, name }));
          }}
        />
        <GSelectField
          id="view-layout"
          label="Layout"
          value={settings.viewType}
          options={[...viewLayouts]}
          onChange={(value) =>
            change((current) => withLayoutFields({ ...current, viewType: value as WorkspaceViewType }))
          }
          wireframe
        />
      </div>

      <Section title="Tables">
        <ul className="view-settings-rows">
          {tables.map((table) => (
            <li key={table.tableID}>
              <span>{table.title}</span>
              {isShared ? (
                <RemoveButton
                  label={`Remove ${table.title}`}
                  onRemove={() => change((current) => removeTable(current, table.tableID))}
                />
              ) : null}
            </li>
          ))}
        </ul>
        {missingTables > 0 ? (
          <p className="relation-dialog-note">
            {missingTables === 1 ? "One table this view read is" : `${missingTables} tables this view read are`} gone.
            Saving takes {missingTables === 1 ? "it" : "them"} out.
          </p>
        ) : null}
        {available.length > 0 && tables.length < viewLimits.tables ? (
          <GSelectField
            key={tables.length}
            id="view-add-table"
            label={isAdding ? "Adding the table…" : "Another table"}
            value=""
            disabled={isAdding}
            options={available.map((table) => ({ value: table.tableID, label: table.title }))}
            onChange={(tableID) => void addTableByID(tableID)}
            wireframe
          />
        ) : null}
      </Section>

      <Section
        title="Fields"
        hint={
          isShared
            ? "Each field takes one column from each table. A table without one leaves the field empty."
            : "Ticked fields show in the view. The others can still filter and sort."
        }
      >
        {isShared ? (
          <>
            {fields.map((field) => {
              const name = field.name.trim() || "new field";
              return (
                <div key={field.id} role="group" aria-label={`Field ${name}`} className="view-settings-field">
                  <div className="view-settings-field-head">
                    <GemTextField
                      id={`view-field-${field.id}`}
                      label="Field name"
                      value={field.name}
                      maxLength={viewLimits.fieldName}
                      onChange={(event) => changeField(field.id, { name: event.currentTarget.value })}
                    />
                    <RemoveButton
                      label={`Remove the field ${name}`}
                      onRemove={() => change((current) => removeField(current, field.id))}
                    />
                  </div>
                  <div className="view-settings-pair">
                    {tables.map((table) => (
                      <GSelectField
                        key={table.tableID}
                        id={`view-field-${field.id}-${table.tableID}`}
                        label={`From ${table.title}`}
                        value={field.columns[table.tableID] || none}
                        options={[
                          { value: none, label: "Nothing" },
                          ...table.fields.map((column) => ({ value: column.key, label: column.name })),
                        ]}
                        onChange={(value) =>
                          changeField(field.id, {
                            columns: { ...field.columns, [table.tableID]: value === none ? "" : value },
                          })
                        }
                        wireframe
                      />
                    ))}
                  </div>
                  <DialogCheckbox
                    label={`Show ${name} in the view`}
                    checked={field.isVisible}
                    onChange={(isVisible) => changeField(field.id, { isVisible })}
                  />
                </div>
              );
            })}
            <GemButton
              type="button"
              variant="outlined"
              tone="secondary"
              onClick={() =>
                change((current) => ({
                  ...current,
                  fields: [...current.fields, { id: localID(), name: "", columns: {}, isVisible: true }],
                }))
              }
            >
              Add a field
            </GemButton>
          </>
        ) : (
          <div className="view-settings-checks">
            {fields.map((field) => (
              <DialogCheckbox
                key={field.id}
                label={field.name}
                checked={field.isVisible}
                onChange={(isVisible) => changeField(field.id, { isVisible })}
              />
            ))}
          </div>
        )}
      </Section>

      {usesGroup(settings.viewType) || usesDate(settings.viewType) ? (
        <div className="view-settings-pair">
          {usesDate(settings.viewType) ? (
            <GSelectField
              id="view-date-field"
              label="Date field"
              value={settings.dateFieldID}
              options={options("isDate")}
              onChange={(dateFieldID) => change((current) => ({ ...current, dateFieldID }))}
              wireframe
            />
          ) : null}
          {usesGroup(settings.viewType) ? (
            <GSelectField
              id="view-group-field"
              label="Group by"
              value={settings.groupFieldID || (settings.viewType === "Timeline" ? none : "")}
              options={[
                ...(settings.viewType === "Timeline" ? [{ value: none, label: "No groups" }] : []),
                ...options("canGroup"),
              ]}
              onChange={(value) => change((current) => ({ ...current, groupFieldID: value === none ? "" : value }))}
              wireframe
            />
          ) : null}
        </div>
      ) : null}

      <Section title="Filters">
        {settings.keptFilter ? (
          <>
            <p className="relation-dialog-note">
              This view has a filter made outside this panel, with parts the panel can't show. Saving keeps it as it is.
            </p>
            <GemButton
              type="button"
              variant="outlined"
              tone="secondary"
              onClick={() => change((current) => ({ ...current, keptFilter: null }))}
            >
              Replace it with new filters
            </GemButton>
          </>
        ) : (
          <>
            {settings.conditions.length > 1 ? (
              <GSelectField
                id="view-match"
                label="Show records that match"
                value={settings.matchAll ? "all" : "any"}
                options={[
                  { value: "all", label: "Every filter" },
                  { value: "any", label: "At least one filter" },
                ]}
                onChange={(value) => change((current) => ({ ...current, matchAll: value === "all" }))}
                wireframe
              />
            ) : null}
            {settings.conditions.map((condition, index) => (
              <FilterRow
                key={condition.id}
                number={index + 1}
                condition={condition}
                abilities={abilities.get(condition.fieldID)}
                fields={filterable}
                abilitiesOf={(id) => abilities.get(id)}
                onChange={(patch) => changeCondition(condition.id, patch)}
                onRemove={() =>
                  change((current) => ({
                    ...current,
                    conditions: current.conditions.filter((item) => item.id !== condition.id),
                  }))
                }
              />
            ))}
            {filterable.length > 0 && settings.conditions.length < viewLimits.conditions ? (
              <GemButton
                type="button"
                variant="outlined"
                tone="secondary"
                onClick={() => {
                  const [first] = filterable;
                  const own = abilities.get(first.value);
                  const operator = own ? operatorsFor(own)[0].value : "IsNull";
                  change((current) => ({
                    ...current,
                    conditions: [
                      ...current.conditions,
                      { id: localID(), fieldID: first.value, operator, value: "", end: "" },
                    ],
                  }));
                }}
              >
                Add a filter
              </GemButton>
            ) : null}
          </>
        )}
      </Section>

      <Section title="Sorts">
        {settings.sorts.map((sort, index) => (
          <div key={sort.id} role="group" aria-label={`Sort ${index + 1}`} className="view-settings-row">
            <GSelectField
              id={`view-sort-${sort.id}`}
              label={index === 0 ? "Sort by" : "Then by"}
              value={sort.fieldID}
              options={sortable}
              onChange={(fieldID) => changeSort(sort.id, { fieldID })}
              wireframe
            />
            <GSelectField
              id={`view-sort-direction-${sort.id}`}
              label="Order"
              value={sort.direction}
              options={[
                { value: "Ascending", label: "A to Z, low to high, oldest first" },
                { value: "Descending", label: "Z to A, high to low, newest first" },
              ]}
              onChange={(value) => changeSort(sort.id, { direction: value as SettingsSort["direction"] })}
              wireframe
            />
            <RemoveButton
              label={`Remove sort ${index + 1}`}
              onRemove={() =>
                change((current) => ({ ...current, sorts: current.sorts.filter((item) => item.id !== sort.id) }))
              }
            />
          </div>
        ))}
        {sortable.length > settings.sorts.length && settings.sorts.length < viewLimits.sorts ? (
          <GemButton
            type="button"
            variant="outlined"
            tone="secondary"
            onClick={() =>
              change((current) => {
                const unused = sortable.find((field) => !current.sorts.some((sort) => sort.fieldID === field.value));
                return unused
                  ? {
                      ...current,
                      sorts: [...current.sorts, { id: localID(), fieldID: unused.value, direction: "Ascending" }],
                    }
                  : current;
              })
            }
          >
            Add a sort
          </GemButton>
        ) : null}
      </Section>

      {problem ? <Problem>{problem}</Problem> : null}
      {save.error ? <Problem>Couldn't save the view: {save.error.message}</Problem> : null}
      <div className="wireframe-property-details-actions relation-settings-actions">
        {saved && !saved.view.isDefault ? (
          <GemButton
            ref={deleteButton}
            type="button"
            variant="quiet"
            tone="secondary"
            onClick={() => setIsDeleting(true)}
          >
            Delete view
          </GemButton>
        ) : (
          <span />
        )}
        <span className="view-settings-save">
          <GemButton type="button" variant="outlined" tone="secondary" onClick={onClose}>
            Cancel
          </GemButton>
          <GemButton type="submit" disabled={isSaving || isAdding}>
            {save.isPending ? "Saving…" : saved ? "Save" : "Create view"}
          </GemButton>
        </span>
      </div>
    </form>
  );
}

function FilterRow({
  number,
  condition,
  abilities,
  fields,
  abilitiesOf,
  onChange,
  onRemove,
}: {
  number: number;
  condition: SettingsCondition;
  abilities: ReturnType<typeof fieldAbilities>;
  fields: Array<{ value: string; label: string }>;
  abilitiesOf: (fieldID: string) => ReturnType<typeof fieldAbilities>;
  onChange: (patch: Partial<SettingsCondition>) => void;
  onRemove: () => void;
}) {
  const operators = abilities ? operatorsFor(abilities) : [];
  const operands = operators.find((operator) => operator.value === condition.operator)?.operands ?? 0;
  const choices = abilities && valueChoices(abilities);
  const inputType =
    abilities?.filterValueType === "Date"
      ? "date"
      : abilities?.filterValueType === "Integer" || abilities?.filterValueType === "Decimal"
        ? "number"
        : "text";
  return (
    <div role="group" aria-label={`Filter ${number}`} className="view-settings-row">
      <GSelectField
        id={`view-filter-${condition.id}`}
        label="Field"
        value={condition.fieldID}
        options={fields}
        onChange={(fieldID) => {
          const next = abilitiesOf(fieldID);
          onChange({ fieldID, operator: next ? operatorsFor(next)[0].value : "IsNull", value: "", end: "" });
        }}
        wireframe
      />
      <GSelectField
        id={`view-filter-operator-${condition.id}`}
        label="Condition"
        value={condition.operator}
        options={operators.map(({ value, label }) => ({ value, label }))}
        onChange={(operator) => onChange({ operator })}
        wireframe
      />
      {operands > 0 ? (
        choices ? (
          <GSelectField
            id={`view-filter-value-${condition.id}`}
            label="Value"
            value={condition.value}
            options={choices}
            onChange={(value) => onChange({ value })}
            wireframe
          />
        ) : (
          <GemTextField
            id={`view-filter-value-${condition.id}`}
            label={operands === 2 ? "From" : "Value"}
            type={inputType}
            step={abilities?.filterValueType === "Decimal" ? "any" : undefined}
            value={condition.value}
            onChange={(event) => onChange({ value: event.currentTarget.value })}
          />
        )
      ) : null}
      {operands === 2 ? (
        <GemTextField
          id={`view-filter-end-${condition.id}`}
          label="To"
          type={inputType}
          value={condition.end}
          onChange={(event) => onChange({ end: event.currentTarget.value })}
        />
      ) : null}
      <RemoveButton label={`Remove filter ${number}`} onRemove={onRemove} />
    </div>
  );
}
