import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, useLocation } from "react-router-dom";
import { api, type WorkspaceViewSummary } from "../../api";
import type { GemLifeBridgeMessage } from "../../bridge";
import { MenuBarLink } from "./MenuBarLink";
import { closedSummary, loadMenuBarSummary } from "./menuBarSummary";
import { loadWidgetCards } from "./widgetCards";

vi.mock("./menuBarSummary", async (original) => ({
  ...(await original<typeof import("./menuBarSummary")>()),
  loadMenuBarSummary: vi.fn(),
}));

vi.mock("./widgetCards", () => ({ loadWidgetCards: vi.fn() }));

const sent: GemLifeBridgeMessage[] = [];
const fromHost = (message: GemLifeBridgeMessage) =>
  act(async () => {
    window.dispatchEvent(new CustomEvent("gem-life-native-message", { detail: message }));
  });
const Address = () => {
  const { pathname, state } = useLocation();
  return <output>{`${pathname} ${JSON.stringify(state)}`}</output>;
};
const start = () => {
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <MenuBarLink />
        <Address />
      </BrowserRouter>
    </QueryClientProvider>,
  );
  return { client, ...view };
};

beforeEach(() => {
  sent.length = 0;
  window.history.replaceState(null, "", "/");
  window.webkit = { messageHandlers: { gemLife: { postMessage: (message) => void sent.push(message) } } };
  vi.mocked(loadMenuBarSummary).mockResolvedValue({ state: "ready", dashboards: [], tables: [], number: "12" });
});
afterEach(() => {
  cleanup();
  delete window.webkit;
  vi.restoreAllMocks();
});

it("says it is ready, answers a refresh, and clears the menu when it closes", async () => {
  const { unmount } = start();
  expect(sent.map((message) => message.payload)).toEqual([{ action: "changed" }]);
  await fromHost({ type: "summary", payload: { action: "refresh", dashboard: "D1" } });
  expect(loadMenuBarSummary).toHaveBeenCalledWith(expect.anything(), "D1");
  expect(JSON.parse(sent[1].payload!.summary)).toMatchObject({ state: "ready", number: "12" });
  unmount();
  expect(JSON.parse(sent[2].payload!.summary)).toEqual(closedSummary);
});

it("drops an answer that arrives after the workspace closed", async () => {
  let answer = (_: Awaited<ReturnType<typeof loadMenuBarSummary>>) => {};
  vi.mocked(loadMenuBarSummary).mockReturnValue(new Promise((resolve) => (answer = resolve)));
  const { unmount } = start();
  await fromHost({ type: "summary", payload: { action: "refresh" } });
  unmount();
  await act(async () => answer({ state: "ready", dashboards: [], tables: [], number: "12" }));
  expect(sent.filter((message) => message.payload?.summary?.includes("ready"))).toEqual([]);
});

it("opens the dashboard and Log's New record, without clearing the menu", async () => {
  vi.spyOn(api, "listViews").mockResolvedValue([
    { viewID: "V1", tableName: "Education", name: "Table", viewType: "Table" } as WorkspaceViewSummary,
  ]);
  start();
  await fromHost({ type: "navigate", payload: { page: "D1" } });
  expect(screen.getByRole("status").textContent).toBe("/p/D1 null");
  await fromHost({ type: "navigate", payload: { table: "Education" } });
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe('/v/V1 {"newRecord":true}'));
  expect(sent).toHaveLength(1);
});

it("leaves an open form alone, but not a record open in a narrow window", async () => {
  start();
  const dialog = document.createElement("div");
  dialog.setAttribute("role", "dialog");
  dialog.append(document.createElement("input"));
  document.body.append(dialog);
  await fromHost({ type: "navigate", payload: { page: "D1" } });
  expect(screen.getByText("/ null")).toBeTruthy();
  dialog.className = "wireframe-demo-inspector is-expanded";
  await fromHost({ type: "navigate", payload: { page: "D1" } });
  expect(screen.getByText("/p/D1 null")).toBeTruthy();
  dialog.remove();
});

it("tells the host once after several saves", async () => {
  const { client } = start();
  const save = () =>
    client
      .getMutationCache()
      .build(client, { mutationFn: async () => 1 })
      .execute(undefined);
  await act(async () => void (await Promise.all([save(), save()])));
  await waitFor(() => expect(sent).toHaveLength(2), { timeout: 2000 });
  expect(sent[1].payload).toEqual({ action: "changed" });
});

it("sends the widgets' cards one at a time, and says when they can't be read", async () => {
  const card = { id: "C1", dashboardID: "D1", dashboard: "This week", question: "?", finding: "!", rows: [], total: 0 };
  vi.mocked(loadWidgetCards).mockResolvedValue([card, { ...card, id: "C2" }]);
  start();
  await fromHost({ type: "widgets", payload: { action: "refresh", run: "R1" } });
  const answers = () => sent.filter(({ type }) => type === "widgets").map(({ payload }) => payload!);
  expect(answers().map(({ action, run }) => [action, run])).toEqual([
    ["card", "R1"],
    ["card", "R1"],
    ["done", "R1"],
  ]);
  expect(JSON.parse(answers()[1].card).id).toBe("C2");
  expect(answers()[2].count).toBe("2");
  vi.mocked(loadWidgetCards).mockResolvedValue(undefined);
  await fromHost({ type: "widgets", payload: { action: "refresh", run: "R2" } });
  expect(answers()[3]).toEqual({ action: "failed", run: "R2" });
});

it("drops the widgets' cards that arrive after the workspace closed", async () => {
  let answer = (_: Awaited<ReturnType<typeof loadWidgetCards>>) => {};
  vi.mocked(loadWidgetCards).mockReturnValue(new Promise((resolve) => (answer = resolve)));
  const { unmount } = start();
  await fromHost({ type: "widgets", payload: { action: "refresh", run: "R1" } });
  unmount();
  await act(async () => answer([]));
  expect(sent.filter(({ type }) => type === "widgets")).toEqual([]);
});
