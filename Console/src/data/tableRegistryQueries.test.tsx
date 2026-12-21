import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type WorkspaceTable } from "../api";
import {
  findRegistryTable,
  physicalTableName,
  tableRegistryQueryKeys,
  useUpdateTableMutation,
} from "./tableRegistryQueries";

const transactions: WorkspaceTable = {
  tableID: "t-transactions",
  physicalName: "Transactions",
  title: "Expense Tracker",
  icon: null,
  spaceID: null,
  areaID: null,
  isBuiltIn: true,
};

function wrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

afterEach(() => vi.restoreAllMocks());

describe("table registry", () => {
  it("finds a table's registry row through its Console alias", () => {
    expect(physicalTableName("ExpenseTransaction")).toBe("Transactions");
    expect(physicalTableName("HomeInventory")).toBe("HomeInventory");
    expect(findRegistryTable([transactions], "ExpenseTransaction")).toBe(transactions);
    expect(findRegistryTable([transactions], "Transactions")).toBe(transactions);
    expect(findRegistryTable([transactions], "Addresses")).toBeUndefined();
    expect(findRegistryTable(undefined, "ExpenseTransaction")).toBeUndefined();
  });

  it("saves a rename with PATCH /tables/:id and shows it at once", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(tableRegistryQueryKeys.tables, [transactions]);
    let resolve!: (table: WorkspaceTable) => void;
    const patch = vi.spyOn(api, "patchTable").mockReturnValue(new Promise((done) => (resolve = done)));
    vi.spyOn(api, "listTables").mockResolvedValue([{ ...transactions, title: "Spending" }]);
    const { result } = renderHook(() => useUpdateTableMutation(), { wrapper: wrapper(client) });

    act(() => result.current.mutate({ tableID: "t-transactions", patch: { title: "Spending" } }));

    await waitFor(() =>
      expect(client.getQueryData<WorkspaceTable[]>(tableRegistryQueryKeys.tables)?.[0].title).toBe("Spending"),
    );
    expect(patch).toHaveBeenCalledWith("t-transactions", { title: "Spending" });
    resolve({ ...transactions, title: "Spending" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
  });

  it("puts the old title back when the save fails", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(tableRegistryQueryKeys.tables, [transactions]);
    vi.spyOn(api, "patchTable").mockRejectedValue(new Error("offline"));
    vi.spyOn(api, "listTables").mockResolvedValue([transactions]);
    const { result } = renderHook(() => useUpdateTableMutation(), { wrapper: wrapper(client) });

    act(() => result.current.mutate({ tableID: "t-transactions", patch: { icon: "Wallet" } }));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(client.getQueryData<WorkspaceTable[]>(tableRegistryQueryKeys.tables)?.[0].icon).toBeNull();
  });
});
