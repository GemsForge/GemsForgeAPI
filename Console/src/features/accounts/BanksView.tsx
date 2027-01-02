import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ExternalLink } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { GemButton, GSelectField } from "@gemsforge/ui-tamagui";
import { api, APIError } from "@gemsforge/engine/api";
import { QueryFeedback } from "@gemsforge/engine/components/QueryFeedback";
import {
  useBankLinksQuery,
  useFinanceOverviewQuery,
  useFinishBankLinkMutation,
  useMatchBankAccountMutation,
  useSaveWaitingMutation,
  useUnlinkBankMutation,
  useUpdateBankMutation,
  useWaitingBankLinesQuery,
} from "@gemsforge/engine/data/accountQueries";
import { useBudgetQuery } from "@gemsforge/engine/data/budgetQueries";
import { today } from "@gemsforge/engine/table-kit";
import type { BankLink, BankLinks, FinancialAccount } from "@gemsforge/engine/types";
import { Card } from "../budget/BudgetCards";
import { NeedsUpdate, needsUpdate, StatusLines, useStatus, type Run } from "../budget/MonthPage";
import { WireframeSystemPage } from "../workspace/WireframeSystemPages";
import { fullDay } from "./accountText";
import { approvalText, loginText, updatedText } from "./bankText";
import { LineReview } from "./ImportReview";
import { decide, focusOnMount, missingText, noChoices, plural } from "./importText";

/** How often the page asks whether the owner is done at Plaid. */
const askEvery = 4_000;

/**
 * Banks linked through Plaid (#851): link one, choose the account each of its accounts fills, and decide about
 * entries that wait. `?review=` opens the entries waiting for one account.
 */
export function BanksView() {
  const [params] = useSearchParams();
  const links = useBankLinksQuery();
  const overview = useFinanceOverviewQuery(today().slice(0, 7));
  const { status, run, clear } = useStatus();
  const [page, setPage] = useState<{ url: string; institution?: string } | null>(null);
  const [isOpening, setOpening] = useState(false);

  const accounts = (overview.data?.accounts ?? []).filter(({ closedOn }) => !closedOn);
  const reviewed = accounts.find(({ accountID }) => String(accountID) === params.get("review"));
  const error = links.error ?? overview.error;

  const open = async (bank?: BankLink) => {
    clear();
    setOpening(true);
    await run("Plaid’s page is ready.", async () =>
      setPage({ url: (await api.openBankLinkPage(bank?.bankLinkID)).url, institution: bank?.institution }),
    );
    setOpening(false);
  };

  return (
    <WireframeSystemPage
      title="Linked banks"
      description="Link a bank once, and its balances and entries come in every day."
      count={links.data?.banks.length ?? 0}
      countLabel={{ singular: "bank", plural: "banks" }}
    >
      <Link id={backID} className="budget-back" to={reviewed ? "/accounts/banks" : "/accounts"} onClick={clear}>
        <ChevronLeft size={16} aria-hidden /> {reviewed ? "Linked banks" : "Accounts"}
      </Link>
      <StatusLines status={status} />
      {needsUpdate(error) ? <NeedsUpdate error={error} /> : <QueryFeedback query={links.error ? links : overview} />}

      {links.data && overview.data && !error ? (
        <div className="budget">
          {reviewed ? (
            <WaitingReview key={reviewed.accountID} account={reviewed} run={run} />
          ) : (
            <div className="budget-columns">
              <div className="budget-column">
                <LinkCard links={links.data} page={page} isOpening={isOpening} onOpen={() => void open()} />
                {page || links.data.hasOpenPage ? (
                  <PageCard
                    page={page}
                    run={run}
                    onDone={() => {
                      setPage(null);
                      document.getElementById(backID)?.focus();
                    }}
                  />
                ) : null}
              </div>
              <div className="budget-column">
                {links.data.banks.length === 0 ? (
                  <section className="wireframe-empty-state">
                    <strong>No banks linked yet</strong>
                    <p>
                      Everything works without one: type balances by hand, or{" "}
                      <Link to="/accounts/import">import a file</Link>.
                    </p>
                  </section>
                ) : null}
                {links.data.banks.map((bank) => (
                  <BankCard
                    key={bank.bankLinkID}
                    bank={bank}
                    accounts={accounts}
                    taken={links.data.banks.flatMap(({ accounts }) => accounts.map(({ accountID }) => accountID))}
                    isHere={bank.environment === links.data.environment}
                    isOpening={isOpening}
                    run={run}
                    onApprove={() => void open(bank)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      ) : null}
    </WireframeSystemPage>
  );
}

function LinkCard({
  links,
  page,
  isOpening,
  onOpen,
}: {
  links: BankLinks;
  page: object | null;
  isOpening: boolean;
  onOpen: () => void;
}) {
  return (
    <Card id="link" title="Link a bank" lead>
      {links.missing ? (
        <>
          <p className="budget-message">{links.missing}</p>
          <p className="budget-note">The steps are in the Linked banks guide, docs/Linked-Banks.md.</p>
        </>
      ) : (
        <div className="import-form">
          <p className="budget-message">{loginText(links)}</p>
          <p className="budget-note" id="link-note">
            You sign in on Plaid’s own page, which opens in your browser. Gem Life never sees your bank password.
          </p>
          {page ? null : (
            <GemButton aria-describedby="link-note" disabled={isOpening} onClick={onOpen}>
              {isOpening ? "Asking Plaid…" : "Link a bank"}
            </GemButton>
          )}
        </div>
      )}
    </Card>
  );
}

/** The way to Plaid's page. While it is open the page keeps asking how it went; after a reload, the owner asks. */
function PageCard({
  page,
  run,
  onDone,
}: {
  page: { url: string; institution?: string } | null;
  run: Run;
  onDone: () => void;
}) {
  const finish = useFinishBankLinkMutation();
  const [hasGone, setGone] = useState(false);
  const isAsking = useRef(false);

  const ask = async (isAutomatic: boolean) => {
    if (isAsking.current) return;
    isAsking.current = true;
    try {
      const { state } = await finish.mutateAsync(undefined);
      if (state === "Waiting") {
        if (!isAutomatic) await run("Plaid is still waiting for you to finish there.", async () => {});
        return;
      }
      await run(
        state === "Linked"
          ? page?.institution
            ? `${page.institution} is approved again.`
            : "Your bank is linked. Choose which account each one fills."
          : "No bank was linked.",
        async () => {},
      );
      onDone();
    } catch (error) {
      // A dropped connection, here or at Plaid (424), isn't the end of it: the next try asks again.
      if (!isAutomatic || (error instanceof APIError && error.status < 500 && error.status !== 424)) {
        setGone(false);
        await run("", () => Promise.reject(error));
      }
    } finally {
      isAsking.current = false;
    }
  };
  const latest = useRef(ask);
  useEffect(() => {
    latest.current = ask;
  });
  useEffect(() => {
    if (!hasGone) return;
    const timer = window.setInterval(() => void latest.current(true), askEvery);
    return () => window.clearInterval(timer);
  }, [hasGone]);

  return (
    <section className="budget-card" aria-labelledby="bank-page">
      <div className="budget-card-head">
        <h2 id="bank-page" ref={page ? focusOnMount : undefined} tabIndex={-1}>
          {page ? "Finish at Plaid" : "You opened Plaid’s page earlier"}
        </h2>
      </div>
      <div className="import-form">
        {page ? (
          <>
            <a
              className="wireframe-system-action bank-go"
              href={page.url}
              target="_blank"
              rel="noreferrer"
              onClick={() => setGone(true)}
            >
              Open Plaid’s page <ExternalLink size={16} aria-hidden />
            </a>
            <p className="budget-note">
              It works for 30 minutes. {hasGone ? "This page notices when you are done." : "Come back here after."}
            </p>
          </>
        ) : (
          <p className="budget-message">If you finished there, collect the result here.</p>
        )}
        <GemButton
          variant="quiet"
          tone="secondary"
          disabled={finish.isPending && !hasGone}
          onClick={() => void ask(false)}
        >
          <span className="budget-icon">I’m done at Plaid</span>
        </GemButton>
      </div>
    </section>
  );
}

function BankCard({
  bank,
  accounts,
  taken,
  isHere,
  isOpening,
  run,
  onApprove,
}: {
  bank: BankLink;
  accounts: readonly FinancialAccount[];
  taken: readonly (number | null | undefined)[];
  /** False for a link that came with a copy of another Gem Life's database. */
  isHere: boolean;
  isOpening: boolean;
  run: Run;
  onApprove: () => void;
}) {
  const match = useMatchBankAccountMutation();
  const update = useUpdateBankMutation();
  const unlink = useUnlinkBankMutation();
  const [isAsking, setAsking] = useState(false);
  const id = `bank-${bank.bankLinkID}`;
  const isBusy = update.isPending || unlink.isPending;
  const approval = approvalText(bank, today());

  return (
    <section className="budget-card" aria-labelledby={id}>
      <div className="budget-card-head">
        <h2 id={id} tabIndex={-1}>
          {bank.institution}
        </h2>
        <span className="budget-note">{updatedText(bank.updatedAt)}</span>
      </div>
      {!isHere ? (
        <p className="budget-message">
          This bank was linked from another Gem Life on this Mac. Open that one to update or unlink it.
        </p>
      ) : null}
      {bank.problem && isHere ? (
        <p className="budget-message bank-problem">
          <strong>Needs attention.</strong> {bank.problem} What you have stays as it was.
        </p>
      ) : approval && isHere ? (
        <p className="budget-message bank-problem">{approval}</p>
      ) : null}
      <ul className="import-list">
        {bank.accounts.map((account) => (
          <li key={account.bankLinkAccountID}>
            <div className="import-group-head">
              <span className="import-name">
                {account.name}
                <span className="budget-note import-sub">
                  {account.accountID == null
                    ? `${plural(account.waiting, "entry", "entries")} once it fills an account`
                    : account.waiting === 0
                      ? "Nothing waits for you"
                      : `${plural(account.waiting, "entry waits", "entries wait")} for you`}
                  {account.pending ? ` · ${account.pending} pending at the bank` : ""}
                </span>
              </span>
              <span>
                {account.accountID != null && account.waiting > 0 ? (
                  <Link
                    className="budget-download"
                    to={`?review=${account.accountID}`}
                    aria-label={`Review ${account.name}`}
                  >
                    Review
                  </Link>
                ) : null}
              </span>
              <GSelectField
                wireframe
                width="medium"
                density="compact"
                showLabel={false}
                label={`Account that ${account.name} fills`}
                containerClassName="import-category"
                disabled={!isHere || match.isPending}
                value={account.accountID == null ? "none" : String(account.accountID)}
                options={[
                  { value: "none", label: "Fills no account" },
                  { value: "new", label: "Add as a new account" },
                  ...accounts
                    .filter(({ accountID }) => accountID === account.accountID || !taken.includes(accountID))
                    .map(({ accountID, name }) => ({ value: String(accountID), label: name })),
                ]}
                onChange={(value) => {
                  const chosen = accounts.find(({ accountID }) => String(accountID) === value);
                  void run(
                    value === "none"
                      ? `${account.name} fills no account now. Its entries stay.`
                      : `${account.name} fills ${chosen?.name ?? "a new account"}.`,
                    () =>
                      match.mutateAsync({
                        id: account.bankLinkAccountID,
                        ...(value === "new" ? { isNew: true } : chosen ? { accountID: chosen.accountID } : {}),
                      }),
                  );
                }}
              />
            </div>
          </li>
        ))}
      </ul>
      {!isHere ? null : isAsking ? (
        <div ref={focusOnMount} role="group" tabIndex={-1} aria-label={`Unlink ${bank.institution}`}>
          <p className="budget-message">
            Unlink {bank.institution}? Your accounts, balances and entries stay. Entries that still wait are forgotten.
            {bank.environment === "Production"
              ? " Linking it again uses up one more login, because this one is never given back."
              : ""}
          </p>
          <span className="import-actions bank-actions">
            <GemButton
              tone="secondary"
              disabled={isBusy}
              onClick={() =>
                void run(`Unlinked ${bank.institution}. Your entries are still here.`, async () => {
                  await unlink.mutateAsync(bank.bankLinkID);
                  document.getElementById(backID)?.focus();
                })
              }
            >
              {unlink.isPending ? "Unlinking…" : "Yes, unlink it"}
            </GemButton>
            <GemButton
              variant="quiet"
              tone="secondary"
              disabled={isBusy}
              onClick={() => {
                setAsking(false);
                document.getElementById(id)?.focus();
              }}
            >
              <span className="budget-icon">Keep it</span>
            </GemButton>
          </span>
        </div>
      ) : (
        <span className="import-actions bank-actions">
          {bank.needsApproval || approval ? (
            <GemButton disabled={isOpening} onClick={onApprove}>
              Approve again
            </GemButton>
          ) : null}
          <GemButton
            tone="secondary"
            aria-label={`Update now: ${bank.institution}`}
            disabled={isBusy}
            onClick={() => void run(`${bank.institution} is up to date.`, () => update.mutateAsync(bank.bankLinkID))}
          >
            {update.isPending ? "Updating…" : "Update now"}
          </GemButton>
          <button
            type="button"
            className="budget-download"
            aria-label={`Unlink ${bank.institution}`}
            onClick={() => setAsking(true)}
          >
            Unlink
          </button>
        </span>
      )}
    </section>
  );
}

/** The entries a bank listed that need a decision, in the same review as a file's. */
function WaitingReview({ account, run }: { account: FinancialAccount; run: Run }) {
  const waiting = useWaitingBankLinesQuery(account.accountID);
  const budget = useBudgetQuery(today().slice(0, 7));
  const save = useSaveWaitingMutation();
  // The choices belong to one list of entries. When it changes, they start over.
  const [saved, setChoices] = useState({ key: "", choices: noChoices });
  const preview = waiting.data;
  if (!preview || waiting.error) return <QueryFeedback query={waiting} />;

  const choices = saved.key === preview.key ? saved.choices : noChoices;
  const plan = decide(preview, choices);
  const missing = missingText(plan.undecided, plan.uncategorized);
  const confirm = () =>
    run(
      `${plan.adding} added, ${plan.matching} matched, ${choices.skipped.size} left out in ${account.name}.`,
      async () => {
        try {
          await save.mutateAsync({ accountID: account.accountID, key: preview.key, decisions: plan.decisions });
          document.getElementById(reviewID)?.focus();
        } catch (error) {
          if (error instanceof APIError && error.status === 409) await waiting.refetch();
          throw error;
        }
      },
    );

  return (
    <div className="budget-column">
      <div className="import-summary">
        <h2 id={reviewID} ref={focusOnMount} tabIndex={-1}>
          {preview.lines.length === 0
            ? `Nothing waits in ${account.name}`
            : `${plural(preview.lines.length, "entry waits", "entries wait")} in ${account.name}`}
        </h2>
        {preview.lines.length > 0 ? (
          <p className="budget-message">
            They go back to {fullDay(preview.lines[preview.lines.length - 1].date)}. Clear an entry’s box to leave it
            out for good.
          </p>
        ) : null}
      </div>
      {preview.lines.length > 0 ? (
        <>
          <LineReview
            preview={preview}
            choices={choices}
            onChange={(next) => setChoices({ key: preview.key, choices: next })}
            categories={budget.data?.categories ?? []}
            services={budget.data?.services ?? []}
          />
          <section className="budget-card" aria-label="Save your choices">
            <div className="budget-line">
              <p className="budget-message" id="waiting-missing" aria-live="polite">
                {missing || `Ready: ${plan.adding} to add, ${plan.matching} matched, ${choices.skipped.size} left out.`}
              </p>
              <GemButton
                aria-describedby="waiting-missing"
                disabled={save.isPending || Boolean(missing)}
                onClick={() => void confirm()}
              >
                {save.isPending ? "Saving…" : "Save"}
              </GemButton>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}

const reviewID = "waiting-review";
const backID = "banks-back";
