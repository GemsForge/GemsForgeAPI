import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { TamaguiProvider } from "tamagui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, APIError } from "@gemsforge/engine/api";
import { AuthProvider } from "@gemsforge/engine/auth/AuthProvider";
import { clearSession, saveSession } from "@gemsforge/engine/auth/session";
import type { Place, PlaceContents, TableRelation } from "@gemsforge/engine/types";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";
import { AppRoutes } from "../../routes/AppRoutes";
import { placeOptions } from "./placeText";

// Made-up places and things only (#709).
const home: Place = {
  placeID: "home",
  name: "Sample home",
  kind: "home",
  path: [{ placeID: "home", name: "Sample home" }],
  sortOrder: 0,
};
const inside = (parent: Place, placeID: string, name: string, extra: Partial<Place> = {}): Place => ({
  placeID,
  name,
  kind: "room",
  parentPlaceID: parent.placeID,
  path: [...parent.path, { placeID, name }],
  sortOrder: 0,
  ...extra,
});
const office = inside(home, "office", "Office", { floorPlanFileID: "plan-1" });
const cabinet = inside(office, "cabinet", "Cabinet A", { kind: "furniture", pin: { x: 0.2, y: 0.4 } });
const box = inside(office, "box", "Box", { kind: "container" });
const all = [home, office, cabinet, box];

const contents: PlaceContents = {
  items: [
    {
      linkID: "L1",
      relationID: "R1",
      tableID: "T1",
      tableName: "HomeInventory",
      tableTitle: "Home Inventory",
      recordID: "item-1",
      title: "Sample kettle",
      placeID: "cabinet",
      path: cabinet.path,
    },
  ],
  files: [
    {
      fileID: "F1",
      fileName: "deed.pdf",
      fileKind: "document",
      mimeType: "application/pdf",
      placeID: "office",
      path: office.path,
    },
  ],
};
const relation: TableRelation = {
  relationID: "R1",
  side: "target",
  name: "Home Inventory",
  tableID: "T-places",
  otherTableID: "T1",
  otherTableName: "HomeInventory",
  otherTableTitle: "Home Inventory",
  otherTableIcon: null,
  showsOnTarget: true,
  targetSideName: null,
  linkCount: 1,
};

beforeEach(() => {
  vi.spyOn(api, "getHealth").mockResolvedValue(true);
  vi.spyOn(api, "getPlaceContents").mockResolvedValue(contents);
  vi.spyOn(api, "getFileContent").mockResolvedValue(new Blob(["plan"], { type: "image/png" }));
  vi.spyOn(api, "getFileMetadata").mockReturnValue(new Promise(() => {}));
  vi.spyOn(api, "getSchemaPageTables").mockResolvedValue({ tables: [], availableTables: [] });
  vi.spyOn(api, "listTables").mockResolvedValue([
    {
      tableID: "T1",
      physicalName: "HomeInventory",
      title: "Home Inventory",
      icon: null,
      spaceID: null,
      areaID: null,
      isBuiltIn: true,
    },
  ]);
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = vi.fn(() => "blob:plan");
      static revokeObjectURL = vi.fn();
    },
  );
  saveSession({ token: "test-session", expiresAt: "2099-01-01T00:00:00Z" });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  clearSession();
});

function open(path: string, places: Place[] | Error = all) {
  const list = vi.spyOn(api, "listPlaces");
  if (places instanceof Error) list.mockRejectedValue(places);
  else list.mockResolvedValue(places);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <AuthProvider>
          <MemoryRouter initialEntries={[path]}>
            <AppRoutes />
          </MemoryRouter>
        </AuthProvider>
      </TamaguiProvider>
    </QueryClientProvider>,
  );
}
const lazyScreen = { timeout: 5000 };

describe("Places", () => {
  it("never offers a place or anything inside it as its own parent", () => {
    expect(placeOptions(all, "office").map((option) => option.label)).toEqual(["Sample home"]);
    expect(placeOptions(all).map((option) => option.label)).toContain("Sample home › Office › Cabinet A");
  });

  it("shows every place as a tree that closes and opens", async () => {
    open("/places");
    const tree = await screen.findByRole("navigation", { name: "Places" }, lazyScreen);
    expect(within(tree).getByRole("link", { name: "Cabinet A" })).toHaveAttribute("href", "/places/cabinet");
    const toggle = within(tree).getByRole("button", { name: "Places inside Office" });
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(toggle);
    expect(within(tree).queryByRole("link", { name: "Cabinet A" })).not.toBeInTheDocument();
    expect(within(tree).getByRole("link", { name: "Office" })).toBeInTheDocument();
  });

  it("opens a place at its details from Edit, once what's in it has loaded", async () => {
    let load = () => {};
    vi.mocked(api.getPlaceContents).mockReturnValue(new Promise((resolve) => (load = () => resolve(contents))));
    open("/places");
    fireEvent.click(await screen.findByRole("button", { name: "Edit Office" }, lazyScreen));
    const details = await screen.findByRole("heading", { name: "Details" }, lazyScreen);
    expect(details).not.toHaveFocus();
    load();
    await waitFor(() => expect(details).toHaveFocus());
    // Its own list offers Edit too, and that moves on to the other place's details.
    fireEvent.click(screen.getByRole("button", { name: "Edit Cabinet A" }));
    expect(await screen.findByRole("heading", { name: "Cabinet A", level: 2 })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("heading", { name: "Details" })).toHaveFocus());
  });

  it("opens a place at the top from its name", async () => {
    open("/places");
    fireEvent.click(await screen.findByRole("link", { name: "Office" }, lazyScreen));
    expect(await screen.findByText("deed.pdf")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.getByRole("heading", { name: "Details" })).not.toHaveFocus();
  });

  it("titles the add form as being for a new place", async () => {
    open("/places");
    expect(await screen.findByRole("form", { name: "Add a new place" }, lazyScreen)).toBeInTheDocument();
    cleanup();
    open("/places/office");
    expect(await screen.findByRole("form", { name: "Add a new place inside Office" }, lazyScreen)).toBeInTheDocument();
  });

  it("adds a place and keeps what was typed when it is refused", async () => {
    const create = vi
      .spyOn(api, "createPlace")
      .mockRejectedValueOnce(new APIError("Sample home already has a place called that.", 409))
      .mockResolvedValueOnce(home);
    open("/places", []);
    const name = await screen.findByLabelText(/Place name/, undefined, lazyScreen);
    fireEvent.change(name, { target: { value: "Sample home" } });
    fireEvent.click(screen.getByRole("button", { name: "Add place" }));
    expect(await screen.findByText("Sample home already has a place called that.")).toHaveAttribute("role", "alert");
    expect(name).toHaveValue("Sample home");
    fireEvent.click(screen.getByRole("button", { name: "Add place" }));
    expect(await screen.findByText("Added Sample home.")).toBeInTheDocument();
    expect(create).toHaveBeenLastCalledWith({ name: "Sample home", kind: "home" });
  });

  it("says why when the database has no places yet", async () => {
    open("/places", new APIError("This database needs its update.", 503));
    expect(await screen.findByText("This database needs its update.", undefined, lazyScreen)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add place" })).not.toBeInTheDocument();
  });
});

describe("A place's page", () => {
  it("shows its path and everything in it and in the places inside it", async () => {
    open("/places/office");
    const path = await screen.findByRole("navigation", { name: "Path" }, lazyScreen);
    expect(
      within(path)
        .getAllByRole("listitem")
        .map((step) => step.textContent),
    ).toEqual(["Places", "Sample home", "Office"]);
    const here = screen.getByRole("region", { name: "What’s here" });
    const item = await within(here).findByRole("link", { name: "Sample kettle" });
    expect(item).toHaveAttribute("href", "/schema/HomeInventory/record/item-1");
    expect(within(here).getByText("Sample home › Office › Cabinet A")).toBeInTheDocument();
    expect(within(here).getByText("deed.pdf")).toBeInTheDocument();
  });

  it("takes a thing out of its place", async () => {
    const remove = vi.spyOn(api, "removeRecordLink").mockResolvedValue(undefined as never);
    open("/places/office");
    fireEvent.click(await screen.findByRole("button", { name: "Take Sample kettle out of Cabinet A" }, lazyScreen));
    await waitFor(() => expect(remove).toHaveBeenCalledWith("R1", "L1"));
    expect(await screen.findByText("Sample kettle is no longer in Cabinet A.")).toBeInTheDocument();
  });

  it("adds things through the table's Place relation", async () => {
    const ensure = vi.spyOn(api, "ensurePlaceRelation").mockResolvedValue(relation);
    vi.spyOn(api, "listRelationOptions").mockResolvedValue([
      { recordID: "item-2", title: "Sample lamp", isLinked: false },
    ] as never);
    vi.spyOn(api, "getRecordRelations").mockResolvedValue([] as never);
    const add = vi.spyOn(api, "addRecordLinks").mockResolvedValue([] as never);
    open("/places/office");
    fireEvent.click(await screen.findByRole("button", { name: "Add things here" }, lazyScreen));
    const choose = await screen.findByRole("button", { name: "Choose records" });
    await waitFor(() => expect(choose).toBeEnabled());
    choose.focus();
    fireEvent.click(choose);
    const lamp = await screen.findByRole("checkbox", { name: "Sample lamp" });
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
    fireEvent.click(lamp);
    expect(ensure).toHaveBeenCalledWith("T1");
    await waitFor(() =>
      expect(add).toHaveBeenCalledWith("R1", { side: "target", recordID: "office", linkedRecordIDs: ["item-2"] }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Add things here" })).toHaveFocus());
  });

  it("moves a pin with the arrow keys", async () => {
    const patch = vi.spyOn(api, "patchPlace").mockResolvedValue(cabinet);
    open("/places/office");
    fireEvent.click(await screen.findByRole("button", { name: "Move pins" }, lazyScreen));
    const pin = screen.getByRole("button", { name: "Move Cabinet A: 20% across, 40% down" });
    fireEvent.keyDown(pin, { key: "ArrowRight" });
    fireEvent.keyDown(pin, { key: "ArrowDown", shiftKey: true });
    expect(patch).not.toHaveBeenCalled();
    fireEvent.keyUp(pin, { key: "ArrowDown" });
    await waitFor(() => expect(patch).toHaveBeenCalledWith("cabinet", { pin: { x: 0.21, y: 0.45 } }));
    fireEvent.click(screen.getByRole("button", { name: "Pin Box" }));
    await waitFor(() => expect(patch).toHaveBeenLastCalledWith("box", { pin: { x: 0.5, y: 0.5 } }));
    fireEvent.click(screen.getByRole("button", { name: "Remove pin for Cabinet A" }));
    await waitFor(() => expect(patch).toHaveBeenLastCalledWith("cabinet", { clearPin: true }));
  });

  it("saves quick key presses one at a time and ends where the pin is", async () => {
    let finish = () => {};
    const patch = vi
      .spyOn(api, "patchPlace")
      .mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve(cabinet))))
      .mockResolvedValue(cabinet);
    open("/places/office");
    fireEvent.click(await screen.findByRole("button", { name: "Move pins" }, lazyScreen));
    const pin = screen.getByRole("button", { name: /^Move Cabinet A/ });
    for (let press = 0; press < 4; press++) {
      fireEvent.keyDown(pin, { key: "ArrowRight" });
      fireEvent.keyUp(pin, { key: "ArrowRight" });
      await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
    }
    finish();
    await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
    expect(patch.mock.calls.map(([, input]) => input.pin?.x)).toEqual([0.21, 0.24]);
  });

  it("saves only the details that changed", async () => {
    const patch = vi.spyOn(api, "patchPlace").mockResolvedValue(office);
    open("/places/office");
    const notes = await screen.findByLabelText("Notes", undefined, lazyScreen);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.change(notes, { target: { value: "Second door on the left" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith("office", { notes: "Second door on the left" }));
    // Said beside Save: the top of the page can be out of view.
    expect(await within(screen.getByRole("region", { name: "Details" })).findByText("Saved.")).toBeInTheDocument();
  });

  it("keeps what is typed while the details save", async () => {
    let finish = () => {};
    const patch = vi
      .spyOn(api, "patchPlace")
      .mockImplementation(() => new Promise((resolve) => (finish = () => resolve({ ...office, notes: "First" }))));
    open("/places/office");
    const notes = await screen.findByLabelText("Notes", undefined, lazyScreen);
    fireEvent.change(notes, { target: { value: "First" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.change(notes, { target: { value: "First and second" } });
    await waitFor(() => expect(patch).toHaveBeenCalled());
    finish();
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(notes).toHaveValue("First and second");
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("deletes a place only with the number of links shown", async () => {
    vi.spyOn(api, "getPlaceRemoval").mockResolvedValue({
      placeID: "cabinet",
      name: "Cabinet A",
      childCount: 0,
      linkCount: 1,
    });
    const remove = vi.spyOn(api, "removePlace").mockImplementation(async () => {
      vi.mocked(api.listPlaces).mockResolvedValue([home, office, box]);
      return null;
    });
    open("/places/cabinet");
    fireEvent.click(await screen.findByRole("button", { name: "Delete this place" }, lazyScreen));
    expect(await screen.findByText("1 link to this place will go.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Delete place" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith("cabinet", 1));
    // It moves on to the place it was in.
    expect(await screen.findByRole("region", { name: "Places inside" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Office", level: 2 })).toBeInTheDocument();
  });

  it("won't delete a place that has places inside it", async () => {
    vi.spyOn(api, "getPlaceRemoval").mockResolvedValue({
      placeID: "office",
      name: "Office",
      childCount: 2,
      linkCount: 0,
    });
    open("/places/office");
    fireEvent.click(await screen.findByRole("button", { name: "Delete this place" }, lazyScreen));
    expect(await screen.findByText(/has 2 places inside it/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete place" })).toBeDisabled();
  });

  it("says when a place is gone", async () => {
    open("/places/nowhere");
    expect(await screen.findByText("This place isn't here any more", undefined, lazyScreen)).toBeInTheDocument();
  });
});

describe("Matching Home Inventory locations", () => {
  const groups = [
    { location: "office", items: [{ recordID: "item-1", title: "Sample kettle" }], suggestedPlaceID: "office" },
    { location: "Somewhere", items: [{ recordID: "item-2", title: "Sample lamp" }] },
  ];

  it("moves only the approved locations, after a backup", async () => {
    vi.spyOn(api, "getInventoryLocations").mockResolvedValue({ groups, canBackUp: true });
    const move = vi
      .spyOn(api, "matchInventoryLocations")
      .mockResolvedValue({ linkedItemCount: 1, backupFileName: "sample-backup.sqlite" });
    open("/places/match-locations");
    fireEvent.click(await screen.findByRole("button", { name: "Back up and move 1 item" }, lazyScreen));
    await waitFor(() =>
      expect(move).toHaveBeenCalledWith([{ location: "office", placeID: "office", recordIDs: ["item-1"] }]),
    );
    expect(await screen.findByText("Moved 1 item. Backup: sample-backup.sqlite")).toBeInTheDocument();
  });

  it("can't move anything without a backup folder", async () => {
    vi.spyOn(api, "getInventoryLocations").mockResolvedValue({ groups, canBackUp: false });
    open("/places/match-locations");
    expect(await screen.findByRole("button", { name: "Back up and move 1 item" }, lazyScreen)).toBeDisabled();
    expect(screen.getByText(/no backup folder is set up/)).toBeInTheDocument();
  });
});
