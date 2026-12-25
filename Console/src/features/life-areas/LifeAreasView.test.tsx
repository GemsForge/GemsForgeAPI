import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TamaguiProvider } from "tamagui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import { AppRoutes } from "../../routes/AppRoutes";
import { api, APIError } from "@gemsforge/engine/api";
import { AuthProvider } from "@gemsforge/engine/auth/AuthProvider";
import { clearSession, saveSession } from "@gemsforge/engine/auth/session";
import type { LifeArea } from "@gemsforge/engine/types";
import { moveArea, orderedAreas } from "./LifeAreasView";

// Made-up domains, areas, tables and categories only (#699).
const domains = [
  { id: "D1", title: "First domain", description: "Test" },
  { id: "D2", title: "Second domain", description: "Test" },
];
const area = (areaID: string, domainID: string, sortOrder: number, extra: Partial<LifeArea> = {}): LifeArea => ({
  areaID,
  domainID,
  name: `Area ${areaID}`,
  icon: null,
  hueToken: null,
  sortOrder,
  archivedAt: null,
  createdAt: null,
  updatedAt: null,
  ...extra,
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  clearSession();
});

function setup(areas: LifeArea[], domainList = domains) {
  vi.spyOn(api, "getHealth").mockResolvedValue(true);
  vi.spyOn(api, "listDomains").mockResolvedValue(domainList);
  vi.spyOn(api, "listLifeAreas").mockResolvedValue(areas);
  vi.spyOn(api, "listTables").mockResolvedValue([
    {
      tableID: "T1",
      physicalName: "Employment",
      title: "Employment",
      icon: null,
      spaceID: null,
      areaID: "A2",
      isBuiltIn: true,
    },
  ]);
  vi.spyOn(api, "listExpenseCategories").mockResolvedValue([{ id: 1, name: "Test category", areaID: null }]);
  vi.spyOn(api, "getSchemaPageTables").mockResolvedValue({ tables: [], availableTables: [] });
  saveSession({ token: "test-session", expiresAt: "2099-01-01T00:00:00Z" });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <AuthProvider>
          <MemoryRouter initialEntries={["/life-areas"]}>
            <AppRoutes />
          </MemoryRouter>
        </AuthProvider>
      </TamaguiProvider>
    </QueryClientProvider>,
  );
}

const lazyScreen = { timeout: 5000 };

describe("life area order", () => {
  const areas = [area("A2", "D1", 1), area("B1", "D2", 0), area("A1", "D1", 0)];
  it("orders by domain, then saved order", () => {
    expect(orderedAreas(areas, domains).map((item) => item.areaID)).toEqual(["A1", "A2", "B1"]);
  });
  it("moves an area only among the areas of its domain", () => {
    const ordered = orderedAreas(areas, domains);
    expect(moveArea(ordered, "A2", -1)).toEqual(["A2", "A1", "B1"]);
    expect(moveArea(ordered, "A2", 1)).toBeNull();
    expect(moveArea(ordered, "B1", -1)).toBeNull();
  });
});

describe("Life areas page", () => {
  it("lists areas by domain and reorders them with buttons", async () => {
    const order = vi.spyOn(api, "orderLifeAreas").mockResolvedValue([]);
    setup([area("A1", "D1", 0, { hueToken: "garnet" }), area("A2", "D1", 1), area("B1", "D2", 2)]);

    expect(await screen.findByRole("heading", { name: "Life areas" }, lazyScreen)).toBeInTheDocument();
    const first = await screen.findByRole("region", { name: "First domain" });
    expect(
      within(first)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([expect.stringContaining("Area A1"), expect.stringContaining("Area A2")]);
    expect(within(first).getByRole("button", { name: "Move Area A1 up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Area B1 up" })).toBeDisabled();

    fireEvent.click(within(first).getByRole("button", { name: "Move Area A2 up" }));
    await waitFor(() => expect(order).toHaveBeenCalledWith(["A2", "A1", "B1"]));
    expect(await screen.findByText("Moved Area A2 up.")).toBeInTheDocument();
  });

  it("keeps keyboard focus on the arrows after a move", async () => {
    vi.spyOn(api, "orderLifeAreas").mockResolvedValue([]);
    setup([area("A1", "D1", 0), area("A2", "D1", 1)]);
    const first = await screen.findByRole("region", { name: "First domain" }, lazyScreen);
    vi.mocked(api.listLifeAreas).mockResolvedValue([area("A2", "D1", 0), area("A1", "D1", 1)]);

    const up = within(first).getByRole("button", { name: "Move Area A2 up" });
    up.focus();
    fireEvent.click(up);

    // A2 is now first, so its up arrow is disabled and focus moves to its down arrow.
    await waitFor(() =>
      expect(document.activeElement).toBe(within(first).getByRole("button", { name: "Move Area A2 down" })),
    );
  });

  it("renames an area and shows the API's reason when it is refused", async () => {
    const patch = vi
      .spyOn(api, "patchLifeArea")
      .mockRejectedValueOnce(new APIError("An area named Area A2 already exists.", 409))
      .mockResolvedValueOnce(area("A1", "D1", 0, { name: "Made-up garden" }));
    setup([area("A1", "D1", 0), area("A2", "D1", 1)]);

    fireEvent.click(await screen.findByRole("button", { name: "Rename Area A1" }, lazyScreen));
    const field = screen.getByLabelText("New name for Area A1");
    fireEvent.change(field, { target: { value: "Area A2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("An area named Area A2 already exists.")).toHaveAttribute("role", "alert");

    fireEvent.change(screen.getByLabelText("New name for Area A1"), { target: { value: "Made-up garden" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patch).toHaveBeenLastCalledWith("A1", { name: "Made-up garden" }));
    expect(await screen.findByText("Renamed to Made-up garden.")).toBeInTheDocument();
  });

  it("archives and restores areas", async () => {
    const archive = vi.spyOn(api, "archiveLifeArea").mockResolvedValue(area("A1", "D1", 0));
    const restore = vi.spyOn(api, "restoreLifeArea").mockResolvedValue(area("Z", "D2", 3));
    setup([area("A1", "D1", 0), area("Z", "D2", 1, { archivedAt: "2026-12-20T00:00:00Z" })]);

    const archived = await screen.findByRole("region", { name: "Archived" }, lazyScreen);
    expect(within(archived).getByText("Area Z")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Second domain" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Archive Area A1" }));
    await waitFor(() => expect(archive).toHaveBeenCalledWith("A1"));
    fireEvent.click(within(archived).getByRole("button", { name: "Restore Area Z" }));
    await waitFor(() => expect(restore).toHaveBeenCalledWith("Z"));
  });

  it("keeps keyboard focus on the area after archiving it", async () => {
    vi.spyOn(api, "archiveLifeArea").mockResolvedValue(area("A1", "D1", 0));
    setup([area("A1", "D1", 0), area("A2", "D1", 1)]);
    const button = await screen.findByRole("button", { name: "Archive Area A1" }, lazyScreen);
    vi.mocked(api.listLifeAreas).mockResolvedValue([
      area("A1", "D1", 0, { archivedAt: "2026-12-20T00:00:00Z" }),
      area("A2", "D1", 1),
    ]);

    button.focus();
    fireEvent.click(button);

    // The row moves to Archived, and focus follows it to its Restore button.
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Restore Area A1" })));
  });

  it("adds an area to the chosen domain", async () => {
    const create = vi.spyOn(api, "createLifeArea").mockResolvedValue(area("N", "D1", 0, { name: "Made-up area" }));
    setup([]);

    expect(await screen.findByText("No areas yet", undefined, lazyScreen)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add area" }));
    expect(await screen.findByText("Enter a name.")).toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Area name/), { target: { value: "  Made-up area " } });
    fireEvent.click(screen.getByRole("button", { name: "Add area" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith({ domainID: "D1", name: "Made-up area" }));
  });

  it("explains that areas need a domain first", async () => {
    setup([], []);
    expect(await screen.findByText("No domains in this hub yet", undefined, lazyScreen)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Add an area" })).not.toBeInTheDocument();
  });

  it("shows each table's and category's area picker", async () => {
    setup([area("A2", "D1", 0)]);
    expect(
      await screen.findByRole("combobox", { name: /Area for Employment/, hidden: true }, lazyScreen),
    ).toHaveTextContent("Area A2");
    expect(screen.getByRole("combobox", { name: /Area for Test category/, hidden: true })).toHaveTextContent("No area");
  });
});
