import { formatDay } from "@gemsforge/engine/table-kit";
import type { FinancialAccountKind } from "@gemsforge/engine/types";
import { readAmount } from "../budget/budgetMath";

/** The groups on the Accounts page (#859), what you have before what you owe. */
export const accountKinds: readonly { value: FinancialAccountKind; label: string; group: string; owed?: boolean }[] = [
  { value: "Cash", label: "Cash", group: "Cash" },
  { value: "Investment", label: "Investment", group: "Investments" },
  { value: "Card", label: "Credit card", group: "Cards", owed: true },
  { value: "Loan", label: "Loan", group: "Loans", owed: true },
];

export const isOwed = (kind: FinancialAccountKind) => Boolean(accountKinds.find(({ value }) => value === kind)?.owed);

export const fullDay = (date: string) => formatDay(date, { month: "short", day: "numeric", year: "numeric" });

/** How old a balance is, such as `3 days ago`. */
export function ageText(date: string, today: string): string {
  const days = Math.round((Date.parse(today) - Date.parse(date)) / 86_400_000);
  if (days < 0) return "later than today";
  return days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
}

/** A balance typed by hand. Unlike a budget amount it can be below zero; null when it isn't an amount. */
export function readBalance(text: string): number | null {
  const plain = text.trim().replace(/^-\s*/, "");
  const amount = readAmount(plain);
  return amount !== null && plain !== text.trim() && amount !== 0 ? -amount : amount;
}

/** The last day of a month (`YYYY-MM`). */
export function monthEnd(month: string): string {
  const [year, number] = month.split("-").map(Number);
  return `${month}-${String(new Date(year, number, 0).getDate()).padStart(2, "0")}`;
}
