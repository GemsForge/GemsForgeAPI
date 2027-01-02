import { ChevronRight, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";
import { GemButton } from "@gemsforge/ui-tamagui";
import { QueryFeedback } from "@gemsforge/engine/components/QueryFeedback";
import { useAccountBalancesQuery } from "@gemsforge/engine/data/accountQueries";
import { today } from "@gemsforge/engine/table-kit";
import type { AccountBalance, FinanceOverview, FinancialAccount } from "@gemsforge/engine/types";
import { Card, incomeColor, MonthBars, spendingColor } from "../budget/BudgetCards";
import { cents, money } from "../budget/budgetMath";
import { accountKinds, ageText, fullDay, isOwed } from "./accountText";

export function NetWorthCard({ total }: { total: FinanceOverview["total"] }) {
  const facts = [
    { label: "Cash", amount: total.cash },
    { label: "Investments", amount: total.invested },
    { label: "Cards", amount: -total.cards },
    { label: "Loans", amount: -total.loans },
  ];
  return (
    <Card id="net-worth" title="Net worth" lead>
      <p className="budget-big">{money(total.netWorth)}</p>
      <p className="budget-note">What you have, minus what you owe</p>
      <dl className="budget-facts">
        {facts.map(({ label, amount }) => (
          <div key={label}>
            <dt>{label}</dt>
            {/* Nothing owed is $0.00, not -$0.00. */}
            <dd>{money(amount || 0)}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

export function NetWorthOverTime({ history }: Pick<FinanceOverview, "history">) {
  const series = [
    { label: "You have", color: incomeColor, values: history.map(({ cash, invested }) => cents(cash + invested)) },
    { label: "You owe", color: spendingColor, values: history.map(({ cards, loans }) => cents(cards + loans)) },
  ];
  return (
    <Card id="worth-trend" title="Have and owe" note="6 months">
      <MonthBars
        months={history.map(({ month }) => month)}
        series={[...series, { label: "Net worth", values: history.map(({ netWorth }) => netWorth) }]}
      />
      <dl className="budget-facts">
        {series.map(({ label, color, values }) => (
          <div key={label}>
            <dt>
              <span className="budget-dot" style={{ background: color }} aria-hidden /> {label}
            </dt>
            <dd>{money(values[values.length - 1] ?? 0)}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

/** The balance's date and how old it is, or that there is none yet. */
export function BalanceDate({ account: { balanceDate } }: { account: FinancialAccount }) {
  return <>{balanceDate ? `${fullDay(balanceDate)}, ${ageText(balanceDate, today())}` : "No balance yet"}</>;
}

/** Each group of open accounts with its total, then the closed ones. */
export function AccountGroups({
  accounts,
  isClosed,
  hrefFor,
  onOpen,
}: {
  accounts: readonly FinancialAccount[];
  isClosed: (account: FinancialAccount) => boolean;
  hrefFor: (accountID: number) => string;
  onOpen: () => void;
}) {
  const closed = accounts.filter(isClosed);
  const list = (rows: readonly FinancialAccount[]) => (
    <ul className="budget-rows">
      {rows.map((account) => (
        <li key={account.accountID} className="budget-row">
          <div className="budget-line">
            <Link
              id={accountLinkID(account.accountID)}
              className="budget-name"
              to={hrefFor(account.accountID)}
              onClick={onOpen}
            >
              {account.name}
              <ChevronRight size={14} aria-hidden />
            </Link>
            <strong>{account.balance == null ? "" : money(account.balance)}</strong>
          </div>
          <div className="budget-line budget-note">
            <span>{account.institution}</span>
            <span>
              {isClosed(account) && account.closedOn ? (
                `Closed ${fullDay(account.closedOn)}`
              ) : (
                <BalanceDate account={account} />
              )}
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
  return (
    <>
      {accountKinds.map(({ value, group, owed }) => {
        const rows = accounts.filter((account) => account.kind === value && !isClosed(account));
        if (rows.length === 0) return null;
        const total = cents(rows.reduce((sum, { balance }) => sum + (balance ?? 0), 0));
        return (
          <Card key={value} id={`group-${value}`} title={group} note={`${money(total)}${owed ? " owed" : ""}`}>
            {list(rows)}
          </Card>
        );
      })}
      {closed.length > 0 ? (
        <Card id="closed" title="Closed accounts" note="Not counted in net worth">
          {list(closed)}
        </Card>
      ) : null}
    </>
  );
}

/** Every balance kept for one account, latest first. */
export function BalanceHistory({
  account,
  pending,
  onRemove,
}: {
  account: FinancialAccount;
  pending: boolean;
  onRemove: (balance: AccountBalance) => void;
}) {
  const balances = useAccountBalancesQuery(account.accountID);
  const rows = balances.data ?? [];
  return (
    <Card id="balances" title="Balance history">
      <QueryFeedback query={balances} />
      {balances.data && rows.length === 0 ? <p className="budget-note">No balance yet.</p> : null}
      {rows.length > 0 ? (
        <table className="budget-table account-balances">
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">{isOwed(account.kind) ? "Owed" : "Balance"}</th>
              <th scope="col">
                <span className="sr-only">Remove</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((balance) => (
              <tr key={balance.balanceID}>
                <th scope="row">{fullDay(balance.date)}</th>
                <td>{money(balance.amount)}</td>
                <td>
                  <GemButton
                    variant="quiet"
                    tone="secondary"
                    disabled={pending}
                    aria-label={`Remove the balance of ${fullDay(balance.date)}`}
                    onClick={() => onRemove(balance)}
                  >
                    <Trash2 size={16} className="budget-icon" aria-hidden />
                  </GemButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </Card>
  );
}

/** Where focus goes when an account opens, and when it closes again. */
export const allAccountsID = "accounts-all";
export const accountLinkID = (accountID: number) => `account-${accountID}`;
