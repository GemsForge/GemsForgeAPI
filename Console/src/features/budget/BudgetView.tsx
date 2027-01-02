import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { GemButton } from "@gemsforge/ui-tamagui";
import { APIError } from "@gemsforge/engine/api";
import { QueryFeedback } from "@gemsforge/engine/components/QueryFeedback";
import { presentError } from "@gemsforge/engine/components/errorPresentation";
import {
  useAddBudgetCategoryMutation,
  useBudgetQuery,
  useLogBudgetTransactionMutation,
  useSetBudgetServiceMutation,
  useSetBudgetTargetMutation,
} from "@gemsforge/engine/data/budgetQueries";
import { addMonths, formatDay, isDay, today } from "@gemsforge/engine/table-kit";
import type { BudgetCategory } from "@gemsforge/engine/types";
import { WireframeSystemPage } from "../workspace/WireframeSystemPages";
import {
  BudgetCard,
  CategoryLead,
  CategoryOverTime,
  ExpectedAndActual,
  IncomeAndSpending,
  LeftToSpend,
  Transactions,
  WhereItWent,
  type SaveTarget,
} from "./BudgetCards";
import { AddCategoryForm, LogForm } from "./BudgetForms";
import { allCategoriesID, categoryColors, categoryLinkID, money } from "./budgetMath";

/** The API's own reason says what to fix, such as a database that needs its update. */
function messageFor(error: unknown) {
  return error instanceof APIError && (error.status === 503 || (error.status >= 400 && error.status < 500))
    ? error.message
    : presentError(error).message;
}

const monthName = (month: string) => formatDay(`${month}-01`, { month: "long", year: "numeric" });

type Run = (success: string, action: () => Promise<unknown>) => Promise<boolean>;

/**
 * The monthly budget (#846): narrow cards beside wide ones. `?month=YYYY-MM` opens a month; without it, the
 * page shows this one. `&category=` opens one category with its transactions.
 */
export function BudgetView() {
  const [params, setParams] = useSearchParams();
  const thisMonth = today().slice(0, 7);
  const asked = params.get("month");
  const month = asked && isDay(`${asked}-01`) ? asked : thisMonth;
  const budget = useBudgetQuery(month);
  const setTarget = useSetBudgetTargetMutation();
  const add = useAddBudgetCategoryMutation();
  const setService = useSetBudgetServiceMutation();
  const log = useLogBudgetTransactionMutation();
  const [status, setStatus] = useState<{ message: string; error?: boolean } | null>(null);

  const [logging, setLogging] = useState(false);
  const [adding, setAdding] = useState(false);

  const query = (next: string, category?: number | string | null) => ({
    ...(next === thisMonth ? {} : { month: next }),
    ...(category ? { category: String(category) } : {}),
  });
  const openMonth = (next: string) => {
    setStatus(null);
    setParams(query(next, params.get("category")), { replace: true });
  };
  const run: Run = async (success, action) => {
    try {
      await action();
      setStatus({ message: success });
      return true;
    } catch (error) {
      setStatus({ message: messageFor(error), error: true });
      return false;
    }
  };
  const categories = budget.data?.categories ?? [];
  const open = categories.find(({ categoryID }) => String(categoryID) === params.get("category"));
  const openID = open?.categoryID;
  // A category's name in its budget row and All categories each go away when used, so focus moves from one to the other.
  const nextFocus = useRef<string | null>(null);
  useEffect(() => {
    if (nextFocus.current) document.getElementById(nextFocus.current)?.focus();
    nextFocus.current = null;
  }, [openID]);
  const colors = categoryColors(categories);
  const hrefFor = (category?: BudgetCategory) => `?${new URLSearchParams(query(month, category?.categoryID))}`;
  const save: SaveTarget = (category, target, success) =>
    run(success, () => setTarget.mutateAsync({ categoryID: category.categoryID, target }));
  const needsUpdate = budget.error instanceof APIError && budget.error.status === 503;

  const addForm = (
    <AddCategoryForm
      pending={add.isPending}
      onAdd={(category) => run(`Added ${category.name}.`, () => add.mutateAsync(category))}
    />
  );

  return (
    <WireframeSystemPage
      title="Budget"
      description="Plan each month by category and see what you've logged against it."
      count={categories.length}
      countLabel={{ singular: "category", plural: "categories" }}
    >
      <nav className="budget-months" aria-label="Month">
        <GemButton
          variant="quiet"
          tone="secondary"
          aria-label="Previous month"
          onClick={() => openMonth(addMonths(`${month}-01`, -1).slice(0, 7))}
        >
          <ChevronLeft size={18} className="budget-icon" aria-hidden />
        </GemButton>
        <h2 className="budget-month" aria-live="polite">
          {monthName(month)}
        </h2>
        <GemButton
          variant="quiet"
          tone="secondary"
          aria-label="Next month"
          onClick={() => openMonth(addMonths(`${month}-01`, 1).slice(0, 7))}
        >
          <ChevronRight size={18} className="budget-icon" aria-hidden />
        </GemButton>
        {month !== thisMonth ? (
          <GemButton variant="quiet" tone="secondary" onClick={() => openMonth(thisMonth)}>
            This month
          </GemButton>
        ) : null}
        {budget.data && !budget.error && categories.length > 0 ? (
          <GemButton className="budget-jump" aria-expanded={logging} onClick={() => setLogging(!logging)}>
            <Plus size={18} aria-hidden /> Log money
          </GemButton>
        ) : null}
      </nav>
      {/* Both regions stay in the page so screen readers announce each change. */}
      <p className="life-areas-status" role="status">
        {status && !status.error ? status.message : ""}
      </p>
      <p className="life-areas-status is-error" role="alert">
        {status?.error ? status.message : ""}
      </p>

      {needsUpdate ? (
        <section className="wireframe-empty-state">
          <strong>Your database needs its update</strong>
          <p>
            {messageFor(budget.error)} <Link to="/local-databases">Open Local Databases</Link>
          </p>
        </section>
      ) : (
        <QueryFeedback query={budget} />
      )}

      {budget.data && !budget.error ? (
        <div className="budget" aria-busy={budget.isPlaceholderData}>
          {logging && categories.length > 0 ? (
            <LogForm
              key={open?.categoryID}
              first={open?.categoryID}
              categories={categories}
              services={budget.data.services}
              month={month}
              pending={log.isPending}
              onLog={(transaction, category) =>
                run(
                  `Logged ${transaction.amount < 0 ? "a refund of " : ""}${money(Math.abs(transaction.amount))} to ${category} on ${formatDay(transaction.date, { month: "long", day: "numeric", year: "numeric" })}.`,
                  () => log.mutateAsync(transaction),
                )
              }
            />
          ) : null}
          {categories.length === 0 ? (
            <section className="wireframe-empty-state">
              <strong>No budget categories yet</strong>
              <p>Add your first category below, such as Groceries, with what you plan to spend each month.</p>
              {addForm}
            </section>
          ) : (
            <>
              <div className="budget-columns">
                <div className="budget-column">
                  {open ? (
                    <>
                      <Link
                        id={allCategoriesID}
                        className="budget-back"
                        to={hrefFor()}
                        onClick={() => (nextFocus.current = categoryLinkID(open.categoryID))}
                      >
                        <ChevronLeft size={16} aria-hidden /> All categories
                      </Link>
                      <CategoryLead
                        key={open.categoryID}
                        category={open}
                        color={colors.get(open.categoryID)}
                        onSave={save}
                      />
                      <CategoryOverTime budget={budget.data} category={open} color={colors.get(open.categoryID)} />
                    </>
                  ) : (
                    <>
                      <LeftToSpend budget={budget.data} />
                      <IncomeAndSpending budget={budget.data} />
                      <ExpectedAndActual budget={budget.data} />
                      <BudgetCard
                        id="other"
                        title="Income and transfers"
                        kinds={["Income", "Transfer"]}
                        categories={categories}
                        colors={colors}
                        hrefFor={hrefFor}
                        onOpen={() => (nextFocus.current = allCategoriesID)}
                        onSave={save}
                      />
                    </>
                  )}
                </div>
                <div className="budget-column">
                  <WhereItWent
                    budget={budget.data}
                    colors={colors}
                    open={open}
                    hrefFor={hrefFor}
                    onOpen={(category) => setParams(query(month, category === open ? null : category.categoryID))}
                  />
                  {open ? null : (
                    <BudgetCard
                      id="targets"
                      title="Budget"
                      note="Spent and target"
                      kinds={["Expense"]}
                      categories={categories}
                      colors={colors}
                      hrefFor={hrefFor}
                      onOpen={() => (nextFocus.current = allCategoriesID)}
                      onSave={save}
                    >
                      <GemButton
                        variant="quiet"
                        tone="secondary"
                        aria-expanded={adding}
                        onClick={() => setAdding(!adding)}
                      >
                        <Plus size={16} className="budget-icon" aria-hidden />
                        <span className="budget-icon">New category</span>
                      </GemButton>
                      {adding ? addForm : null}
                    </BudgetCard>
                  )}
                  <Transactions
                    key={open?.categoryID ?? "all"}
                    budget={budget.data}
                    open={open}
                    onSaveService={({ transactionID }, serviceID, success) =>
                      run(success, () => setService.mutateAsync({ transactionID, serviceID }))
                    }
                  />
                </div>
              </div>
            </>
          )}
          <p className="life-areas-hint budget-foot">
            A target stays the same every month until you change it. Amounts come from your{" "}
            <Link to="/transactions">transactions</Link>.
            {budget.data.uncounted > 0
              ? ` ${budget.data.uncounted} ${budget.data.uncounted === 1 ? "transaction isn't" : "transactions aren't"} counted in any month, because the date or amount is missing or can't be read.`
              : ""}
          </p>
        </div>
      ) : null}
    </WireframeSystemPage>
  );
}
