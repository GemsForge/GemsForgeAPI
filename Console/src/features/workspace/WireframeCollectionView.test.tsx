import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TamaguiProvider } from "tamagui";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import {
  matchesCollectionFilter,
  newestLegacyTablePresentation,
  WireframeCollectionView,
  type WireframeCollectionConfig,
} from "./WireframeCollectionView";
import { WireframeSchemaInspector } from "./WireframeSchemaInspector";

vi.mock("@gemsforge/engine/data/workflowQueries", () => ({
  useLiveSchemaQuery: () => ({ data: { tables: mocks.schemaTables } }),
  useTableColumnDefinitionsQuery: () => ({ data: mocks.definitions, isSuccess: true }),
  useSaveTableColumnDefinitionMutation: () => ({ mutateAsync: mocks.saveDefinition, mutate: mocks.saveDefinition }),
  // These configs don't opt into server queries, so the real hook stays disabled: no data, no error.
  useSchemaPageQuery: () => ({ data: undefined, isError: false, error: null, isPending: true, isFetching: false }),
  useUploadImageMutation: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@gemsforge/engine/data/trashQueries", () => ({
  useTrashEntriesQuery: () => ({ data: [] }),
  useArchiveRecordMutation: () => ({ mutateAsync: vi.fn() }),
}));
const mocks = vi.hoisted(() => ({
  saveWorkspaceState: vi.fn(),
  updateTable: vi.fn(),
  saveDefinition: vi.fn(),
  savePresentation: vi.fn(),
  definitions: [] as import("@gemsforge/engine/types").TableColumnDefinition[],
  schemaTables: [] as import("@gemsforge/engine/types").LiveSchemaTable[],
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

vi.mock("@gemsforge/engine/data/tableRegistryQueries", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@gemsforge/engine/data/tableRegistryQueries")>();
  return {
    ...actual,
    useRegistryTable: (tableName: string) => actual.findRegistryTable(mocks.registryTables, tableName),
    useUpdateTableMutation: () => ({ mutate: mocks.updateTable }),
  };
});
vi.mock("@gemsforge/engine/data/presentationQueries", () => ({
  useTableViewsQuery: () => ({ isSuccess: true, data: mocks.savedViews }),
  useSaveTableViewWorkspaceStateMutation: () => ({
    mutateAsync: mocks.saveWorkspaceState.mockResolvedValue(undefined),
  }),
  useRecordPresentationsQuery: () => ({ data: [] }),
  useSaveRecordPresentationMutation: () => ({ mutateAsync: mocks.savePresentation }),
  useDeleteRecordPresentationMutation: () => ({ mutateAsync: vi.fn() }),
}));

afterEach(() => {
  mocks.definitions = [];
  mocks.schemaTables = [];
  mocks.saveDefinition.mockReset();
  mocks.savePresentation.mockReset();
});

describe("WireframeCollectionView multi-select filters", () => {
  it("uses definition options and matches whole tags in a status filter", async () => {
    mocks.definitions = [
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
    ];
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

describe("WireframeCollectionView stored properties (#564)", () => {
  const column = (name: string, dataType = "TEXT", primaryKey = false) => ({
    name,
    dataType,
    nullable: true,
    primaryKey,
    defaultValue: null,
  });
  const save = vi.fn(async () => undefined);
  const config: WireframeCollectionConfig<{ id: string; Due: string; Code: string }> = {
    tableName: "Things",
    title: "Things",
    description: "Test records",
    activeCollection: "Things",
    records: [{ id: "r1", Due: "2026-12-01", Code: "7" }],
    properties: (["Due", "Code"] as const).map((id) => ({
      id,
      label: id,
      kind: "text",
      getValue: (record) => ({ raw: record[id], display: record[id] }),
      edit: { onSave: save },
    })),
    searchValues: (record) => [record.Code],
    cardTitle: (record) => record.id,
    cardSubtitle: () => "",
    cardStatus: () => "",
    cardMeta: () => "",
    inspector: (record) => <WireframeSchemaInspector record={record} properties={config.properties ?? []} />,
  };
  const open = () => {
    mocks.savedViews.Table = null;
    mocks.schemaTables = [
      { name: "Things", columns: [column("ID", "TEXT", true), column("Due"), column("Code")] },
    ] as never;
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
          <MemoryRouter>
            <WireframeCollectionView config={config} />
          </MemoryRouter>
        </TamaguiProvider>
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /r1/ }));
  };

  it("shows the stored name and type beside the view, and saves a rename on the physical column", async () => {
    mocks.definitions = [
      {
        id: "d1",
        tableName: "Things",
        columnName: "Due",
        propertyType: "Date",
        options: [],
        displayName: "Deadline",
        icon: "Favorite",
      },
    ];
    open();
    fireEvent.click(screen.getByRole("button", { name: "Edit Deadline property" }));
    expect(screen.getByRole("combobox", { name: "Primitive type" })).toHaveTextContent("Date");
    expect(screen.getByRole("radio", { name: "Favorite" })).toHaveAttribute("aria-checked", "true");
    fireEvent.change(screen.getByRole("textbox", { name: "Property name" }), { target: { value: "Due by" } });
    fireEvent.click(screen.getByRole("button", { name: "Save property settings" }));
    await waitFor(() =>
      expect(mocks.saveDefinition).toHaveBeenCalledWith({
        columnName: "Due",
        input: { propertyType: "Date", options: [], displayName: "Due by" },
      }),
    );
  });

  it("saves a new type for a column without a definition", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Edit Code property" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Primitive type" }));
    fireEvent.keyDown(screen.getByRole("option", { name: "Currency" }), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Save property settings" }));
    await waitFor(() =>
      expect(mocks.saveDefinition).toHaveBeenCalledWith({
        columnName: "Code",
        input: { propertyType: "Number", displayFormat: "Currency", options: [] },
      }),
    );
  });

  it("keeps the editor open and says why when a save is refused", async () => {
    mocks.saveDefinition.mockRejectedValue(new Error("Things already has a Title property."));
    open();
    fireEvent.click(screen.getByRole("button", { name: "Edit Code property" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Primitive type" }));
    fireEvent.keyDown(screen.getByRole("option", { name: "Title" }), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: "Save property settings" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Things already has a Title property.");
    expect(screen.getByRole("dialog", { name: "Edit property" })).toBeInTheDocument();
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

describe("WireframeCollectionView record emoji", () => {
  const config: WireframeCollectionConfig<{ id: string }> = {
    tableName: "Things",
    title: "Things",
    description: "Test records",
    activeCollection: "Things",
    records: [{ id: "First" }, { id: "Second" }],
    recordEmoji: "📦",
    searchValues: (record) => [record.id],
    cardTitle: (record) => record.id,
    cardSubtitle: () => "",
    cardStatus: () => "",
    cardMeta: () => "",
    inspector: () => null,
  };
  const enterEmoji = (emoji: string, finish: (input: HTMLElement) => void) => {
    fireEvent.click(screen.getByTitle("Change emoji"));
    const input = screen.getByPlaceholderText("Paste an emoji…");
    fireEvent.change(input, { target: { value: emoji } });
    finish(input);
  };
  const pressEnter = (input: HTMLElement) => fireEvent.keyDown(input, { key: "Enter" });
  const message = "The emoji wasn't saved. The emoji must be 1 to 8 characters.";

  it.each([
    ["Enter", pressEnter],
    ["clicking away", (input: HTMLElement) => fireEvent.blur(input)],
  ])("says why an emoji wasn't saved after %s, until the next try", async (_, finish) => {
    mocks.savePresentation.mockRejectedValueOnce(new Error("The emoji must be 1 to 8 characters."));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
          <MemoryRouter>
            <WireframeCollectionView config={config} />
          </MemoryRouter>
        </TamaguiProvider>
      </QueryClientProvider>,
    );
    if (!screen.queryByTitle("Change emoji")) fireEvent.click(screen.getAllByText("First")[0]);
    enterEmoji("not an emoji", finish);
    expect(await screen.findByRole("alert")).toHaveTextContent(message);

    fireEvent.click(screen.getAllByText("Second")[0]);
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    fireEvent.click(screen.getAllByText("First")[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent(message);

    mocks.savePresentation.mockResolvedValueOnce(undefined);
    enterEmoji("🌿", finish);
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(mocks.savePresentation).toHaveBeenCalledTimes(2);
  });
});
