import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TamaguiProvider } from "tamagui";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, type WorkspacePage, type WorkspaceTable } from "@gemsforge/engine/api";
import { RecordBacklinks } from "@gemsforge/engine/features/workspace/PageBacklinks";
import { WireframeRecordBody } from "./WireframeRecordBody";

const page = (pageID: string, title: string, change: Partial<WorkspacePage> = {}): WorkspacePage => ({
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
  ...change,
});
const recordPage = page("P1", "Old name", { recordTableID: "T1", recordID: "ADDR-1" });

beforeEach(() => {
  vi.spyOn(api, "listTables").mockResolvedValue([
    { tableID: "T1", physicalName: "Addresses", title: "Addresses" } as WorkspaceTable,
  ]);
  vi.spyOn(api, "listSpaces").mockResolvedValue([]);
  vi.spyOn(api, "listViews").mockResolvedValue([]);
  vi.spyOn(api, "listWorkspacePages").mockResolvedValue([]);
  vi.spyOn(api, "listPageBacklinks").mockResolvedValue([]);
  vi.spyOn(api, "createRecordPage").mockRejectedValue(new Error("nothing was edited"));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderBody() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <WireframeRecordBody tableName="Addresses" recordID="ADDR-1" title="Harbour Lane" />
          <RecordBacklinks tableID="T1" recordID="ADDR-1" />
        </MemoryRouter>
      </QueryClientProvider>
    </TamaguiProvider>,
  );
}

describe("record page body", () => {
  it("shows the Markdown as blocks, safely, and saves nothing until it is edited", async () => {
    vi.spyOn(api, "getRecordBody").mockResolvedValue({
      recordID: "ADDR-1",
      markdown: "## Keys\n\n<script>alert(1)</script>\n\n[jump](javascript:alert%281%29)\n\n[ok](https://example.com/)",
      revision: 2,
      updatedAt: null,
    });
    const { container, unmount } = renderBody();
    const text = within(await screen.findByRole("textbox", { name: "Record page content" }));
    expect(text.getByRole("heading", { name: "Keys" })).toBeInTheDocument();
    expect(text.getByText("<script>alert(1)</script>")).toBeInTheDocument();
    expect(text.getByText("jump (javascript:alert%281%29)")).toBeInTheDocument();
    expect(text.getByRole("link", { name: "ok" })).toHaveAttribute("href", "https://example.com/");
    expect(container.querySelector("script, a[href^='javascript:']")).toBeNull();
    fireEvent.blur(screen.getByRole("textbox", { name: "Record page content" }));
    unmount();
    expect(api.createRecordPage).not.toHaveBeenCalled();
    expect(api.listPageBacklinks).not.toHaveBeenCalled();
  });

  it("opens the record's own page, gives it the record's name and lists what links to it", async () => {
    vi.spyOn(api, "getRecordBody").mockResolvedValue({
      recordID: "ADDR-1",
      markdown: "Old text",
      revision: 2,
      updatedAt: null,
      pageID: "P1",
    });
    vi.spyOn(api, "listPageBlocks").mockResolvedValue([
      {
        blockID: "B1",
        parentBlockID: null,
        kind: "Text",
        content: { text: "New text" },
        props: {},
        viewID: null,
        notebookID: null,
        version: 1,
      },
    ]);
    const plan = page("P2", "Moving plan");
    vi.mocked(api.listWorkspacePages).mockResolvedValue([recordPage, plan]);
    vi.mocked(api.listPageBacklinks).mockResolvedValue([plan, recordPage]);
    const rename = vi.spyOn(api, "renameWorkspacePage").mockResolvedValue({ ...recordPage, title: "Harbour Lane" });
    renderBody();
    expect(await screen.findByText("New text")).toBeInTheDocument();
    expect(screen.queryByText("Old text")).toBeNull();
    const links = within(await screen.findByRole("navigation", { name: "Linked from" })).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/p/P2"]);
    await waitFor(() => expect(rename.mock.calls).toEqual([["P1", "Harbour Lane", 1]]));
  });
});
