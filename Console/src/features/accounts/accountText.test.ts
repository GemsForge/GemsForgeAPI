import { describe, expect, it } from "vitest";
import { ageText, monthEnd, readBalance } from "./accountText";

describe("account text", () => {
  it("says how old a balance is", () => {
    expect(ageText("2031-03-01", "2031-03-01")).toBe("today");
    expect(ageText("2031-02-28", "2031-03-01")).toBe("yesterday");
    expect(ageText("2031-01-01", "2031-03-01")).toBe("59 days ago");
    expect(ageText("2031-03-02", "2031-03-01")).toBe("later than today");
  });

  it("reads a balance, which can be below zero", () => {
    expect([" 1,200.50 ", "-$40", "- 3", "-0", "0", "--3", "-", "lots", ""].map(readBalance)).toEqual([
      1200.5,
      -40,
      -3,
      0,
      0,
      null,
      null,
      null,
      null,
    ]);
  });

  it("finds a month's last day", () => {
    expect(["2031-02", "2032-02", "2031-12"].map(monthEnd)).toEqual(["2031-02-28", "2032-02-29", "2031-12-31"]);
  });
});
