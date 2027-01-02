import { describe, expect, it } from "vitest";
import {
  categoryColors,
  chartTop,
  leftText,
  perDay,
  readAmount,
  serviceOptions,
  spendingMessage,
  spendingShares,
  toCSV,
  usedShare,
  usedTone,
} from "./budgetMath";

describe("budget math", () => {
  it("tells two services with one name apart", () => {
    const named = (serviceID: number, name: string, type?: string) => ({ serviceID, name, type });
    const labels = serviceOptions([named(1, "Bank", "Card"), named(2, "Bank"), named(3, "Power")]);
    expect(labels.map(({ label }) => label)).toEqual(["No service", "Bank (Card)", "Bank (no. 2)", "Power"]);
  });

  it("reads an amount the way it is typed", () => {
    expect(readAmount("$1,200.505")).toBe(1200.51);
    expect(readAmount(" 40 ")).toBe(40);
    expect(readAmount(".5")).toBe(0.5);
    for (const text of ["", "-4", "forty", "1e3", "1.2.3"]) expect(readAmount(text)).toBeNull();
  });

  it("changes tone at the sheet's own steps", () => {
    expect([0.749, 0.75, 0.849, 0.85, 2].map(usedTone)).toEqual(["ok", "watch", "watch", "bad", "bad"]);
    expect(usedShare(0, 20)).toBeNull();
  });

  it("says what is left for each kind", () => {
    expect(leftText({ kind: "Expense", monthlyAmount: 100, logged: 25.3 })).toBe("$74.70 left");
    expect(leftText({ kind: "Expense", monthlyAmount: 100, logged: 130 })).toBe("$30.00 over");
    expect(leftText({ kind: "Expense", monthlyAmount: 0, logged: 0 })).toBe("No target yet");
    expect(leftText({ kind: "Income", monthlyAmount: 2000, logged: 500 })).toBe("$1,500.00 still to come");
    expect(leftText({ kind: "Income", monthlyAmount: 2000, logged: 2100 })).toBe("$100.00 extra");
    expect(leftText({ kind: "Transfer", monthlyAmount: 250, logged: 250 })).toBe("");
  });

  it("sums the month up in a sentence", () => {
    const say = (planned: number, logged: number) => spendingMessage({ planned, logged });
    expect(say(0, 0)).toBe("Set a spending budget to track your progress.");
    expect(say(0, 5)).toBe("Set a spending budget to see how much of it is used.");
    expect(say(100, 0)).toBe("No spending counted yet this month.");
    expect(say(100, 20)).toBe("You have $80.00 left in your spending budget.");
    expect(say(100, 75)).toContain("at least 75%");
    expect(say(100, 90)).toContain("Closing in on your spending limit");
    expect(say(100, 100)).toBe("You've reached your spending budget.");
    expect(say(100, 100.1)).toBe("Over your spending budget by $0.10.");
  });

  const category = (categoryID: number, logged: number, kind: "Expense" | "Income" = "Expense") => ({
    categoryID,
    name: `C${categoryID}`,
    kind,
    monthlyAmount: 0,
    logged,
  });

  it("shares out spending, and gives a refund no share", () => {
    const shares = spendingShares([category(1, 25), category(2, 75), category(3, -5), category(4, 90, "Income")]);
    expect(shares.map(({ category: { categoryID }, share }) => [categoryID, share])).toEqual([
      [2, 0.75],
      [1, 0.25],
      [3, 0],
    ]);
    expect(spendingShares([category(1, -5)])[0].share).toBe(0);
  });

  it("keeps a category's color whatever the order", () => {
    const some = [category(3, 1), category(1, 1)];
    expect(categoryColors(some).get(1)).toBe(categoryColors([...some].reverse()).get(1));
  });

  it("puts a round number at the top of a chart", () => {
    expect([0, 90, 310, 4380, 1001].map((most) => chartTop([most]))).toEqual([100, 100, 400, 5000, 1500]);
  });

  it("spreads what is left over the days that remain, only in this month", () => {
    expect(perDay(263, "2031-03", "2031-03-18")).toBe(18.78);
    expect(perDay(10, "2031-03", "2031-03-31")).toBe(10);
    expect(perDay(10, "2031-02", "2031-03-18")).toBeNull();
    expect(perDay(-1, "2031-03", "2031-03-18")).toBeNull();
  });

  it("writes CSV that a spreadsheet won't run", () => {
    expect(
      toCSV([
        ['Say "hi", now', -4.5],
        ["=1+1", "-x"],
      ]),
    ).toBe('"Say ""hi"", now",-4.5\r\n\'=1+1,\'-x\r\n');
  });
});
