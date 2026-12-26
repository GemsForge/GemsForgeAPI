import { beforeEach, describe, expect, it, vi } from "vitest";
import { focusManager, onlineManager, QueryClient } from "@tanstack/react-query";
import {
  api,
  type ViewField,
  type ViewRow,
  type WorkspaceBlock,
  type WorkspacePage,
  type WorkspaceViewSummary,
} from "../../api";
import { queryClient } from "../../data/queryClient";
import { loadMenuBarSummary } from "./menuBarSummary";

const now = () => new Date(2026, 11, 25, 14, 0);
const page = (pageID: string, layout: WorkspacePage["layout"] = "Dashboard"): WorkspacePage => ({
  pageID,
  spaceID: null,
  parentPageID: null,
  title: `Page ${pageID}`,
  icon: null,
  cover: null,
  layout,
  recordTableID: null,
  recordID: null,
  version: 1,
  updatedAt: null,
});
const view = (viewID: string): WorkspaceViewSummary => ({
  viewID,
  tableName: "Projects",
  name: `View ${viewID}`,
  viewType: "Table",
  isDefault: false,
  sortOrder: 0,
  workspaceState: null,
  updatedAt: null,
});
const card = (kind: string, viewID: string | null, props: Record<string, unknown> = {}): WorkspaceBlock => ({
  blockID: `${kind}-${viewID}`,
  parentBlockID: null,
  kind: "Metric",
  content: {},
  props: { card: kind, ...props },
  viewID,
  notebookID: null,
  version: 1,
});
const field = (key: string, change: Partial<ViewField>): ViewField => ({
  key,
  name: key,
  type: "Text",
  options: [],
  isMultiSelect: false,
  canFilter: true,
  canSort: true,
  canGroup: false,
  isDate: false,
  isNumber: false,
  isVisible: true,
  ...change,
});
const fields = [
  field("Status", { type: "Status", canGroup: true }),
  field("Starts", { type: "Date", isDate: true, includesTime: true }),
  field("Spent", { type: "Number", isNumber: true }),
  field("Budget", { type: "Number", isNumber: true }),
];
const row = (recordID: string, title: string, values: Record<string, string>): ViewRow => ({
  tableName: "Projects",
  recordID,
  title,
  fields: values,
  labels: {},
});

let rows: Record<string, ViewRow[]>;
let blocks: WorkspaceBlock[];
let pages: WorkspacePage[];
const load = (chosen = "") => loadMenuBarSummary(new QueryClient(), chosen, now);

beforeEach(() => {
  vi.restoreAllMocks();
  pages = [page("D1"), page("P1", "Document")];
  blocks = [card("NeedsYou", "needs"), card("Meter", "budget"), card("DayTimeline", "today")];
  rows = {
    needs: [
      row("1", "Renew the domain", { Status: "Blocked" }),
      row("2", "Choose the paint", { Status: "Waiting" }),
      row("3", "Book the boiler", { Status: "Done" }),
    ],
    budget: [
      row("4", "Groceries", { Spent: "62", Budget: "100" }),
      row("5", "Eating out", { Spent: "91", Budget: "100" }),
    ],
    today: [
      row("6", "Study block", { Starts: "2026-12-25T09:00:00" }),
      row("7", "Spanish", { Starts: "2026-12-25T15:00:00" }),
    ],
  };
  vi.spyOn(api, "listWorkspacePages").mockImplementation(async () => pages);
  vi.spyOn(api, "listViews").mockResolvedValue([view("needs"), view("budget"), view("today")]);
  vi.spyOn(api, "listTables").mockResolvedValue([]);
  vi.spyOn(api, "getSchemaPageTables").mockResolvedValue({ tables: [{ name: "ServiceLogoAssets" }] } as never);
  vi.spyOn(api, "listPageBlocks").mockImplementation(async () => blocks);
  vi.spyOn(api, "listViewRows").mockImplementation(async (viewID) => ({
    viewID,
    viewType: "Table",
    fields,
    sources: [],
    groups: [],
    rows: rows[viewID],
    total: rows[viewID].length,
    undated: 0,
    limit: 200,
    offset: 0,
    notices: [],
  }));
});

describe("loadMenuBarSummary", () => {
  it("reads what needs you, the key number and what's next from the dashboard's cards", async () => {
    const summary = await load();
    expect(summary).toMatchObject({
      state: "ready",
      dashboardID: "D1",
      dashboards: [{ id: "D1", title: "Page D1" }],
      needs: { count: 2, text: "2 items need you, and 1 of them is blocked." },
      number: "Eating out: 91%",
      next: "Spanish at 3:00 PM",
      status: {
        needs: { word: "Blocked", tone: "bad" },
        number: { word: "Near the limit", tone: "watch" },
        next: undefined,
      },
    });
    expect(summary.tables).toContainEqual({ id: "Education", title: "Education" });
    expect(summary.tables.map((table) => table.id)).not.toContain("ServiceLogoAssets");
  });

  it("never guesses between several dashboards, and keeps to the chosen one", async () => {
    pages = [page("D1"), page("D2")];
    const undecided = await load();
    expect(undecided.state).toBe("choose");
    expect(undecided.needs).toBeUndefined();
    expect(api.listPageBlocks).not.toHaveBeenCalled();
    expect((await load("D2")).dashboardID).toBe("D2");
  });

  it("says when there is no dashboard, and leaves out lines with no card", async () => {
    pages = [page("P1", "Document")];
    expect((await load()).state).toBe("none");
    pages = [page("D1")];
    blocks = [card("Countdown", "today")];
    const summary = await load();
    expect(summary.needs).toBeUndefined();
    expect(summary.number).toBeUndefined();
    expect(summary.next).toBe("Study block: today");
    expect(summary.status).toEqual({ next: { word: "Due today", tone: "watch" } });
  });

  it("uses the empty and broken cards' own words", async () => {
    rows.needs = [];
    rows.today = [];
    blocks = [card("NeedsYou", "needs"), card("Meter", "gone"), card("DayTimeline", "today")];
    expect(await load()).toMatchObject({
      needs: { count: 0, text: "Nothing needs you right now" },
      number: "The view this card read is gone.",
      next: "Nothing scheduled today",
      status: { needs: { word: "All clear", tone: "ok" }, number: undefined, next: undefined },
    });
  });

  it("reads a tile's total from the API", async () => {
    const ask = vi.spyOn(api, "getViewSummary").mockResolvedValue({ value: 12, rowCount: 12 });
    blocks = [card("TileRow", null, { tiles: [{ id: "1", label: "Open projects", viewID: "needs" }] })];
    expect((await load()).number).toBe("Open projects: 12");
    expect(ask).toHaveBeenCalledWith("needs", { function: "count" }, expect.anything());
  });

  it("reports a failed read instead of a number", async () => {
    vi.spyOn(api, "listViewRows").mockRejectedValue(new Error("The API is not answering."));
    const summary = await load();
    expect(summary).toMatchObject({ state: "failed", message: "The API is not answering." });
    expect(summary.needs).toBeUndefined();
  });

  it("keeps the other lines when one card can't be read, as the dashboard does", async () => {
    const read = vi.mocked(api.listViewRows).getMockImplementation()!;
    vi.spyOn(api, "listViewRows").mockImplementation(async (viewID, ...rest) => {
      if (viewID === "budget") throw new Error("This view has no table.");
      return read(viewID, ...rest);
    });
    const summary = await load();
    expect(summary).toMatchObject({ state: "ready", needs: { count: 2 }, number: "This view has no table." });
    expect(summary.next).toBe("Spanish at 3:00 PM");
    expect(summary.status?.number).toBeUndefined();
  });

  it("says when a card counts only a view's first records", async () => {
    const read = vi.mocked(api.listViewRows).getMockImplementation()!;
    vi.spyOn(api, "listViewRows").mockImplementation(async (...args) => ({ ...(await read(...args)), total: 1240 }));
    blocks = [card("NeedsYou", "needs")];
    expect((await load()).needs?.text).toMatch(/blocked\. \(first 3 of 1,240 records\)$/);
  });

  it("never cuts a name through the middle of an emoji", async () => {
    pages = [{ ...page("D1"), title: `${"a".repeat(58)}💎💎💎` }];
    expect((await load()).dashboards[0].title).toBe(`${"a".repeat(58)}💎…`);
  });

  it("answers from a minimized window with no internet, after a failed read too", async () => {
    focusManager.setFocused(false);
    onlineManager.setOnline(false);
    try {
      const read = vi.spyOn(api, "listViewRows");
      for (const _ of blocks) read.mockRejectedValueOnce(new Error("The API is not answering."));
      expect((await loadMenuBarSummary(queryClient, "", now)).state).toBe("failed");
      expect(read).toHaveBeenCalled();
      expect((await loadMenuBarSummary(queryClient, "", now)).state).toBe("ready");
    } finally {
      focusManager.setFocused(undefined);
      onlineManager.setOnline(true);
      queryClient.clear();
    }
  });

  it("stays under the bridge's 16 KB, however long the names are", async () => {
    pages = Array.from({ length: 80 }, (_, index) => ({ ...page(`D${index}`), title: "目標".repeat(100) }));
    const summary = await load("D79");
    expect(summary.dashboards[0].id).toBe("D79");
    expect(new TextEncoder().encode(JSON.stringify(summary)).length).toBeLessThan(12_000);
  });
});
