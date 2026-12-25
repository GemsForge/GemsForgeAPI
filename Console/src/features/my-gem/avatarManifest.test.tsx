import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, APIError } from "@gemsforge/engine/api";
import { CreateMyGemPage } from "./CreateMyGemPage";
import { parseAvatarManifest } from "./avatarManifest";

vi.mock("@google/model-viewer", () => ({}));

const sample = {
  schema_version: "1.0.0",
  id: "sample-gem",
  alt_text: "Sample Gem",
  default_outfit: "cardigan",
  outfits: [
    {
      id: "cardigan",
      label: "Cardigan",
      model: { relative_path: "sample/cardigan.glb", mime_type: "model/gltf-binary" },
      still: { relative_path: "sample/cardigan.png", mime_type: "image/png" },
    },
  ],
};

// The avatar works before the profile tables exist, so these tests run with the profile not set up.
const renderPage = () => {
  vi.spyOn(api, "getGemProfile").mockRejectedValue(new APIError("Not set up.", 503));
  vi.spyOn(api, "getGemLook").mockRejectedValue(new APIError("Not set up.", 503));
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <CreateMyGemPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("avatar manifest", () => {
  it("uses the schema's defaults when the manifest has no viewer settings", () => {
    expect(parseAvatarManifest(sample).viewer).toEqual({ turntable: true, auto_rotate: false });
  });

  it("refuses a default outfit that isn't listed and paths that leave the asset folder", () => {
    expect(() => parseAvatarManifest({ ...sample, default_outfit: "gown" })).toThrow();
    for (const path of ["https://example.com/a.glb", "/a.glb", "x/../a.glb"]) {
      const outfits = [{ ...sample.outfits[0], model: { relative_path: path } }];
      expect(() => parseAvatarManifest({ ...sample, outfits })).toThrow();
    }
  });

  it("shows the manifest's outfit on the page", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify(sample))));
    renderPage();
    expect(screen.getByText("Loading your avatar…")).toHaveAttribute("role", "status");
    expect(await screen.findByRole("img", { name: "Your Gem, wearing Cardigan" })).toBeInTheDocument();
  });

  it("offers a retry when the manifest is missing or invalid", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 404 }))
      .mockResolvedValueOnce(new Response("{}"))
      .mockResolvedValueOnce(new Response(JSON.stringify(sample)));
    vi.stubGlobal("fetch", fetchMock);
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn't be loaded");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("img", { name: "Your Gem, wearing Cardigan" })).toBeInTheDocument();
  });
});
