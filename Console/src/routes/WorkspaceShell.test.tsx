import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import { TamaguiProvider } from "tamagui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import {
  api,
  type SidebarPin,
  type WorkspaceBlock,
  type WorkspacePage,
  type WorkspaceTable,
  type WorkspaceViewSummary,
} from "@gemsforge/engine/api";
import { AuthProvider } from "@gemsforge/engine/auth/AuthProvider";
import { clearSession, saveSession } from "@gemsforge/engine/auth/session";
import type { Education } from "@gemsforge/engine/types";
import { AppRoutes } from "./AppRoutes";
import { lazyScreen } from "../test/lazyScreen";

type LayoutType = "Table" | "List" | "Gallery" | "Grid";
const view = (viewID: string, tableName: string, viewType: LayoutType, day: number) => ({
  viewID,
  tableName,
  name: viewType,
  viewType,
  isDefault: false,
  sortOrder: 0,
  workspaceState: "{}",
  updatedAt: `2026-12-0${day}T00:00:00Z`,
});
const school: Education = {
  id: "EDU-1",
  educationType: "Course",
  institutionName: "Northview School",
  program: "Botany",
  fieldOfStudy: null,
  credential: null,
  credentialID: null,
  startDate: null,
  endDate: null,
  awardedDate: null,
  status: "Active",
  address: null,
  website: null,
  notes: null,
};
const plan: WorkspacePage = {
  pageID: "P1",
  spaceID: null,
  parentPageID: null,
  title: "Planting plan",
  icon: null,
  cover: null,
  layout: "Document",
  recordTableID: null,
  recordID: null,
  version: 4,
  updatedAt: null,
};

let views: Array<WorkspaceViewSummary & { viewType: LayoutType }>;
let pins: SidebarPin[];
let phone: boolean;

beforeEach(() => {
  window.localStorage.clear();
  views = [view("V-table", "Education", "Table", 1), view("V-list", "Education", "List", 5)];
  pins = [];
  phone = false;
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: phone && query.includes("767"),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
  }));
  vi.spyOn(api, "listDomains").mockResolvedValue([]);
  vi.spyOn(api, "listRootPages").mockResolvedValue([]);
  vi.spyOn(api, "listEducation").mockResolvedValue([school]);
  vi.spyOn(api, "listEmployment").mockResolvedValue([]);
  vi.spyOn(api, "listAddresses").mockResolvedValue([]);
  vi.spyOn(api, "listTransactions").mockResolvedValue([]);
  vi.spyOn(api, "listGemHues").mockResolvedValue([]);
  vi.spyOn(api, "listServiceAccounts").mockResolvedValue([]);
  vi.spyOn(api, "getSchemaPageTables").mockResolvedValue({ tables: [], availableTables: [] });
  vi.spyOn(api, "listTables").mockResolvedValue([]);
  vi.spyOn(api, "listLifeAreas").mockResolvedValue([]);
  vi.spyOn(api, "listTrash").mockResolvedValue([]);
  vi.spyOn(api, "getTableView").mockImplementation(async (tableName, viewType) => ({
    view:
      views.find((item) => item.tableName === tableName && item.viewType === viewType) ??
      view("none", tableName, viewType, 1),
    columns: [],
    queries: [],
  }));
  vi.spyOn(api, "listViews").mockImplementation(async () => views);
  vi.spyOn(api, "listSpaces").mockResolvedValue([]);
  vi.spyOn(api, "listWorkspacePages").mockResolvedValue([plan]);
  vi.spyOn(api, "listPageBlocks").mockResolvedValue([
    pageBlock("B1", "Text", { text: "Sow the beans in May." }),
    pageBlock("B2", "Embed", {}),
  ]);
  vi.spyOn(api, "listPageBacklinks").mockResolvedValue([]);
  vi.spyOn(api, "listSidebarPins").mockImplementation(async () => pins);
  vi.spyOn(api, "saveTableViewWorkspaceState").mockImplementation(async (tableName, viewType) => {
    const saved =
      views.find((item) => item.tableName === tableName && item.viewType === viewType) ??
      view(`new-${viewType}`, tableName, viewType, 9);
    views = [...views.filter((item) => item !== saved), saved];
    return saved;
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  clearSession();
});

function Address() {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="address">{pathname + search + hash}</output>
      <button onClick={() => void navigate(-1)}>Test Go back</button>
      <button onClick={() => void navigate(1)}>Test Go forward</button>
    </>
  );
}
function open(...paths: string[]) {
  saveSession({ token: "test-session", expiresAt: "2099-01-01T00:00:00Z" });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme="dark">
        <AuthProvider>
          <MemoryRouter initialEntries={paths}>
            <Address />
            <AppRoutes />
          </MemoryRouter>
        </AuthProvider>
      </TamaguiProvider>
    </QueryClientProvider>,
  );
}
const pageBlock = (blockID: string, kind: string, content: Record<string, unknown>): WorkspaceBlock => ({
  blockID,
  parentBlockID: null,
  kind,
  content,
  props: {},
  viewID: null,
  notebookID: null,
  version: 1,
});
const address = () => screen.getByTestId("address").textContent;
const breadcrumb = () => within(screen.getByRole("navigation", { name: "Breadcrumb" }));

describe("Addresses", () => {
  it.each([
    ["/education", "/v/V-list"],
    ["/education?from=home#top", "/v/V-list?from=home#top"],
    ["/education-wireframe", "/v/V-list"],
  ])("moves %s to the view used last", async (path, expected) => {
    open(path);
    expect(await screen.findByRole("heading", { name: "Education" }, lazyScreen)).toBeInTheDocument();
    expect(address()).toBe(expected);
    expect(screen.getByRole("tab", { name: "List view" })).toHaveAttribute("aria-selected", "true");
  });

  it("keeps the record in an old link, and Back and Forward land on the same records", async () => {
    open("/trash", "/education/record/EDU-1");
    expect(await screen.findByRole("heading", { name: "Northview School" }, lazyScreen)).toBeInTheDocument();
    expect(address()).toBe("/v/V-list/record/EDU-1");
    expect(breadcrumb().getByText("Northview School")).toHaveAttribute("aria-current", "page");

    fireEvent.click(breadcrumb().getByRole("link", { name: "Education" }));
    expect(await screen.findByRole("heading", { name: "Education" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Test Go back" }));
    expect(await screen.findByRole("heading", { name: "Northview School" })).toBeInTheDocument();
    // The old address isn't left in the history, so Back leaves the table instead of bouncing.
    fireEvent.click(screen.getByRole("button", { name: "Test Go back" }));
    expect(await screen.findByRole("heading", { name: "Trash" }, lazyScreen)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Test Go forward" }));
    expect(await screen.findByRole("heading", { name: "Northview School" })).toBeInTheDocument();
    expect(address()).toBe("/v/V-list/record/EDU-1");
  });

  it("opens the layout of the addressed view, not the one used last", async () => {
    open("/v/V-table");
    expect(await screen.findByRole("heading", { name: "Education" }, lazyScreen)).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Table view" })).toHaveAttribute("aria-selected", "true");
    expect(address()).toBe("/v/V-table");
  });

  it("moves the address with the layout without reopening the screen", async () => {
    open("/trash", "/v/V-table");
    const heading = await screen.findByRole("heading", { name: "Education" }, lazyScreen);
    const list = screen.getByRole("tab", { name: "List view" });
    list.focus();
    fireEvent.click(list);
    await waitFor(() => expect(address()).toBe("/v/V-list"));
    expect(screen.getByRole("heading", { name: "Education" })).toBe(heading);
    expect(list).toHaveFocus();

    // Gallery has no view yet: the autosave creates one, and the address follows.
    fireEvent.click(screen.getByRole("tab", { name: "Gallery view" }));
    await waitFor(() => expect(address()).toBe("/v/new-Gallery"));
    expect(screen.getByRole("tab", { name: "Gallery view" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByRole("button", { name: "Test Go back" }));
    expect(await screen.findByRole("heading", { name: "Trash" }, lazyScreen)).toBeInTheDocument();
  });

  it("gives a layout its address when choosing it is the first change after loading", async () => {
    open("/v/V-table");
    await screen.findByRole("heading", { name: "Education" }, lazyScreen);
    fireEvent.click(screen.getByRole("tab", { name: "Gallery view" }));
    await waitFor(() => expect(address()).toBe("/v/new-Gallery"));
  });

  it("gives a table without a view its first one, once", async () => {
    open("/transactions");
    expect(await screen.findByRole("heading", { name: "Expense Tracker" }, lazyScreen)).toBeInTheDocument();
    expect(address()).toBe("/v/new-Gallery");
    expect(vi.mocked(api.saveTableViewWorkspaceState).mock.calls).toEqual([["ExpenseTransaction", "Gallery", "{}"]]);
  });

  it("still opens the table when views can't be read or saved", async () => {
    vi.mocked(api.listViews).mockRejectedValue(new Error("offline"));
    open("/education");
    expect(await screen.findByRole("heading", { name: "Education" }, lazyScreen)).toBeInTheDocument();
    expect(address()).toBe("/education");
  });

  it.each(["/v/missing", "/v/%E0", "/v/V-list/typo", "/education/typo", "/p/missing"])(
    "shows not found for %s",
    async (path) => {
      open(path);
      expect(await screen.findByRole("heading", { name: "Page not found" })).toBeInTheDocument();
      expect(api.saveTableViewWorkspaceState).not.toHaveBeenCalled();
    },
  );

  it("switches a page between a document, a dashboard grid and a canvas, and keeps its blocks", async () => {
    let stored = plan;
    vi.mocked(api.listWorkspacePages).mockImplementation(async () => [stored]);
    const change = vi.spyOn(api, "setWorkspacePageLayout").mockImplementation(async (_, layout, version) => {
      stored = { ...plan, layout, version: version + 1 };
      return stored;
    });
    open("/p/P1");
    expect(await screen.findByText("Sow the beans in May.", undefined, lazyScreen)).toBeInTheDocument();
    const layout = within(screen.getByRole("group", { name: "Page layout" }));
    expect(layout.getByRole("button", { name: "Document" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(layout.getByRole("button", { name: "Document" }));
    expect(change).not.toHaveBeenCalled();

    fireEvent.click(layout.getByRole("button", { name: "Dashboard" }));
    await waitFor(() =>
      expect(layout.getByRole("button", { name: "Dashboard" })).toHaveAttribute("aria-pressed", "true"),
    );
    expect(change.mock.calls).toEqual([["P1", "Dashboard", 4]]);
    expect(screen.getByText("Sow the beans in May.")).toBeInTheDocument();

    fireEvent.click(layout.getByRole("button", { name: "Canvas" }));
    expect(await screen.findByRole("group", { name: "Canvas" })).toBeInTheDocument();
    expect(change).toHaveBeenLastCalledWith("P1", "Canvas", 5);
    expect(await screen.findByText("Sow the beans in May.")).toBeInTheDocument();
  });

  it("says so when the layout can't be changed", async () => {
    vi.spyOn(api, "setWorkspacePageLayout").mockRejectedValue(new Error("offline"));
    open("/p/P1");
    fireEvent.click(await screen.findByRole("button", { name: "Dashboard" }, lazyScreen));
    expect(await screen.findByText("Couldn't change the layout: offline")).toHaveAttribute("role", "alert");
    expect(screen.getByRole("button", { name: "Document" })).toHaveAttribute("aria-pressed", "true");
  });

  it("opens a page with its text, keeps a block it can't show, and renames it with its version", async () => {
    const rename = vi.spyOn(api, "renameWorkspacePage").mockResolvedValue({ ...plan, title: "Bean plan", version: 5 });
    open("/p/P1");
    expect(await screen.findByText("Sow the beans in May.")).toBeInTheDocument();
    expect(screen.getByText("Embed block, kept as it is")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Share/ })).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(screen.getByRole("heading", { name: /Planting plan/ }).querySelector(".gem-field-display-value")!);
    const field = screen.getByRole("textbox", { name: "Page title" });
    fireEvent.change(field, { target: { value: "Bean plan" } });
    fireEvent.blur(field);
    await waitFor(() => expect(rename).toHaveBeenCalledWith("P1", "Bean plan", 4));
  });
});

describe("Connected pages", () => {
  const beans = { ...plan, pageID: "P2", title: "Beans" };
  const mention = (pageId: string, label: string) =>
    pageBlock("B1", "Text", {
      text: `See ${label}`,
      rich: [
        { type: "text", text: "See " },
        { type: "mention", pageId, label },
      ],
    });

  it("opens a mentioned page, which lists the page it was mentioned on", async () => {
    vi.mocked(api.listWorkspacePages).mockResolvedValue([plan, beans]);
    vi.mocked(api.listPageBlocks).mockImplementation(async (pageID) =>
      pageID === "P1" ? [mention("P2", "Old name")] : [],
    );
    vi.mocked(api.listPageBacklinks).mockImplementation(async (pageID) => (pageID === "P2" ? [plan] : []));
    open("/p/P1");
    const link = await screen.findByRole("link", { name: "Beans" }, lazyScreen);
    expect(link).toHaveAttribute("href", "/p/P2");
    fireEvent.click(link);
    await waitFor(() => expect(address()).toBe("/p/P2"));
    const linkedFrom = within(await screen.findByRole("navigation", { name: "Linked from" }));
    fireEvent.click(linkedFrom.getByRole("link", { name: "Planting plan" }));
    await waitFor(() => expect(address()).toBe("/p/P1"));
  });

  it("opens a record's page on the record itself", async () => {
    vi.mocked(api.listWorkspacePages).mockResolvedValue([{ ...plan, recordTableID: "T1", recordID: "EDU-1" }]);
    vi.mocked(api.listTables).mockResolvedValue([
      { tableID: "T1", physicalName: "Education", title: "Education" } as WorkspaceTable,
    ]);
    vi.spyOn(api, "renameWorkspacePage").mockResolvedValue(plan);
    vi.spyOn(api, "getRecordBody").mockResolvedValue({
      recordID: "EDU-1",
      markdown: "",
      revision: 0,
      updatedAt: null,
      pageID: "P1",
    });
    open("/p/P1");
    expect(await screen.findByText("Sow the beans in May.", undefined, lazyScreen)).toBeInTheDocument();
    expect(address()).toBe("/v/V-list/record/EDU-1");
    expect(screen.getByRole("heading", { name: "Northview School" })).toBeInTheDocument();
  });
});

describe("Toolbar and sidebar", () => {
  it("remembers a hidden sidebar", async () => {
    open("/trash");
    fireEvent.click(await screen.findByRole("button", { name: "Hide sidebar" }));
    const toggle = screen.getByRole("button", { name: "Show sidebar" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("navigation", { name: "Workspace navigation" })).not.toBeInTheDocument();
    cleanup();
    open("/trash");
    expect(await screen.findByRole("button", { name: "Show sidebar" })).toBeInTheDocument();
  });

  it("opens the sidebar as a sheet on a phone, and Escape gives focus back", async () => {
    phone = true;
    open("/trash");
    const toggle = await screen.findByRole("button", { name: "Show sidebar" });
    fireEvent.click(toggle);
    const sidebar = screen.getByRole("navigation", { name: "Workspace navigation" });
    expect(sidebar).toContainElement(document.activeElement as HTMLElement);
    expect(toggle.closest("[inert]")).not.toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(toggle).toHaveFocus());
    expect(screen.queryByRole("navigation", { name: "Workspace navigation" })).not.toBeInTheDocument();
  });

  it("adds and removes the open view with ⌘D", async () => {
    const create = vi.spyOn(api, "createSidebarPin").mockImplementation(async (target) => {
      const pin = { pinID: "PIN", sortOrder: 0, ...target };
      pins = [pin];
      return pin;
    });
    const remove = vi.spyOn(api, "deleteSidebarPin").mockImplementation(async () => {
      pins = [];
      return null;
    });
    open("/v/V-list");
    await screen.findByRole("heading", { name: "Education" }, lazyScreen);
    const favourites = within(screen.getByRole("region", { name: "Favourites" }));
    fireEvent.keyDown(document, { key: "d", metaKey: true });
    expect(await favourites.findByRole("link", { name: "Education" })).toHaveAttribute("href", "/v/V-list");
    expect(create).toHaveBeenCalledWith({ targetKind: "View", targetID: "V-list" });
    fireEvent.keyDown(document, { key: "d", metaKey: true });
    await waitFor(() => expect(remove).toHaveBeenCalledWith("PIN"));
    await waitFor(() => expect(favourites.queryByRole("link")).not.toBeInTheDocument());
  });
});

describe("Search", () => {
  const search = async (text: string) => {
    fireEvent.keyDown(document, { key: "k", metaKey: true });
    const input = await screen.findByRole("combobox", { name: /^Search pages/ });
    fireEvent.change(input, { target: { value: text } });
    return input;
  };

  it("finds a record by any of its fields and opens it with Enter", async () => {
    open("/trash");
    await screen.findByRole("heading", { name: "Trash" }, lazyScreen);
    const input = await search("botany");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("option", { name: /Northview School/ })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(await screen.findByRole("heading", { name: "Northview School" }, lazyScreen)).toBeInTheDocument();
    expect(address()).toBe("/v/V-list/record/EDU-1");
    expect(screen.queryByRole("dialog", { name: "Search or run a command" })).not.toBeInTheDocument();
  });

  it("moves through results with the arrow keys and closes with Escape", async () => {
    open("/trash");
    const button = await screen.findByRole("button", { name: /^Search or run/ });
    button.focus();
    const input = await search("");
    const options = screen.getAllByRole("option");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(options.at(-1)).toHaveAttribute("aria-selected", "true");
    expect(input).toHaveAttribute("aria-activedescendant", options.at(-1)!.id);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(button).toHaveFocus());
  });

  it("creates a page and opens it", async () => {
    const created = { ...plan, pageID: "P9", title: "Untitled", version: 1 };
    vi.spyOn(api, "createWorkspacePage").mockImplementation(async () => {
      vi.mocked(api.listWorkspacePages).mockResolvedValue([plan, created]);
      return created;
    });
    open("/trash");
    await screen.findByRole("heading", { name: "Trash" }, lazyScreen);
    fireEvent.keyDown(await search("new page"), { key: "Enter" });
    await waitFor(() => expect(address()).toBe("/p/P9"));
  });

  it("opens New record once when the Mac menu bar's Log asks for it", async () => {
    const toHost = vi.fn();
    window.webkit = { messageHandlers: { gemLife: { postMessage: toHost } } };
    try {
      open("/p/P1");
      await screen.findByText("Sow the beans in May.", {}, lazyScreen);
      // The link loads on its own; the host can only offer Log once it has heard from it.
      await waitFor(() => expect(toHost).toHaveBeenCalled(), lazyScreen);
      window.dispatchEvent(
        new CustomEvent("gem-life-native-message", { detail: { type: "navigate", payload: { table: "Education" } } }),
      );
      const dialog = await screen.findByRole("dialog", { name: "New record" }, lazyScreen);
      expect(screen.getByTestId("address")).toHaveTextContent("/v/V-list");
      fireEvent.keyDown(dialog, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "New record" })).toBeNull());
      fireEvent.click(screen.getByText("Test Go back"));
      await screen.findByText("Sow the beans in May.", {}, lazyScreen);
      fireEvent.click(screen.getByText("Test Go forward"));
      await waitFor(() => expect(screen.getByTestId("address")).toHaveTextContent("/v/V-list"));
      expect(screen.queryByRole("dialog", { name: "New record" })).toBeNull();
    } finally {
      delete window.webkit;
    }
  }, 15_000);

  it("opens the table's own New record dialog", async () => {
    open("/v/V-list");
    await screen.findByRole("heading", { name: "Education" }, lazyScreen);
    fireEvent.keyDown(await search("new record"), { key: "Enter" });
    expect(await screen.findByRole("dialog", { name: /record/i })).toBeInTheDocument();
  });
});
