import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { api } from "../../api";
import { sendToNative, subscribeToNative } from "../../bridge";
import { workspaceQueryKeys } from "../../data/workspaceQueries";
import type { ScreenState } from "../workspace/viewAddress";
import { collectionEntries, collectionPath, pagePath } from "../workspace/workspaceTargets";
import { loadWidgetCards } from "./widgetCards";
import { closedSummary, loadMenuBarSummary, type MenuBarSummary } from "./menuBarSummary";

/** Several saves in a row are read once. */
const settleDelay = 800;

/** Opens as a dialog in a narrow window or to look something up, with nothing typed to lose. */
const draftless = ".wireframe-demo-inspector, .command-palette, .wireframe-image-lightbox";
const isFormOpen = () =>
  [...document.querySelectorAll('[role="dialog"]')].some(
    (dialog) => !dialog.closest(draftless) && dialog.querySelector("input, textarea, select, [contenteditable='true']"),
  );

const send = (payload: Record<string, string>) =>
  sendToNative({ type: "summary", requestID: crypto.randomUUID(), payload });
const show = (summary: MenuBarSummary) => send({ action: "show", summary: JSON.stringify(summary) });

const sendWidgets = (payload: Record<string, string>) =>
  sendToNative({ type: "widgets", requestID: crypto.randomUUID(), payload });

/**
 * Answers the Mac host's menu bar item (#677) and its desktop widgets (#772). The host asks when its menu
 * opens and every few minutes; this says when something changed. It is mounted only in the Mac app, inside
 * the signed-in workspace, so signing out or ending the session clears both. Draws nothing.
 */
export function MenuBarLink() {
  const client = useQueryClient();
  const navigate = useNavigate();
  // It changes with every address; the menu must not be cleared and read again for that.
  const latestNavigate = useRef(navigate);
  useEffect(() => {
    latestNavigate.current = navigate;
  }, [navigate]);

  useEffect(() => {
    let latest = 0;
    const answer = async (dashboardID: string) => {
      const request = ++latest;
      const summary = await loadMenuBarSummary(client, dashboardID);
      // A slower, older answer never replaces a newer one.
      if (request === latest) show(summary);
    };
    let latestWidgets = 0;
    /** One message for each card, because the bridge carries at most 16 KB at a time. */
    const answerWidgets = async (run: string) => {
      const request = ++latestWidgets;
      const cards = await loadWidgetCards(client);
      if (request !== latestWidgets) return;
      if (!cards) return void sendWidgets({ action: "failed", run });
      for (const card of cards) sendWidgets({ action: "card", run, card: JSON.stringify(card) });
      sendWidgets({ action: "done", run, count: String(cards.length) });
    };
    const log = async (tableName: string) => {
      const views = await client
        .ensureQueryData({ queryKey: workspaceQueryKeys.views, queryFn: ({ signal }) => api.listViews(signal) })
        .catch(() => undefined);
      const entry = collectionEntries([{ name: tableName }]).find((item) => item.tableName === tableName);
      if (entry)
        void latestNavigate.current(collectionPath(entry, views), { state: { newRecord: true } satisfies ScreenState });
    };
    const unsubscribe = subscribeToNative(({ type, payload }) => {
      if (type === "summary" && payload?.action === "refresh") void answer(payload.dashboard ?? "");
      if (type === "widgets" && payload?.action === "refresh") void answerWidgets(payload.run ?? "");
      // The host has brought the window forward, so the owner sees the form that is still open.
      if (type !== "navigate" || isFormOpen()) return;
      if (payload?.page) void latestNavigate.current(pagePath(payload.page));
      else if (payload?.table) void log(payload.table);
    });
    send({ action: "changed" });

    let timer: ReturnType<typeof setTimeout> | undefined;
    const stopWatching = client.getMutationCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "success") return;
      clearTimeout(timer);
      timer = setTimeout(() => send({ action: "changed" }), settleDelay);
    });
    return () => {
      latest = -1;
      latestWidgets = -1;
      clearTimeout(timer);
      stopWatching();
      unsubscribe();
      show(closedSummary);
    };
  }, [client]);

  return null;
}
