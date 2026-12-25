import { presentError } from "@gemsforge/engine/components/errorPresentation";
import { useOpenWellnessTableMutation } from "@gemsforge/engine/data/wellnessQueries";
import { usePreviewTableMutation } from "@gemsforge/engine/data/workflowQueries";
import { wellnessDefinition, wellnessTable } from "@gemsforge/engine/features/health/wellnessLog";

const uses: Record<string, string> = {
  Title: "what you measured, such as Water",
  EntryDate: "the day",
  Quantity: "the number",
  Unit: "the unit, such as cups",
  Source: "measured, you logged or your target",
};

/** Creates the log's table only after the owner has seen it and confirmed (#633). */
export function WellnessSetup({ exists }: { exists: boolean }) {
  const preview = usePreviewTableMutation();
  const open = useOpenWellnessTableMutation();
  const error = open.error ?? preview.error;
  const busy = preview.isPending || open.isPending;

  return (
    <section className="gem-room-panel" aria-labelledby="wellness-setup">
      <h2 id="wellness-setup">Set up your wellness log</h2>
      {exists ? (
        <p>Your database already has a {wellnessTable} table. Open it to use it here.</p>
      ) : (
        <p>
          Your entries and targets share one table, {wellnessTable}. It isn&apos;t created until you confirm, and the
          database is backed up first.
        </p>
      )}
      {preview.data && !exists ? (
        <section className="gem-question" aria-labelledby="wellness-preview">
          <h3 id="wellness-preview">This will create {preview.data.definition.tableName}</h3>
          <ul>
            {["Title", ...wellnessDefinition.columns.map(({ name }) => name)].map((name) => (
              <li key={name}>
                <span>
                  <strong>{name}</strong>: {uses[name]}
                </span>
              </li>
            ))}
          </ul>
          {preview.data.warnings.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
        </section>
      ) : null}
      {error ? <p role="alert">{presentError(error).message}</p> : null}
      <div className="gem-actions">
        {exists ? (
          <button type="button" className="gem-room-button" disabled={busy} onClick={() => open.mutate(null)}>
            Open the table
          </button>
        ) : preview.data ? (
          <>
            <button
              type="button"
              className="gem-room-button"
              disabled={busy}
              onClick={() => open.mutate(preview.data.confirmationToken, { onError: () => preview.reset() })}
            >
              {open.isPending ? "Creating…" : "Create the table"}
            </button>
            <button type="button" className="gem-room-button" disabled={busy} onClick={() => preview.reset()}>
              Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            className="gem-room-button"
            disabled={busy}
            onClick={() => {
              open.reset();
              preview.mutate(wellnessDefinition);
            }}
          >
            Preview the table
          </button>
        )}
      </div>
    </section>
  );
}
