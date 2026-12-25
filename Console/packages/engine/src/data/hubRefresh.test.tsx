import { act, cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onHubRefresh, refreshEvery, useHubRefresh } from "./hubRefresh";

let client: QueryClient;
const isStale = (key: readonly unknown[]) => client.getQueryState(key)!.isInvalidated;
const asked = vi.fn();
let stop: () => void;

beforeEach(() => {
  vi.useFakeTimers();
  asked.mockClear();
  stop = onHubRefresh(asked);
  client = new QueryClient();
  client.setQueryData(["workspace-pages"], []);
  client.setQueryData(["gem-profile"], {});
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  renderHook(() => useHubRefresh(), { wrapper });
});
afterEach(() => {
  stop();
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useHubRefresh", () => {
  it("reads shared data again while the window is visible, and leaves the profile's draft alone", () => {
    act(() => void vi.advanceTimersByTime(refreshEvery));
    expect(isStale(["workspace-pages"])).toBe(true);
    expect(isStale(["gem-profile"])).toBe(false);
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("looks once when the owner comes back to the window", () => {
    act(() => void vi.advanceTimersByTime(1_000));
    act(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it("waits while the owner types, while a save runs and while the window is hidden", () => {
    act(() => void vi.advanceTimersByTime(refreshEvery - 1_000));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    act(() => void vi.advanceTimersByTime(1_000));
    expect(asked).not.toHaveBeenCalled();

    const mutating = vi.spyOn(client, "isMutating").mockReturnValue(1);
    act(() => void vi.advanceTimersByTime(refreshEvery));
    expect(asked).not.toHaveBeenCalled();
    mutating.mockRestore();

    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => void vi.advanceTimersByTime(refreshEvery));
    expect(asked).not.toHaveBeenCalled();
  });
});
