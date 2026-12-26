import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TamaguiProvider } from "tamagui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, APIError } from "@gemsforge/engine/api";
import { FileKeptAt } from "@gemsforge/engine/features/workspace/FileKeptAt";
import type { Place } from "@gemsforge/engine/types";
import { tamaguiConfig } from "@gemsforge/ui-tamagui";

const path = [
  { placeID: "home", name: "Sample home" },
  { placeID: "safe", name: "Safe" },
];
const safe: Place = { placeID: "safe", name: "Safe", kind: "container", path, sortOrder: 0 };

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <TamaguiProvider config={tamaguiConfig} defaultTheme="light">
        <FileKeptAt fileID="file-1" name="deed.pdf" />
      </TamaguiProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("FileKeptAt", () => {
  it("shows the full path of the place the paper is kept", async () => {
    vi.spyOn(api, "listPlaces").mockResolvedValue([safe]);
    vi.spyOn(api, "getFilePlace").mockResolvedValue({ placeID: "safe", path });
    open();
    expect(await screen.findByRole("region", { name: "Paper original of deed.pdf" })).toBeInTheDocument();
    expect(screen.getAllByText("Sample home › Safe").length).toBeGreaterThan(0);
  });

  it("stays out of the way in a database without places", async () => {
    const list = vi.spyOn(api, "listPlaces").mockRejectedValue(new APIError("Needs its update.", 503));
    vi.spyOn(api, "getFilePlace").mockRejectedValue(new APIError("Needs its update.", 503));
    const { container } = open();
    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(container.querySelector("section")).toBeNull();
  });
});
