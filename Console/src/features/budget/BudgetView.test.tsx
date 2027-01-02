import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TamaguiProvider } from "tamagui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import { api, APIError } from "@gemsforge/engine/api";
import { AuthProvider } from "@gemsforge/engine/auth/AuthProvider";
import { clearSession, saveSession } from "@gemsforge/engine/auth/session";
import { today } from "@gemsforge/engine/table-kit";
import type { Budget, ExpenseTransaction } from "@gemsforge/engine/types";
import { AppRoutes } from "../../routes/AppRoutes";

// Made-up categories and amounts only (#846).
const budget = (month: string, extra: Partial<Budget> = {}): Budget => ({
  month,
  spending: { planned: 300, logged: 240 },
  income: { planned: 2000, logged: 1000 },
  categories: [
    { categoryID: 1, name: "Groceries", kind: "Expense", monthlyAmount: 300, logged: 240 },
    { categoryID: 2, name: "Pay", kind: "Income", monthlyAmount: 2000, logged: 1000 },
  ],
  transactions: [
    { transactionID: "TRX-0002", date: "2031-03-14", item: "Payday", categoryID: 2, amount: 1000 },
    { transactionID: "TRX-0001", date: "2031-03-02", item: "Market", categoryID: 1, amount: 240 },
  ],
  history: [
    { month: "2031-02", spending: 310, income: 2000, categories: [{ categoryID: 1, logged: 310 }] },
    {
      month: "2031-03",
      spending: 240,
      income: 1000,
      categories: [
        { categoryID: 1, logged: 240 },
        { categoryID: 2, logged: 1000 },
      ],
    },
  ],
  uncounted: 1,
  services: [
    { serviceID: 70, name: "Lantern Power" },
    { serviceID: 71, name: "Rent portal", type: "Housing" },
  ],
  accounts: [],
  ...extra,
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearSession();
});

function setup(path = "/budget?month=2031-03", read = (month: string) => Promise.resolve(budget(month))) {
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(api, "getHealth").mockResolvedValue(true);
  vi.spyOn(api, "listTables").mockResolvedValue([]);
  vi.spyOn(api, "getSchemaPageTables").mockResolvedValue({ tables: [], availableTables: [] });
  const getBudget = vi.spyOn(api, "getBudget").mockImplementation(read);
  const setBudgetTarget = vi.spyOn(api, "setBudgetTarget").mockResolvedValue(undefined);
  const setService = vi.spyOn(api, "setBudgetService").mockResolvedValue(undefined);
  const log = vi.spyOn(api, "logBudgetTransaction").mockResolvedValue({} as ExpenseTransaction);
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
  return { getBudget, setBudgetTarget, setService, log };
}

const lazyScreen = { timeout: 5000 };

// The whole app loads with the first screen, which is slow when every test file runs at once.
describe("budget page", { timeout: 15_000 }, () => {
  it("shows a month's totals and each category, and opens the next month", async () => {
    const { getBudget } = setup();
    expect(await screen.findByRole("heading", { name: "March 2031" }, lazyScreen)).toBeTruthy();
    const left = await screen.findByRole("region", { name: "Left to spend" });
    expect(within(left).getByText("$60.00")).toBeTruthy();
    expect(within(left).getByText(/at least 75% of your spending budget/)).toBeTruthy();
    const trend = screen.getByRole("region", { name: "Income and spending" });
    expect(within(trend).getByText("$760.00")).toBeTruthy();
    expect(within(trend).getByRole("row", { name: "Feb 2031 $2,000.00 $310.00", hidden: true })).toBeTruthy();
    expect(screen.getByRole("meter", { name: "Groceries used" }).getAttribute("aria-valuetext")).toBe("80%");
    expect(screen.getByText("$1,000.00 still to come")).toBeTruthy();
    expect(screen.getByText(/1 transaction isn't counted in any month/)).toBeTruthy();
    const entries = screen.getByRole("region", { name: "Transactions" });
    expect(within(entries).getByRole("row", { name: /^Mar 2 Market Groceries -\$240\.00/ })).toBeTruthy();
    expect(within(entries).getByRole("link", { name: "Payday" }).getAttribute("href")).toBe(
      "/transactions/record/TRX-0002",
    );

    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(await screen.findByRole("heading", { name: "April 2031" })).toBeTruthy();
    await waitFor(() => expect(getBudget.mock.lastCall?.[0]).toBe("2031-04"));
  });

  it("opens a category from the table, keeps it on the next month, and closes it again", async () => {
    setup();
    const where = await screen.findByRole("region", { name: "Where the money went" }, lazyScreen);
    fireEvent.click(within(where).getByRole("link", { name: "Groceries" }));
    const entries = await screen.findByRole("region", { name: "Groceries transactions" });
    expect(within(entries).getByText("Market")).toBeTruthy();
    expect(within(entries).queryByText("Payday")).toBeNull();
    expect(screen.getByRole("region", { name: "Groceries over time" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(await screen.findByRole("heading", { name: "April 2031" })).toBeTruthy();
    expect(await screen.findByRole("region", { name: "Groceries transactions" })).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "All categories" }));
    expect(await screen.findByRole("region", { name: "Transactions" })).toBeTruthy();
  });

  it("opens a category from its name in the Budget card, and puts focus back on it afterwards", async () => {
    setup();
    const card = await screen.findByRole("region", { name: "Budget" }, lazyScreen);
    fireEvent.click(within(card).getByRole("link", { name: "Groceries" }));
    expect(await screen.findByRole("region", { name: "Groceries transactions" })).toBeTruthy();
    const back = screen.getByRole("link", { name: "All categories" });
    await waitFor(() => expect(document.activeElement).toBe(back));

    fireEvent.click(back);
    const again = await screen.findByRole("region", { name: "Budget" });
    await waitFor(() => expect(document.activeElement).toBe(within(again).getByRole("link", { name: "Groceries" })));
  });

  it("downloads what the transactions table shows", async () => {
    let file: Blob | undefined;
    vi.stubGlobal(
      "URL",
      Object.assign(URL, { createObjectURL: (blob: Blob) => ((file = blob), "blob:x"), revokeObjectURL() {} }),
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    setup("/budget?month=2031-03&category=1");
    fireEvent.click(await screen.findByRole("button", { name: "Download transactions" }, lazyScreen));
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toBe("transactions-2031-03-groceries.csv");
    expect(await file?.text()).toContain(
      "Date,Description,Category,Kind,Amount,Service,Account\r\n2031-03-02,Market,Groceries,Expense,-240,,\r\n",
    );
  });

  it("opens this month when the address names none or a wrong one", async () => {
    const { getBudget } = setup("/budget?month=2031-13");
    await screen.findByRole("region", { name: "Left to spend" }, lazyScreen);
    expect(getBudget.mock.calls[0][0]).toBe(today().slice(0, 7));
  });

  it("saves a target once, and keeps the page when it isn't an amount", async () => {
    const { setBudgetTarget } = setup();
    fireEvent.click(await screen.findByRole("button", { name: "Edit Groceries" }, lazyScreen));
    const field = screen.getByRole("textbox", { name: "Monthly target for Groceries" });
    fireEvent.change(field, { target: { value: "lots" } });
    fireEvent.blur(field);
    expect(await screen.findByText("Enter an amount, such as 250.")).toBeTruthy();
    expect(setBudgetTarget).not.toHaveBeenCalled();

    fireEvent.change(field, { target: { value: "1,250.5" } });
    fireEvent.submit(screen.getByRole("form", { name: "Target for Groceries" }));
    fireEvent.blur(field);
    expect(await screen.findByText("Groceries is planned at $1,250.50 a month.")).toBeTruthy();
    expect(setBudgetTarget.mock.calls).toEqual([[1, { monthlyAmount: 1250.5 }]]);
  });

  it("logs a transaction in the month on screen", async () => {
    const { log } = setup();
    fireEvent.click(await screen.findByRole("button", { name: "Log money" }, lazyScreen));
    const form = await screen.findByRole("form", { name: "Log money in or out" });
    expect(document.activeElement).toBe(within(form).getByRole("textbox", { name: /Description/ }));
    fireEvent.click(within(form).getByRole("button", { name: "Log it" }));
    expect(await within(form).findByText("Enter a description.")).toBeTruthy();
    expect(within(form).getByText("Enter an amount above zero.")).toBeTruthy();
    expect(log).not.toHaveBeenCalled();

    fireEvent.change(within(form).getByRole("textbox", { name: /Description/ }), { target: { value: " Market " } });
    fireEvent.change(within(form).getByRole("textbox", { name: /Amount/ }), { target: { value: "12.40" } });
    fireEvent.click(within(form).getByRole("button", { name: "Log it" }));
    expect(await screen.findByText("Logged $12.40 to Groceries on March 1, 2031.")).toBeTruthy();
    expect(log).toHaveBeenCalledWith({ date: "2031-03-01", item: "Market", categoryID: 1, amount: 12.4 });

    fireEvent.change(within(form).getByRole("textbox", { name: /Description/ }), { target: { value: "Returned" } });
    fireEvent.change(within(form).getByRole("textbox", { name: /Amount/ }), { target: { value: "5" } });
    fireEvent.click(within(form).getByRole("checkbox", { name: "Refund" }));
    fireEvent.click(within(form).getByRole("button", { name: "Log it" }));
    expect(await screen.findByText("Logged a refund of $5.00 to Groceries on March 1, 2031.")).toBeTruthy();
    expect(log).toHaveBeenLastCalledWith({ date: "2031-03-01", item: "Returned", categoryID: 1, amount: -5 });
    expect(within(form).getByRole<HTMLInputElement>("checkbox", { name: "Refund" }).checked).toBe(false);
  });

  it("opens a transaction's service, and chooses, changes and clears it", async () => {
    const linked = (month: string) =>
      budget(month, {
        transactions: [{ ...budget(month).transactions[1], serviceID: 71 }, budget(month).transactions[0]],
      });
    const { setService } = setup(undefined, (month) => Promise.resolve(linked(month)));
    const entries = await screen.findByRole("region", { name: "Transactions" }, lazyScreen);
    expect(within(entries).getByRole("link", { name: "Market" }).getAttribute("href")).toBe(
      "/service-accounts/record/71",
    );
    expect(within(entries).getByText("Rent portal")).toBeTruthy();
    expect(within(entries).getByRole("link", { name: "Payday" }).getAttribute("href")).toBe(
      "/transactions/record/TRX-0002",
    );

    fireEvent.click(within(entries).getByRole("button", { name: "Service for Market" }));
    expect(within(entries).getByRole("link", { name: "Open this transaction" }).getAttribute("href")).toBe(
      "/transactions/record/TRX-0001",
    );
    const choose = async (name: string) => {
      fireEvent.click(within(entries).getByRole("combobox", { name: "Service Market belongs to" }));
      fireEvent.keyDown(await screen.findByRole("option", { name }), { key: "Enter" });
    };
    await choose("Lantern Power");
    expect(await screen.findByText("Market now opens Lantern Power.")).toBeTruthy();
    await choose("No service");
    expect(await screen.findByText("Market has no service now.")).toBeTruthy();
    expect(setService.mock.calls).toEqual([
      ["TRX-0001", 70],
      ["TRX-0001", null],
    ]);
  });

  it("logs money with a service", async () => {
    const { log } = setup();
    fireEvent.click(await screen.findByRole("button", { name: "Log money" }, lazyScreen));
    const form = await screen.findByRole("form", { name: "Log money in or out" });
    fireEvent.change(within(form).getByRole("textbox", { name: /Description/ }), { target: { value: "Rent" } });
    fireEvent.change(within(form).getByRole("textbox", { name: /Amount/ }), { target: { value: "900" } });
    fireEvent.click(within(form).getByRole("combobox", { name: "Service" }));
    fireEvent.keyDown(await screen.findByRole("option", { name: "Rent portal" }), { key: "Enter" });
    fireEvent.click(within(form).getByRole("button", { name: "Log it" }));
    await waitFor(() =>
      expect(log).toHaveBeenCalledWith({
        date: "2031-03-01",
        item: "Rent",
        categoryID: 1,
        amount: 900,
        serviceID: 71,
      }),
    );
  });

  it("opens the account a transaction was paid from, and chooses another", async () => {
    const accounts = [
      { accountID: 5, name: "Everyday", isClosed: false },
      { accountID: 6, name: "Blue card", isClosed: false },
      { accountID: 7, name: "Old savings", isClosed: true },
    ];
    const [payday, market] = budget("2031-03").transactions;
    const { log } = setup(undefined, (month) =>
      Promise.resolve(budget(month, { accounts, transactions: [{ ...market, accountID: 5 }, payday] })),
    );
    const setAccount = vi.spyOn(api, "setBudgetAccount").mockResolvedValue(undefined);
    const entries = await screen.findByRole("region", { name: "Transactions" }, lazyScreen);
    expect(within(entries).getByRole("link", { name: "Everyday" }).getAttribute("href")).toBe("/accounts?account=5");

    fireEvent.click(within(entries).getByRole("button", { name: "Service and account for Market" }));
    fireEvent.click(within(entries).getByRole("combobox", { name: "Account Market was paid from" }));
    const choice = await screen.findByRole("option", { name: "Blue card" });
    expect(screen.queryByRole("option", { name: "Old savings" })).toBeNull();
    fireEvent.keyDown(choice, { key: "Enter" });
    expect(await screen.findByText("Market was paid from Blue card.")).toBeTruthy();
    expect(setAccount).toHaveBeenCalledWith("TRX-0001", 6);

    fireEvent.click(screen.getByRole("button", { name: "Log money" }));
    const form = await screen.findByRole("form", { name: "Log money in or out" });
    fireEvent.change(within(form).getByRole("textbox", { name: /Description/ }), { target: { value: "Bread" } });
    fireEvent.change(within(form).getByRole("textbox", { name: /Amount/ }), { target: { value: "4" } });
    fireEvent.click(within(form).getByRole("combobox", { name: "Account" }));
    fireEvent.keyDown(await screen.findByRole("option", { name: "Everyday" }), { key: "Enter" });
    fireEvent.click(within(form).getByRole("button", { name: "Log it" }));
    await waitFor(() => expect(log).toHaveBeenCalledWith(expect.objectContaining({ item: "Bread", accountID: 5 })));
  });

  it("offers no service field when there are no services", async () => {
    setup(undefined, (month) => Promise.resolve(budget(month, { services: [] })));
    fireEvent.click(await screen.findByRole("button", { name: "Log money" }, lazyScreen));
    expect(screen.queryByRole("combobox", { name: "Service" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Service for Market" })).toBeNull();
  });

  it("adds a category with its target", async () => {
    const { setBudgetTarget } = setup("/budget", (month) => Promise.resolve(budget(month, { categories: [] })));
    const create = vi.spyOn(api, "createExpenseCategory").mockResolvedValue({ id: 9, name: "Books" });
    expect(await screen.findByText("No budget categories yet", {}, lazyScreen)).toBeTruthy();
    const form = screen.getByRole("form", { name: "Add a category" });
    fireEvent.change(within(form).getByRole("textbox", { name: /Category name/ }), { target: { value: "Books" } });
    fireEvent.change(within(form).getByRole("textbox", { name: /Monthly target/ }), { target: { value: "40" } });
    fireEvent.click(within(form).getByRole("button", { name: "Add category" }));
    expect(await screen.findByText("Added Books.")).toBeTruthy();
    expect(create).toHaveBeenCalledWith("Books");
    expect(setBudgetTarget).toHaveBeenCalledWith(9, { kind: "Expense", monthlyAmount: 40 });
  });

  it("says when the database needs its update", async () => {
    setup("/budget", () =>
      Promise.reject(new APIError("This database needs its update before it can hold a budget.", 503)),
    );
    expect(await screen.findByText("Your database needs its update", {}, lazyScreen)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Live Database" })).toHaveAttribute("href", "/live-database");
  });
});
