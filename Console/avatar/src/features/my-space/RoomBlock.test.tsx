import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import dayjs from "dayjs";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@gemsforge/engine/api";
import type { Place } from "@gemsforge/engine/types";
import { parseHotspots, parseScene, withPlaces, type Scene } from "../gem-life/scene";
import { RoomBlock } from "./RoomBlock";
import { TodayPanel } from "./TodayPanel";

const shipped = (path: string) => readFileSync(join(process.cwd(), "public", path), "utf8");
const scene = JSON.parse(shipped("gem-life/my-space/scene.json")) as Scene;
const labels = scene.objects.map((object) => object.label);
const place = (placeID: string, name: string, extra: Partial<Place> = {}): Place => ({
  placeID,
  name,
  kind: "furniture",
  path: [
    { placeID: "home", name: "Sample home" },
    { placeID, name },
  ],
  sortOrder: 0,
  ...extra,
});
const bookcase = place("place-1", "Sample bookcase", { sceneID: "my-space", sceneObjectID: "bookshelf" });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup({
  path = "/my-space",
  missing = [] as string[],
  phone = false,
  avatar = "",
  places = [] as Place[],
} = {}) {
  const fetchMock = vi.fn(async (url: string) => {
    if (missing.some((name) => url.endsWith(name))) return new Response("", { status: 404 });
    return new Response(avatar && url.endsWith("avatar.json") ? avatar : shipped(url.slice(1)));
  });
  vi.stubGlobal("fetch", fetchMock);
  if (phone) {
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  }
  const now = dayjs().format("YYYY-MM-DD");
  const transaction = { id: "t1", item: "Sample tea", total: 4.5, transactionDate: now };
  vi.spyOn(api, "listTransactions").mockResolvedValue([
    transaction,
    { ...transaction, id: "t2", item: "Older sample", transactionDate: "2020-01-01" },
  ] as never);
  vi.spyOn(api, "listRootPages").mockResolvedValue([
    { id: "p1", title: "Sample page", updatedAt: dayjs().toISOString() },
    { id: "p2", title: "Older page", updatedAt: "2020-01-01T00:00:00Z" },
  ] as never);
  vi.spyOn(api, "listPlaces").mockImplementation(async () => {
    if (missing.includes("places")) throw new Error("No places in this database.");
    return places;
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <RoomBlock />
        <TodayPanel />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return fetchMock;
}

const roomLinks = async () => {
  await screen.findByRole("link", { name: labels[0] });
  return screen
    .getAllByRole("link")
    .map((link) => link.textContent ?? "")
    .filter((name) => labels.includes(name));
};

describe("My Space", () => {
  it("lays every object over the picture, in the scene's order", async () => {
    setup();
    expect(await roomLinks()).toEqual(labels);
    const laptop = screen.getByRole("link", { name: "Laptop · Workspace" });
    expect(laptop).toHaveAttribute("href", "/workspace");
    expect(laptop).toHaveStyle({ left: "76.5%", width: "6.5%" });
    expect(await screen.findByRole("img", { name: "Your Gem, wearing Cardigan" })).toBeInTheDocument();
  });

  it("opens the place that names an object, and shows where that is", async () => {
    setup({ places: [bookcase] });
    const link = await screen.findByRole("link", { name: "Bookshelf · Sample bookcase" });
    expect(link).toHaveAttribute("href", "/places/place-1");
    expect(screen.queryByRole("link", { name: "Bookshelf · ForgeKeeper" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Laptop · Workspace" })).toHaveAttribute("href", "/workspace");
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(screen.getByText("Sample home › Sample bookcase")).toBeInTheDocument();
  });

  it("opens the usual pages when places can't be read", async () => {
    setup({ missing: ["places"] });
    expect(await roomLinks()).toEqual(labels);
  });

  it("shows the avatar's default outfit when it doesn't have the one the room names", async () => {
    const manifest = JSON.parse(shipped("gem-life/avatar/avatar.json"));
    const outfit = { ...manifest.outfits[0], id: "sample-dress", label: "Sample dress" };
    setup({ avatar: JSON.stringify({ ...manifest, default_outfit: "sample-dress", outfits: [outfit] }) });
    expect(await screen.findByRole("img", { name: "Your Gem, wearing Sample dress" })).toBeInTheDocument();
  });

  it("shows the picture made for the room when the outfit has one, for each layout", async () => {
    const manifest = JSON.parse(shipped("gem-life/avatar/avatar.json"));
    const picture = (name: string) => ({ relative_path: `gem-life/avatar/${name}.webp`, mime_type: "image/webp" });
    manifest.outfits[0].room_pictures = {
      "my-space": { desktop: picture("sample-desktop"), phone: picture("sample-phone") },
    };
    setup({ avatar: JSON.stringify(manifest) });
    const gem = { name: "Your Gem, wearing Cardigan" };
    expect(await screen.findByRole("img", gem)).toHaveAttribute("src", "/gem-life/avatar/sample-desktop.webp");
    cleanup();
    setup({ avatar: JSON.stringify(manifest), phone: true });
    expect(await screen.findByRole("img", gem)).toHaveAttribute("src", "/gem-life/avatar/sample-phone.webp");
  });

  it("keeps the still when the outfit's pictures are for another room", async () => {
    const manifest = JSON.parse(shipped("gem-life/avatar/avatar.json"));
    const picture = { relative_path: "gem-life/avatar/sample.webp", mime_type: "image/webp" };
    manifest.outfits[0].room_pictures = { health: { desktop: picture, phone: picture } };
    setup({ avatar: JSON.stringify(manifest) });
    const gem = await screen.findByRole("img", { name: "Your Gem, wearing Cardigan" });
    expect(gem).toHaveAttribute("src", "/gem-life/avatar/cardigan.png");
  });

  it("offers each object once on a phone, as chips", async () => {
    setup({ phone: true });
    expect(await roomLinks()).toEqual(labels);
    const chips = screen.getByRole("list", { name: "My Space objects" });
    expect(within(chips).getAllByRole("link")).toHaveLength(labels.length);
  });

  it("offers the same objects in the List view, with what they open", async () => {
    setup();
    await roomLinks();
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    const list = screen.getByRole("list", { name: "My Space objects" });
    expect(within(list).getAllByRole("link")).toHaveLength(labels.length);
    expect(within(list).getByText(scene.objects[0].hint!)).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "List" })).toHaveAttribute("aria-pressed", "true");
  });

  it("still opens everything when the hotspots can't be read", async () => {
    setup({ missing: ["hotspots.json"] });
    expect(await roomLinks()).toEqual(labels);
  });

  it("says when the scene can't be read, keeps Today and can retry", async () => {
    const fetchMock = setup({ missing: ["scene.json"] });
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn't be loaded");
    expect(await screen.findByRole("link", { name: "Sample tea" })).toBeInTheDocument();
    const before = fetchMock.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before));
  });

  it("shows only today's records, with the source of each amount", async () => {
    setup();
    const tea = await screen.findByRole("link", { name: "Sample tea" });
    expect(tea).toHaveAttribute("href", "/transactions/record/t1");
    expect(tea.closest("li")).toHaveTextContent("$4.50 you logged");
    expect(await screen.findByRole("link", { name: "Sample page" })).toBeInTheDocument();
    expect(screen.queryByText("Older sample")).not.toBeInTheDocument();
    expect(screen.queryByText("Older page")).not.toBeInTheDocument();
  });
});

describe("the place an object opens", () => {
  const loaded = (scenePlace?: string, hotspotPlace?: string) => {
    const hotspots = parseHotspots(JSON.parse(shipped("gem-life/my-space/hotspots.json")));
    const room = parseScene(scene);
    room.objects = room.objects.map((item) => (item.id === "bookshelf" ? { ...item, place: scenePlace } : item));
    for (const camera of Object.values(hotspots.cameras))
      camera?.objects.forEach((area) => area.id === "bookshelf" && Object.assign(area, { place: hotspotPlace }));
    return { scene: room, hotspots };
  };
  const opens = (places: Place[], ...files: [string?, string?]) => {
    const shelf = withPlaces(loaded(...files), places).scene.objects.find((item) => item.id === "bookshelf");
    return shelf?.action.kind === "route" ? shelf.action.to : undefined;
  };
  const others = [place("place-2", "Sample chest"), place("place-3", "Sample box")];

  it("comes from the place itself, then the scene file, then the click areas", () => {
    expect(opens([bookcase, ...others], "place-2", "place-3")).toBe("/places/place-1");
    expect(opens(others, "place-2", "place-3")).toBe("/places/place-2");
    expect(opens(others, undefined, "place-3")).toBe("/places/place-3");
  });

  it("is passed over when it isn't there any more or names another room", () => {
    expect(opens(others, "gone", "place-3")).toBe("/places/place-3");
    expect(opens(others, "gone", "")).toBe("/forgekeeper");
    expect(opens([{ ...bookcase, sceneID: "another-room" }])).toBe("/forgekeeper");
  });
});
