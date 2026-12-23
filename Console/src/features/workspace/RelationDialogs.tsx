import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { GSearchField, GSelectField, GemButton, GemTextField } from "@gemsforge/ui-tamagui";
import { Theme } from "tamagui";
import type { WorkspaceTable } from "../../api";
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
} from "../../data/relationQueries";
import { useTablesQuery } from "../../data/tableRegistryQueries";
import type { RelationCreate, RelationOption, RelationPreview, TableRelation } from "../../types";
import { countOf, linkedRecordName, relationErrorMessage } from "./relationText";
import { keepDialogTabFocus } from "./WireframePropertyEditor";

/**
 * The frame every relation dialog shares: focus moves in when it opens and back to what opened it
 * when it closes, Tab stays inside, and Escape closes it. Keys stop here because a dialog opened
 * from the compact record inspector would otherwise close the inspector too. `fallbackFocus` says
 * where focus goes when the opener is gone, such as after a relation is removed.
 */
function RelationDialog({
  title,
  description,
  onClose,
  fallbackFocus,
  children,
}: {
  title: string;
  description: ReactNode;
  onClose: () => void;
  fallbackFocus?: () => HTMLElement | null;
  children: ReactNode;
}) {
  const titleID = useId();
  const dialogRef = useRef<HTMLElement>(null);
  const [opener] = useState(() => (document.activeElement instanceof HTMLElement ? document.activeElement : null));
  const [fallback] = useState(() => fallbackFocus);
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.focus();
    return () => {
      requestAnimationFrame(() => {
        // Still on the page means the effect only ran again, as it does in development.
        if (dialog?.isConnected) return;
        // Safari doesn't focus a clicked button, so the opener there is the page itself.
        (opener?.isConnected && opener !== document.body ? opener : fallback?.())?.focus();
      });
    };
  }, [opener, fallback]);
  return createPortal(
    <Theme name="light">
      <div
        className="wireframe-property-details-backdrop"
        role="presentation"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <section
          ref={dialogRef}
          className="wireframe-property-details relation-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleID}
          tabIndex={-1}
          onKeyDown={(event) => {
            // An open menu closes itself on Escape from a document listener, so that key goes through untouched.
            if (event.key === "Escape" && event.currentTarget.querySelector('[aria-expanded="true"]')) return;
            event.stopPropagation();
            if (event.key === "Escape" && !event.defaultPrevented) {
              event.preventDefault();
              onClose();
              return;
            }
            if (event.currentTarget.contains(event.target as Node)) keepDialogTabFocus(event, event.currentTarget);
          }}
        >
          <GemButton
            type="button"
            variant="quiet"
            tone="secondary"
            alignSelf="flex-end"
            aria-label={`Close ${title}`}
            onClick={onClose}
          >
            ×
          </GemButton>
          <div className="wireframe-property-details-heading">
            <div>
              <h2 id={titleID} className="wireframe-property-dialog-title">
                {title}
              </h2>
              <p>{description}</p>
            </div>
          </div>
          {children}
        </section>
      </div>
    </Theme>,
    document.body,
  );
}

/** A native checkbox with its label, because the shared checkbox field draws no tick and no visible box on this theme. */
function RelationCheckbox({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="relation-checkbox">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.currentTarget.checked)} />
      <span>{label}</span>
    </label>
  );
}

function DialogError({ error }: { error: unknown }) {
  return error ? (
    <p className="wireframe-value-save-error" role="alert">
      {relationErrorMessage(error)}
    </p>
  ) : null;
}

/** Moves focus to a step's heading text when the step replaces the one that had focus. */
function useStepFocus<Element extends HTMLElement>(step: string) {
  const ref = useRef<Element>(null);
  const previous = useRef(step);
  useEffect(() => {
    if (previous.current === step) return;
    previous.current = step;
    ref.current?.focus();
  }, [step]);
  return ref;
}

/** "+ Relation" on a table (#700): choose a table and a name, check the preview, then save. No column changes. */
export function CreateRelationDialog({
  table,
  onClose,
  onOpenSettings,
}: {
  table: WorkspaceTable;
  onClose: () => void;
  onOpenSettings: (relation: TableRelation) => void;
}) {
  const tables = useTablesQuery();
  const relations = useTableRelationsQuery(table.tableID);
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
    sourceTableID: table.tableID,
    targetTableID,
    name: name.trim(),
    showsOnTarget,
    ...(showsOnTarget && targetSideName.trim() ? { targetSideName: targetSideName.trim() } : {}),
  };
  const canPreview = Boolean(targetTableID && name.trim()) && !previewRelation.isPending;

  const checkRelation = (event: FormEvent) => {
    event.preventDefault();
    if (canPreview) previewRelation.mutate(input, { onSuccess: setPreview });
  };

  return (
    <RelationDialog
      title="Add a relation"
      description={`Link records in ${table.title} to records in another table.`}
      onClose={onClose}
    >
      <div ref={stepRef} tabIndex={-1} className="relation-dialog-step">
        {created ? (
          <>
            <p role="status">
              {created.name} was added. Open a record in {table.title} and choose Link records.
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
              <GSelectField
                id="relation-target-table"
                label="Table to link to"
                value={targetTableID}
                options={(tables.data ?? []).map((candidate) => ({
                  value: candidate.tableID,
                  label: candidate.tableID === table.tableID ? `${candidate.title} (this table)` : candidate.title,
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
              <RelationCheckbox
                label={`Show on ${target && target.tableID !== table.tableID ? target.title : "the other table"} too`}
                checked={showsOnTarget}
                onChange={setShowsOnTarget}
              />
              {showsOnTarget ? (
                <GemTextField
                  id="relation-target-name"
                  label="Name on that table"
                  value={targetSideName}
                  placeholder={table.title}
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
            {relations.data?.length ? (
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
    </RelationDialog>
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
    <RelationDialog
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
                <RelationCheckbox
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
    </RelationDialog>
  );
}

/** Links a record to several records, or unlinks them. Each tick saves at once. */
export function RecordLinkPicker({
  relation,
  recordID,
  recordName,
  onClose,
}: {
  relation: TableRelation;
  recordID: string;
  recordName: string;
  onClose: () => void;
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
    <RelationDialog
      title={`Link ${relation.name}`}
      description={`Choose records from ${relation.otherTableTitle} for ${recordName}. Each change saves at once.`}
      onClose={onClose}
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
    </RelationDialog>
  );
}
