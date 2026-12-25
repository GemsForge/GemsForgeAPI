import { createContext, useContext, useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { WorkspaceViewSummary } from "../../api";
import { useViewsQuery } from "../../data/workspaceQueries";
import { layoutForView, openingView, viewPath, viewsForTable } from "./workspaceTargets";

/** The saved view that `/v/:viewId` opened; null on a table's old address. */
export const OpenViewContext = createContext<WorkspaceViewSummary | null>(null);

/**
 * Navigation state for an address change inside one open screen: `screenKey` names the address the
 * screen was opened with, so it stays mounted and keeps its focus and scroll position. `newRecord` opens
 * the table with its New record dialog, for Log in the Mac menu bar (#677).
 */
export type ScreenState = { screenKey?: string; successMessage?: unknown; newRecord?: boolean } | null;

type Layout = "table" | "list" | "gallery";

/**
 * Keeps a collection's layout and `/v/:viewId` in step: opening a view shows its layout, and choosing
 * another layout moves the address to the table's view with that layout. A layout used for the first
 * time gets its address once the collection's autosave has created the view.
 * Returns the layout the address asks for.
 */
export function useViewAddress(tableName: string, layout: Layout, setLayout: (layout: Layout) => void) {
  const openView = useContext(OpenViewContext);
  const views = useViewsQuery().data;
  const location = useLocation();
  const navigate = useNavigate();
  const appliedViewID = useRef<string | null>(null);
  const addressed = openView ? layoutForView(openView) : undefined;

  useEffect(() => {
    if (!openView || !addressed) return;
    if (appliedViewID.current !== openView.viewID) {
      appliedViewID.current = openView.viewID;
      setLayout(addressed);
      return;
    }
    if (layout === addressed) return;
    const target = openingView(
      viewsForTable(views, tableName).filter((view) => view.viewType.toLowerCase() === layout),
      tableName,
    );
    if (!target) return;
    const [, , , ...rest] = location.pathname.split("/");
    const state: ScreenState = {
      screenKey: (location.state as ScreenState)?.screenKey ?? location.pathname,
    };
    void navigate(
      { pathname: [viewPath(target.viewID), ...rest].join("/"), search: location.search, hash: location.hash },
      { replace: true, state },
    );
  }, [addressed, layout, location, navigate, openView, setLayout, tableName, views]);

  return addressed;
}
