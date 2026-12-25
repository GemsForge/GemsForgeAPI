import { GemButton } from "@gemsforge/ui-tamagui";
import { useCreateDatabaseBackupMutation } from "@gemsforge/engine/data/workflowQueries";
import type { DatabaseBackup } from "@gemsforge/engine/types";

const count = (value: number, singular: string) => `${value.toLocaleString()} ${singular}${value === 1 ? "" : "s"}`;

function offsiteMessage(backup: DatabaseBackup) {
  if (backup.offsiteStatus === "copied") return "The snapshot was also written to your off-Mac folder.";
  if (backup.offsiteStatus === "not-configured") return "No off-Mac folder is set, so this copy is only on this Mac.";
  return null;
}

/** Runs the same backup as `Scripts/gemlife backup` (#579) and reports what it wrote. */
export function DatabaseBackupPanel() {
  const backup = useCreateDatabaseBackupMutation();
  const result = backup.data;
  const offsite = result ? offsiteMessage(result) : null;

  return (
    <section className="database-panel" aria-labelledby="database-backup-heading">
      <div className="database-panel-heading">
        <h3 id="database-backup-heading">Back up everything</h3>
      </div>
      <p>
        Writes a checked copy of the database and a CSV file for each table into a dated folder in your backup folder.
        The CSV files open in Excel or Google Sheets. Nothing in Gem Life changes.
      </p>
      {/* aria-disabled, not disabled: a disabled button would drop keyboard focus while the backup runs. */}
      <GemButton
        aria-disabled={backup.isPending}
        opacity={backup.isPending ? 0.6 : 1}
        onPress={() => {
          if (!backup.isPending) backup.mutate();
        }}
      >
        {backup.isPending ? "Backing up…" : "Back up now"}
      </GemButton>
      <div role="status">
        {result ? (
          <div className="builder-preview">
            <h4>Backup saved and checked</h4>
            <p>
              Folder: <code className="database-backup-folder">{result.folderName}</code>
            </p>
            <p>
              {count(result.tableCount, "table")} and {count(result.rowCount, "row")} from the {result.environment}{" "}
              database match the live data.
            </p>
            {offsite ? <p>{offsite}</p> : null}
            {result.prunedCount > 0 ? <p>{count(result.prunedCount, "older backup")} removed.</p> : null}
          </div>
        ) : null}
      </div>
      {result?.warnings.map((warning) => (
        <p className="wireframe-system-error" role="alert" key={warning}>
          {warning}
        </p>
      ))}
      {backup.error ? (
        <p className="wireframe-system-error" role="alert">
          {backup.error.message}
        </p>
      ) : null}
    </section>
  );
}
