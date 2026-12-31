import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import dayjs from "dayjs";
import { MemoryRouter } from "react-router-dom";
import { TamaguiProvider } from "tamagui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EditorBlock } from "@gemsforge/editor";
import { api, APIError, type ViewRow, type ViewRows, type WorkspaceViewSummary } from "@gemsforge/engine/api";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import { ArrangingContext } from "../../screens/arranging";
import { FocusBlock } from "./FocusBlock";
import { MoodletsBlock } from "./MoodletsBlock";

const today = dayjs().format("YYYY-MM-DD");
const view = (viewID: string, name: string): WorkspaceViewSummary => ({
  viewID,
  tableName: "SampleGoals",
  name,
  viewType: "Table",
  isDefault: false,
  sortOrder: 0,
  workspaceState: null,
  updatedAt: null,
});
const row = (recordID: string, title: string): ViewRow => ({
  tableName: "SampleGoals",
  recordID,
  title,
  fields: { Area: "Learning" },
  labels: {},
});

let records: Record<string, ViewRow[] | Error>;
let saved: EditorBlock[];

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined; // jsdom has no layout to scroll
  saved = [];
  records = { V1: [row("1", "Finish the sample course"), row("2", "Second")], V2: [] };
  vi.spyOn(api, "listTables").mockResolvedValue([]);
  vi.spyOn(api, "listViews").mockResolvedValue([view("V1", "In focus"), view("V2", "Walks")]);
  vi.spyOn(api, "listViewRows").mockImplementation(async (viewID, query) => {
    const rows = records[viewID];
    if (rows instanceof Error) throw rows;
    const field = { key: "Area", name: "Area", type: "Text", options: [], isVisible: true };
    return {
      viewID,
      viewType: "Table",
      fields: [field],
      sources: [],
      groups: [],
      rows: rows.slice(0, query.limit),
      total: rows.length,
      undated: 0,
      notices: [],
    } as unknown as ViewRows;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function show(Block: typeof FocusBlock, hud?: unknown, canSave = true) {
  function Page() {
    const [block, setBlock] = useState<EditorBlock>({
      id: "b",
      parentID: null,
      kind: "Metric",
      content: {},
      props: { avatar: "sample", grid: { width: 4 }, hud },
    });
    return (
      <Block
        block={block}
        onChange={(changes) => {
          saved.push({ ...block, ...changes });
          setBlock({ ...block, ...changes });
        }}
      />
    );
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <MemoryRouter>
          <ArrangingContext value={{ canSave, start: null }}>
            <Page />
          </ArrangingContext>
        </MemoryRouter>
      </TamaguiProvider>
    </QueryClientProvider>,
  );
}
const focus = (view_id: string) => ({
  type: "focus",
  id: "focus",
  title: "This week",
  binding: { table: "SampleGoals", view_id },
});
const chip = (id: string, label: string, view_id: string, extra = {}) => ({
  id,
  label,
  source: "you-logged",
  binding: { table: "SampleGoals", view_id },
  ...extra,
});
const moodlets = (...items: unknown[]) => ({ type: "moodlets", id: "moodlets", items });

/** Picks from the shared menu, which isn't a native select. */
async function pick(label: string, option: RegExp) {
  fireEvent.click(within(screen.getByRole("dialog")).getByLabelText(label));
  fireEvent.keyDown(await screen.findByRole("option", { name: option }), { key: "Enter" });
}

describe("Focus", () => {
  it("shows the view's first record and opens it", async () => {
    show(FocusBlock, focus("V1"));
    const link = await screen.findByRole("link", { name: "Finish the sample course" });
    expect(link).toHaveAttribute("href", "/schema/SampleGoals/record/1");
    expect(screen.getByRole("heading", { name: "This week" })).toBeInTheDocument();
    expect(screen.getByText("Learning")).toBeInTheDocument();
    expect(screen.queryByText("Second")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the view (2)" })).toBeInTheDocument();
  });

  it("says when the view is empty, gone or can't be read", async () => {
    show(FocusBlock, focus("V2"));
    expect(await screen.findByText("Nothing in this view right now.")).toBeInTheDocument();
    cleanup();
    show(FocusBlock, focus("deleted"));
    expect(await screen.findByText(/view this panel read is gone/)).toBeInTheDocument();
    cleanup();
    records.V1 = new APIError("Down", 500);
    show(FocusBlock, focus("V1"));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("saves the chosen view and keeps the block's size", async () => {
    show(FocusBlock);
    fireEvent.click(screen.getByRole("button", { name: "Choose a view" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save focus" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a view first.");
    await pick("View to read", /In focus/);
    fireEvent.click(screen.getByRole("button", { name: "Save focus" }));
    expect(await screen.findByRole("link", { name: "Finish the sample course" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Focus settings" })).toHaveFocus();
    expect(saved.at(-1)?.props).toEqual({
      avatar: "sample",
      grid: { width: 4 },
      hud: { ...focus("V1"), title: "Focus" },
    });
  });

  it("offers no settings where they wouldn't be saved", async () => {
    show(FocusBlock, focus("V1"), false);
    await screen.findByRole("link", { name: "Finish the sample course" });
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});

describe("Moodlets", () => {
  it("shows a chip only while its view has a record, with its source", async () => {
    show(MoodletsBlock, moodlets(chip("chip-1", "Goal set", "V1"), chip("chip-2", "Walk done", "V2")));
    expect(await screen.findByRole("link", { name: "Goal set you logged" })).toBeInTheDocument();
    expect(screen.queryByText(/Walk done/)).not.toBeInTheDocument();
  });

  it("picks a chip's picture from its name, and hides it from screen readers", async () => {
    show(MoodletsBlock, moodlets(chip("chip-1", "Walk done", "V1"), chip("chip-2", "Restarted", "V1")));
    const walk = await screen.findByRole("link", { name: "Walk done you logged" });
    expect(walk.querySelector("svg")).toHaveClass("lucide-footprints");
    expect(walk.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    const other = screen.getByRole("link", { name: "Restarted you logged" });
    expect(other.querySelector("svg")).toHaveClass("lucide-check");
  });

  it("asks only for today's records when the chip says so", async () => {
    show(MoodletsBlock, moodlets(chip("chip-1", "Walk done", "V2", { only_today: true })));
    expect(await screen.findByText(/None right now/)).toBeInTheDocument();
    expect(api.listViewRows).toHaveBeenCalledWith("V2", { limit: 1, from: today, to: today }, expect.anything());
  });

  it("names a chip it couldn't check instead of showing it", async () => {
    records.V2 = new APIError("This view has no date field.", 422);
    show(MoodletsBlock, moodlets(chip("chip-1", "Walk done", "V2", { only_today: true })));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Couldn't check Walk done: its view needs a date field");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    records.V2 = [row("3", "Morning walk")];
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "Walk done you logged" })).toBeInTheDocument();
  });

  it("adds a chip, and refuses one without a name or view", async () => {
    show(MoodletsBlock);
    fireEvent.click(screen.getByRole("button", { name: "Add a chip" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save chips" }));
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Give chip 1 a name and a view");
    fireEvent.change(within(dialog).getByLabelText("Name"), { target: { value: "Goal set" } });
    await pick("View to read", /In focus/);
    fireEvent.click(within(dialog).getByRole("checkbox"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Save chips" }));
    expect(await screen.findByRole("link", { name: "Goal set you logged" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(saved.at(-1)?.props.hud).toEqual(moodlets(chip("chip-1", "Goal set", "V1", { only_today: false })));
  });
});
