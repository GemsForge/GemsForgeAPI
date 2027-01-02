import type { BankLink, BankLinks } from "@gemsforge/engine/types";
import { fullDay } from "./accountText";

/** Plaid never gives a login back, so the page says what the next one costs before it is used (#851). */
export function loginText({ environment, loginsUsed, loginLimit }: BankLinks): string {
  if (environment === "Sandbox") return "This is a test copy: it links Plaid’s made-up banks only, and uses no login.";
  const used = `${loginsUsed} of ${loginLimit} free logins used.`;
  if (loginsUsed >= loginLimit) return `${used} Plaid may refuse another bank or charge for it.`;
  return `${used} Each bank you link uses one for good, even if you unlink it later.`;
}

/** When a bank was last up to date, in the reader's own time. */
export function updatedText(updatedAt?: string | null): string {
  if (!updatedAt) return "Not updated yet";
  const time = new Date(updatedAt).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return `Updated ${time}`;
}

const warnDays = 14;

/** A permission that ends soon is worth renewing before entries stop coming. */
export function approvalText({ approvalEndsOn }: Pick<BankLink, "approvalEndsOn">, today: string): string {
  if (!approvalEndsOn) return "";
  const days = Math.round((Date.parse(approvalEndsOn) - Date.parse(today)) / 86_400_000);
  return days <= warnDays ? `The bank’s permission ends ${fullDay(approvalEndsOn)}. Approve it again to keep it.` : "";
}

/** What a bank's link means for one account: where it comes from, what is wrong, and what waits. */
export function linkFor(links: BankLinks | undefined, accountID: number) {
  for (const bank of links?.banks ?? []) {
    const account = bank.accounts.find((option) => option.accountID === accountID);
    if (account) return { bank, account };
  }
  return null;
}
