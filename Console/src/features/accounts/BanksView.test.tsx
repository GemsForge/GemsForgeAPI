import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TamaguiProvider } from "tamagui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import { api, APIError } from "@gemsforge/engine/api";
import { AuthProvider } from "@gemsforge/engine/auth/AuthProvider";
import { clearSession, saveSession } from "@gemsforge/engine/auth/session";
import type { BankFilePreview, BankLink, BankLinks, Budget, FinanceOverview } from "@gemsforge/engine/types";
import { AppRoutes } from "../../routes/AppRoutes";

// A made-up bank, accounts and amounts only (#851).
const bank: BankLink = {
  bankLinkID: 7,
  institution: "First Made-up Bank",
  environment: "Production",
  updatedAt: "2031-03-09T12:00:00Z",
  needsApproval: false,
  accounts: [
    { bankLinkAccountID: 70, name: "Checking 0001", kind: "Cash", accountID: 1, waiting: 2, pending: 1 },
    { bankLinkAccountID: 71, name: "Rewards card 0002", kind: "Card", waiting: 1, pending: 0 },
  ],
};
const links: BankLinks = {
  environment: "Production",
  loginsUsed: 1,
  loginLimit: 10,
  hasOpenPage: false,
  banks: [bank],
};
const waiting: BankFilePreview = {
  format: "Bank",
  columns: [],
  statements: [],
  lines: [
    {
      line: 0,
      date: "2031-03-09",
      description: "CORNER MARKET",
      amount: -5,
      status: "New",
      group: "out corner market",
      categoryID: 1,
      looksLikeTransfer: false,
    },
    {
      line: 1,
      date: "2031-03-08",
      description: "RIVER CINEMA",
      amount: -12,
      status: "New",
      group: "out river cinema",
      categoryID: 1,
      looksLikeTransfer: false,
    },
  ],
  unread: [],
  key: "key-1",
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearSession();
});

function setup(answer: BankLinks = links, path = "/accounts/banks") {
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(api, "getHealth").mockResolvedValue(true);
  vi.spyOn(api, "listTables").mockResolvedValue([]);
  vi.spyOn(api, "getSchemaPageTables").mockResolvedValue({ tables: [], availableTables: [] });
  const worth = { month: "2031-03", cash: 0, invested: 0, cards: 0, loans: 0, netWorth: 0 };
  vi.spyOn(api, "getFinanceOverview").mockResolvedValue({
    total: worth,
    history: [worth],
    accounts: [
      { accountID: 1, name: "Everyday", kind: "Cash" },
      { accountID: 2, name: "Blue card", kind: "Card" },
    ],
  } as FinanceOverview);
  vi.spyOn(api, "listAccountBalances").mockResolvedValue([]);
  vi.spyOn(api, "getBudget").mockResolvedValue({
    categories: [{ categoryID: 1, name: "Groceries", kind: "Expense", monthlyAmount: 0, logged: 0 }],
    services: [],
  } as unknown as Budget);
  const list = vi.spyOn(api, "listBankLinks").mockResolvedValue(answer);
  vi.spyOn(api, "getWaitingBankLines").mockResolvedValue(waiting);
  saveSession({ token: "test-session", expiresAt: "2099-01-01T00:00:00Z" });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <AuthProvider>
          <MemoryRouter initialEntries={[path]}>
            <AppRoutes />
          </MemoryRouter>
        </AuthProvider>
      </TamaguiProvider>
    </QueryClientProvider>,
  );
  return { list };
}

const card = (name: string) => screen.findByRole("region", { name }, { timeout: 4000 });

describe("BanksView (#851)", () => {
  it("says what a login costs, then links a bank on Plaid's own page", async () => {
    setup({ ...links, banks: [] });
    const open = vi.spyOn(api, "openBankLinkPage").mockResolvedValue({ url: "https://plaid.example/page" });
    const finish = vi.spyOn(api, "finishBankLinkPage").mockResolvedValue({ state: "Waiting" });
    const start = await card("Link a bank");
    expect(start).toHaveTextContent("1 of 10 free logins used. Each bank you link uses one for good");
    fireEvent.click(within(start).getByRole("button", { name: "Link a bank" }));
    const link = await screen.findByRole("link", { name: "Open Plaid’s page" });
    expect(link).toHaveAttribute("href", "https://plaid.example/page");
    expect(link).toHaveAttribute("target", "_blank");
    expect(open).toHaveBeenCalledWith(undefined);

    fireEvent.click(screen.getByRole("button", { name: "I’m done at Plaid" }));
    expect(await screen.findByText("Plaid is still waiting for you to finish there.")).toBeInTheDocument();
    finish.mockResolvedValue({ state: "Linked" });
    fireEvent.click(screen.getByRole("button", { name: "I’m done at Plaid" }));
    expect(await screen.findByText(/Your bank is linked/)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Open Plaid’s page" })).not.toBeInTheDocument();
  });

  it("works without a Plaid account", async () => {
    setup({ ...links, banks: [], missing: "Save your Plaid keys on this Mac to link a bank." });
    const start = await card("Link a bank");
    expect(start).toHaveTextContent("Save your Plaid keys on this Mac to link a bank.");
    expect(within(start).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "import a file" })).toHaveAttribute("href", "/accounts/import");
  });

  it("matches a bank's account to one that isn't filled yet", async () => {
    setup();
    const match = vi.spyOn(api, "matchBankLinkAccount").mockResolvedValue(undefined);
    const region = await card("First Made-up Bank");
    fireEvent.click(within(region).getByRole("combobox", { name: "Account that Rewards card 0002 fills" }));
    expect(screen.queryByRole("option", { name: "Everyday" })).not.toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("option", { name: "Blue card" }), { key: "Enter" });
    await waitFor(() => expect(match).toHaveBeenCalledWith(71, { accountID: 2 }));
    expect(await screen.findByText("Rewards card 0002 fills Blue card.")).toBeInTheDocument();
  });

  it("shows what is wrong and asks the same bank to be approved again", async () => {
    setup({ ...links, banks: [{ ...bank, problem: "The bank wants you to approve again.", needsApproval: true }] });
    const open = vi.spyOn(api, "openBankLinkPage").mockResolvedValue({ url: "https://plaid.example/page" });
    const region = await card("First Made-up Bank");
    expect(region).toHaveTextContent(
      "Needs attention. The bank wants you to approve again. What you have stays as it was.",
    );
    fireEvent.click(within(region).getByRole("button", { name: "Approve again" }));
    await waitFor(() => expect(open).toHaveBeenCalledWith(7));
  });

  it("reads the bank again after an update that failed", async () => {
    const { list } = setup();
    vi.spyOn(api, "updateBankLink").mockRejectedValue(new APIError("The bank wants you to approve again.", 424));
    const region = await card("First Made-up Bank");
    const before = list.mock.calls.length;
    fireEvent.click(within(region).getByRole("button", { name: "Update now: First Made-up Bank" }));
    await waitFor(() => expect(list.mock.calls.length).toBeGreaterThan(before));
    expect(screen.getByText("The bank wants you to approve again.")).toBeInTheDocument();
  });

  it("unlinks only after a second yes that names the cost", async () => {
    setup();
    const unlink = vi.spyOn(api, "unlinkBank").mockResolvedValue(undefined);
    const region = await card("First Made-up Bank");
    fireEvent.click(within(region).getByRole("button", { name: "Unlink First Made-up Bank" }));
    const question = within(region).getByRole("group", { name: "Unlink First Made-up Bank" });
    expect(question).toHaveTextContent("Your accounts, balances and entries stay.");
    expect(question).toHaveTextContent("uses up one more login");
    expect(unlink).not.toHaveBeenCalled();
    fireEvent.click(within(question).getByRole("button", { name: "Yes, unlink it" }));
    await waitFor(() => expect(unlink).toHaveBeenCalledWith(7, expect.anything()));
  });

  it("saves the decisions about waiting entries", async () => {
    setup(links, "/accounts/banks?review=1");
    const save = vi.spyOn(api, "saveWaitingBankLines").mockResolvedValue(undefined);
    expect(await screen.findByRole("heading", { name: "2 entries wait in Everyday" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: /RIVER CINEMA/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(1, {
        key: "key-1",
        decisions: [
          { line: 0, action: "Add", categoryID: 1 },
          { line: 1, action: "Skip" },
        ],
      }),
    );
  });

  it("tells the account's own page what waits and what is wrong", async () => {
    setup(
      { ...links, banks: [{ ...bank, problem: "The bank isn't answering Plaid right now." }] },
      "/accounts?account=1",
    );
    expect(await screen.findByText(/from First Made-up Bank/)).toBeInTheDocument();
    expect(screen.getByText(/The bank isn't answering Plaid right now/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "2 entries wait for you" })).toHaveAttribute(
      "href",
      "/accounts/banks?review=1",
    );
  });
});
