import { formatRecordNumber } from "@gemsforge/engine/table-kit";
import type { Budget, BudgetAccount, BudgetCategory, BudgetKind, BudgetService } from "@gemsforge/engine/types";

export const money = (amount: number) => formatRecordNumber(amount, "currency");

/** Whole cents, so a subtraction never shows a stray fraction. */
export const cents = (amount: number) => Math.round(amount * 100) / 100;

/** The share of a plan that is used, or null with no plan to measure against. */
export const usedShare = (planned: number, logged: number) => (planned > 0 ? logged / planned : null);

/** The sheet's own alert steps: 75% is worth watching and 85% is close to the limit. */
export function usedTone(share: number): "ok" | "watch" | "bad" {
  return share >= 0.85 ? "bad" : share >= 0.75 ? "watch" : "ok";
}

/** The biggest spending first, each with its share of the total. A month of refunds has no shares. */
export function spendingShares(categories: readonly BudgetCategory[]) {
  const spent = categories.filter(({ kind, logged }) => kind === "Expense" && logged !== 0);
  const total = spent.reduce((sum, { logged }) => sum + Math.max(0, logged), 0);
  return spent
    .map((category) => ({ category, share: total > 0 ? Math.max(0, category.logged) / total : 0 }))
    .sort((a, b) => b.category.logged - a.category.logged);
}

const areaColors = ["peridot", "amethyst", "topaz", "sapphire", "garnet", "aquamarine"].map(
  (name) => `var(--gem-area-${name})`,
);

/** A category keeps its color from month to month. Past six, the rest share a gray and go by name. */
export function categoryColors(categories: readonly BudgetCategory[]): Map<number, string> {
  const ids = categories.filter(({ kind }) => kind === "Expense").map(({ categoryID }) => categoryID);
  return new Map(
    ids.sort((a, b) => a - b).map((id, index) => [id, areaColors[index] ?? "var(--gem-wireframe-field-border)"]),
  );
}

/** A round number at or above every value, for the top of a chart. */
export function chartTop(values: readonly number[]): number {
  const most = Math.max(...values, 0);
  if (most === 0) return 100;
  const step = 10 ** Math.floor(Math.log10(most));
  return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((times) => times * step).find((top) => top >= most) ?? 10 * step;
}

/** What is left, spread over the days that remain with today, or null when that says nothing. */
export function perDay(left: number, month: string, today: string): number | null {
  if (left <= 0 || !today.startsWith(month)) return null;
  const [year, number] = month.split("-").map(Number);
  const days = new Date(year, number, 0).getDate() - Number(today.slice(8, 10)) + 1;
  return Math.floor((left / days) * 100) / 100;
}

/** CSV text. Typed text that a spreadsheet would run as a formula is kept as text. */
export function toCSV(rows: readonly (readonly (string | number)[])[]): string {
  const cell = (value: string | number) => {
    const text = typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** What is left of a category's target, in words. Income counts up to its target, a transfer has none. */
export function leftText({
  kind,
  monthlyAmount,
  logged,
}: Pick<BudgetCategory, "kind" | "monthlyAmount" | "logged">): string {
  if (kind === "Transfer") return "";
  const left = cents(monthlyAmount - logged);
  if (kind === "Income") return left > 0 ? `${money(left)} still to come` : left < 0 ? `${money(-left)} extra` : "";
  if (monthlyAmount === 0 && logged <= 0) return "No target yet";
  return left < 0 ? `${money(-left)} over` : `${money(left)} left`;
}

/** The sentence under the totals. */
export function spendingMessage({ planned, logged }: Budget["spending"]): string {
  const share = usedShare(planned, logged);
  const left = cents(planned - logged);
  if (share === null) {
    return logged > 0
      ? "Set a spending budget to see how much of it is used."
      : "Set a spending budget to track your progress.";
  }
  if (left < 0) return `Over your spending budget by ${money(-left)}.`;
  if (left === 0) return "You've reached your spending budget.";
  if (share >= 0.85) return `Closing in on your spending limit. You have ${money(left)} left.`;
  if (share >= 0.75) return `You've used at least 75% of your spending budget. You have ${money(left)} left.`;
  if (logged === 0) return "No spending counted yet this month.";
  return `You have ${money(left)} left in your spending budget.`;
}

/** An amount typed by hand, such as `1,200.50` or `$40`; null when it isn't one. */
export function readAmount(text: string): number | null {
  const plain = text.replace(/[$,\s]/g, "");
  return /^(\d+\.?\d*|\.\d+)$/.test(plain) ? cents(Number(plain)) : null;
}

export const budgetKinds = (["Expense", "Income", "Transfer"] satisfies BudgetKind[]).map((kind) => ({
  value: kind,
  label: kind,
}));

/** The choices for a transaction's service (#848). Two with the same name also show their type or number. */
export function serviceOptions(services: readonly BudgetService[]) {
  return [
    { value: noService, label: "No service" },
    ...services.map(({ serviceID, name, type }) => ({
      value: String(serviceID),
      label:
        services.filter((other) => other.name === name).length > 1 ? `${name} (${type || `no. ${serviceID}`})` : name,
    })),
  ];
}

/** The choices for the account a transaction was paid from (#859). A closed one shows only where it is already chosen. */
export function accountOptions(accounts: readonly BudgetAccount[], chosen?: number | null) {
  return [
    { value: noAccount, label: "No account" },
    ...accounts
      .filter(({ accountID, isClosed }) => !isClosed || accountID === chosen)
      .map(({ accountID, name, institution }) => ({
        value: String(accountID),
        label:
          accounts.filter((other) => other.name === name).length > 1
            ? `${name} (${institution || `no. ${accountID}`})`
            : name,
      })),
  ];
}

/** A choice's value can't be empty. */
export const noService = "none";
export const noAccount = "none";

/** Where focus goes when a category opens, and when it closes again (#848). */
export const allCategoriesID = "budget-all-categories";
export const categoryLinkID = (categoryID: number) => `budget-category-${categoryID}`;
