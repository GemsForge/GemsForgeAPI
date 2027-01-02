import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TamaguiProvider } from "tamagui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import { api, APIError } from "@gemsforge/engine/api";
import { AuthProvider } from "@gemsforge/engine/auth/AuthProvider";
import { clearSession, saveSession } from "@gemsforge/engine/auth/session";
import type { BankFilePreview, BankImport, Budget, FinanceOverview } from "@gemsforge/engine/types";
import { AppRoutes } from "../../routes/AppRoutes";

// Made-up accounts, files and amounts only (#850).
const preview: BankFilePreview = {
  format: "CSV",
  columns: [
    { index: 0, name: "Date", sample: "03/09/2031" },
    { index: 1, name: "What", sample: "CORNER MARKET" },
    { index: 2, name: "Amount", sample: "-5.00" },
  ],
  layout: { date: 0, description: 1, amount: 2, flipsSigns: false },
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
      description: "FUEL STOP",
      amount: -12,
      status: "Possible",
      match: { transactionID: "TRX-0007", item: "Fuel", date: "2031-03-07", amount: 12, category: "Car" },
      group: "out fuel stop",
      looksLikeTransfer: false,
    },
    {
      line: 2,
      date: "2031-03-02",
      description: "OLD ONE",
      amount: -1,
      status: "Imported",
      group: "out old one",
      looksLikeTransfer: false,
    },
  ],
  unread: ["Line 9: no date."],
  balance: { date: "2031-03-09", amount: 980 },
  key: "key-1",
};
const past: BankImport = {
  importID: 4,
  accountID: 1,
  account: "Everyday",
  fileName: "february.csv",
  importedOn: "2031-03-01",
  added: 12,
  matched: 3,
  from: "2031-02-01",
  to: "2031-02-28",
  balanceDate: "2031-02-28",
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearSession();
});

function setup(path = "/accounts/import?account=1", answer = preview) {
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(api, "getHealth").mockResolvedValue(true);
  vi.spyOn(api, "listTables").mockResolvedValue([]);
  vi.spyOn(api, "getSchemaPageTables").mockResolvedValue({ tables: [], availableTables: [] });
  vi.spyOn(api, "getFinanceOverview").mockResolvedValue({
    accounts: [
      { accountID: 1, name: "Everyday", kind: "Cash" },
      { accountID: 2, name: "Blue card", kind: "Card" },
    ],
  } as FinanceOverview);
  vi.spyOn(api, "getBudget").mockResolvedValue({
    categories: [{ categoryID: 1, name: "Groceries", kind: "Expense", monthlyAmount: 0, logged: 0 }],
    services: [],
  } as unknown as Budget);
  const list = vi.spyOn(api, "listBankImports").mockResolvedValue([past]);
  const read = vi.spyOn(api, "previewBankFile").mockResolvedValue(answer);
  const save = vi.spyOn(api, "importBankFile").mockResolvedValue(past);
  const undo = vi.spyOn(api, "undoBankImport").mockResolvedValue(undefined);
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
  return { list, read, save, undo };
}

async function choose() {
  const field = await screen.findByLabelText("CSV, QFX or OFX file", {}, { timeout: 4000 });
  fireEvent.change(field, { target: { files: [new File(["text"], "march.csv", { type: "text/csv" })] } });
  await screen.findByRole("heading", { name: "3 entries in march.csv" });
}

describe("ImportView (#850)", () => {
  it("shows what is new, possible and already here, and saves only after the one confirmation", async () => {
    const { read, save } = setup();
    await choose();
    expect(read).toHaveBeenCalledWith({ accountID: 1, fileName: "march.csv", text: "text" }, expect.anything());
    expect(screen.getByText("1 entry already imported")).toBeTruthy();
    expect(screen.getByText("Line 9: no date.")).toBeTruthy();
    const button = screen.getByRole("button", { name: "Import 1 entry" });
    expect(button.hasAttribute("disabled") || button.getAttribute("aria-disabled") === "true").toBe(true);
    expect(screen.getByText("Decide about 1 possible match first.")).toBeTruthy();

    fireEvent.click(within(screen.getByRole("group", { name: /FUEL STOP/ })).getByLabelText("Same entry"));
    expect(save).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Import 1 entry" }));
    await screen.findByText("Added 1 entry, matched 1 you already had, saved the balance of Mar 9, 2031 in Everyday.");
    expect(save.mock.calls[0][0]).toEqual({
      file: { accountID: 1, fileName: "march.csv", text: "text" },
      key: "key-1",
      decisions: [
        { line: 0, action: "Add", categoryID: 1 },
        { line: 1, action: "Same" },
      ],
      balance: 980,
    });
  });

  it("leaves out a line and the balance when asked", async () => {
    const { save } = setup();
    await choose();
    fireEvent.click(screen.getByLabelText(/CORNER MARKET/, { selector: "input[type=checkbox]" }));
    fireEvent.click(screen.getByLabelText(/Save the balance/));
    fireEvent.click(screen.getByLabelText("Same entry"));
    fireEvent.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0].decisions).toEqual([
      { line: 0, action: "Skip" },
      { line: 1, action: "Same" },
    ]);
    expect(save.mock.calls[0][0].balance).toBeUndefined();
  });

  it("shows a new preview when the entries changed", async () => {
    const { read, save } = setup();
    save.mockRejectedValue(new APIError("Your entries changed since this preview.", 409));
    await choose();
    fireEvent.click(screen.getByLabelText("Same entry"));
    fireEvent.click(screen.getByRole("button", { name: "Import 1 entry" }));
    await screen.findByText("Your entries changed since this preview.");
    expect(read).toHaveBeenCalledTimes(2);
    expect((screen.getByLabelText("Same entry") as HTMLInputElement).checked).toBe(false);
  });

  it("asks for the columns of a file it can't read by itself", async () => {
    const problem = "Choose the columns that hold the date, the description and the amount.";
    setup(undefined, { ...preview, lines: [], balance: null, layout: { flipsSigns: false }, problem });
    const field = await screen.findByLabelText("CSV, QFX or OFX file", {}, { timeout: 4000 });
    fireEvent.change(field, { target: { files: [new File(["text"], "march.csv")] } });
    await screen.findByText(problem);
    expect(screen.getByText("Columns in this file").closest("details")?.open).toBe(true);
    expect(screen.queryByRole("button", { name: /^Import/ })).toBeNull();
  });

  it("undoes an import after asking once more", async () => {
    const { undo } = setup();
    fireEvent.click(await screen.findByRole("button", { name: "Undo february.csv" }, { timeout: 4000 }));
    const question = screen.getByRole("group", { name: "Undo february.csv" });
    expect(document.activeElement).toBe(question);
    expect(undo).not.toHaveBeenCalled();
    fireEvent.click(within(question).getByRole("button", { name: "Yes, undo it" }));
    await screen.findByText("Undid february.csv. 12 entries removed.");
    expect(undo.mock.calls[0][0]).toBe(4);
  });
});
