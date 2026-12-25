import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import dayjs from "dayjs";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@gemsforge/engine/api";
import type { Scene } from "../gem-life/scene";
import { RoomBlock } from "./RoomBlock";
import { TodayPanel } from "./TodayPanel";

const shipped = (path: string) => readFileSync(join(process.cwd(), "public", path), "utf8");
const scene = JSON.parse(shipped("gem-life/my-space/scene.json")) as Scene;
const labels = scene.objects.map((object) => object.label);

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup({ path = "/my-space", missing = [] as string[], phone = false, avatar = "" } = {}) {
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
