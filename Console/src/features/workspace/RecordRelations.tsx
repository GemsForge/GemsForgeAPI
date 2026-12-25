import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Settings2, X } from "lucide-react";
import { GemButton } from "@gemsforge/ui-tamagui";
import type { WorkspaceTable } from "@gemsforge/engine/api";
import { useRecordRelationsQuery, useRemoveRecordLinkMutation } from "@gemsforge/engine/data/relationQueries";
import type { TableRelation } from "@gemsforge/engine/types";
import { CreateRelationDialog, RecordLinkPicker, RelationSettingsDialog } from "./RelationDialogs";
import { linkedRecordName, relationErrorMessage } from "./relationText";

/** The "+ Relation" action on a table's toolbar (#700). */
export function AddRelationAction({ table }: { table: WorkspaceTable }) {
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<TableRelation | null>(null);
  return (
    <>
      <GemButton
        type="button"
        variant="quiet"
        tone="secondary"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        + Relation
      </GemButton>
      {open ? <CreateRelationDialog table={table} onClose={() => setOpen(false)} onOpenSettings={setSettings} /> : null}
      {settings ? (
        <RelationSettingsDialog
          relation={settings}
          onClose={() => setSettings(null)}
          fallbackFocus={() => document.querySelector<HTMLElement>(".relation-dialog")}
        />
      ) : null}
    </>
  );
}

/**
 * A record's flexible relations with the records linked in each (#700). Both sides of a relation
 * read the same links, so a change on one shows on the other. Shows nothing when the table has none.
 */
export function RecordRelations({
  tableID,
  recordID,
  recordName,
}: {
  tableID: string;
  recordID: string;
  recordName: string;
}) {
  const relations = useRecordRelationsQuery(tableID, recordID);
  const removeLink = useRemoveRecordLinkMutation();
  const [linking, setLinking] = useState<TableRelation | null>(null);
  const [settings, setSettings] = useState<TableRelation | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);

  if (relations.isError)
    return (
      <p className="wireframe-system-error" role="alert">
        Relations could not be loaded: {relationErrorMessage(relations.error)}
      </p>
    );
  if (!relations.data) return null;

  return (
    // Focus lands here when the relation that opened a dialog is gone.
    <div ref={containerRef} className="record-relations-container" tabIndex={-1}>
      {relations.data.length ? (
        <section className="record-relations" aria-labelledby="record-relations-heading">
          <h3 id="record-relations-heading">Relations</h3>
          {removeLink.error ? (
            <p className="wireframe-value-save-error" role="alert">
              {relationErrorMessage(removeLink.error)}
            </p>
          ) : null}
          {relations.data.map(({ relation, links }) => (
            <div key={`${relation.relationID}-${relation.side}`} className="record-relation">
              <div className="record-relation-heading">
                <h4>{relation.name}</h4>
                <small>{relation.otherTableTitle}</small>
                <button
                  type="button"
                  className="record-relation-icon-button"
                  aria-label={`Settings for ${relation.name}`}
                  title="Relation settings"
                  aria-haspopup="dialog"
                  onClick={() => setSettings(relation)}
                >
                  <Settings2 size={14} aria-hidden="true" />
                </button>
              </div>
              {links.length ? (
                <ul aria-label={`${relation.name} links`}>
                  {links.map((link) => (
                    <li key={link.linkID}>
                      <Link
                        to={`/schema/${encodeURIComponent(relation.otherTableName)}/record/${encodeURIComponent(link.recordID)}`}
                      >
                        {linkedRecordName(link)}
                      </Link>
                      <button
                        type="button"
                        className="record-relation-icon-button"
                        aria-label={`Unlink ${linkedRecordName(link)} from ${relation.name}`}
                        title="Unlink"
                        disabled={removeLink.isPending}
                        onClick={(event) => {
                          // The row goes away, so focus moves to this relation's own Link records button.
                          const next = event.currentTarget
                            .closest(".record-relation")
                            ?.querySelector<HTMLElement>("[data-link-records]");
                          removeLink.mutate(
                            { relationID: relation.relationID, linkID: link.linkID },
                            {
                              onSuccess: () => {
                                setAnnouncement(`${linkedRecordName(link)} unlinked.`);
                                next?.focus();
                              },
                            },
                          );
                        }}
                      >
                        <X size={14} aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No records linked yet.</p>
              )}
              <button
                type="button"
                className="record-relation-link-button"
                data-link-records=""
                aria-label={`Link records to ${relation.name}`}
                aria-haspopup="dialog"
                onClick={() => setLinking(relation)}
              >
                Link records
              </button>
            </div>
          ))}
        </section>
      ) : null}
      <span className="sr-only" role="status">
        {announcement}
      </span>
      {linking ? (
        <RecordLinkPicker
          relation={linking}
          recordID={recordID}
          recordName={recordName}
          onClose={() => setLinking(null)}
        />
      ) : null}
      {settings ? (
        <RelationSettingsDialog
          relation={settings}
          onClose={() => setSettings(null)}
          fallbackFocus={() => containerRef.current}
        />
      ) : null}
    </div>
  );
}
