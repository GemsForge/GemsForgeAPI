import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TamaguiProvider } from "tamagui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import { api, APIError, type WorkspaceTable } from "@gemsforge/engine/api";
import { AuthProvider } from "@gemsforge/engine/auth/AuthProvider";
import { clearSession, saveSession } from "@gemsforge/engine/auth/session";
import type { FinanceOverview, FinancialAccount, NetWorth } from "@gemsforge/engine/types";
import { AppRoutes } from "../../routes/AppRoutes";

// Made-up accounts and amounts only (#859).
const worth = (month: string, cash: number): NetWorth => ({
  month,
  cash,
  invested: 1000,
  cards: 40,
  loans: 500,
  netWorth: cash + 460,
});
const accounts: FinancialAccount[] = [
  { accountID: 2, name: "Blue card", kind: "Card", balance: 40, balanceDate: "2031-03-05" },
  {
    accountID: 1,
    name: "Everyday",
    institution: "Lantern Bank",
    kind: "Cash",
    balance: 300,
    balanceDate: "2031-03-31",
  },
  { accountID: 3, name: "New savings", kind: "Cash" },
  { accountID: 4, name: "Old savings", kind: "Cash", closedOn: "2031-03-04", balance: 80, balanceDate: "2031-01-10" },
];
const overview = (month: string, extra: Partial<FinanceOverview> = {}): FinanceOverview => ({
  total: worth(month, 300),
  accounts,
  history: [worth("2031-02", 100), worth("2031-03", 300)],
  ...extra,
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearSession();
});

function setup(path = "/accounts?month=2031-03", read = (month: string) => Promise.resolve(overview(month))) {
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(api, "getHealth").mockResolvedValue(true);
  vi.spyOn(api, "listTables").mockResolvedValue([
    { tableID: "T-accounts", physicalName: "FinancialAccounts", title: "Accounts" } as WorkspaceTable,
  ]);
  vi.spyOn(api, "getSchemaPageTables").mockResolvedValue({ tables: [], availableTables: [] });
  const relations = vi.spyOn(api, "getRecordRelations").mockResolvedValue([]);
  const getOverview = vi.spyOn(api, "getFinanceOverview").mockImplementation(read);
  vi.spyOn(api, "listAccountBalances").mockResolvedValue([
    { balanceID: 12, date: "2031-03-31", amount: 300 },
    { balanceID: 11, date: "2031-02-10", amount: 100 },
  ]);
  const create = vi.spyOn(api, "createFinancialAccount").mockResolvedValue({} as FinancialAccount);
  const update = vi.spyOn(api, "updateFinancialAccount").mockResolvedValue(undefined);
  const setBalance = vi.spyOn(api, "setAccountBalance").mockResolvedValue(undefined);
  const removeBalance = vi.spyOn(api, "removeAccountBalance").mockResolvedValue(undefined);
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
  return { getOverview, relations, create, update, setBalance, removeBalance };
}

const lazyScreen = { timeout: 5000 };

// The whole app loads with the first screen, which is slow when every test file runs at once.
describe("accounts page", { timeout: 15_000 }, () => {
  it("shows net worth and each group, with closed accounts apart", async () => {
    const { getOverview } = setup();
    const lead = await screen.findByRole("region", { name: "Net worth" }, lazyScreen);
    expect(within(lead).getByText("$760.00")).toBeTruthy();
    expect(within(lead).getByText("-$500.00")).toBeTruthy();
    const trend = screen.getByRole("region", { name: "Have and owe" });
    expect(within(trend).getByRole("row", { name: "Feb 2031 $1,100.00 $540.00 $560.00", hidden: true })).toBeTruthy();
    const cash = screen.getByRole("region", { name: "Cash" });
    expect(within(cash).getByText("No balance yet")).toBeTruthy();
    expect(within(cash).queryByText("Old savings")).toBeNull();
    expect(within(screen.getByRole("region", { name: "Cards" })).getByText("$40.00 owed")).toBeTruthy();
    expect(
      within(screen.getByRole("region", { name: "Closed accounts" })).getByText("Closed Mar 4, 2031"),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Previous month" }));
    expect(await screen.findByRole("heading", { name: "February 2031" })).toBeTruthy();
    await waitFor(() => expect(getOverview.mock.lastCall?.[0]).toBe("2031-02"));
    // It was still open then.
    expect(screen.queryByRole("region", { name: "Closed accounts" })).toBeNull();
  });

  it("opens an account, saves and removes a balance, and puts focus back on its name afterwards", async () => {
    const { relations, setBalance, removeBalance } = setup();
    const cash = await screen.findByRole("region", { name: "Cash" }, lazyScreen);
    fireEvent.click(within(cash).getByRole("link", { name: "Everyday" }));
    const back = await screen.findByRole("link", { name: "All accounts" });
    await waitFor(() => expect(document.activeElement).toBe(back));
    await waitFor(() => expect(relations).toHaveBeenCalledWith("T-accounts", "1", expect.anything()));

    const form = screen.getByRole("form", { name: "Balance of Everyday" });
    fireEvent.click(within(form).getByRole("button", { name: "Save balance" }));
    expect(await within(form).findByText("Enter an amount, such as 250.")).toBeTruthy();
    expect(setBalance).not.toHaveBeenCalled();
    fireEvent.change(within(form).getByRole("textbox", { name: /Balance/ }), { target: { value: "-1,250.5" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save balance" }));
    expect(await screen.findByText("Everyday is at -$1,250.50 on Mar 31, 2031.")).toBeTruthy();
    expect(setBalance).toHaveBeenCalledWith(1, { date: "2031-03-31", amount: -1250.5 });

    fireEvent.click(await screen.findByRole("button", { name: "Remove the balance of Feb 10, 2031" }));
    expect(await screen.findByText("Removed the balance of Feb 10, 2031.")).toBeTruthy();
    expect(removeBalance).toHaveBeenCalledWith(1, 11);

    fireEvent.click(screen.getByRole("link", { name: "All accounts" }));
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Everyday"));
  });

  it("closes an account and opens it again", async () => {
    const { update } = setup("/accounts?month=2031-03&account=1");
    const open = () => fireEvent.click(screen.getByRole("button", { name: "Edit account" }));
    await screen.findByRole("link", { name: "All accounts" }, lazyScreen);
    open();
    const form = await screen.findByRole("form", { name: "Edit Everyday" });
    fireEvent.change(within(form).getByLabelText("Closed on"), { target: { value: "2031-03-20" } });
    fireEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("Everyday is closed from Mar 20, 2031. Its balances and transactions are kept."),
    ).toBeTruthy();
    expect(update).toHaveBeenCalledWith(1, {
      name: "Everyday",
      institution: "Lantern Bank",
      kind: "Cash",
      closedOn: "2031-03-20",
    });
    expect(screen.queryByRole("form", { name: "Edit Everyday" })).toBeNull();
  });

  it("adds the first account, and shows the API's own reason when it refuses", async () => {
    const { create } = setup("/accounts", (month) => Promise.resolve(overview(month, { accounts: [] })));
    const form = await screen.findByRole("form", { name: "Add an account" }, lazyScreen);
    fireEvent.click(within(form).getByRole("button", { name: "Add account" }));
    expect(await within(form).findByText("Enter a name.")).toBeTruthy();
    expect(create).not.toHaveBeenCalled();
    create.mockRejectedValueOnce(new APIError("Leave out the account or card number.", 422));
    fireEvent.change(within(form).getByRole("textbox", { name: /Account name/ }), { target: { value: " Blue card " } });
    fireEvent.click(within(form).getByRole("combobox", { name: "Group" }));
    fireEvent.keyDown(await screen.findByRole("option", { name: "Credit card" }), { key: "Enter" });
    fireEvent.click(within(form).getByRole("button", { name: "Add account" }));
    expect(await screen.findByText("Leave out the account or card number.")).toBeTruthy();
    fireEvent.click(within(form).getByRole("button", { name: "Add account" }));
    expect(await screen.findByText("Added Blue card.")).toBeTruthy();
    expect(create).toHaveBeenLastCalledWith({ name: "Blue card", institution: null, kind: "Card", closedOn: null });
  });

  it("says when the database needs its update", async () => {
    setup("/accounts", () => Promise.reject(new APIError("This database needs its update.", 503)));
    expect(await screen.findByText("Your database needs its update", {}, lazyScreen)).toBeTruthy();
  });
});
