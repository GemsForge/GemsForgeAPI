import { useId, useState, type ChangeEvent, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { GemButton, GemTextArea, GemTextField, GSelectField } from "@gemsforge/ui-tamagui";
import { APIError } from "@gemsforge/engine/api";
import { presentError } from "@gemsforge/engine/components/errorPresentation";
import { useLifeAreasQuery } from "@gemsforge/engine/data/lifeAreaQueries";
import { useCommitNewTableCSVMutation, usePreviewNewTableCSVMutation } from "@gemsforge/engine/data/workflowQueries";
import type { NewTableCSVColumn, NewTableCSVColumnChoice, NewTableCSVPreview } from "@gemsforge/engine/types";

/** GSelectField can't hold an empty value, so "no area chosen" uses this. */
const importedArea = "none";
const maximumBytes = 1_000_000;
const shownRowErrors = 10;

/** Number formats are offered as types of their own: `Number:Currency`. */
const typeOptions = [
  { value: "Title", label: "Title" },
  { value: "Text", label: "Text" },
  { value: "Number", label: "Number" },
  { value: "Number:Currency", label: "Currency" },
  { value: "Number:Percent", label: "Percent" },
  { value: "Checkbox", label: "Checkbox" },
  { value: "Date", label: "Date" },
  { value: "Select", label: "Select" },
  { value: "Status", label: "Status" },
  { value: "URL", label: "URL" },
  { value: "Email", label: "Email" },
  { value: "Phone", label: "Phone" },
];

function typeValue(column: Pick<NewTableCSVColumn, "type" | "numberFormat">) {
  return column.numberFormat ? `${column.type}:${column.numberFormat}` : column.type;
}

function choiceForType(value: string): Pick<NewTableCSVColumnChoice, "type" | "numberFormat"> {
  const [type, numberFormat] = value.split(":");
  return { type, numberFormat } as Pick<NewTableCSVColumnChoice, "type" | "numberFormat">;
}

/** Checkboxes are stored as 1 and 0. */
function sampleText(column: NewTableCSVColumn, sample: string) {
  return column.type === "Checkbox" ? (sample === "1" ? "Yes" : "No") : sample;
}

function messageFor(error: unknown) {
  // The API's own reason says what to fix in the file.
  return error instanceof APIError && error.status >= 400 && error.status < 500 && error.status !== 404
    ? error.message
    : presentError(error).message;
}

/** Starts a table from a CSV file (#707): review the proposed columns, then make the table with its rows. */
export function NewTableFromCSVView() {
  const headingID = useId();
  const rowsID = useId();
  const areas = useLifeAreasQuery();
  const preview = usePreviewNewTableCSVMutation();
  const commit = useCommitNewTableCSVMutation();
  const [csv, setCSV] = useState("");
  const [fileName, setFileName] = useState<string>();
  const [title, setTitle] = useState("");
  const [areaID, setAreaID] = useState(importedArea);
  const [choices, setChoices] = useState<Record<string, NewTableCSVColumnChoice>>({});
  const [isStale, setIsStale] = useState(false);
  const [error, setError] = useState<string>();
  const busy = preview.isPending || commit.isPending;
  // Kept while the next check runs or is refused, so the choices stay there to correct.
  const [proposal, setProposal] = useState<NewTableCSVPreview>();

  const startWith = (text: string, name?: string) => {
    setCSV(text);
    setFileName(name);
    setTitle("");
    setChoices({});
    setIsStale(false);
    setError(undefined);
    setProposal(undefined);
    preview.reset();
    commit.reset();
  };
  const readFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > maximumBytes) {
      setError("Choose a CSV file no larger than 1 MB.");
      return;
    }
    startWith(await file.text(), file.name);
  };
  const change = (header: string, patch: Partial<NewTableCSVColumnChoice>) => {
    setChoices((current) => ({ ...current, [header]: { ...current[header], header, ...patch } }));
    setIsStale(true);
  };
  /** A table has one title, so choosing it gives the column that was the title another type. */
  const changeType = (header: string, value: string) => {
    if (value === "Title") {
      setChoices((current) =>
        Object.fromEntries(
          Object.entries(current).map(([key, choice]) => [
            key,
            choice.type === "Title" ? { ...choice, type: undefined, numberFormat: undefined } : choice,
          ]),
        ),
      );
    }
    change(header, choiceForType(value));
  };
  const review = async (event: FormEvent) => {
    event.preventDefault();
    if (!csv.trim()) {
      setError("Choose a CSV file or paste its rows first.");
      return;
    }
    setError(undefined);
    try {
      const result = await preview.mutateAsync({
        csv,
        fileName,
        title: title.trim() || undefined,
        areaID: areaID === importedArea ? undefined : areaID,
        columns: Object.values(choices),
      });
      setProposal(result);
      setTitle(result.title);
      setIsStale(false);
    } catch (cause) {
      setError(messageFor(cause));
    }
  };
  const create = async () => {
    if (!proposal?.confirmationToken) return;
    setError(undefined);
    try {
      await commit.mutateAsync(proposal.confirmationToken);
    } catch (cause) {
      // The preview can only be used once, so it has to be checked again.
      setIsStale(true);
      setError(messageFor(cause));
    }
  };

  if (commit.data) {
    const { importedCount, table, title: createdTitle } = commit.data;
    return (
      <section className="csv-table" aria-labelledby={headingID}>
        <h3 id={headingID}>Start a table from a CSV file</h3>
        <p role="status">
          Made {createdTitle} with {importedCount} {importedCount === 1 ? "row" : "rows"}.
        </p>
        <div className="csv-table-actions">
          <Link className="wireframe-system-action" to={`/schema/${encodeURIComponent(table)}`}>
            Open {createdTitle}
          </Link>
          <GemButton tone="wireframe" onClick={() => startWith("")}>
            Start another table
          </GemButton>
        </div>
      </section>
    );
  }

  return (
    <section className="csv-table" aria-labelledby={headingID}>
      <h3 id={headingID}>Start a table from a CSV file</h3>
      <p className="csv-table-hint">
        Gem Life proposes a name and a type for each column. Nothing is saved until you create the table.
      </p>
      <form noValidate aria-busy={busy} onSubmit={(event) => void review(event)}>
        <div className="csv-table-inputs">
          <label>
            <span>CSV file (up to 500 rows)</span>
            <input type="file" accept=".csv,text/csv" disabled={busy} onChange={(event) => void readFile(event)} />
          </label>
          <label htmlFor={rowsID}>
            <span>Or paste rows, with the column names first</span>
            <GemTextArea
              id={rowsID}
              rows={5}
              value={csv}
              disabled={busy}
              onChange={(event) => startWith(event.target.value)}
            />
          </label>
        </div>
        {proposal ? (
          <>
            <div className="csv-table-settings">
              <GemTextField
                label="Table name"
                width="medium"
                value={title}
                disabled={busy}
                onChange={(event: ChangeEvent<HTMLInputElement>) => {
                  setTitle(event.target.value);
                  setIsStale(true);
                }}
              />
              <GSelectField
                wireframe
                width="medium"
                label="Life area"
                value={areaID}
                disabled={busy}
                options={[
                  { value: importedArea, label: "Imported" },
                  ...(areas.data ?? [])
                    .filter((area) => area.name !== "Imported")
                    .map((area) => ({ value: area.areaID, label: area.name })),
                ]}
                onChange={(value) => {
                  setAreaID(value);
                  setIsStale(true);
                }}
              />
            </div>
            <h4>Columns</h4>
            <ul className="csv-table-columns">
              {proposal.columns.map((column) => {
                const choice = choices[column.header];
                const isIncluded = choice?.isIncluded ?? column.isIncluded;
                return (
                  <li key={column.header}>
                    <label className="csv-table-include">
                      <input
                        type="checkbox"
                        checked={isIncluded}
                        disabled={busy}
                        onChange={(event) => change(column.header, { isIncluded: event.target.checked })}
                      />
                      <span>Include {column.header}</span>
                    </label>
                    {isIncluded ? (
                      <>
                        <GemTextField
                          label={`Name for ${column.header}`}
                          showLabel={false}
                          width="medium"
                          value={choice?.name ?? column.name}
                          disabled={busy}
                          onChange={(event: ChangeEvent<HTMLInputElement>) =>
                            change(column.header, { name: event.target.value })
                          }
                        />
                        <GSelectField
                          wireframe
                          label={`Type for ${column.header}`}
                          showLabel={false}
                          width="medium"
                          value={choice?.type ? typeValue({ ...choice, type: choice.type }) : typeValue(column)}
                          disabled={busy}
                          options={typeOptions}
                          onChange={(value) => changeType(column.header, value)}
                        />
                        <p className="csv-table-hint">
                          {column.samples.length > 0
                            ? `For example: ${column.samples.map((sample) => sampleText(column, sample)).join(" · ")}`
                            : "No values"}
                        </p>
                      </>
                    ) : (
                      <p className="csv-table-hint">Not imported</p>
                    )}
                  </li>
                );
              })}
            </ul>
            {proposal.warnings.length > 0 ? (
              <ul className="csv-table-notes" aria-label="Things to check">
                {proposal.warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            ) : null}
            {proposal.rowErrors.length > 0 && !isStale ? (
              <div className="csv-table-notes" role="alert">
                <strong>
                  {proposal.rowErrors.length} {proposal.rowErrors.length === 1 ? "row needs" : "rows need"} fixing
                </strong>
                <ul>
                  {proposal.rowErrors.slice(0, shownRowErrors).map((row) => (
                    <li key={row.rowNumber}>
                      Row {row.rowNumber}: {row.errors.join(" ")}
                    </li>
                  ))}
                  {proposal.rowErrors.length > shownRowErrors ? (
                    <li>And {proposal.rowErrors.length - shownRowErrors} more</li>
                  ) : null}
                </ul>
              </div>
            ) : null}
          </>
        ) : null}
        <p className="wireframe-system-error csv-table-error" role="alert">
          {error}
        </p>
        <div className="csv-table-actions">
          {proposal?.readyToImport && !isStale ? (
            <GemButton disabled={busy} onClick={() => void create()}>
              {commit.isPending
                ? "Creating…"
                : `Create ${proposal.title} with ${proposal.rowCount} ${proposal.rowCount === 1 ? "row" : "rows"}`}
            </GemButton>
          ) : (
            <GemButton type="submit" disabled={busy}>
              {preview.isPending ? "Checking…" : proposal ? "Check the changes" : "Review columns"}
            </GemButton>
          )}
          <p className="csv-table-hint" role="status">
            {proposal && isStale ? "Check your changes before you create the table." : ""}
          </p>
        </div>
      </form>
    </section>
  );
}
