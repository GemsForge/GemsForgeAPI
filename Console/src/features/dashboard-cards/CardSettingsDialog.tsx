import { useState, type FormEvent } from "react";
import { GSelectField, GemButton, GemTextField } from "@gemsforge/ui-tamagui";
import type { ViewField, WorkspaceViewSummary } from "../../api";
import { useTablesQuery } from "../../data/tableRegistryQueries";
import { useViewFieldsQuery } from "../../data/viewQueries";
import { useViewsQuery } from "../../data/workspaceQueries";
import { DialogCheckbox, WorkspaceDialog } from "../workspace/WorkspaceDialog";
import { cardDefinition, type FieldRole } from "./cardDefinitions";
import { chooseFields, tileLimits, type CardSettings, type TileFunction, type TileSettings } from "./cardSettings";
import type { CardSize } from "./cardTypes";

const sizes: Array<{ value: CardSize; label: string }> = [
  { value: "S", label: "Small: a quarter of the page" },
  { value: "M", label: "Medium: half of the page" },
  { value: "L", label: "Large: the whole width" },
];
const functions: Array<{ value: TileFunction; label: string }> = [
  { value: "count", label: "How many records" },
  { value: "sum", label: "A number added up" },
  { value: "share", label: "How many have a value" },
];
const questionLimit = 120;

/** A menu can't hold an empty value, and a field's key could be any word, so keys carry a mark. */
const automatic = "auto";
const none = "none";
const keyOf = (key: string) => `field:${key}`;
const keyFrom = (value: string) => value.replace(/^field:/, "");

/** Every saved view, with its table's title as the sidebar shows it: many tables have a view called Gallery. */
function useViewOptions() {
  const views = useViewsQuery().data ?? [];
  const tables = useTablesQuery().data;
  return views.map((view) => {
    const table = tables?.find((item) => item.physicalName === view.tableName);
    return {
      value: view.viewID,
      label: `${view.name || "Untitled view"} (${table?.title ?? view.tableName})`,
    };
  });
}

function RoleField({
  role,
  settings,
  fields,
  automaticField,
  onChange,
}: {
  role: FieldRole;
  settings: CardSettings;
  fields: readonly ViewField[];
  automaticField?: ViewField;
  onChange: (key: string | undefined) => void;
}) {
  const chosen = settings.fields[role.key];
  const accepted = fields.filter(role.accepts);
  const isGone = Boolean(chosen) && !accepted.some((field) => field.key === chosen);
  return (
    <GSelectField
      id={`card-${role.key}`}
      label={role.label}
      value={chosen === undefined ? automatic : chosen === "" ? none : isGone ? "" : keyOf(chosen)}
      options={[
        {
          value: automatic,
          label: automaticField ? `Automatic: ${automaticField.name}` : `Automatic: ${role.none ?? "nothing fits yet"}`,
        },
        ...(role.none === undefined ? [] : [{ value: none, label: role.none }]),
        ...accepted.map((field) => ({ value: keyOf(field.key), label: field.name })),
      ]}
      onChange={(value) => onChange(value === automatic ? undefined : value === none ? "" : keyFrom(value))}
      wireframe
    />
  );
}

/** Changes what a card asks, the view it reads and the fields it reads it by. */
export function CardSettingsDialog({
  settings: initial,
  onClose,
  onSave,
}: {
  settings: CardSettings;
  onClose: () => void;
  onSave: (settings: CardSettings) => void;
}) {
  const [settings, setSettings] = useState(initial);
  const [problem, setProblem] = useState<string | null>(null);
  const definition = cardDefinition(settings.kind);
  const views = useViewsQuery();
  const viewOptions = useViewOptions();
  const isTileRow = settings.kind === "TileRow";
  const isKnownView = views.data?.some((view) => view.viewID === settings.viewID) ?? false;
  const fields = useViewFieldsQuery(!isTileRow && isKnownView ? settings.viewID : null);
  const best = chooseFields(
    definition.roles,
    // A role left on Automatic shows what it would pick beside the choices already made.
    settings.fields,
    fields.data ?? [],
  ).fields;

  const change = (patch: Partial<CardSettings>) => {
    setProblem(null);
    setSettings((current) => ({ ...current, ...patch }));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const unfinished = settings.tiles.findIndex(
      (tile) =>
        !tile.viewID || (tile.function !== "count" && !tile.field) || (tile.function === "share" && !tile.equals),
    );
    if (isTileRow && unfinished >= 0) return setProblem(`Finish or remove number ${unfinished + 1}.`);
    if (!isTileRow && !settings.viewID) return setProblem("Choose the view this card reads.");
    onSave({ ...settings, question: settings.question.trim() || definition.question });
  };

  return (
    <WorkspaceDialog
      title={`${definition.name} settings`}
      description={definition.hint}
      onClose={onClose}
      className="view-settings"
    >
      <form className="relation-dialog-step" onSubmit={submit} noValidate>
        <GemTextField
          id="card-question"
          label="Question"
          value={settings.question}
          maxLength={questionLimit}
          onChange={(event) => {
            // Kept as typed: an empty question goes back to the card's own when it is saved.
            const question = event.currentTarget.value;
            change({ question });
          }}
        />
        <div className="view-settings-pair">
          {isTileRow ? null : (
            <GSelectField
              id="card-view"
              label="View to read"
              value={isKnownView ? (settings.viewID ?? "") : ""}
              options={viewOptions}
              // Another view has other fields, so the choices start again.
              onChange={(viewID) => change(viewID === settings.viewID ? {} : { viewID, fields: {} })}
              wireframe
            />
          )}
          <GSelectField
            id="card-size"
            label="Size"
            value={settings.size}
            options={sizes}
            onChange={(size) => change({ size: size as CardSize })}
            wireframe
          />
        </div>
        {views.isError && !views.data ? (
          <p className="wireframe-value-save-error" role="alert">
            Couldn't load your views: {views.error.message}
          </p>
        ) : null}
        {views.data?.length === 0 ? (
          <p className="relation-dialog-note">There are no saved views yet. Open a table and save a view first.</p>
        ) : null}

        {fields.data && definition.roles.length > 0 ? (
          <fieldset className="view-settings-section">
            <legend>Fields</legend>
            <div className="view-settings-pair">
              {definition.roles.map((role) => (
                <RoleField
                  key={role.key}
                  role={role}
                  settings={settings}
                  fields={fields.data}
                  automaticField={settings.fields[role.key] === undefined ? best[role.key] : undefined}
                  onChange={(key) => {
                    const { [role.key]: _old, ...rest } = settings.fields;
                    change({ fields: key === undefined ? rest : { ...rest, [role.key]: key } });
                  }}
                />
              ))}
            </div>
            {settings.kind === "Meter" ? (
              <DialogCheckbox
                label="Add every record up into one meter"
                checked={settings.together}
                onChange={(together) => change({ together })}
              />
            ) : null}
          </fieldset>
        ) : fields.isLoading ? (
          <p role="status">Loading the view's fields…</p>
        ) : fields.isError ? (
          <p className="wireframe-value-save-error" role="alert">
            Couldn't load the view's fields: {fields.error.message}
          </p>
        ) : null}

        {isTileRow ? <Tiles views={views.data} tiles={settings.tiles} onChange={(tiles) => change({ tiles })} /> : null}

        {problem ? (
          <p className="wireframe-value-save-error" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="wireframe-property-details-actions">
          <GemButton type="button" variant="outlined" tone="secondary" onClick={onClose}>
            Cancel
          </GemButton>
          <GemButton type="submit">Save card</GemButton>
        </div>
      </form>
    </WorkspaceDialog>
  );
}

function Tiles({
  views,
  tiles,
  onChange,
}: {
  views: readonly WorkspaceViewSummary[] | undefined;
  tiles: readonly TileSettings[];
  onChange: (tiles: TileSettings[]) => void;
}) {
  return (
    <fieldset className="view-settings-section" tabIndex={-1}>
      <legend>Numbers</legend>
      <p className="relation-dialog-note">
        Every number is worked out from a view, so none is typed. Three to six read best.
      </p>
      {tiles.map((tile, index) => (
        <TileFields
          key={tile.id}
          number={index + 1}
          tile={tile}
          views={views}
          onChange={(patch) => onChange(tiles.map((item) => (item.id === tile.id ? { ...item, ...patch } : item)))}
          onRemove={() => onChange(tiles.filter((item) => item.id !== tile.id))}
        />
      ))}
      {tiles.length < tileLimits.most ? (
        <GemButton
          type="button"
          variant="outlined"
          tone="secondary"
          onClick={() =>
            onChange([
              ...tiles,
              {
                id: String(Math.max(0, ...tiles.map((tile) => Number(tile.id) || 0)) + 1),
                label: "",
                viewID: tiles.at(-1)?.viewID ?? "",
                function: "count",
                field: "",
                equals: "",
              },
            ])
          }
        >
          Add a number
        </GemButton>
      ) : null}
    </fieldset>
  );
}

function TileFields({
  number,
  tile,
  views,
  onChange,
  onRemove,
}: {
  number: number;
  tile: TileSettings;
  views: readonly WorkspaceViewSummary[] | undefined;
  onChange: (patch: Partial<TileSettings>) => void;
  onRemove: () => void;
}) {
  const viewOptions = useViewOptions();
  const isKnownView = views?.some((view) => view.viewID === tile.viewID) ?? false;
  const fields = useViewFieldsQuery(isKnownView && tile.function !== "count" ? tile.viewID : null).data ?? [];
  const usable = fields.filter((field) =>
    // The API compares stored values, and a ticked box isn't stored as a word anyone would type.
    tile.function === "sum" ? field.isNumber : field.canFilter && !field.isDate && field.type !== "Checkbox",
  );
  const field = usable.find((item) => item.key === tile.field);
  const values = field?.choices?.length
    ? field.choices
    : (field?.options ?? []).map((option) => ({ value: option.value, label: option.value }));
  return (
    <div role="group" aria-label={`Number ${number}`} className="view-settings-field">
      <div className="view-settings-field-head">
        <GemTextField
          id={`tile-label-${tile.id}`}
          label="Name"
          value={tile.label}
          maxLength={60}
          onChange={(event) => onChange({ label: event.currentTarget.value })}
        />
        <button
          type="button"
          className="view-settings-remove"
          aria-label={`Remove number ${number}`}
          title={`Remove number ${number}`}
          onClick={(event) => {
            // The button goes away with its number, so the section keeps the focus.
            event.currentTarget.closest("fieldset")?.focus();
            onRemove();
          }}
        >
          ×
        </button>
      </div>
      <div className="view-settings-pair">
        <GSelectField
          id={`tile-view-${tile.id}`}
          label="View to read"
          value={isKnownView ? tile.viewID : ""}
          options={viewOptions}
          onChange={(viewID) => onChange(viewID === tile.viewID ? {} : { viewID, field: "", equals: "" })}
          wireframe
        />
        <GSelectField
          id={`tile-function-${tile.id}`}
          label="What to show"
          value={tile.function}
          options={functions}
          onChange={(value) => onChange({ function: value as TileFunction, field: "", equals: "" })}
          wireframe
        />
        {tile.function === "count" ? null : (
          <GSelectField
            id={`tile-field-${tile.id}`}
            label={tile.function === "sum" ? "Number to add up" : "Field to look at"}
            value={field ? keyOf(field.key) : ""}
            options={usable.map((item) => ({ value: keyOf(item.key), label: item.name }))}
            onChange={(value) => onChange({ field: keyFrom(value), equals: "" })}
            wireframe
          />
        )}
        {tile.function !== "share" || !field ? null : values.length > 0 ? (
          <GSelectField
            id={`tile-equals-${tile.id}`}
            label="Value to count"
            value={tile.equals ? keyOf(tile.equals) : ""}
            options={values.map(({ value, label }) => ({ value: keyOf(value), label }))}
            onChange={(value) => onChange({ equals: keyFrom(value) })}
            wireframe
          />
        ) : (
          <GemTextField
            id={`tile-equals-${tile.id}`}
            label="Value to count"
            value={tile.equals}
            onChange={(event) => onChange({ equals: event.currentTarget.value })}
          />
        )}
      </div>
    </div>
  );
}
