import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { api, type ViewField, type ViewRow, type WorkspaceBlock, type WorkspacePage } from "../../api";
import type { WorkspaceViewSummary } from "../../api";
import type { CardBody } from "../dashboard-cards/cardTypes";
import { loadWidgetCards, rowsOf } from "./widgetCards";

const now = () => new Date(2026, 11, 25, 14, 0);
const page = (pageID: string, layout = "Dashboard") => ({ pageID, title: `Page ${pageID}`, layout }) as WorkspacePage;
const block = (blockID: string, card: string, viewID: string | null) =>
  ({
    blockID,
    kind: "Metric",
    content: {},
    props: { card, question: `Question ${blockID}` },
    viewID,
  }) as unknown as WorkspaceBlock;
const field = (key: string, change: Partial<ViewField>) =>
  ({ key, name: key, type: "Text", options: [], isVisible: true, ...change }) as ViewField;
const row = (recordID: string, title: string, fields: Record<string, string>): ViewRow => ({
  tableName: "Projects",
  recordID,
  title,
  fields,
  labels: {},
});

let rows: Record<string, ViewRow[]>;
let blocks: Record<string, WorkspaceBlock[]>;
const load = () => loadWidgetCards(new QueryClient(), now);

beforeEach(() => {
  vi.restoreAllMocks();
  rows = {
    needs: [row("1", "Renew the domain", { Status: "Blocked" }), row("2", "Book the boiler", { Status: "Done" })],
    budget: Array.from({ length: 9 }, (_, index) =>
      row(`${index}`, `Item ${index}`, { Spent: `${90 - index}`, Budget: "100" }),
    ),
  };
  blocks = { D1: [block("A", "NeedsYou", "needs")], D2: [block("B", "Meter", "budget"), block("C", "Meter", "gone")] };
  vi.spyOn(api, "listWorkspacePages").mockResolvedValue([page("D1"), page("P1", "Document"), page("D2")]);
  vi.spyOn(api, "listViews").mockResolvedValue(
    ["needs", "budget"].map((viewID) => ({ viewID, name: viewID, tableName: "Projects" }) as WorkspaceViewSummary),
  );
  vi.spyOn(api, "listPageBlocks").mockImplementation(async (pageID) => blocks[pageID]);
  vi.spyOn(api, "listViewRows").mockImplementation(
    async (viewID) =>
      ({
        fields: [
          field("Status", { type: "Status", canGroup: true }),
          field("Spent", { type: "Number", isNumber: true }),
          field("Budget", { type: "Number", isNumber: true }),
        ],
        rows: rows[viewID],
        total: rows[viewID].length,
      }) as never,
  );
});

describe("loadWidgetCards", () => {
  it("reads every card on every dashboard, in the dashboard's own words", async () => {
    const cards = await load();
    expect(cards?.map(({ id, dashboardID }) => [id, dashboardID])).toEqual([
      ["A", "D1"],
      ["B", "D2"],
      ["C", "D2"],
    ]);
    expect(cards?.[0]).toEqual({
      id: "A",
      dashboardID: "D1",
      dashboard: "Page D1",
      question: "Question A",
      finding: "1 item needs you, and it is blocked.",
      status: { word: "Blocked", tone: "bad" },
      rows: [{ title: "Renew the domain", status: { word: "Blocked", tone: "bad" } }],
      total: 1,
    });
    expect(cards?.[1]).toMatchObject({ status: { word: "Near the limit" }, total: 9 });
    expect(cards?.[1].rows).toHaveLength(7);
    expect(cards?.[1].rows[0]).toMatchObject({ title: "Item 0", value: "90%", fraction: 0.9 });
    expect(cards?.[2]).toMatchObject({ finding: "The view this card read is gone.", rows: [], total: 0 });
  });

  it("keeps the other cards when one can't be read, and answers with nothing when none can", async () => {
    const read = vi.mocked(api.listViewRows).getMockImplementation()!;
    vi.mocked(api.listViewRows).mockImplementation(async (viewID, ...rest) => {
      if (viewID === "needs") throw new Error("No answer.");
      return read(viewID, ...rest);
    });
    expect((await load())?.map(({ finding }) => finding)[0]).toBe("No answer.");
    blocks.D2 = [];
    expect(await load()).toBeUndefined();
    vi.mocked(api.listViews).mockRejectedValue(new Error("No answer."));
    expect(await load()).toBeUndefined();
  });

  it("answers with an empty list when no dashboard has a card", async () => {
    blocks = { D1: [], D2: [] };
    expect(await load()).toEqual([]);
  });

  it("stops at 60 cards, each well under the bridge's 16 KB", async () => {
    rows.budget.forEach((item) => (item.title = "目標".repeat(200)));
    blocks.D2 = Array.from({ length: 80 }, (_, index) => block(`B${index}`, "Meter", "budget"));
    const cards = await load();
    expect(cards).toHaveLength(60);
    for (const card of cards!) expect(new TextEncoder().encode(JSON.stringify(card)).length).toBeLessThan(8_000);
  });
});

describe("rowsOf", () => {
  const item = (title: string) => ({ id: title, title });
  const ok = { word: "Done", tone: "ok" } as const;
  const bad = { word: "Failed", tone: "bad" } as const;
  it.each<[CardBody, unknown[]]>([
    [
      { kind: "StatusTable", columns: [], rows: [{ ...item("A"), status: ok, cells: [] }] },
      [{ title: "A", status: ok }],
    ],
    [{ kind: "TileRow", tiles: [{ id: "1", label: "Open", value: null }] }, [{ title: "Open", value: "—" }]],
    [{ kind: "Recap", columns: [{ status: ok, items: [item("A")] }] }, [{ title: "A", status: ok }]],
    [
      { kind: "Countdown", items: [{ ...item("A"), count: "3 days", when: "", status: ok }] },
      [{ title: "A", value: "3 days", status: ok }],
    ],
    [
      {
        kind: "DayTimeline",
        now: 600,
        nowText: "",
        allDay: [item("Holiday")],
        events: [
          { ...item("Past"), minutes: 500, time: "8:20 AM" },
          { ...item("Next"), minutes: 700, time: "11:40 AM" },
        ],
      },
      [
        { title: "Next", value: "11:40 AM" },
        { title: "Holiday", value: "All day" },
        { title: "Past", value: "8:20 AM, passed" },
      ],
    ],
    [
      {
        kind: "Bars",
        bars: [
          { ...item("A"), value: 4, text: "4" },
          { ...item("B"), value: -1, text: "-1" },
        ],
      },
      [
        { title: "A", value: "4", fraction: 1 },
        { title: "B", value: "-1", fraction: 0 },
      ],
    ],
    [
      {
        kind: "StackedBar",
        segments: [
          { status: ok, count: 3 },
          { status: bad, count: 1 },
        ],
        reasons: [],
      },
      [
        { title: "Done", value: "3", status: ok, fraction: 0.75 },
        { title: "Failed", value: "1", status: bad, fraction: 0.25 },
      ],
    ],
    [
      { kind: "Matrix", places: ["x", "y"], rows: [{ ...item("A"), cells: [ok, null] }] },
      [{ title: "A", value: "On in 1 of 2" }],
    ],
    [
      {
        kind: "Lanes",
        steps: ["Draft"],
        rows: [
          { ...item("A"), at: 0 },
          { ...item("B"), at: -1 },
        ],
      },
      [
        { title: "A", value: "Draft" },
        { title: "B", value: "No step" },
      ],
    ],
    [{ kind: "QandA", items: [{ ...item("A"), answer: null }] }, [{ title: "A", value: "No answer yet" }]],
    [{ kind: "Freshness", stamp: "25 Dec", age: "today", status: ok }, [{ title: "Last change", value: "25 Dec" }]],
    [{ kind: "Freshness", stamp: null, age: "", status: null }, []],
  ])("turns $kind into rows", (body, expected) => {
    expect(rowsOf(body)).toEqual(expected);
  });
});
