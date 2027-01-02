import { describe, expect, it } from "vitest";
import type { BankFilePreview, BankLine } from "@gemsforge/engine/types";
import { categoryOptions, decide, lineGroups, missingText, readText, signedMoney, type Choices } from "./importText";

const line = (number: number, extra: Partial<BankLine> = {}): BankLine => ({
  line: number,
  date: "2031-03-09",
  description: "CORNER MARKET",
  amount: -5,
  status: "New",
  group: "out corner market",
  looksLikeTransfer: false,
  ...extra,
});
const none: Choices = { matches: new Map(), skipped: new Set(), categories: new Map() };
const preview = (lines: BankLine[]): BankFilePreview => ({
  format: "CSV",
  columns: [],
  statements: [],
  lines,
  unread: [],
  key: "k",
});

describe("importText (#850)", () => {
  const lines = [
    line(0),
    line(1, { amount: -7 }),
    line(2, { group: "in pay", amount: 900, categoryID: 2 }),
    line(3, { status: "Imported" }),
    line(4, { status: "Possible", group: "out fuel" }),
  ];

  it("groups lines that read alike, with those that need a category first", () => {
    const groups = lineGroups(lines, none);
    expect(groups.map(({ key, total }) => [key, total])).toEqual([
      ["out corner market", -12],
      ["in pay", 900],
    ]);
  });

  it("counts what is undecided and answers for every open line once it isn't", () => {
    const first = decide(preview(lines), none);
    expect([first.undecided, first.uncategorized, first.adding]).toEqual([1, 2, 1]);
    const done = decide(preview(lines), {
      matches: new Map([[4, "Same"]]),
      skipped: new Set([1]),
      categories: new Map([["out corner market", 1]]),
    });
    expect([done.undecided, done.uncategorized]).toEqual([0, 0]);
    expect(done.decisions).toEqual([
      { line: 0, action: "Add", categoryID: 1 },
      { line: 1, action: "Skip" },
      { line: 2, action: "Add", categoryID: 2 },
      { line: 4, action: "Same" },
    ]);
    const added = decide(preview(lines), { ...none, matches: new Map([[4, "Add"]]) });
    expect(added.groups.map(({ key }) => key)).toContain("out fuel");
  });

  it("says what is missing", () => {
    expect(missingText(0, 0)).toBe("");
    expect(missingText(1, 0)).toBe("Decide about 1 possible match first.");
    expect(missingText(2, 3)).toBe("Decide about 2 possible matches and choose a category for 3 entries first.");
  });

  it("writes money in with a plus sign and lists transfers last", () => {
    expect([signedMoney(5), signedMoney(-5)]).toEqual(["+$5.00", "-$5.00"]);
    const category = (categoryID: number, kind: "Transfer" | "Expense") => ({
      categoryID,
      name: kind,
      kind,
      monthlyAmount: 0,
      logged: 0,
    });
    expect(categoryOptions([category(1, "Transfer"), category(2, "Expense")]).map(({ value }) => value)).toEqual([
      "2",
      "1",
    ]);
  });

  it("reads files in either alphabet", async () => {
    expect(await readText(new Blob(["Café"]))).toBe("Café");
    expect(await readText(new Blob([new Uint8Array([67, 97, 102, 0xe9])]))).toBe("Café");
  });
});
