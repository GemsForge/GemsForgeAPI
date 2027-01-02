import { useEffect } from "react";
import { useQueryClient, type Query } from "@tanstack/react-query";
import { recordBodyQueryKeys } from "./recordBodyQueries";

/**
 * What another window can change while this one is open. Left out: Create My Gem's answers, which are
 * edited as a draft, and anything about the database's own structure.
 */
const sharedKeys = new Set<unknown>([
  "workspace-pages",
  "workspace-spaces",
  "workspace-views",
  "sidebar-pins",
  "page-backlinks",
  "notebooks",
  "tables",
  "view",
  "pages",
  "relations",
  "life-areas",
  "places",
  "education",
  "employment",
  "addresses",
  "transactions",
  "budget",
  "service-accounts",
  "gem-hues",
  "schema-page-tables",
  "schema-page-records",
  "schema-page-query",
  "table-records",
  "domains",
  recordBodyQueryKeys.excerpts("")[0],
]);
/** Pictures don't change under their own address, and are large. */
const isShared = ({ queryKey }: Pick<Query, "queryKey">) => sharedKeys.has(queryKey[0]) && !queryKey.includes("image");

const listeners = new Set<() => void>();

/** Runs when this window should look for changes made in another one. Returns how to stop. */
export function onHubRefresh(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Tells every open page to look for changes made elsewhere. */
export function askForHubRefresh() {
  for (const listener of listeners) listener();
}

/** How often a visible window looks, and how long after the last key or click it waits. */
export const refreshEvery = 10_000;
const quietFor = 4_000;

/**
 * Keeps an app in step with the other one (#675): both read the same hub, so an edit in one shows in the
 * other when its window is opened again, or within some seconds while they are side by side. The Mac
 * app's windows share no storage, so they can't tell each other; each asks the local API instead.
 */
export function useHubRefresh() {
  const client = useQueryClient();
  useEffect(() => {
    let lastInput = 0;
    let lastRefresh = Date.now();
    const refresh = () => {
      // An answer from before a save must not replace what the save just showed.
      if (document.visibilityState !== "visible" || client.isMutating() > 0) return;
      lastRefresh = Date.now();
      void client.invalidateQueries({ predicate: isShared });
      askForHubRefresh();
    };
    const onReturn = () => {
      // Focus and visibility both report one return.
      if (Date.now() - lastRefresh > 500) refresh();
    };
    const onInput = () => {
      lastInput = Date.now();
    };
    const timer = setInterval(() => {
      if (Date.now() - lastInput > quietFor) refresh();
    }, refreshEvery);
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("keydown", onInput, true);
    window.addEventListener("pointerdown", onInput, true);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("keydown", onInput, true);
      window.removeEventListener("pointerdown", onInput, true);
    };
  }, [client]);
}
