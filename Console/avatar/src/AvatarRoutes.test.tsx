import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TamaguiProvider } from "tamagui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import { api, APIError, type WorkspaceBlock, type WorkspacePage } from "@gemsforge/engine/api";
import { AuthProvider } from "@gemsforge/engine/auth/AuthProvider";
import { clearSession, saveSession } from "@gemsforge/engine/auth/session";
import { appWindow } from "@gemsforge/engine/features/apps/apps";
import { AvatarRoutes } from "./AvatarRoutes";

configure({ asyncUtilTimeout: 5_000 });

const page = (pageID: string, title: string, changes: Partial<WorkspacePage> = {}): WorkspacePage => ({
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
  ...changes,
});
const block = (blockID: string, kind: string, changes: Partial<WorkspaceBlock> = {}): WorkspaceBlock => ({
  blockID,
  parentBlockID: null,
  kind,
  content: {},
  props: {},
  viewID: null,
  notebookID: null,
  version: 1,
  ...changes,
});

let pages: WorkspacePage[];
let blocks: WorkspaceBlock[];

beforeEach(() => {
  document.elementFromPoint = () => null;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  pages = [page("P1", "Trip plan"), page("P2", "A record", { recordTableID: "T1", recordID: "1" })];
  blocks = [block("B1", "Text", { content: { text: "Pack the tent" } })];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => new Response(readFileSync(join(process.cwd(), "public", url.slice(1)), "utf8"))),
  );
  vi.spyOn(api, "getHealth").mockResolvedValue(true);
  vi.spyOn(api, "listTransactions").mockResolvedValue([]);
  vi.spyOn(api, "listRootPages").mockResolvedValue([] as never);
  vi.spyOn(api, "listSpaces").mockResolvedValue([]);
  vi.spyOn(api, "listTables").mockResolvedValue([]);
  vi.spyOn(api, "listViews").mockResolvedValue([]);
  vi.spyOn(api, "getSchemaPageTables").mockResolvedValue({ tables: [], availableTables: [] });
  vi.spyOn(api, "listPageBacklinks").mockResolvedValue([]);
  vi.spyOn(api, "listWorkspacePages").mockImplementation(async () => [...pages]);
  vi.spyOn(api, "listPageBlocks").mockImplementation(async () => blocks);
  vi.spyOn(api, "createWorkspacePage").mockImplementation(async ({ title, layout }) => {
    pages = [...pages, page("P9", title, { layout })];
    blocks = [];
    return pages.at(-1)!;
  });
  vi.spyOn(api, "createPageBlock").mockImplementation(async (_page, { kind, props }) => {
    blocks = [...blocks, block(`B${blocks.length + 10}`, kind, { props })];
    return blocks.at(-1)!;
  });
  vi.spyOn(api, "setWorkspacePageCover").mockImplementation(async (pageID, cover) => {
    pages = pages.map((item) => (item.pageID === pageID ? { ...item, cover, version: item.version + 1 } : item));
    return pages.find((item) => item.pageID === pageID)!;
  });
  vi.spyOn(api, "deleteWorkspacePage").mockResolvedValue(null);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  clearSession();
});

function open(path: string, isSignedIn = true) {
  if (isSignedIn) saveSession({ token: "test-session", expiresAt: "2099-01-01T00:00:00Z" });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme="dark">
        <AuthProvider>
          <MemoryRouter initialEntries={[path]}>
            <AvatarRoutes />
          </MemoryRouter>
        </AuthProvider>
      </TamaguiProvider>
    </QueryClientProvider>,
  );
}

/** Presses Arrange once the pages have loaded, as it can't be used before. */
async function arrange() {
  const button = await screen.findByRole("button", { name: "Arrange" });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
}

describe("the avatar app", () => {
  it("asks to sign in first", async () => {
    open("/my-space", false);
    expect(await screen.findByRole("heading", { name: "Sign in to Gem Life" })).toBeInTheDocument();
    expect(api.listWorkspacePages).not.toHaveBeenCalled();
  });

  it("opens on My Space, drawn from blocks, and saves nothing", async () => {
    open("/");
    expect(await screen.findByRole("heading", { level: 1, name: "My Space" })).toBeInTheDocument();
    const screenBlocks = await screen.findByRole("group", { name: "My Space" });
    expect(await within(screenBlocks).findByRole("link", { name: "Laptop · Workspace" })).toBeInTheDocument();
    expect(within(screenBlocks).getByRole("heading", { name: "Today" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add block" })).not.toBeInTheDocument();
    expect(api.createWorkspacePage).not.toHaveBeenCalled();
  });

  it("turns a room into a page to arrange, and back", { timeout: 15_000 }, async () => {
    open("/my-space");
    await arrange();
    expect(await screen.findByRole("button", { name: "Add block" })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Laptop · Workspace" })).toBeInTheDocument();
    expect(pages.at(-1)).toMatchObject({ title: "My Space", layout: "Dashboard", cover: "gem-life/my-space" });
    expect(blocks.map(({ kind, props }) => [kind, props])).toEqual([
      ["Metric", { avatar: "room", grid: { width: 9 } }],
      ["Metric", { avatar: "today", grid: { width: 3 } }],
      ["Metric", { avatar: "focus", grid: { width: 5 } }],
      ["Metric", { avatar: "moodlets", grid: { width: 4 } }],
      ["Metric", { avatar: "numbers", grid: { width: 3 } }],
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Add block" })).not.toBeInTheDocument());

    await arrange();
    fireEvent.click(await screen.findByRole("button", { name: "Use the original layout" }));
    expect(await screen.findByRole("group", { name: "My Space" })).toBeInTheDocument();
    expect(pages.at(-1)).toMatchObject({ title: "My Space", cover: null });
    expect(api.createWorkspacePage).toHaveBeenCalledTimes(1);
  });

  it("offers a panel's settings only while the room is being arranged", { timeout: 15_000 }, async () => {
    open("/my-space");
    const setUp = await screen.findByRole("button", { name: "Arrange this room to set up Focus" });
    expect(screen.queryByRole("button", { name: "Choose a view" })).not.toBeInTheDocument();
    await waitFor(() => expect(setUp).toBeEnabled());
    fireEvent.click(setUp);
    expect(await screen.findByRole("button", { name: "Choose a view" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Done" })).toHaveFocus();
    expect(await screen.findByRole("button", { name: "Add a chip" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByRole("button", { name: "Arrange this room to set up Focus" })).toBeInTheDocument();
  });

  it("removes a half-made page and says so when arranging fails", async () => {
    vi.mocked(api.createPageBlock).mockRejectedValue(new APIError("The database is busy.", 503));
    open("/my-space");
    await arrange();
    expect(await screen.findByText(/The layout wasn't changed/)).toBeInTheDocument();
    expect(api.deleteWorkspacePage).toHaveBeenCalledWith("P9", 1);
    expect(screen.getByRole("group", { name: "My Space" })).toBeInTheDocument();
  });

  it("shows a workspace page with its blocks, ready to edit", async () => {
    open("/pages");
    fireEvent.click(await screen.findByRole("link", { name: "Trip plan" }));
    const content = await screen.findByRole("textbox", { name: "Page content" });
    expect(content).toHaveTextContent("Pack the tent");
    expect(screen.queryByRole("link", { name: "A record" })).not.toBeInTheDocument();
  });

  it("opens every other address in the Console", async () => {
    const replace = vi.spyOn(appWindow, "replace").mockImplementation(() => undefined);
    open("/transactions/record/7");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/transactions/record/7"));
    cleanup();
    open("/p/P2");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/p/P2"));
    cleanup();
    open("/my-space");
    fireEvent.click(await screen.findByRole("link", { name: "Open the Console" }));
    await waitFor(() => expect(replace).toHaveBeenLastCalledWith("/"));
  });
});
