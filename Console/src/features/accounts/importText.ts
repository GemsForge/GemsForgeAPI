import type {
  BankFileLayout,
  BankFilePreview,
  BankLine,
  BankLineDecision,
  BudgetCategory,
} from "@gemsforge/engine/types";
import { money } from "../budget/budgetMath";

/** What the owner has decided about a file's lines (#850). Anything left undecided stays out of these maps. */
export interface Choices {
  /** A possible match: the same entry, or one more to add. */
  matches: ReadonlyMap<number, "Same" | "Add">;
  /** Lines left out of the import. */
  skipped: ReadonlySet<number>;
  /** A category for every line that reads alike. */
  categories: ReadonlyMap<string, number>;
}

export const noChoices: Choices = { matches: new Map(), skipped: new Set(), categories: new Map() };

/** A button that goes away when its question opens hands its focus to the question. */
export const focusOnMount = (element: HTMLElement | null) => element?.focus();

/** Lines that read alike, which share one category. */
export interface LineGroup {
  key: string;
  lines: BankLine[];
  total: number;
  categoryID?: number;
  serviceID?: number | null;
  looksLikeTransfer: boolean;
}

/** The lines to add, in groups. Those with no suggested category come first, then the biggest. */
export function lineGroups(lines: readonly BankLine[], { matches, categories }: Choices): LineGroup[] {
  const groups = new Map<string, BankLine[]>();
  for (const line of lines) {
    if (line.status === "New" || (line.status === "Possible" && matches.get(line.line) === "Add")) {
      groups.set(line.group, [...(groups.get(line.group) ?? []), line]);
    }
  }
  return [...groups]
    .map(([key, lines]) => ({
      key,
      lines,
      total: Math.round(lines.reduce((sum, { amount }) => sum + amount, 0) * 100) / 100,
      categoryID: categories.get(key) ?? lines[0].categoryID ?? undefined,
      serviceID: lines[0].serviceID,
      looksLikeTransfer: lines[0].looksLikeTransfer,
    }))
    .sort(
      (a, b) =>
        Number(a.lines[0].categoryID != null) - Number(b.lines[0].categoryID != null) ||
        Math.abs(b.total) - Math.abs(a.total),
    );
}

/** One answer for every line that isn't already here, or what is still missing. */
export function decide(preview: BankFilePreview, choices: Choices) {
  const groups = lineGroups(preview.lines, choices);
  const categoryOf = new Map(groups.flatMap(({ lines, categoryID }) => lines.map(({ line }) => [line, categoryID])));
  const decisions: BankLineDecision[] = [];
  let undecided = 0;
  let uncategorized = 0;
  for (const { line, status } of preview.lines) {
    if (status === "Imported") continue;
    const match = choices.matches.get(line);
    if (choices.skipped.has(line)) decisions.push({ line, action: "Skip" });
    else if (status === "Possible" && !match) undecided += 1;
    else if (match === "Same") decisions.push({ line, action: "Same" });
    else {
      const categoryID = categoryOf.get(line);
      if (categoryID === undefined) uncategorized += 1;
      else decisions.push({ line, action: "Add", categoryID });
    }
  }
  const count = (action: BankLineDecision["action"]) =>
    decisions.filter((decision) => decision.action === action).length;
  return { groups, decisions, undecided, uncategorized, adding: count("Add"), matching: count("Same") };
}

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** Money in has a plus sign, so the direction never depends on color. */
export const signedMoney = (amount: number) => (amount > 0 ? `+${money(amount)}` : money(amount));

/** What keeps the import from starting, in words. */
export function missingText(undecided: number, uncategorized: number): string {
  const parts = [
    ...(undecided ? [`decide about ${plural(undecided, "possible match", "possible matches")}`] : []),
    ...(uncategorized ? [`choose a category for ${plural(uncategorized, "entry", "entries")}`] : []),
  ];
  const text = parts.join(" and ");
  return text ? `${text[0].toUpperCase()}${text.slice(1)} first.` : "";
}

/** Categories by kind, so a transfer is easy to find. */
export function categoryOptions(categories: readonly BudgetCategory[]) {
  return (["Expense", "Income", "Transfer"] as const).flatMap((kind) =>
    categories
      .filter((category) => category.kind === kind)
      .map(({ categoryID, name }) => ({
        value: String(categoryID),
        label: name,
        group: kind === "Expense" ? "Spending" : kind,
      })),
  );
}

/** The parts of a CSV layout that hold a column, in the order a person reads them. */
export const layoutFields: readonly { key: Exclude<keyof BankFileLayout, "flipsSigns">; label: string }[] = [
  { key: "date", label: "Date" },
  { key: "description", label: "Description" },
  { key: "amount", label: "Amount" },
  { key: "moneyOut", label: "Money out" },
  { key: "moneyIn", label: "Money in" },
  { key: "direction", label: "Debit or credit" },
  { key: "balance", label: "Balance" },
];

/** Most banks write UTF-8. Older QFX files use the Windows alphabet, which UTF-8 can't read. */
export async function readText(file: Blob): Promise<string> {
  const bytes = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error ?? new Error("The file couldn't be read."));
    reader.readAsArrayBuffer(file);
  });
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
