import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { TamaguiProvider } from "tamagui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EditorBlock } from "@gemsforge/editor";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import {
  api,
  type ViewRow,
  type ViewRows,
  type WorkspacePage,
  type WorkspaceTable,
  type WorkspaceViewSummary,
  type WorkspaceViewType,
} from "../../api";
import { workspaceBlocks } from "./workspaceBlocks";

const view = (viewID: string, name: string, viewType: WorkspaceViewType): WorkspaceViewSummary => ({
  viewID,
  tableName: "Trips",
  name,
  viewType,
  isDefault: false,
  sortOrder: 0,
  workspaceState: null,
  updatedAt: null,
});
const row = (recordID: string, group: string): ViewRow => ({
  tableName: "Trips",
  recordID,
  title: `Trip ${recordID}`,
  fields: {},
  labels: {},
  group,
});
const answer = (viewType: WorkspaceViewType): ViewRows => ({
  viewID: "V1",
  viewType,
  groupByField: "Status",
  fields: [
    {
      key: "Status",
      name: "Status",
      type: "Text",
      options: [],
      isMultiSelect: false,
      canFilter: true,
      canSort: true,
      canGroup: true,
      isDate: false,
      isNumber: false,
      isVisible: true,
    },
  ],
  sources: [{ tableName: "Trips", title: "Trips", total: 2 }],
  groups:
    viewType === "Board"
      ? [
          { value: "Next", total: 1 },
          { value: "Done", total: 1 },
        ]
      : [],
  rows: [row("1", "Next"), row("2", "Done")],
  total: 2,
  undated: 0,
  limit: 25,
  offset: 0,
  notices: [],
});
const page = (pageID: string, title: string): WorkspacePage => ({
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
});
const block = (kind: string, change: Partial<EditorBlock> = {}): EditorBlock => ({
  id: "B1",
  parentID: null,
  kind,
  content: {},
  props: {},
  ...change,
});

let saved: EditorBlock[];
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  saved = [];
  vi.spyOn(api, "listTables").mockResolvedValue([
    { tableID: "T1", physicalName: "Trips", title: "My trips" } as WorkspaceTable,
  ]);
  vi.spyOn(api, "listSpaces").mockResolvedValue([]);
  vi.spyOn(api, "listViews").mockResolvedValue([view("V1", "By status", "Board"), view("V2", "All", "Gallery")]);
  vi.spyOn(api, "listViewRows").mockImplementation(async (id) => answer(id === "V1" ? "Board" : "Gallery"));
  vi.spyOn(api, "listWorkspacePages").mockResolvedValue([page("P1", "Packing list")]);
  vi.spyOn(api, "listNotebooks").mockResolvedValue([
    {
      notebookID: "N1",
      key: "garden",
      title: "Garden notebook",
      purpose: "Plan the beds.",
      updatedAt: "2026-12-20T09:00:00Z",
      counts: { slots: 6, blocked: 0, open: 1, proposed: 2, decided: 3 },
    },
  ]);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function Page({ start }: { start: EditorBlock }) {
  const [current, setCurrent] = useState(start);
  return (
    <>
      <output data-testid="address">{useLocation().pathname}</output>
      {workspaceBlocks.render(current, (changes) => {
        saved.push({ ...current, ...changes });
        setCurrent({ ...current, ...changes });
      })}
    </>
  );
}
const show = (start: EditorBlock) =>
  render(
    <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <Page start={start} />
        </MemoryRouter>
      </QueryClientProvider>
    </TamaguiProvider>,
  );

describe("workspaceBlocks", () => {
  it("draws its own kinds and the cards, and leaves any other kind to the editor", () => {
    const kinds = ["View", "PageLink", "Notebook", "Metric", "Code", "toString"];
    expect(kinds.filter((kind) => workspaceBlocks.matches(block(kind)))).toEqual(["View", "PageLink", "Notebook"]);
    expect(workspaceBlocks.matches(block("Metric", { props: { card: "Meter" } }))).toBe(true);
    expect(workspaceBlocks.choices.slice(0, 3).map(({ label }) => label)).toEqual(["View", "Link to page", "Notebook"]);
    for (const choice of workspaceBlocks.choices)
      expect(workspaceBlocks.matches(block(choice.block.kind, choice.block))).toBe(true);
    expect(workspaceBlocks.text(block("View", { props: { name: "All (My trips)" } }))).toBe("View: All (My trips)");
  });

  it("stands in for the avatar app's blocks, with a way to open them there", () => {
    const room: EditorBlock = { id: "R", parentID: null, kind: "Metric", content: {}, props: { avatar: "room" } };
    expect(workspaceBlocks.matches(room)).toBe(true);
    expect(workspaceBlocks.size(room)).toBe("L");
    expect(workspaceBlocks.text(room)).toBe("Room");
    expect(workspaceBlocks.matches({ ...room, props: { avatar: "toString" } })).toBe(false);
    render(<MemoryRouter>{workspaceBlocks.render(room, vi.fn())}</MemoryRouter>);
    expect(screen.getByRole("link", { name: "Open it in the avatar app" })).toHaveAttribute("href", "/my-space");
  });

  it("shows a saved board with its records, which open on their own pages", async () => {
    show(block("View", { extra: { viewID: "V1" } }));
    expect(await screen.findByRole("link", { name: "By status" })).toHaveAttribute("href", "/v/V1");
    const board = within(await screen.findByLabelText("By status board"));
    expect(board.getByRole("heading", { name: /^Next/ })).toBeInTheDocument();
    fireEvent.click(board.getByRole("link", { name: "Trip 2" }));
    expect(screen.getByTestId("address")).toHaveTextContent("/schema/Trips/record/2");
  });

  it("asks for a view, and saves the chosen one on the block", async () => {
    show(block("View", { extra: { viewID: null, notebookID: null } }));
    fireEvent.click(screen.getByRole("button", { name: "Choose a view" }));
    const dialog = within(screen.getByRole("dialog", { name: "Choose a view" }));
    fireEvent.click(await dialog.findByRole("button", { name: "Show this view" }));
    expect(dialog.getByRole("alert")).toHaveTextContent("Choose a view first.");
    fireEvent.click(dialog.getByRole("combobox", { name: "View" }));
    fireEvent.keyDown(await screen.findByRole("option", { name: "All (My trips)" }), { key: "Enter" });
    fireEvent.click(dialog.getByRole("button", { name: "Show this view" }));
    expect(saved.at(-1)).toMatchObject({
      extra: { viewID: "V2", notebookID: null },
      props: { name: "All (My trips)" },
    });
    expect(await screen.findByRole("link", { name: "All" })).toHaveAttribute("href", "/v/V2");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says when what it showed is gone, or couldn't be loaded", async () => {
    show(block("PageLink", { props: { pageId: "P9" } }));
    expect(await screen.findByText("The page this block showed is gone.")).toBeInTheDocument();
    cleanup();
    vi.mocked(api.listNotebooks).mockRejectedValueOnce(new Error("offline"));
    show(block("Notebook", { extra: { notebookID: "N1" } }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load this notebook: offline");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Garden notebook" })).toBeInTheDocument();
  });

  it("links to a page, and shows where a notebook's decisions stand", async () => {
    show(block("PageLink", { props: { pageId: "P1" } }));
    expect(await screen.findByRole("link", { name: "Packing list" })).toHaveAttribute("href", "/p/P1");
    cleanup();
    show(block("Notebook", { extra: { notebookID: "N1" } }));
    expect(await screen.findByText("Plan the beds.")).toBeInTheDocument();
    expect(screen.getByText("Decided").nextElementSibling).toHaveTextContent("3");
    expect(screen.getByText(/^Updated .*2026$/)).toBeInTheDocument();
  });
});
