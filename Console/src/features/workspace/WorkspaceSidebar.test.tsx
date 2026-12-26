import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TamaguiProvider } from "tamagui";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import type {
  SidebarPin,
  WorkspacePage,
  WorkspaceSpace,
  WorkspaceTable,
  WorkspaceViewSummary,
} from "@gemsforge/engine/api";
import { WorkspaceSidebar } from "./WorkspaceSidebar";

const { registryTables, workspace } = vi.hoisted(() => ({
  registryTables: [] as WorkspaceTable[],
  workspace: {
    views: [] as WorkspaceViewSummary[],
    spaces: [] as WorkspaceSpace[],
    pages: [] as WorkspacePage[],
    pins: [] as SidebarPin[],
  },
}));
const employmentRow: WorkspaceTable = {
  tableID: "T1",
  physicalName: "Employment",
  title: "Employment",
  icon: null,
  spaceID: null,
  areaID: "A1",
  isBuiltIn: true,
};

vi.mock("@gemsforge/engine/data/tableRegistryQueries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@gemsforge/engine/data/tableRegistryQueries")>()),
  useTablesQuery: () => ({ data: registryTables }),
}));
vi.mock("@gemsforge/engine/data/workspaceQueries", () => ({
  useViewsQuery: () => ({ data: workspace.views }),
  useSpacesQuery: () => ({ data: workspace.spaces }),
  useWorkspacePagesQuery: () => ({ data: workspace.pages }),
  useSidebarPinsQuery: () => ({ data: workspace.pins }),
}));
vi.mock("@gemsforge/engine/data/lifeQueries", () => {
  const none = () => ({ data: [] });
  return {
    useAddressesQuery: none,
    useEducationQuery: none,
    useEmploymentQuery: none,
    useGemHuesQuery: none,
    useServiceAccountsQuery: none,
    useTransactionsQuery: none,
  };
});
vi.mock("@gemsforge/engine/data/workflowQueries", () => ({
  usePagesQuery: () => ({ data: [], isPending: false, isError: false }),
  useSchemaPageTablesQuery: () => ({ data: { tables: [{ name: "Garden plants", columns: [] }] } }),
}));
// Made-up domains and areas (#699): the sidebar reads its groups from these, not from code.
vi.mock("@gemsforge/engine/data/domainQueries", () => ({
  useDomainsQuery: () => ({
    data: [{ id: "D1", title: "Test domain", description: "" }],
    isPending: false,
    isError: false,
  }),
}));
vi.mock("@gemsforge/engine/data/lifeAreaQueries", () => ({
  useLifeAreasQuery: () => ({
    data: [
      {
        areaID: "A1",
        domainID: "D1",
        name: "Test area",
        icon: null,
        hueToken: "sapphire",
        sortOrder: 0,
        archivedAt: null,
        createdAt: null,
        updatedAt: null,
      },
    ],
  }),
}));

const view = (viewID: string, tableName: string, more: Partial<WorkspaceViewSummary> = {}): WorkspaceViewSummary => ({
  viewID,
  tableName,
  name: "Gallery",
  viewType: "Gallery",
  isDefault: true,
  sortOrder: 0,
  workspaceState: "{}",
  updatedAt: "2026-12-01T00:00:00Z",
  ...more,
});
const page = (pageID: string, title: string, more: Partial<WorkspacePage> = {}): WorkspacePage => ({
  pageID,
  spaceID: null,
  parentPageID: null,
  title,
  icon: null,
  cover: null,
  layout: "Document",
  recordTableID: null,
  recordID: null,
  version: 1,
  updatedAt: null,
  ...more,
});

function renderSidebar(path = "/") {
  return render(
    <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
      <MemoryRouter initialEntries={[path]}>
        <WorkspaceSidebar open recordCount={0} activeCollection="Education" />
      </MemoryRouter>
    </TamaguiProvider>,
  );
}
const section = (name: string) => within(screen.getByRole("region", { name }));

describe("Workspace sidebar", () => {
  // Collapsed sections and Recent are remembered in local storage; each test starts without them.
  beforeEach(() => {
    window.localStorage.clear();
    registryTables.splice(0);
    Object.assign(workspace, { views: [], spaces: [], pages: [], pins: [] });
  });

  it("groups tables by domain and life area, and keeps the rest under No area yet", () => {
    registryTables.push(employmentRow);
    renderSidebar();
    const domain = screen.getByRole("group", { name: "Test domain" });
    expect(within(domain).getByRole("button", { name: "Test area" })).toHaveAttribute("aria-expanded", "true");
    expect(within(domain).getByRole("link", { name: "Employment" })).toHaveAttribute("href", "/employment");
    expect(within(domain).queryByRole("link", { name: "Education" })).not.toBeInTheDocument();

    const noArea = screen.getByRole("button", { name: "No area yet" });
    expect(noArea.closest("[role=group]")).toBeNull();
    for (const name of ["Gem Hues", "Education", "Addresses", "Expense Tracker", "Services", "Garden plants"])
      expect(section("Tables").getByRole("link", { name })).toBeInTheDocument();
    expect(section("Tables").getByRole("link", { name: "New table" })).toHaveAttribute("href", "/new-table");

    fireEvent.click(noArea);
    expect(noArea).toHaveAttribute("aria-expanded", "false");
    expect(section("Tables").queryByRole("link", { name: "Education" })).not.toBeInTheDocument();
    expect(section("Tables").getByRole("link", { name: "Employment" })).toBeInTheDocument();
  });

  it("names each table with its registry title and links to the view used last", () => {
    registryTables.push({
      ...employmentRow,
      tableID: "T2",
      physicalName: "Transactions",
      title: "Spending",
      areaID: null,
    });
    workspace.views = [
      view("V-old", "ExpenseTransaction", { updatedAt: "2026-11-01T00:00:00Z" }),
      view("V-new", "Transactions", { viewType: "Table", isDefault: false }),
    ];
    renderSidebar();
    expect(screen.getByRole("link", { name: "Spending" })).toHaveAttribute("href", "/v/V-new");
    expect(screen.queryByRole("link", { name: "Expense Tracker" })).not.toBeInTheDocument();
    // Tables without a registry row keep their Console label.
    expect(screen.getByRole("link", { name: "Addresses" })).toBeInTheDocument();
  });

  it("lists Spaces with nested pages, and keeps a page whose Space or parent is gone", () => {
    workspace.spaces = [
      { spaceID: "S1", name: "Garden", icon: null, hueToken: null, parentSpaceID: null, sortOrder: 0 },
    ];
    workspace.pages = [
      page("P1", "Planting plan", { spaceID: "S1" }),
      page("P2", "Seed list", { spaceID: "S1", parentPageID: "P1" }),
      page("P3", "Loose page", { spaceID: "missing", parentPageID: "missing" }),
      page("P4", "A record's page", { recordTableID: "T1", recordID: "7" }),
    ];
    renderSidebar("/p/P2");
    const spaces = section("Spaces");
    expect(spaces.getByRole("link", { name: "Planting plan" })).toHaveAttribute("href", "/p/P1");
    expect(spaces.getByRole("link", { name: "Seed list" })).toHaveAttribute("aria-current", "page");
    expect(spaces.getByRole("link", { name: "Loose page" })).toBeInTheDocument();
    expect(spaces.queryByRole("link", { name: "A record's page" })).not.toBeInTheDocument();
    // Domains stand in only until there are Spaces.
    expect(spaces.queryByRole("link", { name: "Test domain" })).not.toBeInTheDocument();
    fireEvent.click(spaces.getByRole("button", { name: "Garden" }));
    expect(spaces.queryByRole("link", { name: "Planting plan" })).not.toBeInTheDocument();
  });

  it("shows Favourites and skips one whose view was deleted", () => {
    workspace.views = [view("V1", "Education")];
    workspace.pins = [
      { pinID: "A", targetKind: "View", targetID: "V1", sortOrder: 0 },
      { pinID: "B", targetKind: "View", targetID: "deleted", sortOrder: 1 },
    ];
    renderSidebar();
    expect(section("Favourites").getAllByRole("link")).toHaveLength(1);
    expect(section("Favourites").getByRole("link", { name: "Education" })).toHaveAttribute("href", "/v/V1");
  });

  it("remembers recent places by ID only, once per table", () => {
    workspace.views = [
      view("V1", "Education"),
      view("V2", "Education", { viewType: "Table", name: "Table" }),
      view("V3", "Employment"),
    ];
    for (const path of ["/v/V3", "/v/V1/record/private-7", "/v/V2"]) renderSidebar(path).unmount();
    renderSidebar();
    expect(
      section("Recent")
        .getAllByRole("link")
        .map((link) => link.getAttribute("href")),
    ).toEqual(["/v/V2", "/v/V3"]);
    expect(window.localStorage.getItem("gemsforge:sidebar-recent")).toBe('["View:V2","View:V1","View:V3"]');
  });

  it("keeps every other screen reachable under More", () => {
    renderSidebar();
    const more = screen.getByRole("button", { name: "More" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(more);
    for (const name of ["Home", "My Space", "Workspace", "Domains", "Life areas", "ForgeKeeper"])
      expect(section("More").getByRole("link", { name })).toBeInTheDocument();
  });

  it("lists Create My Gem right after My Space", () => {
    renderSidebar();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    const links = section("More").getAllByRole("link");
    const mySpace = links.findIndex((link) => link.getAttribute("href") === "/my-space");
    expect(links[mySpace + 1]).toHaveAccessibleName("Create My Gem");
    expect(links[mySpace + 1]).toHaveAttribute("href", "/my-gem");
  });
});
