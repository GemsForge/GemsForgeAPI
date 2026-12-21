import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TamaguiProvider } from "tamagui";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import {
  matchesCollectionFilter,
  newestLegacyTablePresentation,
  resolveColumnPropertyMetadata,
  WireframeCollectionView,
  type WireframeCollectionConfig,
} from "./WireframeCollectionView";

vi.mock("../../data/workflowQueries", () => ({
  useLiveSchemaQuery: () => ({ data: { tables: [] } }),
  // These configs don't opt into server queries, so the real hook stays disabled: no data, no error.
  useSchemaPageQuery: () => ({ data: undefined, isError: false, error: null, isPending: true, isFetching: false }),
  useUploadImageMutation: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("../../data/trashQueries", () => ({
  useTrashEntriesQuery: () => ({ data: [] }),
  useArchiveRecordMutation: () => ({ mutateAsync: vi.fn() }),
}));
const mocks = vi.hoisted(() => ({
  saveWorkspaceState: vi.fn(),
  updateTable: vi.fn(),
  savedViews: { List: null, Gallery: null, Table: null } as Record<string, unknown>,
  registryTables: [] as Array<{
    tableID: string;
    physicalName: string;
    title: string;
    icon: string | null;
    spaceID: string | null;
    areaID: string | null;
    isBuiltIn: boolean;
  }>,
}));

vi.mock("../../data/tableRegistryQueries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../data/tableRegistryQueries")>();
  return {
    ...actual,
    useRegistryTable: (tableName: string) => actual.findRegistryTable(mocks.registryTables, tableName),
    useUpdateTableMutation: () => ({ mutate: mocks.updateTable }),
  };
});
vi.mock("../../data/presentationQueries", () => ({
  useTableViewsQuery: () => ({ isSuccess: true, data: mocks.savedViews }),
  useSaveTableViewWorkspaceStateMutation: () => ({
    mutateAsync: mocks.saveWorkspaceState.mockResolvedValue(undefined),
  }),
  useRecordPresentationsQuery: () => ({ data: [] }),
  useSaveRecordPresentationMutation: () => ({ mutateAsync: vi.fn() }),
  useDeleteRecordPresentationMutation: () => ({ mutateAsync: vi.fn() }),
}));

describe("WireframeCollectionView multi-select filters", () => {
  it("uses API definitions first and keeps WorkspaceState metadata as a fallback", () => {
    const workspace = resolveColumnPropertyMetadata(
      { Tags: "Tags", Status: "Status" },
      { Tags: ["old"], Status: ["Open"] },
      [
        {
          id: "d1",
          tableName: "Things",
          columnName: "Tags",
          propertyType: "MultiSelect",
          options: [{ value: "Home", color: null }],
        },
      ],
    );
    expect(workspace.propertyTypes).toEqual({ Tags: "MultiSelect", Status: "Status" });
    expect(workspace.propertySelectOptions).toEqual({ Tags: ["Home"], Status: ["Open"] });
  });

  it("uses definition options and matches whole tags in a status filter", async () => {
    const firstRecord = { id: "r1", status: "🏡 Home;💳 Credit" };
    const secondRecord = { id: "r2", status: "🏡 Homework" };
    expect(matchesCollectionFilter(firstRecord, "🏡 Home", "status", true, (record) => record.status)).toBe(true);
    expect(matchesCollectionFilter(secondRecord, "🏡 Home", "status", true, (record) => record.status)).toBe(false);
    const config: WireframeCollectionConfig<{ id: string; status: string }> = {
      tableName: "Things",
      title: "Things",
      description: "Test records",
      activeCollection: "Things",
      records: [firstRecord, secondRecord],
      properties: [
        {
          id: "status",
          sourceField: "Status",
          label: "Status",
          getValue: (record) => ({ raw: record.status, display: record.status }),
        },
      ],
      searchValues: (record) => [record.status],
      cardTitle: (record) => record.id,
      cardSubtitle: () => "",
      cardStatus: (record) => record.status,
      cardMeta: () => "",
      inspector: () => null,
      columnDefinitions: [
        {
          id: "status-definition",
          tableName: "Things",
          columnName: "Status",
          propertyType: "MultiSelect",
          options: [
            { value: "🏡 Home", color: "mint" },
            { value: "💳 Credit", color: "gold" },
          ],
        },
      ],
    };
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
          <MemoryRouter>
            <WireframeCollectionView config={config} />
          </MemoryRouter>
        </TamaguiProvider>
      </QueryClientProvider>,
    );

    const filterButton = screen.getByRole("button", { name: "Filter records" });
    expect(filterButton).toBeInTheDocument();
    expect(config.columnDefinitions?.[0].options.map((option) => option.value)).toEqual(["🏡 Home", "💳 Credit"]);
    expect(
      config.records
        .filter((record) => matchesCollectionFilter(record, "🏡 Home", "status", true, config.cardStatus))
        .map((record) => record.id),
    ).toEqual(["r1"]);
  });
});

describe("WireframeCollectionView table title and icon", () => {
  const config: WireframeCollectionConfig<{ id: string }> = {
    tableName: "ExpenseTransaction",
    title: "Expense Tracker",
    description: "Expense records",
    activeCollection: "Expense Tracker",
    records: [],
    searchValues: () => [],
    cardTitle: (record) => record.id,
    cardSubtitle: () => "",
    cardStatus: () => "",
    cardMeta: () => "",
    inspector: () => null,
  };
  const renderView = () =>
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
          <MemoryRouter>
            <WireframeCollectionView config={config} />
          </MemoryRouter>
        </TamaguiProvider>
      </QueryClientProvider>,
    );

  it("shows the registry title, renames through the registry and keeps title and icon out of the view", async () => {
    mocks.registryTables.splice(0, mocks.registryTables.length, {
      tableID: "t-transactions",
      physicalName: "Transactions",
      title: "Spending",
      icon: "Wallet",
      spaceID: null,
      areaID: null,
      isBuiltIn: true,
    });
    // A view saved before #710 still holds a title and icon: both are ignored.
    mocks.savedViews.Table = {
      view: {
        viewID: "v1",
        tableName: "ExpenseTransaction",
        name: "Table",
        viewType: "Table",
        workspaceState: JSON.stringify({ title: "Old name", tableIcon: "Box", query: "coffee" }),
        updatedAt: "2026-12-01T00:00:00Z",
      },
      columns: [],
      queries: [],
    };
    mocks.saveWorkspaceState.mockClear();
    mocks.updateTable.mockClear();
    renderView();

    expect(document.getElementById("wireframe-page-title")).toHaveTextContent("Spending");
    expect(screen.queryByText("Old name")).not.toBeInTheDocument();

    fireEvent.click(document.querySelector<HTMLButtonElement>("#wireframe-page-title .gem-field-display-value")!);
    const input = screen.getByLabelText("Page title");
    fireEvent.change(input, { target: { value: "Money" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() =>
      expect(mocks.updateTable).toHaveBeenCalledWith(
        { tableID: "t-transactions", patch: { title: "Money" } },
        expect.anything(),
      ),
    );
    fireEvent.click(screen.getByRole("tab", { name: "List view" }));
    await waitFor(() => expect(mocks.saveWorkspaceState).toHaveBeenCalled());
    // The old keys pass through unchanged, with when they were saved, for workspace-move (#710).
    for (const [{ workspaceState }] of mocks.saveWorkspaceState.mock.calls as [[{ workspaceState: string }]]) {
      const state = JSON.parse(workspaceState) as Record<string, unknown>;
      expect(state).toMatchObject({
        title: "Old name",
        titleSavedAt: "2026-12-01T00:00:00.000Z",
        tableIcon: "Box",
        tableIconSavedAt: "2026-12-01T00:00:00.000Z",
      });
    }
  });

  it("writes no title or icon into a view that never had one", async () => {
    mocks.registryTables.splice(0, mocks.registryTables.length, {
      tableID: "t-transactions",
      physicalName: "Transactions",
      title: "Spending",
      icon: null,
      spaceID: null,
      areaID: null,
      isBuiltIn: true,
    });
    mocks.savedViews.Table = null;
    mocks.saveWorkspaceState.mockClear();
    renderView();
    fireEvent.click(screen.getByRole("tab", { name: "List view" }));
    await waitFor(() => expect(mocks.saveWorkspaceState).toHaveBeenCalled());
    for (const [{ workspaceState }] of mocks.saveWorkspaceState.mock.calls as [[{ workspaceState: string }]]) {
      const state = JSON.parse(workspaceState) as Record<string, unknown>;
      expect(state).not.toHaveProperty("title");
      expect(state).not.toHaveProperty("tableIcon");
    }
  });

  it("shows the Console title and offers no rename while the table has no registry row", () => {
    mocks.registryTables.splice(0, mocks.registryTables.length);
    mocks.savedViews.Table = null;
    renderView();
    expect(screen.getByRole("heading", { name: "Expense Tracker" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Page title")).not.toBeInTheDocument();
  });
});

describe("newestLegacyTablePresentation", () => {
  it("keeps the newest title and icon field by field with when each was first saved", () => {
    expect(
      newestLegacyTablePresentation([
        { updatedAt: Date.parse("2026-12-03T00:00:00Z"), state: { title: "Newest" } },
        {
          updatedAt: Date.parse("2026-12-02T00:00:00Z"),
          state: { title: "Older", tableIcon: "Box", tableIconSavedAt: "2026-11-01T00:00:00.000Z" },
        },
      ]),
    ).toEqual({
      title: "Newest",
      titleSavedAt: "2026-12-03T00:00:00.000Z",
      tableIcon: "Box",
      tableIconSavedAt: "2026-11-01T00:00:00.000Z",
    });
    expect(newestLegacyTablePresentation([{ updatedAt: 1, state: {} }])).toEqual({});
  });
});
