import { useEffect, useRef, useState } from "react";
import { ChevronLeft, Landmark, Plus, Upload } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { GemButton } from "@gemsforge/ui-tamagui";
import { QueryFeedback } from "@gemsforge/engine/components/QueryFeedback";
import {
  useBankLinksQuery,
  useFinanceOverviewQuery,
  useRemoveBalanceMutation,
  useSaveAccountMutation,
  useSetBalanceMutation,
} from "@gemsforge/engine/data/accountQueries";
import { useRegistryTable } from "@gemsforge/engine/data/tableRegistryQueries";
import { today } from "@gemsforge/engine/table-kit";
import type { BankLink, FinancialAccount, FinancialAccountWrite } from "@gemsforge/engine/types";
import { Card } from "../budget/BudgetCards";
import { money } from "../budget/budgetMath";
import { MonthNav, NeedsUpdate, needsUpdate, StatusLines, useMonthParam, useStatus } from "../budget/MonthPage";
import { RecordRelations } from "../workspace/RecordRelations";
import { WireframeSystemPage } from "../workspace/WireframeSystemPages";
import {
  accountLinkID,
  AccountGroups,
  allAccountsID,
  BalanceDate,
  BalanceHistory,
  NetWorthCard,
  NetWorthOverTime,
} from "./AccountCards";
import { AccountForm, BalanceForm } from "./AccountForms";
import { accountKinds, fullDay, isOwed, monthEnd } from "./accountText";
import { linkFor, updatedText } from "./bankText";
import { plural } from "./importText";

/**
 * Where money is kept and owed (#859), in the Budget page's columns. `?month=YYYY-MM` shows a month's end;
 * without it, this month so far. `&account=` opens one account with its balances and linked records.
 */
export function AccountsView() {
  const [params, setParams] = useSearchParams();
  const { month, thisMonth } = useMonthParam();
  const overview = useFinanceOverviewQuery(month);
  const save = useSaveAccountMutation();
  const setBalance = useSetBalanceMutation();
  const removeBalance = useRemoveBalanceMutation();
  // Accounts work without linked banks, so a problem here only hides what they add.
  const links = useBankLinksQuery().data;
  const table = useRegistryTable("FinancialAccounts");
  const { status, run, clear } = useStatus();
  const [editing, setEditing] = useState(false);

  const query = (next: string, account?: number | string | null) => ({
    ...(next === thisMonth ? {} : { month: next }),
    ...(account ? { account: String(account) } : {}),
  });
  const hrefFor = (accountID?: number) => `?${new URLSearchParams(query(month, accountID))}`;
  const openMonth = (next: string) => {
    clear();
    setParams(query(next, params.get("account")), { replace: true });
  };
  const accounts = overview.data?.accounts ?? [];
  const open = accounts.find(({ accountID }) => String(accountID) === params.get("account"));
  const openID = open?.accountID;
  // The form belongs to what is on screen, and the link that was used goes away, so focus moves to its opposite.
  const nextFocus = useRef<string | null>(null);
  const [formFor, setFormFor] = useState(openID);
  if (formFor !== openID) {
    setFormFor(openID);
    setEditing(false);
  }
  useEffect(() => {
    if (nextFocus.current) document.getElementById(nextFocus.current)?.focus();
    nextFocus.current = null;
  }, [openID]);

  const end = monthEnd(month);
  const isClosed = ({ closedOn }: FinancialAccount) => Boolean(closedOn && closedOn <= end);
  const saveAccount = async (account: FinancialAccountWrite) => {
    const words = !open
      ? `Added ${account.name}.`
      : account.closedOn && account.closedOn !== open.closedOn
        ? `${account.name} is closed from ${fullDay(account.closedOn)}. Its balances and transactions are kept.`
        : open.closedOn && !account.closedOn
          ? `${account.name} is open again.`
          : `Saved ${account.name}.`;
    const saved = await run(words, () => save.mutateAsync({ accountID: openID, account }));
    if (saved && open) {
      setEditing(false);
      document.getElementById(editButtonID)?.focus();
    }
    return saved;
  };

  return (
    <WireframeSystemPage
      title="Accounts"
      description="See what you have and what you owe, and how it changes each month."
      count={accounts.length}
      countLabel={{ singular: "account", plural: "accounts" }}
    >
      <MonthNav month={month} thisMonth={thisMonth} onOpen={openMonth}>
        {overview.data && !overview.error && accounts.length > 0 ? (
          <Link
            className="wireframe-system-action budget-jump import-link"
            to={`/accounts/import${open ? `?account=${open.accountID}` : ""}`}
          >
            <Upload size={18} aria-hidden /> Import a file
          </Link>
        ) : null}
        {overview.data && !overview.error && links ? (
          <Link
            className={`wireframe-system-action import-link${accounts.length === 0 ? " budget-jump" : ""}`}
            to="/accounts/banks"
          >
            <Landmark size={18} aria-hidden /> Linked banks
          </Link>
        ) : null}
        {overview.data && !overview.error && accounts.length > 0 ? (
          <GemButton id={editButtonID} aria-expanded={editing} onClick={() => setEditing(!editing)}>
            {open ? (
              "Edit account"
            ) : (
              <>
                <Plus size={18} aria-hidden /> Add account
              </>
            )}
          </GemButton>
        ) : null}
      </MonthNav>
      <StatusLines status={status} />
      {needsUpdate(overview.error) ? <NeedsUpdate error={overview.error} /> : <QueryFeedback query={overview} />}

      {overview.data && !overview.error ? (
        <div className="budget" aria-busy={overview.isPlaceholderData}>
          {accounts.length === 0 ? (
            <section className="wireframe-empty-state">
              <strong>No accounts yet</strong>
              <p>Add your first account below, such as your checking account, then its balance.</p>
            </section>
          ) : null}
          {editing || accounts.length === 0 ? (
            <AccountForm key={openID ?? "new"} account={open} pending={save.isPending} onSave={saveAccount} />
          ) : null}
          {accounts.length > 0 ? (
            <div className="budget-columns">
              <div className="budget-column">
                {open ? (
                  <>
                    <Link
                      id={allAccountsID}
                      className="budget-back"
                      to={hrefFor()}
                      onClick={() => (nextFocus.current = accountLinkID(open.accountID))}
                    >
                      <ChevronLeft size={16} aria-hidden /> All accounts
                    </Link>
                    <Card id="account" title={open.name} lead>
                      {open.balance == null ? null : <p className="budget-big">{money(open.balance)}</p>}
                      <p className="budget-note">
                        {open.balance != null && isOwed(open.kind) ? "owed on " : null}
                        <BalanceDate account={open} />
                      </p>
                      <p className="budget-message">
                        {[open.institution, accountKinds.find(({ value }) => value === open.kind)?.label]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      {open.closedOn ? <p className="budget-message">Closed {fullDay(open.closedOn)}</p> : null}
                      <BankLine link={linkFor(links, open.accountID)} />
                    </Card>
                  </>
                ) : (
                  <>
                    <NetWorthCard total={overview.data.total} />
                    <BanksNotice banks={links?.banks ?? []} />
                    <NetWorthOverTime history={overview.data.history} />
                  </>
                )}
              </div>
              <div className="budget-column">
                {open ? (
                  <>
                    <Card id="update" title="Update the balance">
                      <BalanceForm
                        key={`${open.accountID} ${month}`}
                        account={open}
                        day={month === thisMonth ? today() : end}
                        pending={setBalance.isPending}
                        onSave={(balance) =>
                          run(`${open.name} is at ${money(balance.amount)} on ${fullDay(balance.date)}.`, () =>
                            setBalance.mutateAsync({ accountID: open.accountID, ...balance }),
                          )
                        }
                      />
                    </Card>
                    <BalanceHistory
                      account={open}
                      pending={removeBalance.isPending}
                      onRemove={({ balanceID, date }) =>
                        void run(`Removed the balance of ${fullDay(date)}.`, async () => {
                          await removeBalance.mutateAsync({ accountID: open.accountID, balanceID });
                          // Its row is gone, so focus goes back to the top of the account.
                          document.getElementById(allAccountsID)?.focus();
                        })
                      }
                    />
                    {table ? (
                      <div className="budget-card">
                        <RecordRelations
                          tableID={table.tableID}
                          recordID={String(open.accountID)}
                          recordName={open.name}
                        />
                      </div>
                    ) : null}
                  </>
                ) : (
                  <AccountGroups
                    accounts={accounts}
                    isClosed={isClosed}
                    hrefFor={hrefFor}
                    onOpen={() => (nextFocus.current = allAccountsID)}
                  />
                )}
              </div>
            </div>
          ) : null}
          <p className="life-areas-hint budget-foot">
            Each month shows the last balance dated on or before its end. Balances come from you, from a file you
            import, or from a bank you linked.
          </p>
        </div>
      ) : null}
    </WireframeSystemPage>
  );
}

const editButtonID = "account-edit";

/** Where a linked account's entries come from, and what is wrong or waits (#851). */
function BankLine({ link }: { link: ReturnType<typeof linkFor> }) {
  if (!link) return null;
  const { bank, account } = link;
  return (
    <>
      <p className="budget-message">
        {updatedText(bank.updatedAt)} from {bank.institution}
      </p>
      {bank.problem ? (
        <p className="budget-message bank-problem">
          <strong>Needs attention.</strong> {bank.problem} <Link to="/accounts/banks">Open Linked banks</Link>
        </p>
      ) : null}
      {account.waiting > 0 ? (
        <p className="budget-message">
          <Link to={`/accounts/banks?review=${account.accountID}`}>
            {plural(account.waiting, "entry waits", "entries wait")} for you
          </Link>
        </p>
      ) : null}
    </>
  );
}

/** Says on the first page that a bank needs the owner. Quiet when none does. */
function BanksNotice({ banks }: { banks: readonly BankLink[] }) {
  const broken = banks.filter(({ problem }) => problem);
  const waiting = banks
    .flatMap(({ accounts }) => accounts)
    .reduce((sum, { accountID, waiting }) => sum + (accountID == null ? 0 : waiting), 0);
  if (broken.length === 0 && waiting === 0) return null;
  return (
    <Card id="banks" title="From your banks">
      {broken.length > 0 ? (
        <p className="budget-message bank-problem">
          <strong>Needs attention:</strong> {broken.map(({ institution }) => institution).join(", ")}
        </p>
      ) : null}
      {waiting > 0 ? <p className="budget-message">{plural(waiting, "entry waits", "entries wait")} for you.</p> : null}
      <Link to="/accounts/banks">Open Linked banks</Link>
    </Card>
  );
}
