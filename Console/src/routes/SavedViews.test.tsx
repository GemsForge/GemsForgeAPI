import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation } from "react-router-dom";
import { TamaguiProvider } from "tamagui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import {
  api,
  APIError,
  type ViewField,
  type ViewRow,
  type ViewRows,
  type WorkspaceTable,
  type WorkspaceViewSummary,
  type WorkspaceViewType,
} from "@gemsforge/engine/api";
import { AuthProvider } from "@gemsforge/engine/auth/AuthProvider";
import { clearSession, saveSession } from "@gemsforge/engine/auth/session";
import { AppRoutes } from "./AppRoutes";
import { lazyScreen } from "../test/lazyScreen";

/** Loading the shell and then the settings takes longer than one screen. */
const twoScreens = 20_000;
const view = (viewID: string, name: string, viewType: WorkspaceViewType, shared = true): WorkspaceViewSummary => ({
  viewID,
  tableName: "Projects",
  name,
  viewType,
  isDefault: false,
  sortOrder: 0,
  workspaceState: null,
  updatedAt: null,
  readsSharedFields: shared,
});
const table = (tableID: string, physicalName: string): WorkspaceTable => ({
  tableID,
  physicalName,
  title: physicalName,
  icon: null,
  spaceID: null,
  areaID: null,
  isBuiltIn: false,
});
const field = (key: string, type: ViewField["type"], more: Partial<ViewField> = {}): ViewField => ({
  key,
  name: key,
  type,
  options: [],
  filterValueType: type === "Date" ? "Date" : "Text",
  isMultiSelect: false,
  canFilter: true,
  canSort: true,
  canGroup: type === "Status",
  isDate: type === "Date",
  isNumber: false,
  isVisible: true,
  ...more,
});
const options = ["To do", "Done"].map((value) => ({ value, color: "gray" as const }));
const fields = [field("Status", "Status", { options }), field("Due", "Date")];
const row = (recordID: string, title: string, source: "Projects" | "Trips", status: string, date: string): ViewRow => ({
  sourceID: `S-${source}`,
  tableName: source,
  recordID,
  title,
  group: status,
  date,
  fields: { Status: status, Due: date },
  labels: {},
});
const shelf = row("7", "Hang the shelf", "Projects", "To do", "2026-12-21");
const walk = row("5", "Coast walk", "Trips", "Done", "2026-12-24");
const answer = (viewType: WorkspaceViewType, more: Partial<ViewRows> = {}): ViewRows => ({
  viewID: "V",
  viewType,
  groupByField: viewType === "Board" ? "Status" : null,
  dateField: viewType === "Calendar" ? "Due" : null,
  fields,
  sources: ["Projects", "Trips"].map((name) => ({
    sourceID: `S-${name}`,
    tableID: `T-${name}`,
    tableName: name,
    title: name,
    total: 1,
  })),
  groups:
    viewType === "Board"
      ? [
          { value: "To do", total: 2 },
          { value: "Done", total: 1 },
        ]
      : [],
  rows: [shelf, walk],
  total: 2,
  undated: 0,
  limit: 50,
  offset: 0,
  notices: [],
  ...more,
});

let views: WorkspaceViewSummary[];

beforeEach(() => {
  window.localStorage.clear();
  // jsdom has no scrolling, which an open select asks for.
  Element.prototype.scrollIntoView = vi.fn();
  views = [
    view("V-table", "Table", "Table", false),
    view("V-board", "Plans board", "Board"),
    view("V-calendar", "Plans calendar", "Calendar"),
  ];
  for (const name of [
    "listDomains",
    "listRootPages",
    "listEducation",
    "listEmployment",
    "listAddresses",
    "listTransactions",
    "listGemHues",
    "listServiceAccounts",
    "listLifeAreas",
    "listTrash",
    "listSidebarPins",
    "listSpaces",
    "listWorkspacePages",
  ] as const)
    vi.spyOn(api, name).mockResolvedValue([] as never);
  const schema = {
    name: "Projects",
    supportsTrash: true,
    supportsServerQuery: false,
    columns: [{ name: "ID", dataType: "TEXT", nullable: false, primaryKey: true }],
  };
  vi.spyOn(api, "getSchemaPageTables").mockResolvedValue({ tables: [schema], availableTables: [] } as never);
  vi.spyOn(api, "listTables").mockResolvedValue([table("T-Projects", "Projects"), table("T-Trips", "Trips")]);
  vi.spyOn(api, "listViews").mockImplementation(async () => views);
  vi.spyOn(api, "listTableFields").mockImplementation(async () => fields);
  vi.spyOn(api, "listViewRows").mockImplementation(async (viewID) =>
    answer(views.find((item) => item.viewID === viewID)?.viewType ?? "Table"),
  );
  saveSession({ token: "test-session", expiresAt: "2099-01-01T00:00:00Z" });
});

afterEach(() => {
  clearSession();
  vi.restoreAllMocks();
});

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + search}</output>;
}
const address = () => screen.getByTestId("address").textContent;
function open(path: string) {
  render(
    <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <AuthProvider>
          <MemoryRouter initialEntries={[path]}>
            <AppRoutes />
            <Address />
          </MemoryRouter>
        </AuthProvider>
      </QueryClientProvider>
    </TamaguiProvider>,
  );
}

describe("Saved views", () => {
  it("draws a board from two tables, loads the rest of a column, and lists the view in the sidebar", async () => {
    open("/v/V-board");
    const toDo = within(await screen.findByRole("region", { name: "To do, 2" }, lazyScreen));
    expect(toDo.getByRole("link", { name: "Hang the shelf, Projects" })).toHaveAttribute(
      "href",
      "/schema/Projects/record/7",
    );
    expect(screen.getByText("Projects · Trips")).toBeInTheDocument();
    vi.mocked(api.listViewRows).mockResolvedValueOnce(
      answer("Board", { rows: [shelf, row("8", "Oil the door", "Projects", "To do", "2026-12-22")] }),
    );
    fireEvent.click(toDo.getByRole("button", { name: "Show more in To do" }));
    expect(await toDo.findByRole("link", { name: "Oil the door, Projects" })).toBeInTheDocument();
    expect(toDo.getAllByRole("link")).toHaveLength(2);
    expect(vi.mocked(api.listViewRows).mock.lastCall?.[1]).toMatchObject({ group: "To do", offset: 20 });
    const sidebar = within(screen.getByRole("navigation", { name: "Workspace navigation" }));
    expect(sidebar.getAllByRole("link", { name: "Plans board", current: "page" })).not.toHaveLength(0);
  });

  it("opens a record from the second table on that table's own page", async () => {
    vi.spyOn(api, "getSchemaPageRecord").mockReturnValue(new Promise(() => undefined));
    open("/v/V-board");
    fireEvent.click(await screen.findByRole("link", { name: "Coast walk, Trips" }, lazyScreen));
    await waitFor(() => expect(address()).toBe("/schema/Trips/record/5"));
  });

  it("asks for the month in the address and moves with it", async () => {
    vi.mocked(api.listViewRows).mockResolvedValue(answer("Calendar", { undated: 3 }));
    open("/v/V-calendar?day=2026-12-10");
    expect(await screen.findByRole("heading", { name: "December 2026" }, lazyScreen)).toBeInTheDocument();
    expect(await screen.findByText("3 records without a date can't be placed here.")).toBeInTheDocument();
    expect(api.listViewRows).toHaveBeenCalledWith(
      "V-calendar",
      expect.objectContaining({ from: "2026-11-29", to: "2027-01-02" }),
      expect.anything(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Next month" }));
    expect(await screen.findByRole("heading", { name: "January 2027" })).toBeInTheDocument();
    expect(address()).toBe("/v/V-calendar?day=2027-01-01");
  });

  it("searches the whole view and says when nothing matches", async () => {
    open("/v/V-board");
    await screen.findByRole("link", { name: "Coast walk, Trips" }, lazyScreen);
    vi.mocked(api.listViewRows).mockResolvedValue(answer("Board", { rows: [], groups: [], total: 0 }));
    fireEvent.change(screen.getByRole("searchbox", { name: "Search Plans board" }), { target: { value: "boat" } });
    expect(await screen.findByText("No record matches “boat”.")).toBeInTheDocument();
    expect(vi.mocked(api.listViewRows).mock.lastCall?.[1]).toMatchObject({ search: "boat" });
    expect(address()).toBe("/v/V-board?search=boat");
  });

  it("asks for a field when the one a board used is gone", async () => {
    vi.mocked(api.listViewRows).mockRejectedValue(new APIError("No group field", 422));
    open("/v/V-board");
    expect(await screen.findByText("Choose the field this board groups by.", {}, lazyScreen)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open View settings" })).toBeInTheDocument();
  });

  it("keeps a table opening on its own view, not on a board of it", async () => {
    vi.spyOn(api, "getSchemaPageRecords").mockReturnValue(new Promise(() => undefined));
    views.reverse();
    open("/schema/Projects");
    await waitFor(() => expect(address()).toBe("/v/V-table"));
    expect(api.listViewRows).not.toHaveBeenCalled();
  });

  it("has no record addresses of its own", async () => {
    open("/v/V-board/record/7");
    expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
  });

  it(
    "creates a view of two tables and opens it",
    async () => {
      const create = vi.spyOn(api, "createView").mockImplementation(async (_table, written) => {
        const made = view("V-new", written.name, written.viewType);
        views = [...views, made];
        return { view: made, columns: [], queries: [], sources: [] };
      });
      open("/v/V-board");
      await screen.findByRole("link", { name: "Coast walk, Trips" }, lazyScreen);
      fireEvent.keyDown(document, { key: "k", metaKey: true });
      fireEvent.change(await screen.findByRole("combobox", { name: /^Search pages/ }), {
        target: { value: "New view" },
      });
      fireEvent.click(screen.getByRole("option", { name: /^New view/ }));
      const dialog = within(await screen.findByRole("dialog", { name: "New view" }, lazyScreen));
      const save = await dialog.findByRole("button", { name: "Create view" });
      fireEvent.change(dialog.getByRole("textbox", { name: "View name" }), { target: { value: "Everything" } });
      fireEvent.click(dialog.getByRole("combobox", { name: "Another table" }));
      fireEvent.keyDown(await screen.findByRole("option", { name: "Trips" }), { key: "Enter" });
      await dialog.findByRole("button", { name: "Remove Trips" });
      fireEvent.click(save);
      await waitFor(() => expect(address()).toBe("/v/V-new"));
      const [tableName, written] = create.mock.lastCall!;
      expect(tableName).toBe("Projects");
      expect(written.sources.map((source) => [source.tableID, source.fieldMap])).toEqual([
        ["T-Projects", { Status: "Status", Due: "Due" }],
        ["T-Trips", { Status: "Status", Due: "Due" }],
      ]);
    },
    twoScreens,
  );

  it(
    "offers to delete a view whose tables are gone",
    async () => {
      vi.spyOn(api, "getView").mockResolvedValue({
        view: views[1],
        columns: [],
        queries: [],
        sources: [{ sourceID: "S", tableID: "T-gone", alias: "Gone", fieldMap: {} }],
      });
      open("/v/V-board");
      fireEvent.click(await screen.findByRole("button", { name: "View settings" }, lazyScreen));
      expect(
        await screen.findByText("None of the tables this view reads exists any more.", {}, lazyScreen),
      ).toBeVisible();
      expect(screen.getByRole("button", { name: "Delete the view" })).toBeEnabled();
    },
    twoScreens,
  );

  // This view has no saved source, like those from before views had them: it reads its own table.
  it(
    "deletes a view after asking and goes back to its table",
    async () => {
      vi.spyOn(api, "getSchemaPageRecords").mockReturnValue(new Promise(() => undefined));
      vi.spyOn(api, "getView").mockResolvedValue({
        view: { ...views[1], groupByField: "Status" },
        columns: [],
        queries: [],
        sources: [],
      });
      const remove = vi.spyOn(api, "deleteView").mockImplementation(async (id) => {
        views = views.filter((item) => item.viewID !== id);
        return null;
      });
      open("/v/V-board");
      fireEvent.click(await screen.findByRole("button", { name: "View settings" }, lazyScreen));
      fireEvent.click(await screen.findByRole("button", { name: "Delete view" }, lazyScreen));
      expect(remove).not.toHaveBeenCalled();
      const confirm = await screen.findByRole("button", { name: "Delete the view" });
      expect(confirm.closest('[tabindex="-1"]')).toHaveFocus();
      fireEvent.click(confirm);
      await waitFor(() => expect(address()).toBe("/v/V-table"));
      expect(remove).toHaveBeenCalledWith("V-board");
    },
    twoScreens,
  );
});
