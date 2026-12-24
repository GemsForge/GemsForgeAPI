import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import type { EditorBlock } from "@gemsforge/editor";
import { api, type ViewField, type ViewRow, type ViewRows, type WorkspaceViewSummary } from "../../api";
import { TamaguiProvider } from "tamagui";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import { CardBlock } from "./CardBlock";

const view = (viewID: string, name: string): WorkspaceViewSummary => ({
  viewID,
  tableName: "Projects",
  name,
  viewType: "Table",
  isDefault: false,
  sortOrder: 0,
  workspaceState: null,
  updatedAt: null,
});
const field = (key: string, change: Partial<ViewField> = {}): ViewField => ({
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
const row = (recordID: string, status: string): ViewRow => ({
  tableName: "Projects",
  recordID,
  title: `Project ${recordID}`,
  fields: { Status: status, Spent: "10", Budget: "40" },
  labels: {},
});
const number = { type: "Number", isNumber: true } as const;

let rows: ViewRow[];
let saved: EditorBlock[];
const answer = (limit = 50, offset = 0): ViewRows => ({
  viewID: "V1",
  viewType: "Table",
  fields: [field("Status", { type: "Status", canGroup: true }), field("Spent", number), field("Budget", number)],
  sources: [],
  groups: [],
  rows: rows.slice(offset, offset + limit),
  total: rows.length,
  undated: 0,
  limit,
  offset,
  notices: [],
});

function Page({ block }: { block: EditorBlock }) {
  const [current, setCurrent] = useState(block);
  return (
    <CardBlock
      block={current}
      onChange={(changes) => {
        saved.push({ ...current, ...changes });
        setCurrent({ ...current, ...changes });
      }}
    />
  );
}
const show = (props: Record<string, unknown>, viewID: string | null = "V1") =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <MemoryRouter>
          <Page block={{ id: "b", parentID: null, kind: "Metric", content: {}, props, extra: { viewID } }} />
        </MemoryRouter>
      </TamaguiProvider>
    </QueryClientProvider>,
  );

beforeEach(() => {
  saved = [];
  // jsdom has no layout to scroll.
  Element.prototype.scrollIntoView = () => undefined;
  rows = [row("1", "To do"), row("2", "Blocked"), row("3", "Done")];
  vi.spyOn(api, "listTables").mockResolvedValue([
    {
      tableID: "T1",
      physicalName: "Projects",
      title: "Home projects",
      icon: null,
      spaceID: null,
      areaID: null,
      isBuiltIn: false,
    },
  ]);
  vi.spyOn(api, "listViews").mockResolvedValue([view("V1", "Open projects"), view("V2", "Trips")]);
  vi.spyOn(api, "listViewRows").mockImplementation(async (_viewID, { limit, offset }) => answer(limit, offset));
  vi.spyOn(api, "getViewSummary").mockResolvedValue({ value: 30, total: 120, rowCount: 3 });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("CardBlock", () => {
  it("reads its view and links to it and to each record", async () => {
    show({ card: "NeedsYou" });
    expect(await screen.findByText("2 items need you, and 1 of them is blocked.")).toBeInTheDocument();
    const [first] = screen.getAllByRole("listitem");
    expect(within(first).getByRole("link", { name: "Project 2" })).toHaveAttribute("href", "/schema/Projects/record/2");
    expect(await screen.findByRole("link", { name: "Open projects" })).toHaveAttribute("href", "/v/V1");
    expect(screen.getByText(/3 records/)).toBeInTheDocument();
  });

  it("reads every page of a long view, and says so when there are too many to read", async () => {
    rows = Array.from({ length: 1200 }, (_, index) => row(String(index), "Done"));
    show({ card: "Recap" });
    expect(await screen.findByText("1000 done, 0 blocked and 0 follow-ups.")).toBeInTheDocument();
    expect(screen.getByText(/Counts the first 1,000 of 1,200 records/)).toBeInTheDocument();
    expect(api.listViewRows).toHaveBeenCalledTimes(5);
  });

  it("asks for a view first, then saves the one chosen in its settings", async () => {
    show({ card: "StatusTable" }, null);
    fireEvent.click(await screen.findByRole("button", { name: "Choose a view" }));
    const dialog = await screen.findByRole("dialog", { name: "Status table settings" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save card" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Choose the view this card reads.");
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Question" }), {
      target: { value: "Which projects are stuck?" },
    });
    fireEvent.click(within(dialog).getByRole("combobox", { name: /View to read/ }));
    fireEvent.keyDown(await screen.findByRole("option", { name: "Open projects (Home projects)" }), { key: "Enter" });
    expect(await within(dialog).findByRole("combobox", { name: /Status/ })).toHaveTextContent("Automatic: Status");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save card" }));
    expect(await screen.findByText("1 of 3 is stuck, and 1 is done.")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Which projects are stuck?" })).toBeInTheDocument();
    expect(saved.at(-1)?.extra).toEqual({ viewID: "V1" });
    expect(saved.at(-1)?.props).toEqual({
      card: "StatusTable",
      question: "Which projects are stuck?",
      size: "M",
      fields: {},
    });
  });

  it("adds up a Meter with the API's own total", async () => {
    show({ card: "Meter", together: true });
    expect(await screen.findByText("Open projects is at 25%, with 90 left.")).toBeInTheDocument();
    expect(api.getViewSummary).toHaveBeenCalledWith(
      "V1",
      { function: "used", field: "Spent", totalField: "Budget" },
      expect.anything(),
    );
  });

  it("shows each tile's own answer, and what is wrong with one that has none", async () => {
    vi.mocked(api.getViewSummary).mockImplementation(async (viewID) => {
      if (viewID === "V2") throw new Error("Out of reach");
      return { value: 12, rowCount: 12 };
    });
    show({
      card: "TileRow",
      tiles: [
        { id: "1", label: "Open", viewID: "V1", function: "count" },
        { id: "2", label: "Trips", viewID: "V2", function: "sum", field: "Cost" },
        { id: "3", label: "Old", viewID: "V9", function: "count" },
      ],
    });
    expect(await screen.findByText("Open: 12.")).toBeInTheDocument();
    expect(screen.getByText("Out of reach")).toBeInTheDocument();
    expect(screen.getByText("Its view is gone")).toBeInTheDocument();
  });

  it("says so when its view or its field is gone", async () => {
    show({ card: "Recap" }, "V9");
    expect(await screen.findByText("The view this card read is gone.")).toBeInTheDocument();
    cleanup();
    show({ card: "Recap", fields: { statusField: "Old" } });
    expect(await screen.findByText(/The field this card used for “Status” is gone/)).toBeInTheDocument();
  });

  it("offers another try when the records can't be read", async () => {
    vi.mocked(api.listViewRows).mockRejectedValueOnce(new Error("Cannot reach Gem Life."));
    show({ card: "Recap" });
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load this card: Cannot reach Gem Life.");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText("1 done, 1 blocked and 1 follow-up.")).toBeInTheDocument());
  });
});
