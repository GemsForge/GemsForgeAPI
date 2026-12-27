import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TamaguiProvider } from "tamagui";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import { MemoryRouter, Outlet, Route, Routes, useParams } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { api } from "@gemsforge/engine/api";
import type { SchemaPageTable } from "@gemsforge/engine/types";
import { WireframeSchemaPage } from "./WireframeSchemaPage";

const shell = vi.hoisted(() => ({ publish: vi.fn() }));
vi.mock("../workspace/AppShell", () => ({ useAppShell: shell.publish }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const columns = [
  { name: "ID", dataType: "TEXT", nullable: false, primaryKey: true, defaultValue: null },
  { name: "HubID", dataType: "TEXT", nullable: false, primaryKey: false, defaultValue: null },
  { name: "Title", dataType: "TEXT", nullable: false, primaryKey: false, defaultValue: null },
  { name: "RecipeID", dataType: "TEXT", nullable: true, primaryKey: false, defaultValue: null },
  { name: "LegacyID", dataType: "TEXT", nullable: true, primaryKey: false, defaultValue: null },
];
const table = { name: "Ingredients", columns };

function PageHost() {
  return <Outlet context={{ onSuccess: vi.fn() }} />;
}

function SchemaScreen() {
  return <WireframeSchemaPage tableName={useParams().tableName ?? ""} />;
}

function mount(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme="dark">
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route element={<PageHost />}>
              <Route path="/schema/:tableName/*" element={<SchemaScreen />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </TamaguiProvider>
    </QueryClientProvider>,
  );
}

function setup(
  properties: unknown[],
  values: unknown[],
  rows = [{ ID: "ingredient-1", HubID: "hub-1", Title: "Onion", RecipeID: "recipe-1", LegacyID: "legacy-1" }],
) {
  vi.spyOn(api, "getSchemaPageTables").mockResolvedValue({ tables: [table], availableTables: [] });
  vi.spyOn(api, "getSchemaPageRecords").mockResolvedValue({
    table,
    rows,
    totalCount: rows.length,
    limit: 100,
    offset: 0,
  });
  vi.spyOn(api, "getSchemaPageRecord").mockResolvedValue({
    table,
    row: { ID: "ingredient-1", HubID: "hub-1", Title: "Onion", RecipeID: "recipe-1", LegacyID: "legacy-1" },
  });
  vi.spyOn(api, "getTableColumnDefinitions").mockResolvedValue([]);
  vi.spyOn(api, "getTablePropertyDefinitions").mockResolvedValue(properties as never);
  vi.spyOn(api, "getTablePropertyValues").mockResolvedValue(values as never);
  vi.spyOn(api, "getTablePropertyValuesBatch").mockImplementation(async (_tableName, recordIDs) =>
    Object.fromEntries(recordIDs.map((id, index) => [id, (rows.length > 1 ? [values[index]] : values) as never])),
  );
  vi.spyOn(api, "getTableView").mockRejectedValue(new Error("not configured"));
  vi.spyOn(api, "listRecordPresentations").mockResolvedValue([]);
  vi.spyOn(api, "listRecordBodyExcerpts").mockResolvedValue([]);
  vi.spyOn(api, "listTrash").mockResolvedValue([]);
}

describe("WireframeSchemaPage relation properties", () => {
  it("shows the related display value as a link with Relation type and icon metadata", async () => {
    setup(
      [
        {
          id: "relation-recipes",
          tableName: "Ingredients",
          name: "Recipes",
          kind: "Relation",
          sourceColumnName: "RecipeID",
          targetTableName: "Recipes",
          targetKeyColumnName: "ID",
          targetDisplayColumnName: "Title",
          relationDefinitionID: null,
          targetColumnName: null,
          filterByDefinitionID: null,
          targetFilterColumnName: null,
          sortOrder: 0,
        },
      ],
      [{ definitionID: "relation-recipes", recordID: "recipe-1", displayValue: "Tomato Soup", value: "Tomato Soup" }],
    );
    mount("/schema/Ingredients/record/ingredient-1");
    const link = await screen.findByRole("link", { name: "Tomato Soup" });
    expect(link).toHaveAttribute("href", "/schema/Recipes/record/recipe-1");
    expect(link.closest("dd")).toBeInTheDocument();
    expect(link.closest("dl")?.querySelector('[data-property-id="RecipeID"]')).toHaveAttribute(
      "data-property-type",
      "Relation",
    );
  });

  it("shows a show-original lookup target column value", async () => {
    setup(
      [
        {
          id: "relation-recipes",
          tableName: "Ingredients",
          name: "Recipes",
          kind: "Relation",
          sourceColumnName: "RecipeID",
          targetTableName: "Recipes",
          targetKeyColumnName: "ID",
          targetDisplayColumnName: "Title",
          relationDefinitionID: null,
          targetColumnName: null,
          filterByDefinitionID: null,
          targetFilterColumnName: null,
          sortOrder: 0,
        },
        {
          id: "lookup-prep",
          tableName: "Ingredients",
          name: "Prep time",
          kind: "Lookup",
          sourceColumnName: null,
          targetTableName: null,
          targetKeyColumnName: null,
          targetDisplayColumnName: null,
          relationDefinitionID: "relation-recipes",
          targetColumnName: "PrepTime",
          filterByDefinitionID: null,
          targetFilterColumnName: null,
          sortOrder: 1,
        },
      ],
      [
        { definitionID: "relation-recipes", recordID: "recipe-1", displayValue: "Tomato Soup", value: "Tomato Soup" },
        { definitionID: "lookup-prep", recordID: "recipe-1", displayValue: "25 minutes", value: "25 minutes" },
      ],
    );
    mount("/schema/Ingredients/record/ingredient-1");
    expect(await screen.findByText("25 minutes")).toBeInTheDocument();
    expect(screen.getByText("Prep time").closest("dt")).toHaveAttribute("data-property-type", "Lookup");
  });

  it("preserves the raw display for columns without a property definition", async () => {
    setup([], []);
    mount("/schema/Ingredients/record/ingredient-1");
    expect(await screen.findByText("legacy-1")).toBeInTheDocument();
    expect(document.querySelector('[data-property-id="LegacyID"]')).toHaveAttribute("data-property-type", "Text");
  });

  it("loads relation values for the collection with one batch request for its page", async () => {
    const rows = [
      { ID: "ingredient-1", HubID: "hub-1", Title: "Onion", RecipeID: "recipe-1", LegacyID: "legacy-1" },
      { ID: "ingredient-2", HubID: "hub-1", Title: "Basil", RecipeID: "recipe-2", LegacyID: "legacy-2" },
      { ID: "ingredient-3", HubID: "hub-1", Title: "Garlic", RecipeID: "recipe-3", LegacyID: "legacy-3" },
    ];
    const relationValues = [
      { definitionID: "relation-recipes", recordID: "recipe-1", displayValue: "Tomato Soup", value: "Tomato Soup" },
      { definitionID: "relation-recipes", recordID: "recipe-2", displayValue: "Pesto", value: "Pesto" },
      { definitionID: "relation-recipes", recordID: "recipe-3", displayValue: "Garlic Bread", value: "Garlic Bread" },
    ];
    setup(
      [
        {
          id: "relation-recipes",
          tableName: "Ingredients",
          name: "Recipes",
          kind: "Relation",
          sourceColumnName: "RecipeID",
          targetTableName: "Recipes",
          targetKeyColumnName: "ID",
          targetDisplayColumnName: "Title",
          relationDefinitionID: null,
          targetColumnName: null,
          filterByDefinitionID: null,
          targetFilterColumnName: null,
          sortOrder: 0,
        },
      ],
      relationValues,
      rows,
    );
    mount("/schema/Ingredients");
    fireEvent.click(await screen.findByRole("tab", { name: "Table view" }));
    await screen.findByText("Onion");
    expect(api.getTablePropertyValuesBatch).toHaveBeenCalledTimes(1);
    expect(api.getTablePropertyValuesBatch).toHaveBeenCalledWith(
      "Ingredients",
      ["ingredient-1", "ingredient-2", "ingredient-3"],
      expect.anything(),
    );
    expect(api.getTablePropertyValues).not.toHaveBeenCalled();
    const tomato = await screen.findByRole("link", { name: "Tomato Soup" });
    const pesto = screen.getByRole("link", { name: "Pesto" });
    const garlicBread = screen.getByRole("link", { name: "Garlic Bread" });
    expect(tomato).toHaveAttribute("href", "/schema/Recipes/record/recipe-1");
    expect(pesto).toHaveAttribute("href", "/schema/Recipes/record/recipe-2");
    expect(garlicBread).toHaveAttribute("href", "/schema/Recipes/record/recipe-3");
  });

  it("shows a relation's display value as a gallery card subtitle", async () => {
    setup(
      [
        {
          id: "relation-recipes",
          tableName: "Ingredients",
          name: "Recipes",
          kind: "Relation",
          sourceColumnName: "RecipeID",
          targetTableName: "Recipes",
          targetKeyColumnName: "ID",
          targetDisplayColumnName: "Title",
          relationDefinitionID: null,
          targetColumnName: null,
          filterByDefinitionID: null,
          targetFilterColumnName: null,
          sortOrder: 0,
        },
      ],
      [{ definitionID: "relation-recipes", recordID: "recipe-1", displayValue: "Tomato Soup", value: "Tomato Soup" }],
    );
    mount("/schema/Ingredients");
    expect(await screen.findByText("Tomato Soup")).toBeInTheDocument();
    expect(screen.queryByText("recipe-1")).not.toBeInTheDocument();
  });
});

function setupTable(flags: Partial<SchemaPageTable>) {
  setup([], []);
  vi.spyOn(api, "getSchemaPageRecords").mockResolvedValue({
    table: { ...table, ...flags },
    rows: [{ ID: "ingredient-1", HubID: "hub-1", Title: "Onion", RecipeID: null, LegacyID: null }],
    totalCount: 1,
    limit: 100,
    offset: 0,
  });
}

/** Opens the inspector from the list. Retries because the cards remount while queries settle. */
async function openInspector() {
  await waitFor(() => {
    fireEvent.click(screen.getByText("Onion"));
    expect(screen.getByRole("button", { name: "Close inspector" })).toBeInTheDocument();
  });
}

describe("WireframeSchemaPage Trash", () => {
  it("removes an archived record from a server-run list", async () => {
    setupTable({ supportsServerQuery: true, supportsTrash: true });
    // The list must not depend on the slower live-schema request to identify its records.
    vi.spyOn(api, "getLiveSchema").mockReturnValue(new Promise(() => {}));
    let archived = false;
    vi.spyOn(api, "querySchemaPageRecords").mockImplementation(async () => ({
      records: archived ? [] : [{ row: { ID: "ingredient-1", Title: "Onion" }, groupKey: null }],
      total: archived ? 0 : 1,
      limit: 9,
      offset: 0,
    }));
    const archive = vi.spyOn(api, "archiveRecord").mockImplementation(async () => {
      archived = true;
      return {} as never;
    });
    mount("/schema/Ingredients");

    await openInspector();
    fireEvent.click(await screen.findByRole("button", { name: "Move record to Trash" }));

    await waitFor(() => expect(screen.queryByText("Onion")).not.toBeInTheDocument());
    expect(archive).toHaveBeenCalledWith(
      expect.objectContaining({ tableName: "Ingredients", recordID: "ingredient-1" }),
    );
  });

  it("hides Trash on a table that refuses it", async () => {
    setupTable({ supportsTrash: false });
    mount("/schema/Ingredients");

    await openInspector();
    expect(screen.queryByRole("button", { name: "Move record to Trash" })).not.toBeInTheDocument();
  });
});

describe("WireframeSchemaPage counts and columns (#830)", () => {
  const goalColumns = ["ID", "HubID", "DueStart", "Title", "Project", "Status"].map((name) => ({
    name,
    dataType: "TEXT",
    nullable: name !== "ID" && name !== "HubID",
    primaryKey: name === "ID",
    defaultValue: null,
  }));
  const rows = Array.from({ length: 43 }, (_, index) => ({
    ID: `goal-${index}`,
    HubID: "hub-1",
    DueStart: null,
    Title: `Sample goal ${index}`,
    Project: "project-1",
    Status: "Next",
  }));
  const goals = { name: "Goals", columns: goalColumns, supportsServerQuery: true };

  function mountGoals(workspaceState?: object) {
    setup(
      [{ id: "relation-project", tableName: "Goals", name: "Project", kind: "Relation", sourceColumnName: "Project" }],
      [],
    );
    vi.spyOn(api, "getSchemaPageRecords").mockResolvedValue({
      table: goals,
      rows,
      totalCount: 44,
      limit: 100,
      offset: 0,
    });
    vi.spyOn(api, "listTrash").mockResolvedValue([
      { tableName: "Goals", recordID: "goal-archived" },
      { tableName: "Projects", recordID: "project-9" },
    ] as never);
    vi.spyOn(api, "getTableColumnDefinitions").mockResolvedValue([
      { tableName: "Goals", columnName: "Title", propertyType: "Title", options: [] },
    ] as never);
    vi.spyOn(api, "querySchemaPageRecords").mockImplementation(async (_table, request) => {
      const found = rows.filter((row) => !request.search || row.Title.endsWith(` ${request.search}`));
      return { records: found.slice(0, 9).map((row) => ({ row, groupKey: null })), total: found.length } as never;
    });
    if (workspaceState)
      vi.spyOn(api, "getTableView").mockImplementation(
        async (_table, viewType) =>
          ({
            view: {
              viewID: `view-${viewType}`,
              tableName: "Goals",
              viewType,
              updatedAt: "2026-12-27T00:00:00Z",
              workspaceState: JSON.stringify(workspaceState),
            },
          }) as never,
      );
    mount("/schema/Goals");
  }

  // The grid takes longer than the default second to draw when the whole suite runs at once.
  const drawn = { timeout: 5000 };
  const sidebarCount = () => shell.publish.mock.lastCall?.[0].recordCount;

  const headings = () =>
    screen
      .getAllByRole("columnheader")
      .sort((left, right) => Number(left.getAttribute("aria-colindex")) - Number(right.getAttribute("aria-colindex")))
      .map((heading) => heading.textContent?.trim());

  it("counts the whole table, not the page, and leaves out records in Trash", async () => {
    mountGoals();
    expect(await screen.findByText("43 records", {}, drawn)).toBeInTheDocument();
    await waitFor(() => expect(sidebarCount()).toBe(43));
  });

  it("shows the matches in the header and keeps the table's total in the sidebar while searching", async () => {
    mountGoals();
    await screen.findByText("43 records", {}, drawn);
    fireEvent.click(screen.getByRole("button", { name: "Search goals" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "7" } });
    expect(await screen.findByText("1 record", {}, drawn)).toBeInTheDocument();
    await waitFor(() => expect(sidebarCount()).toBe(43));
  });

  it("opens the table on the title, status and relation, with the ID last and only once", async () => {
    mountGoals();
    await screen.findByText("43 records", {}, drawn);
    fireEvent.click(screen.getByRole("tab", { name: "Table view" }));
    await waitFor(() => expect(headings().slice(0, 3)).toEqual(["Title", "Status", "Project"]), drawn);
    expect(headings().at(-1)).toBe("Id");
    expect(headings().filter((heading) => /^id$/i.test(heading ?? ""))).toHaveLength(1);
  });

  it("keeps a saved column order", async () => {
    mountGoals({
      activeViewId: "table",
      propertyConfigurations: { table: { order: ["DueStart", "Status", "Title"], hiddenIds: ["id"] } },
    });
    await waitFor(() => expect(headings().slice(0, 3)).toEqual(["Due Start", "Status", "Title"]), drawn);
  });
});
