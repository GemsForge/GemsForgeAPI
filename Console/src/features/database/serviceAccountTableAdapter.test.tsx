import { isValidElement } from "react";
import { describe, expect, it } from "vitest";
import type { ServiceAccount } from "@gemsforge/engine/types";
import { AccountNumberReveal } from "../service-accounts/AccountNumberReveal";
import { createServiceAccountTableAdapter } from "./recordTableAdapters";

const account = { id: 7, service: "Internet", accountNumber: "••••7890" } as ServiceAccount;
const accountNumber = createServiceAccountTableAdapter(() => null)
  .getPropertyDefinitions()
  .find((property) => property.id === "accountNumber")!;

describe("service account table adapter", () => {
  it("shows the masked account number with Reveal and keeps the raw value masked (#686)", () => {
    const value = accountNumber.getValue(account);
    expect(value.raw).toBe("••••7890");
    expect(value.display).toBe("••••7890");
    expect(isValidElement(value.action) && value.action.type).toBe(AccountNumberReveal);
  });

  it("shows a dash and no Reveal when there is no account number", () => {
    const value = accountNumber.getValue({ ...account, accountNumber: null });
    expect(value.display).toBe("—");
    expect(value.action).toBeUndefined();
  });
});
