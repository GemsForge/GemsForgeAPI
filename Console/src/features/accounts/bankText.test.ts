import { describe, expect, it } from "vitest";
import { approvalText, loginText } from "./bankText";

const links = { loginsUsed: 3, loginLimit: 10, hasOpenPage: false, banks: [] };

describe("bank words (#851)", () => {
  it("says what a login costs before it is used", () => {
    expect(loginText({ ...links, environment: "Production" })).toBe(
      "3 of 10 free logins used. Each bank you link uses one for good, even if you unlink it later.",
    );
    expect(loginText({ ...links, environment: "Production", loginsUsed: 10 })).toContain("may refuse another bank");
    expect(loginText({ ...links, environment: "Sandbox" })).toContain("made-up banks only");
  });

  it("warns two weeks before a permission ends", () => {
    expect(approvalText({ approvalEndsOn: "2031-03-20" }, "2031-03-01")).toBe("");
    expect(approvalText({ approvalEndsOn: "2031-03-20" }, "2031-03-06")).toContain("ends Mar 20, 2031");
    expect(approvalText({}, "2031-03-06")).toBe("");
  });
});
