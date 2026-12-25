import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appAddress, appBasename, appWindow, clearHandover, leaveFor, readHandover } from "./apps";
import { ArriveFromApp } from "./OtherApp";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("moving between the two apps", () => {
  it("names each app's address", () => {
    expect(appBasename("console")).toBe("/");
    expect(appBasename("avatar")).toBe("/avatar");
    expect(appAddress("console", "/p/P1")).toBe("/p/P1");
    expect(appAddress("avatar", "/my-space")).toBe("/avatar/my-space");
  });

  it("hands what was passed along over once, and only to the address it was for", async () => {
    const replace = vi.spyOn(appWindow, "replace").mockImplementation(() => undefined);
    await leaveFor("console", "/education", { newRecord: true });
    expect(replace).toHaveBeenCalledWith("/education");
    window.history.replaceState(null, "", "/education");
    expect(readHandover()).toEqual({ newRecord: true });
    clearHandover();
    expect(readHandover()).toBeUndefined();
    await leaveFor("console", "/education", { newRecord: true });
    window.history.replaceState(null, "", "/addresses");
    expect(readHandover()).toBeUndefined();
  });

  it("stays when the owner went somewhere else meanwhile", async () => {
    const replace = vi.spyOn(appWindow, "replace").mockImplementation(() => undefined);
    await leaveFor("console", "/education", undefined, () => false);
    expect(replace).not.toHaveBeenCalled();
  });

  it("gives the state to the first screen that is drawn", async () => {
    vi.spyOn(appWindow, "replace").mockImplementation(() => undefined);
    await leaveFor("console", "/education", { newRecord: true });
    window.history.replaceState(null, "", "/education");
    const seen: unknown[] = [];
    function Screen() {
      const { state } = useLocation();
      seen.push(state);
      return <p>Screen</p>;
    }
    render(
      <MemoryRouter initialEntries={["/education"]}>
        <ArriveFromApp>
          <Screen />
        </ArriveFromApp>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText("Screen")).toBeInTheDocument());
    expect(seen[0]).toEqual({ newRecord: true });
    expect(readHandover()).toBeUndefined();
  });
});
