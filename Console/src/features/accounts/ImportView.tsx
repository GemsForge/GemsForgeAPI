import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { ChevronLeft } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { GemButton, GemTextField, GSelectField } from "@gemsforge/ui-tamagui";
import { APIError } from "@gemsforge/engine/api";
import { QueryFeedback } from "@gemsforge/engine/components/QueryFeedback";
import {
  useBankImportsQuery,
  useFinanceOverviewQuery,
  useImportBankFileMutation,
  usePreviewBankFileMutation,
  useUndoBankImportMutation,
} from "@gemsforge/engine/data/accountQueries";
import { useBudgetQuery } from "@gemsforge/engine/data/budgetQueries";
import { today } from "@gemsforge/engine/table-kit";
import type { BankFile, BankFileLayout, BankFilePreview, BankImport } from "@gemsforge/engine/types";
import { Card } from "../budget/BudgetCards";
import { messageFor, NeedsUpdate, needsUpdate, StatusLines, useStatus } from "../budget/MonthPage";
import { WireframeSystemPage } from "../workspace/WireframeSystemPages";
import { fullDay, isOwed, readBalance } from "./accountText";
import { LeftAlone, NewEntries, PossibleMatches } from "./ImportReview";
import { decide, layoutFields, missingText, plural, readText, type Choices } from "./importText";

const noChoices: Choices = { matches: new Map(), skipped: new Set(), categories: new Map() };

/**
 * Brings a bank's file into an account (#850): choose the file, decide about its lines, confirm once. Nothing
 * is saved before that, and every import below can be undone. `?account=` starts on that account.
 */
export function ImportView() {
  const [params] = useSearchParams();
  const month = today().slice(0, 7);
  const overview = useFinanceOverviewQuery(month);
  const budget = useBudgetQuery(month);
  const imports = useBankImportsQuery();
  const read = usePreviewBankFileMutation();
  const save = useImportBankFileMutation();
  const undo = useUndoBankImportMutation();
  const { status, run, clear } = useStatus();

  const [accountID, setAccountID] = useState(params.get("account") ?? "");
  const [file, setFile] = useState<Omit<BankFile, "accountID"> | null>(null);
  const [preview, setPreview] = useState<BankFilePreview | null>(null);
  const [problem, setProblem] = useState("");
  const [choices, setChoices] = useState(noChoices);
  const [saveBalance, setSaveBalance] = useState(true);
  const [balance, setBalance] = useState("");
  const [round, setRound] = useState(0);
  // Only the newest read may answer, when the file or the account changes again before it is done.
  const latest = useRef(0);
  const review = useRef<HTMLHeadingElement>(null);

  const accounts = (overview.data?.accounts ?? []).filter(({ closedOn }) => !closedOn);
  const account = accounts.find((option) => String(option.accountID) === accountID);

  /** Reads the file again with what was chosen. The choices start over, because the lines may differ. */
  const show = async (next: Omit<BankFile, "accountID"> | null, id = accountID) => {
    const turn = (latest.current += 1);
    setFile(next);
    setPreview(null);
    setProblem("");
    setChoices(noChoices);
    if (!next || !id) return;
    try {
      const found = await read.mutateAsync({ accountID: Number(id), ...next });
      if (turn !== latest.current) return;
      setPreview(found);
      // A file that came in before has nothing left to save, unless the owner asks for its balance again.
      setSaveBalance(found.lines.length === 0 || found.lines.some((line) => line.status !== "Imported"));
      setBalance(found.balance ? found.balance.amount.toFixed(2) : "");
    } catch (error) {
      if (turn === latest.current) setProblem(messageFor(error));
    }
  };
  const isReady = Boolean(preview && !preview.problem);
  useEffect(() => {
    if (isReady) review.current?.focus();
  }, [isReady]);

  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    clear();
    const chosen = event.target.files?.[0];
    await show(chosen ? { fileName: chosen.name, text: await readText(chosen) } : null);
  };

  const plan = preview ? decide(preview, choices) : null;
  const balanceValue = readBalance(balance);
  const sendsBalance = Boolean(preview?.balance && saveBalance);
  const missing = plan
    ? missingText(plan.undecided, plan.uncategorized) ||
      (sendsBalance && balanceValue === null ? "Enter the balance as an amount, or leave it out." : "") ||
      (plan.adding + plan.matching === 0 && !sendsBalance ? "There is nothing to import in this file." : "")
    : "";

  const confirm = async () => {
    if (!preview || !plan || !file || !account || missing) return;
    const parts = [
      ...(plan.adding ? [`Added ${plural(plan.adding, "entry", "entries")}`] : []),
      ...(plan.matching ? [`matched ${plan.matching} you already had`] : []),
      ...(sendsBalance ? [`saved the balance of ${fullDay(preview.balance!.date)}`] : []),
    ].join(", ");
    const saved = await run(`${parts[0].toUpperCase()}${parts.slice(1)} in ${account.name}.`, async () => {
      try {
        await save.mutateAsync({
          file: { accountID: account.accountID, ...file },
          key: preview.key,
          decisions: plan.decisions,
          ...(sendsBalance ? { balance: balanceValue! } : {}),
        });
      } catch (error) {
        // The entries changed since the preview, so show them as they are now.
        if (error instanceof APIError && error.status === 409) await show(file);
        throw error;
      }
    });
    if (!saved) return;
    await show(null);
    // A new file field, because the browser won't offer the same file twice in the old one.
    setRound(round + 1);
    document.getElementById(pastID)?.focus();
  };

  const error = needsUpdate(imports.error) ? imports.error : overview.error;
  const possible = preview?.lines.filter((line) => line.status === "Possible") ?? [];

  return (
    <WireframeSystemPage
      title="Import a file"
      description="Bring a file from your bank into one of your accounts. You see every entry before anything is saved."
      count={imports.data?.length ?? 0}
      countLabel={{ singular: "import", plural: "imports" }}
    >
      <Link className="budget-back" to={account ? `/accounts?account=${account.accountID}` : "/accounts"}>
        <ChevronLeft size={16} aria-hidden /> {account ? account.name : "Accounts"}
      </Link>
      <StatusLines status={status} />
      {needsUpdate(error) ? <NeedsUpdate error={error} /> : <QueryFeedback query={error ? overview : imports} />}

      {overview.data && imports.data && !error ? (
        accounts.length === 0 ? (
          <section className="wireframe-empty-state">
            <strong>No accounts yet</strong>
            <p>
              A file goes into an account. <Link to="/accounts">Add one</Link> first.
            </p>
          </section>
        ) : (
          <div className="budget">
            <div className="budget-columns">
              <div className="budget-column">
                <Card id="file" title="The file" lead>
                  <div className="import-form">
                    <GSelectField
                      wireframe
                      width="medium"
                      label="Account"
                      required
                      value={accountID}
                      options={accounts.map((option) => ({ value: String(option.accountID), label: option.name }))}
                      onChange={(value) => {
                        clear();
                        setAccountID(value);
                        // Columns chosen for one account can be wrong for the next.
                        void show(file && { fileName: file.fileName, text: file.text }, value);
                      }}
                    />
                    <label className="import-file">
                      <span>CSV, QFX or OFX file</span>
                      <input
                        key={round}
                        type="file"
                        accept=".csv,.qfx,.ofx,text/csv"
                        onChange={(event) => void pick(event)}
                      />
                    </label>
                    {!accountID && file ? <p className="budget-message">Choose the account it belongs to.</p> : null}
                    {read.isPending ? <p className="budget-message">Reading the file…</p> : null}
                    <p className="budget-message import-problem" role="alert">
                      {problem || preview?.problem || ""}
                    </p>
                    {preview && preview.statements.length > 1 ? (
                      <GSelectField
                        wireframe
                        width="medium"
                        label="Account in the file"
                        value={file?.statement === undefined ? "" : String(file.statement)}
                        options={preview.statements.map(({ index, name, lines }) => ({
                          value: String(index),
                          label: `${name} (${plural(lines, "entry", "entries")})`,
                        }))}
                        onChange={(value) => void show({ ...file!, statement: Number(value) })}
                      />
                    ) : null}
                    {preview?.layout ? (
                      <ColumnChoices
                        key={preview.problem ? "asked" : "known"}
                        preview={preview}
                        layout={preview.layout}
                        onChange={(layout) => void show({ ...file!, layout })}
                      />
                    ) : null}
                    {!file ? (
                      <p className="budget-note">
                        Download it from your bank’s website. Gem Life reads it here and keeps the entries you confirm,
                        not the file.
                      </p>
                    ) : null}
                  </div>
                </Card>
                <PastImports
                  imports={imports.data}
                  pending={undo.isPending}
                  onUndo={(past) =>
                    run(`Undid ${past.fileName}. ${plural(past.added, "entry", "entries")} removed.`, async () => {
                      await undo.mutateAsync(past.importID);
                      document.getElementById(pastID)?.focus();
                      // What counts as already imported is different now.
                      if (file) await show(file);
                    })
                  }
                />
              </div>
              <div className="budget-column">
                {preview && plan && isReady && account ? (
                  <>
                    <div className="import-summary">
                      <h2 ref={review} tabIndex={-1}>
                        {plural(preview.lines.length, "entry", "entries")} in {file?.fileName}
                      </h2>
                      <LeftAlone preview={preview} />
                    </div>
                    {possible.length > 0 ? (
                      <PossibleMatches
                        lines={possible}
                        choices={choices}
                        onChoose={(lines, choice) =>
                          setChoices({
                            ...choices,
                            matches: new Map([...choices.matches, ...lines.map(({ line }) => [line, choice] as const)]),
                            skipped: new Set(
                              [...choices.skipped].filter((skip) => !lines.some(({ line }) => line === skip)),
                            ),
                          })
                        }
                      />
                    ) : null}
                    <NewEntries
                      groups={plan.groups}
                      skipped={choices.skipped}
                      categories={budget.data?.categories ?? []}
                      services={budget.data?.services ?? []}
                      uncategorized={plan.uncategorized}
                      onCategory={(groups, categoryID) =>
                        setChoices({
                          ...choices,
                          categories: new Map([
                            ...choices.categories,
                            ...groups.map(({ key }) => [key, categoryID] as const),
                          ]),
                        })
                      }
                      onSkip={(lines, skip) => {
                        const skipped = new Set(choices.skipped);
                        for (const { line } of lines) {
                          if (skip) skipped.add(line);
                          else skipped.delete(line);
                        }
                        setChoices({ ...choices, skipped });
                      }}
                    />
                    <section className="budget-card import-confirm" aria-label="Confirm the import">
                      {preview.balance ? (
                        <div className="import-balance">
                          <label className="import-include">
                            <input
                              type="checkbox"
                              checked={saveBalance}
                              onChange={(event) => setSaveBalance(event.target.checked)}
                            />
                            <span>
                              Save the balance of {fullDay(preview.balance.date)}
                              <span className="budget-note import-sub">
                                {isOwed(account.kind) ? "What you owe. A credit is below zero." : "From the file."}
                              </span>
                            </span>
                          </label>
                          <GemTextField
                            label={isOwed(account.kind) ? "Amount you owe" : "Balance"}
                            inputMode="decimal"
                            width="short"
                            value={balance}
                            disabled={!saveBalance}
                            onChange={(event: ChangeEvent<HTMLInputElement>) => setBalance(event.target.value)}
                          />
                        </div>
                      ) : null}
                      <div className="budget-line">
                        <p className="budget-message" id="import-missing" aria-live="polite">
                          {missing ||
                            `Ready: ${plan.adding} to add, ${plan.matching} matched, ${choices.skipped.size} left out.`}
                        </p>
                        <GemButton
                          aria-describedby="import-missing"
                          disabled={save.isPending || Boolean(missing)}
                          onClick={() => void confirm()}
                        >
                          {save.isPending
                            ? "Importing…"
                            : plan.adding
                              ? `Import ${plural(plan.adding, "entry", "entries")}`
                              : "Import"}
                        </GemButton>
                      </div>
                    </section>
                  </>
                ) : (
                  <section className="wireframe-empty-state">
                    <strong>Your entries show here</strong>
                    <p>Choose an account and a file to see what is new, what you already have and what might match.</p>
                  </section>
                )}
              </div>
            </div>
          </div>
        )
      ) : null}
    </WireframeSystemPage>
  );
}

/** Which column holds what. Open when the page couldn't tell, and there to check when it could. */
function ColumnChoices({
  preview,
  layout,
  onChange,
}: {
  preview: BankFilePreview;
  layout: BankFileLayout;
  onChange: (layout: BankFileLayout) => void;
}) {
  const [draft, setDraft] = useState(layout);
  const isChanged = JSON.stringify(draft) !== JSON.stringify(layout);
  return (
    <details className="budget-details" open={Boolean(preview.problem)}>
      <summary>Columns in this file</summary>
      <div className="import-form">
        {layoutFields.map(({ key, label }) => (
          <GSelectField
            key={key}
            wireframe
            width="medium"
            density="compact"
            label={label}
            value={draft[key] == null ? "none" : String(draft[key])}
            options={[
              { value: "none", label: "Not in the file" },
              ...preview.columns.map(({ index, name, sample }) => ({
                value: String(index),
                label: sample ? `${name} (${sample})` : name,
              })),
            ]}
            onChange={(value) => setDraft({ ...draft, [key]: value === "none" ? null : Number(value) })}
          />
        ))}
        <label className="import-include">
          <input
            type="checkbox"
            checked={draft.flipsSigns}
            onChange={(event) => setDraft({ ...draft, flipsSigns: event.target.checked })}
          />
          <span>Purchases are written above zero</span>
        </label>
        <GemButton tone="secondary" disabled={!isChanged} onClick={() => onChange(draft)}>
          Use these columns
        </GemButton>
      </div>
    </details>
  );
}

const pastID = "budget-past";
/** The Undo button goes away when its question opens, so focus moves into the question. */
const focusOnMount = (element: HTMLElement | null) => element?.focus();

/** Every import, newest first. Undo asks once more, because it removes entries. */
function PastImports({
  imports,
  pending,
  onUndo,
}: {
  imports: readonly BankImport[];
  pending: boolean;
  onUndo: (past: BankImport) => Promise<boolean>;
}) {
  const [asking, setAsking] = useState<number | null>(null);
  return (
    <section className="budget-card" aria-labelledby={pastID}>
      <div className="budget-card-head">
        <h2 id={pastID} tabIndex={-1}>
          Past imports
        </h2>
      </div>
      {imports.length === 0 ? <p className="budget-message">Nothing imported yet.</p> : null}
      <ul className="import-list import-past">
        {imports.map((past) => (
          <li key={past.importID}>
            <strong>{past.account}</strong>
            <span className="budget-note import-sub">
              {fullDay(past.importedOn)} · {past.fileName}
            </span>
            <span className="budget-note import-sub">
              {past.added} added, {past.matched} matched
              {past.added + past.matched > 0 ? `, ${fullDay(past.from)} to ${fullDay(past.to)}` : ""}
            </span>
            {asking === past.importID ? (
              <span ref={focusOnMount} role="group" tabIndex={-1} aria-label={`Undo ${past.fileName}`}>
                <p className="budget-message">
                  Remove {plural(past.added, "entry", "entries")} this file added, with any changes you made to them?
                  {past.balanceDate ? " Its balance goes back to what it was." : ""}
                </p>
                <span className="import-actions">
                  <GemButton
                    tone="secondary"
                    disabled={pending}
                    onClick={() => void onUndo(past).then(() => setAsking(null))}
                  >
                    {pending ? "Undoing…" : "Yes, undo it"}
                  </GemButton>
                  <GemButton
                    variant="quiet"
                    tone="secondary"
                    disabled={pending}
                    onClick={() => {
                      setAsking(null);
                      document.getElementById(pastID)?.focus();
                    }}
                  >
                    <span className="budget-icon">Keep it</span>
                  </GemButton>
                </span>
              </span>
            ) : (
              <button
                type="button"
                className="budget-download"
                aria-label={`Undo ${past.fileName}`}
                onClick={() => setAsking(past.importID)}
              >
                Undo
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
