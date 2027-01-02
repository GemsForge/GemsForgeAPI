import { Fragment, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { AlertTriangle, ChevronRight, Download, Pencil } from "lucide-react";
import { Link } from "react-router-dom";
import { GemButton, GemTextField, GSelectField } from "@gemsforge/ui-tamagui";
import { formatDay, today } from "@gemsforge/engine/table-kit";
import { accountPath } from "@gemsforge/engine/features/workspace/workspaceTargets";
import { recordPath } from "@gemsforge/engine/features/workspace/viewValues";
import type { Budget, BudgetCategory, BudgetEntry, BudgetKind } from "@gemsforge/engine/types";
import {
  accountOptions,
  categoryLinkID,
  budgetKinds,
  cents,
  chartTop,
  leftText,
  money,
  noAccount,
  noService,
  perDay,
  readAmount,
  serviceOptions,
  spendingMessage,
  spendingShares,
  toCSV,
  usedShare,
  usedTone,
} from "./budgetMath";

const shortMonth = (month: string) => formatDay(`${month}-01`, { month: "short" });
const percent = (share: number) => `${Math.round(share * 100)}%`;
/** Short amounts for the side of a chart, such as $4K. */
const axisMoney = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
});

export function Card({
  id,
  title,
  note,
  action,
  lead = false,
  children,
}: {
  id: string;
  title: string;
  note?: string;
  action?: ReactNode;
  lead?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={lead ? "budget-card is-lead" : "budget-card"} aria-labelledby={`budget-${id}`}>
      <div className="budget-card-head">
        <h2 id={`budget-${id}`}>{title}</h2>
        {note ? <span className="budget-note">{note}</span> : null}
        {action}
      </div>
      {children}
    </section>
  );
}

/** Saves rows as a CSV file, which any spreadsheet opens. */
function DownloadButton({ label, name, rows }: { label: string; name: string; rows: () => (string | number)[][] }) {
  const download = () => {
    // The mark at the start tells Excel the file is UTF-8.
    const url = URL.createObjectURL(new Blob(["\uFEFF", toCSV(rows())], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${name}.csv`;
    link.click();
    // Safari reads the file after the click returns.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <button type="button" className="budget-download" aria-label={label} onClick={download}>
      <Download size={16} aria-hidden /> Download
    </button>
  );
}

/** How much of a plan is used. The words beside it say the same, so color is never the only signal. */
function Meter({ label, share, color }: { label: string; share: number; color?: string }) {
  const filled = Math.min(100, Math.max(0, Math.round(share * 100)));
  return (
    <div
      className="budget-meter"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={filled}
      aria-valuetext={percent(share)}
    >
      <span style={{ width: `${filled}%`, background: color }} />
    </div>
  );
}

/** What is left, marked from 75% and again from 85% of a spending target. */
function LeftWords({ category }: { category: BudgetCategory }) {
  const { kind, monthlyAmount, logged } = category;
  const share = kind === "Expense" && logged !== monthlyAmount ? usedShare(monthlyAmount, logged) : null;
  const tone = share === null ? "ok" : usedTone(share);
  return (
    <span className="budget-left" data-tone={tone}>
      {tone === "bad" ? <AlertTriangle size={14} aria-hidden /> : null}
      {leftText(category)}
    </span>
  );
}

export function LeftToSpend({ budget: { spending, month } }: { budget: Budget }) {
  const share = usedShare(spending.planned, spending.logged);
  const left = cents(spending.planned - spending.logged);
  const daily = perDay(left, month, today());
  return (
    <Card id="left" title={left < 0 ? "Over budget" : "Left to spend"} lead>
      <p className="budget-big">{money(Math.abs(left))}</p>
      {share !== null ? <Meter label="Spending budget used" share={share} /> : null}
      {share !== null ? (
        <p className="budget-note">
          {percent(share)} of {money(spending.planned)} spent
        </p>
      ) : null}
      <p className="budget-message">{spendingMessage(spending)}</p>
      {daily !== null ? (
        <p className="budget-message">
          About <strong>{money(daily)} a day</strong> until the month ends.
        </p>
      ) : null}
    </Card>
  );
}

/** One open category: what is left of it, or what came in or moved. */
export function CategoryLead({
  category,
  color,
  onSave,
}: {
  category: BudgetCategory;
  color?: string;
  onSave: SaveTarget;
}) {
  const { kind, logged, monthlyAmount, name } = category;
  const left = cents(monthlyAmount - logged);
  // What is left leads, as it does for the month. Without a spending target there is only what was logged.
  const [amount, words] =
    kind === "Expense" && monthlyAmount > 0
      ? [Math.abs(left), left < 0 ? "over its target" : "left to spend"]
      : [logged, kind === "Expense" ? "spent" : kind === "Income" ? "received" : "moved"];
  return (
    <Card id="left" title={name} lead>
      <p className="budget-big">{money(amount)}</p>
      <p className="budget-note">{words}</p>
      <ul className="budget-rows">
        <BudgetRow category={category} color={color} onSave={onSave} />
      </ul>
    </Card>
  );
}

interface Series {
  label: string;
  /** Left out for numbers that only the table shows. */
  color?: string;
  values: number[];
}

/** Six months of bars. The table under them holds the same numbers for anyone who can't use the picture. */
export function MonthBars({ months, series }: { months: string[]; series: Series[] }) {
  const bars = series.filter(({ color }) => color);
  const top = chartTop(bars.flatMap(({ values }) => values));
  return (
    <>
      <div className="budget-bars" aria-hidden>
        <div className="budget-axis">
          {[top, top / 2, 0].map((value) => (
            <span key={value}>{axisMoney.format(value)}</span>
          ))}
        </div>
        {months.map((month, index) => (
          <div key={month} className={index === months.length - 1 ? "budget-bar-month is-current" : "budget-bar-month"}>
            <div className="budget-bar-pair">
              {bars.map(({ label, color, values }) => (
                <span
                  key={label}
                  title={`${label}, ${shortMonth(month)}: ${money(values[index])}`}
                  style={{ height: `${(Math.max(0, values[index]) / top) * 100}%`, background: color }}
                />
              ))}
            </div>
            <span>{shortMonth(month)}</span>
          </div>
        ))}
      </div>
      <details className="budget-details">
        <summary>See as a table</summary>
        <table className="budget-table">
          <thead>
            <tr>
              <th scope="col">Month</th>
              {series.map(({ label }) => (
                <th scope="col" key={label}>
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {months.map((month, index) => (
              <tr key={month}>
                <th scope="row">{formatDay(`${month}-01`, { month: "short", year: "numeric" })}</th>
                {series.map(({ label, values }) => (
                  <td key={label}>{money(values[index])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}

export const incomeColor = "var(--gem-wireframe-heading)";
export const spendingColor = "var(--gem-area-topaz)";

export function IncomeAndSpending({ budget: { history, income, spending } }: { budget: Budget }) {
  const totals = [
    { label: "Income", color: incomeColor, amount: income.logged },
    { label: "Spending", color: spendingColor, amount: spending.logged },
  ];
  return (
    <Card id="trend" title="Income and spending" note="6 months">
      <MonthBars
        months={history.map(({ month }) => month)}
        series={[
          { label: "Income", color: incomeColor, values: history.map((entry) => entry.income) },
          { label: "Spending", color: spendingColor, values: history.map((entry) => entry.spending) },
        ]}
      />
      <dl className="budget-facts">
        {totals.map(({ label, color, amount }) => (
          <div key={label}>
            <dt>
              <span className="budget-dot" style={{ background: color }} aria-hidden /> {label}
            </dt>
            <dd>{money(amount)}</dd>
          </div>
        ))}
        <div>
          <dt>Net cash flow</dt>
          <dd>{money(cents(income.logged - spending.logged))}</dd>
        </div>
      </dl>
    </Card>
  );
}

export function CategoryOverTime({
  budget,
  category,
  color,
}: {
  budget: Budget;
  category: BudgetCategory;
  color?: string;
}) {
  const values = budget.history.map(
    ({ categories }) => categories.find(({ categoryID }) => categoryID === category.categoryID)?.logged ?? 0,
  );
  return (
    <Card id="trend" title={`${category.name} over time`} note="6 months">
      <MonthBars
        months={budget.history.map(({ month }) => month)}
        series={[{ label: category.name, color: color ?? incomeColor, values }]}
      />
    </Card>
  );
}

/** Planned beside logged, for money in and money out. */
export function ExpectedAndActual({ budget: { income, spending } }: { budget: Budget }) {
  const rows = [
    { label: "Income", ...income },
    { label: "Spending", ...spending },
    {
      label: "Net",
      planned: cents(income.planned - spending.planned),
      logged: cents(income.logged - spending.logged),
    },
  ];
  return (
    <Card id="expected" title="Expected and actual">
      <table className="budget-table">
        <thead>
          <tr>
            <td />
            <th scope="col">Expected</th>
            <th scope="col">Actual</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ label, planned, logged }) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td>{money(planned)}</td>
              <td>
                <strong>{money(logged)}</strong>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

/**
 * Each category's spending and share. The table is the ring's legend: pointing at or moving to a row
 * lifts its slice, and opening a row shows that category's transactions.
 */
export function WhereItWent({
  budget,
  colors,
  open,
  hrefFor,
  onOpen,
}: {
  budget: Budget;
  colors: Map<number, string>;
  open?: BudgetCategory;
  hrefFor: (category?: BudgetCategory) => string;
  onOpen: (category: BudgetCategory) => void;
}) {
  const [pointed, setPointed] = useState<number | null>(null);
  const shares = spendingShares(budget.categories);
  const openSlice = shares.find(({ category }) => category.categoryID === open?.categoryID);
  const active = shares.find(({ category }) => category.categoryID === pointed) ?? openSlice;
  const starts = shares.map((_, index) => shares.slice(0, index).reduce((sum, { share }) => sum + share, 0));
  return (
    <Card
      id="where"
      title="Where the money went"
      action={
        shares.length > 0 ? (
          <DownloadButton
            label="Download spending by category"
            name={`spending-by-category-${budget.month}`}
            rows={() => [
              ["Category", "Spent", "Share", "Monthly target"],
              ...shares.map(({ category, share }) => [
                category.name,
                category.logged,
                percent(share),
                category.monthlyAmount,
              ]),
            ]}
          />
        ) : null
      }
    >
      {shares.length === 0 ? (
        <p className="budget-note">No spending logged this month yet.</p>
      ) : (
        <div className="budget-where">
          <table className="budget-table budget-legend">
            <thead>
              <tr>
                <th scope="col">Category</th>
                <th scope="col">Amount</th>
                <th scope="col">Share</th>
              </tr>
            </thead>
            <tbody>
              {shares.map(({ category, share }) => {
                const isOpen = category.categoryID === open?.categoryID;
                return (
                  <tr
                    key={category.categoryID}
                    data-active={category === active?.category || undefined}
                    onPointerEnter={() => setPointed(category.categoryID)}
                    onPointerLeave={() => setPointed(null)}
                  >
                    <th scope="row">
                      <Link
                        to={hrefFor(isOpen ? undefined : category)}
                        aria-current={isOpen ? "true" : undefined}
                        onFocus={() => setPointed(category.categoryID)}
                        onBlur={() => setPointed(null)}
                      >
                        <span
                          className="budget-dot"
                          style={{ background: colors.get(category.categoryID) }}
                          aria-hidden
                        />
                        {category.name}
                        <ChevronRight size={14} aria-hidden />
                      </Link>
                    </th>
                    <td>{money(category.logged)}</td>
                    <td>{percent(share)}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Total</th>
                <td>{money(budget.spending.logged)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
          <div className="budget-ring" aria-hidden>
            <svg viewBox="0 0 100 100">
              {shares.map(({ category, share }, index) => (
                <circle
                  key={category.categoryID}
                  cx={50}
                  cy={50}
                  r={42}
                  pathLength={100}
                  // A thin gap keeps neighbors apart without leaning on color.
                  strokeDasharray={`${Math.max(0, share * 100 - (shares.length > 1 ? 0.7 : 0))} 100`}
                  strokeDashoffset={-starts[index] * 100}
                  style={{ stroke: colors.get(category.categoryID) }}
                  data-dim={(active && active.category !== category) || undefined}
                  onPointerEnter={() => setPointed(category.categoryID)}
                  onPointerLeave={() => setPointed(null)}
                  onClick={() => onOpen(category)}
                />
              ))}
            </svg>
            <div className="budget-ring-middle">
              <strong>{money(active ? active.category.logged : budget.spending.logged)}</strong>
              <span>{active ? `${active.category.name}, ${percent(active.share)}` : "total spent"}</span>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}

/** Spending targets in the wide column; income and transfers, which have fewer, in the narrow one. */
export function BudgetCard({
  id,
  title,
  note,
  kinds,
  categories,
  colors,
  hrefFor,
  onOpen,
  onSave,
  children,
}: {
  id: string;
  title: string;
  note?: string;
  kinds: readonly BudgetKind[];
  categories: readonly BudgetCategory[];
  colors: Map<number, string>;
  hrefFor: (category?: BudgetCategory) => string;
  onOpen: () => void;
  onSave: SaveTarget;
  children?: ReactNode;
}) {
  const rows = kinds.flatMap((kind) => categories.filter((category) => category.kind === kind));
  if (rows.length === 0 && !children) return null;
  return (
    <Card id={id} title={title} note={note}>
      <ul className="budget-rows">
        {rows.map((category) => (
          <BudgetRow
            key={category.categoryID}
            category={category}
            color={colors.get(category.categoryID)}
            to={hrefFor(category)}
            onOpen={onOpen}
            onSave={onSave}
          />
        ))}
      </ul>
      {children}
    </Card>
  );
}

const firstRows = 8;

/** Saves the service or account chosen for an entry, or clears it with null. */
export type SaveLink = (entry: BudgetEntry, linkedID: number | null, success: string) => Promise<boolean>;

/**
 * The month's transactions, or one category's. Money out has a minus sign. A description opens the service
 * it belongs to (#848), or the transaction when it has none. An account's name opens the account (#859).
 */
export function Transactions({
  budget,
  open,
  onSaveService,
  onSaveAccount,
}: {
  budget: Budget;
  open?: BudgetCategory;
  onSaveService: SaveLink;
  onSaveAccount: SaveLink;
}) {
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const options = serviceOptions(budget.services);
  const choices = [budget.services.length > 0 && "service", budget.accounts.length > 0 && "account"].filter(Boolean);
  const choiceWords = choices.join(" and ").replace(/^./, (letter) => letter.toUpperCase());
  const rows = budget.transactions
    .filter(({ categoryID }) => !open || categoryID === open.categoryID)
    .map((entry) => {
      const category = budget.categories.find(({ categoryID }) => categoryID === entry.categoryID);
      const service = entry.serviceID ? options.find(({ value }) => value === String(entry.serviceID)) : undefined;
      return {
        ...entry,
        category,
        service,
        account: accountOptions(budget.accounts, entry.accountID).find(
          ({ value }) => value === String(entry.accountID),
        ),
        signed: category?.kind === "Expense" ? cents(-entry.amount) : entry.amount,
      };
    });
  const slug = open ? `-${open.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}` : "";
  return (
    <Card
      id="transactions"
      title={open ? `${open.name} transactions` : "Transactions"}
      action={
        rows.length > 0 ? (
          <DownloadButton
            label="Download transactions"
            name={`transactions-${budget.month}${slug}`}
            rows={() => [
              ["Date", "Description", "Category", "Kind", "Amount", "Service", "Account"],
              ...rows.map(({ date, item, category, signed, service, account }) => [
                date,
                item,
                category?.name ?? "",
                category?.kind ?? "",
                signed,
                service?.label ?? "",
                account?.label ?? "",
              ]),
            ]}
          />
        ) : null
      }
    >
      {rows.length === 0 ? (
        <p className="budget-note">Nothing logged this month yet.</p>
      ) : (
        <table className="budget-table budget-entries">
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Description</th>
              {open ? null : <th scope="col">Category</th>}
              <th scope="col" className="budget-amount">
                Amount
              </th>
              {choiceWords ? (
                <th scope="col" className="budget-edit">
                  <span className="sr-only">{choiceWords}</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {(all ? rows : rows.slice(0, firstRows)).map((entry) => {
              const { transactionID, date, item, category, service, account, signed } = entry;
              const transactionPath = recordPath({ tableName: "ExpenseTransaction", recordID: transactionID });
              const accounts = accountOptions(budget.accounts, entry.accountID);
              const isEditing = editing === transactionID;
              return (
                <Fragment key={transactionID}>
                  <tr>
                    <td>{formatDay(date, { month: "short", day: "numeric" })}</td>
                    <th scope="row">
                      <Link
                        to={service ? recordPath({ tableName: "Services", recordID: service.value }) : transactionPath}
                      >
                        {item}
                      </Link>
                      {service ? <span className="budget-note budget-service">{service.label}</span> : null}
                      {account ? (
                        <span className="budget-note budget-service">
                          From <Link to={accountPath(account.value)}>{account.label}</Link>
                        </span>
                      ) : null}
                    </th>
                    {open ? null : <td>{category?.name}</td>}
                    <td className="budget-amount">{money(signed)}</td>
                    {choiceWords ? (
                      <td className="budget-edit">
                        <GemButton
                          variant="quiet"
                          tone="secondary"
                          aria-expanded={isEditing}
                          aria-label={`${choiceWords} for ${item}`}
                          onClick={() => setEditing(isEditing ? null : transactionID)}
                        >
                          <Pencil size={16} className="budget-icon" aria-hidden />
                        </GemButton>
                      </td>
                    ) : null}
                  </tr>
                  {isEditing ? (
                    <tr>
                      <td colSpan={open ? 4 : 5} className="budget-editor">
                        <div className="budget-row-fields">
                          {budget.services.length > 0 ? (
                            <div className="budget-field">
                              <span aria-hidden>Service</span>
                              <GSelectField
                                wireframe
                                width="medium"
                                label={`Service ${item} belongs to`}
                                showLabel={false}
                                value={service?.value ?? noService}
                                options={options}
                                onChange={(value) =>
                                  void onSaveService(
                                    entry,
                                    value === noService ? null : Number(value),
                                    value === noService
                                      ? `${item} has no service now.`
                                      : `${item} now opens ${options.find((option) => option.value === value)?.label}.`,
                                  )
                                }
                              />
                            </div>
                          ) : null}
                          {budget.accounts.length > 0 ? (
                            <div className="budget-field">
                              <span aria-hidden>Account</span>
                              <GSelectField
                                wireframe
                                width="medium"
                                label={`Account ${item} was paid from`}
                                showLabel={false}
                                value={account?.value ?? noAccount}
                                options={accounts}
                                onChange={(value) =>
                                  void onSaveAccount(
                                    entry,
                                    value === noAccount ? null : Number(value),
                                    value === noAccount
                                      ? `${item} has no account now.`
                                      : `${item} was paid from ${accounts.find((option) => option.value === value)?.label}.`,
                                  )
                                }
                              />
                            </div>
                          ) : null}
                          <Link to={transactionPath}>Open this transaction</Link>
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
      {rows.length > firstRows ? (
        <GemButton variant="quiet" tone="secondary" aria-expanded={all} onClick={() => setAll(!all)}>
          <span className="budget-icon">{all ? "Show fewer" : `Show all ${rows.length}`}</span>
        </GemButton>
      ) : null}
    </Card>
  );
}

export type SaveTarget = (
  category: BudgetCategory,
  target: Partial<Pick<BudgetCategory, "kind" | "monthlyAmount">>,
  success: string,
) => Promise<boolean>;

/** A category's target beside what was logged, and the fields that change it. */
function BudgetRow({
  category,
  color,
  to,
  onOpen,
  onSave,
}: {
  category: BudgetCategory;
  color?: string;
  /** Opens the category. Left out on the category's own card, which already carries its name and what is left. */
  to?: string;
  onOpen?: () => void;
  onSave: SaveTarget;
}) {
  const { name, kind, monthlyAmount, logged } = category;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | undefined>();
  const saving = useRef(false);
  const share = kind === "Transfer" ? null : usedShare(monthlyAmount, logged);

  /** Enter and leaving the field both save, so one change must not be sent twice. */
  const save = async () => {
    if (draft === null || saving.current) return;
    const amount = draft.trim() === "" ? 0 : readAmount(draft);
    if (amount === null) {
      setError("Enter an amount, such as 250.");
      return;
    }
    setError(undefined);
    if (amount !== monthlyAmount) {
      saving.current = true;
      const saved = await onSave(
        category,
        { monthlyAmount: amount },
        `${name} is planned at ${money(amount)} a month.`,
      );
      saving.current = false;
      if (!saved) return;
    }
    setDraft(null);
  };

  return (
    <li className="budget-row">
      <div className="budget-line">
        {to ? (
          <Link id={categoryLinkID(category.categoryID)} className="budget-name" to={to} onClick={onOpen}>
            {name}
            <ChevronRight size={14} aria-hidden />
          </Link>
        ) : (
          <strong>This month</strong>
        )}
        <span className="budget-row-end">
          {kind === "Transfer" || (!to && kind === "Expense") ? null : <LeftWords category={category} />}
          <GemButton
            variant="quiet"
            tone="secondary"
            aria-expanded={editing}
            aria-label={`Edit ${name}`}
            onClick={() => setEditing(!editing)}
          >
            <Pencil size={16} className="budget-icon" aria-hidden />
          </GemButton>
        </span>
      </div>
      {share !== null ? <Meter label={`${name} used`} share={share} color={color} /> : null}
      {kind === "Transfer" ? (
        <span className="budget-note">{money(logged)} moved, not counted as spending or income</span>
      ) : (
        <span className="budget-line budget-note">
          <span>
            {money(logged)} {kind === "Income" ? "received" : "spent"}
          </span>
          <span>{money(monthlyAmount)} target</span>
        </span>
      )}
      {editing ? (
        <form
          className="budget-row-fields"
          noValidate
          aria-label={`Target for ${name}`}
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {/* Every row has these two fields, so each one's own name says which category it changes. */}
          <div className="budget-field">
            <span aria-hidden>Monthly target</span>
            <GemTextField
              label={`Monthly target for ${name}`}
              showLabel={false}
              inputMode="decimal"
              width="short"
              value={draft ?? String(monthlyAmount)}
              error={error}
              onChange={(event: ChangeEvent<HTMLInputElement>) => setDraft(event.target.value)}
              onBlur={() => void save()}
            />
          </div>
          <div className="budget-field">
            <span aria-hidden>Kind</span>
            <GSelectField
              wireframe
              width="short"
              label={`Kind of ${name}`}
              showLabel={false}
              value={kind}
              options={budgetKinds}
              onChange={(value) =>
                void onSave(category, { kind: value as BudgetKind }, `${name} now counts as ${value.toLowerCase()}.`)
              }
            />
          </div>
        </form>
      ) : null}
    </li>
  );
}
