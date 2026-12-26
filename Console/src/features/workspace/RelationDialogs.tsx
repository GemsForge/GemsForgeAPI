import { useEffect, useRef, useState, type FormEvent } from "react";
import { GSearchField, GSelectField, GemButton, GemTextField } from "@gemsforge/ui-tamagui";
import type { WorkspaceTable } from "@gemsforge/engine/api";
import {
  RELATION_OPTION_LIMIT,
  useAddRecordLinksMutation,
  useCreateRelationMutation,
  usePatchRelationMutation,
  usePreviewRelationMutation,
  useRecordRelationsQuery,
  useRelationOptionsQuery,
  useRelationRemovalQuery,
  useRemoveRecordLinkMutation,
  useRemoveRelationMutation,
  useTableRelationsQuery,
} from "@gemsforge/engine/data/relationQueries";
import { useTablesQuery } from "@gemsforge/engine/data/tableRegistryQueries";
import type { RelationCreate, RelationOption, RelationPreview, TableRelation } from "@gemsforge/engine/types";
import { countOf, linkedRecordName, relationErrorMessage } from "./relationText";
import { DialogCheckbox, WorkspaceDialog } from "@gemsforge/engine/features/workspace/WorkspaceDialog";

export function DialogError({ error }: { error: unknown }) {
  return error ? (
    <p className="wireframe-value-save-error" role="alert">
      {relationErrorMessage(error)}
    </p>
  ) : null;
}

/** Moves focus to a step's heading text when the step replaces the one that had focus. */
export function useStepFocus<Element extends HTMLElement>(step: string) {
  const ref = useRef<Element>(null);
  const previous = useRef(step);
  useEffect(() => {
    if (previous.current === step) return;
    previous.current = step;
    ref.current?.focus();
  }, [step]);
  return ref;
}

/**
 * "+ Relation" (#700): choose a table and a name, check the preview, then save. No column changes.
 * On a table's own screen the relation starts there. The Databases map (#673) sets `canChooseTable`,
 * so the owner also picks the table it starts from, and `table` is only the first choice.
 */
export function CreateRelationDialog({
  table: givenTable,
  canChooseTable = false,
  onClose,
  onOpenSettings,
}: {
  table?: WorkspaceTable;
  canChooseTable?: boolean;
  onClose: () => void;
  onOpenSettings?: (relation: TableRelation) => void;
}) {
  const tables = useTablesQuery();
  const [sourceTableID, setSourceTableID] = useState(givenTable?.tableID ?? "");
  const table = tables.data?.find((candidate) => candidate.tableID === sourceTableID) ?? givenTable;
  const sourceTitle = table?.title ?? "the first table";
  const relations = useTableRelationsQuery(sourceTableID);
  const previewRelation = usePreviewRelationMutation();
  const createRelation = useCreateRelationMutation();
  const [targetTableID, setTargetTableID] = useState("");
  const [name, setName] = useState("");
  const [showsOnTarget, setShowsOnTarget] = useState(true);
  const [targetSideName, setTargetSideName] = useState("");
  const [preview, setPreview] = useState<RelationPreview | null>(null);
  const [created, setCreated] = useState<TableRelation | null>(null);
  const step = created ? "created" : preview ? "preview" : "form";
  const stepRef = useStepFocus<HTMLDivElement>(step);
  const target = tables.data?.find((candidate) => candidate.tableID === targetTableID);
  const input: RelationCreate = {
    sourceTableID,
    targetTableID,
    name: name.trim(),
    showsOnTarget,
    ...(showsOnTarget && targetSideName.trim() ? { targetSideName: targetSideName.trim() } : {}),
  };
  const canPreview = Boolean(sourceTableID && targetTableID && name.trim()) && !previewRelation.isPending;

  const checkRelation = (event: FormEvent) => {
    event.preventDefault();
    if (canPreview) previewRelation.mutate(input, { onSuccess: setPreview });
  };

  return (
    <WorkspaceDialog
      title="Add a relation"
      description={`Link records in ${table?.title ?? "one table"} to records in another table.`}
      onClose={onClose}
    >
      <div ref={stepRef} tabIndex={-1} className="relation-dialog-step">
        {created ? (
          <>
            <p role="status">
              {created.name} was added. Open a record in {sourceTitle} and choose Link records.
            </p>
            <div className="wireframe-property-details-actions">
              <GemButton type="button" onClick={onClose}>
                Done
              </GemButton>
            </div>
          </>
        ) : preview ? (
          <>
            <div className="wireframe-property-details-preview">
              <strong>Preview: nothing is saved yet</strong>
              <ul className="relation-preview-list">
                <li>
                  {preview.sourceTableTitle} records get {preview.name}, which links to {preview.targetTableTitle}.
                </li>
                <li>
                  {preview.targetSideName
                    ? `${preview.targetTableTitle} records show the same links as ${preview.targetSideName}.`
                    : `${preview.targetTableTitle} records don't show these links.`}
                </li>
                <li>No columns change in either table.</li>
              </ul>
            </div>
            <DialogError error={createRelation.error} />
            <div className="wireframe-property-details-actions">
              <GemButton
                type="button"
                variant="outlined"
                tone="secondary"
                onClick={() => {
                  createRelation.reset();
                  setPreview(null);
                }}
              >
                Back
              </GemButton>
              <GemButton
                type="button"
                disabled={createRelation.isPending}
                onClick={() => createRelation.mutate(input, { onSuccess: setCreated })}
              >
                {createRelation.isPending ? "Adding…" : "Add relation"}
              </GemButton>
            </div>
          </>
        ) : (
          <>
            <form className="relation-dialog-step" onSubmit={checkRelation}>
              {canChooseTable ? (
                <GSelectField
                  id="relation-source-table"
                  label="Table to link from"
                  value={sourceTableID}
                  options={(tables.data ?? []).map((candidate) => ({
                    value: candidate.tableID,
                    label: candidate.title,
                  }))}
                  onChange={setSourceTableID}
                  wireframe
                />
              ) : null}
              <GSelectField
                id="relation-target-table"
                label="Table to link to"
                value={targetTableID}
                options={(tables.data ?? []).map((candidate) => ({
                  value: candidate.tableID,
                  label: candidate.tableID === sourceTableID ? `${candidate.title} (this table)` : candidate.title,
                }))}
                onChange={setTargetTableID}
                wireframe
              />
              <GemTextField
                id="relation-name"
                label="Relation name"
                value={name}
                maxLength={100}
                onChange={(event) => setName(event.currentTarget.value)}
              />
              <DialogCheckbox
                label={`Show on ${target && target.tableID !== sourceTableID ? target.title : "the other table"} too`}
                checked={showsOnTarget}
                onChange={setShowsOnTarget}
              />
              {showsOnTarget ? (
                <GemTextField
                  id="relation-target-name"
                  label="Name on that table"
                  value={targetSideName}
                  placeholder={table?.title}
                  maxLength={100}
                  onChange={(event) => setTargetSideName(event.currentTarget.value)}
                />
              ) : null}
              <DialogError error={previewRelation.error} />
              <div className="wireframe-property-details-actions">
                <GemButton type="button" variant="outlined" tone="secondary" onClick={onClose}>
                  Cancel
                </GemButton>
                <GemButton type="submit" disabled={!canPreview}>
                  {previewRelation.isPending ? "Checking…" : "Preview"}
                </GemButton>
              </div>
            </form>
            {onOpenSettings && relations.data?.length ? (
              <div className="relation-dialog-existing">
                <h3>Relations on this table</h3>
                <ul>
                  {relations.data.map((relation) => (
                    <li key={`${relation.relationID}-${relation.side}`}>
                      <span>
                        {relation.name}
                        <small>
                          {relation.otherTableTitle} · {countOf(relation.linkCount, "link")}
                        </small>
                      </span>
                      <GemButton
                        type="button"
                        variant="quiet"
                        tone="secondary"
                        size="xs"
                        aria-label={`Settings for ${relation.name}`}
                        onClick={() => onOpenSettings(relation)}
                      >
                        Settings
                      </GemButton>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </>
        )}
      </div>
    </WorkspaceDialog>
  );
}

/** Renames a relation on this side, sets how it shows on the other table, or removes it after asking (#700). */
export function RelationSettingsDialog({
  relation,
  onClose,
  fallbackFocus,
}: {
  relation: TableRelation;
  onClose: () => void;
  fallbackFocus: () => HTMLElement | null;
}) {
  const isSource = relation.side === "source";
  const patchRelation = usePatchRelationMutation();
  const removeRelation = useRemoveRelationMutation();
  const [name, setName] = useState(relation.name);
  const [showsOnTarget, setShowsOnTarget] = useState(relation.showsOnTarget);
  const [targetSideName, setTargetSideName] = useState(relation.targetSideName ?? "");
  const [removing, setRemoving] = useState(false);
  // With no name of its own, the other side shows this table's title.
  const ownTitle = useTablesQuery().data?.find((table) => table.tableID === relation.tableID)?.title;
  const removal = useRelationRemovalQuery(relation.relationID, removing);
  const stepRef = useStepFocus<HTMLDivElement>(removing ? "remove" : "edit");

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || patchRelation.isPending) return;
    patchRelation.mutate(
      {
        relationID: relation.relationID,
        patch: isSource
          ? { name: name.trim(), showsOnTarget, targetSideName: targetSideName.trim() }
          : { targetSideName: name.trim() },
      },
      { onSuccess: onClose },
    );
  };

  const confirmRemoval = (linkCount: number) =>
    removeRelation.mutate(
      { relationID: relation.relationID, expectedLinkCount: linkCount },
      // The links changed since the number was shown, so show the new number before asking again.
      { onSuccess: onClose, onError: () => void removal.refetch() },
    );

  return (
    <WorkspaceDialog
      title="Relation settings"
      description={`${relation.name} links to ${relation.otherTableTitle}.`}
      onClose={onClose}
      fallbackFocus={fallbackFocus}
    >
      <div ref={stepRef} tabIndex={-1} className="relation-dialog-step">
        {removing ? (
          <>
            {removal.data ? (
              <p>
                Remove {relation.name}? {countOf(removal.data.linkCount, "link")} will be removed from both tables,
                counting any hidden because a record is in Trash. No records or columns are deleted.
              </p>
            ) : removal.isError ? null : (
              <p role="status">Counting links…</p>
            )}
            <DialogError error={removeRelation.error ?? removal.error} />
            <div className="wireframe-property-details-actions">
              <GemButton
                type="button"
                variant="outlined"
                tone="secondary"
                onClick={() => {
                  removeRelation.reset();
                  setRemoving(false);
                }}
              >
                Keep relation
              </GemButton>
              <GemButton
                type="button"
                variant="outlined"
                tone="secondary"
                className="is-danger"
                disabled={!removal.data || removal.isFetching || removeRelation.isPending}
                onClick={() => {
                  if (removal.data) confirmRemoval(removal.data.linkCount);
                }}
              >
                {removal.data ? `Remove relation and ${countOf(removal.data.linkCount, "link")}` : "Remove relation"}
              </GemButton>
            </div>
          </>
        ) : (
          <form className="relation-dialog-step" onSubmit={save}>
            <GemTextField
              id="relation-settings-name"
              label="Relation name"
              value={name}
              maxLength={100}
              onChange={(event) => setName(event.currentTarget.value)}
            />
            {isSource ? (
              <>
                <DialogCheckbox
                  label={`Show on ${relation.otherTableTitle} too`}
                  checked={showsOnTarget}
                  onChange={setShowsOnTarget}
                />
                {showsOnTarget ? (
                  <GemTextField
                    id="relation-settings-target-name"
                    label={`Name on ${relation.otherTableTitle}`}
                    value={targetSideName}
                    placeholder={ownTitle}
                    maxLength={100}
                    onChange={(event) => setTargetSideName(event.currentTarget.value)}
                  />
                ) : null}
              </>
            ) : null}
            <DialogError error={patchRelation.error} />
            <div className="wireframe-property-details-actions relation-settings-actions">
              <GemButton
                type="button"
                variant="quiet"
                tone="secondary"
                className="is-danger"
                onClick={() => setRemoving(true)}
              >
                Remove relation…
              </GemButton>
              <GemButton type="submit" disabled={!name.trim() || patchRelation.isPending}>
                {patchRelation.isPending ? "Saving…" : "Save"}
              </GemButton>
            </div>
          </form>
        )}
      </div>
    </WorkspaceDialog>
  );
}

/** Links a record to several records, or unlinks them. Each tick saves at once. */
export function RecordLinkPicker({
  relation,
  recordID,
  recordName,
  onClose,
  fallbackFocus,
}: {
  relation: TableRelation;
  recordID: string;
  recordName: string;
  onClose: () => void;
  /** Where focus goes on closing when what opened this is gone, as it is after another dialog. */
  fallbackFocus?: () => HTMLElement | null;
}) {
  const [search, setSearch] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const options = useRelationOptionsQuery(relation.relationID, relation.side, recordID, search.trim());
  const recordRelations = useRecordRelationsQuery(relation.tableID, recordID);
  const addLinks = useAddRecordLinksMutation();
  const removeLink = useRemoveRecordLinkMutation();
  const links =
    recordRelations.data?.find(
      (item) => item.relation.relationID === relation.relationID && item.relation.side === relation.side,
    )?.links ?? [];
  const busy = addLinks.isPending || removeLink.isPending;

  // Boxes stay focusable while a change saves, so keyboard focus isn't lost; a second change waits.
  const toggle = (option: RelationOption) => {
    if (busy) return;
    addLinks.reset();
    removeLink.reset();
    const link = links.find((item) => item.recordID === option.recordID);
    if (link) {
      removeLink.mutate(
        { relationID: relation.relationID, linkID: link.linkID },
        { onSuccess: () => setAnnouncement(`${linkedRecordName(option)} unlinked.`) },
      );
    } else {
      addLinks.mutate(
        {
          relationID: relation.relationID,
          input: { side: relation.side, recordID, linkedRecordIDs: [option.recordID] },
        },
        { onSuccess: () => setAnnouncement(`${linkedRecordName(option)} linked.`) },
      );
    }
  };

  return (
    <WorkspaceDialog
      title={`Link ${relation.name}`}
      description={`Choose records from ${relation.otherTableTitle} for ${recordName}. Each change saves at once.`}
      onClose={onClose}
      fallbackFocus={fallbackFocus}
    >
      <GSearchField
        label={`Search ${relation.otherTableTitle}`}
        placeholder="Type part of a title"
        value={search}
        onChange={setSearch}
      />
      <DialogError error={addLinks.error ?? removeLink.error ?? options.error} />
      {options.isPending ? <p role="status">Loading records…</p> : null}
      {options.data?.length === 0 ? (
        <p role="status">{search.trim() ? "No records match that search." : "That table has no records yet."}</p>
      ) : null}
      {options.data?.length ? (
        <ul className="relation-option-list" aria-label={`${relation.otherTableTitle} records`}>
          {options.data.map((option) => (
            <li key={option.recordID}>
              <label className="relation-checkbox">
                <input
                  type="checkbox"
                  checked={links.some((link) => link.recordID === option.recordID)}
                  aria-disabled={busy || undefined}
                  onChange={() => toggle(option)}
                />
                <span>{linkedRecordName(option)}</span>
              </label>
            </li>
          ))}
        </ul>
      ) : null}
      {options.data?.length === RELATION_OPTION_LIMIT ? (
        <p className="relation-dialog-note">
          Showing the first {RELATION_OPTION_LIMIT} records. Search to find the others.
        </p>
      ) : null}
      <span className="sr-only" role="status">
        {announcement}
      </span>
      <div className="wireframe-property-details-actions">
        <span className="relation-dialog-note">{countOf(links.length, "record")} linked</span>
        <GemButton type="button" onClick={onClose}>
          Done
        </GemButton>
      </div>
    </WorkspaceDialog>
  );
}
