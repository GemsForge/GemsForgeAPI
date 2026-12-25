import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useMediaQuery } from "@gemsforge/engine/hooks/useMediaQuery";
import { parseBoolean, useStoredState } from "@gemsforge/engine/hooks/useStoredState";
import { findRegistryTable, useTablesQuery } from "@gemsforge/engine/data/tableRegistryQueries";
import { useCreateWorkspacePageMutation, useViewsQuery } from "@gemsforge/engine/data/workspaceQueries";
import { LocalSessionProblem } from "@gemsforge/engine/components/LocalSession";
import { CommandPalette } from "./CommandPalette";
import { useFavouriteTarget } from "./useFavouriteTarget";
import { WorkspaceSidebar } from "./WorkspaceSidebar";
import { WorkspaceToolbar } from "./WorkspaceToolbar";
import { workspaceScreens } from "./consoleScreens";
import { pagePath, targetFromPath, viewPath } from "@gemsforge/engine/features/workspace/workspaceTargets";

const ViewSettingsDialog = lazy(() =>
  import("./ViewSettingsDialog").then((module) => ({ default: module.ViewSettingsDialog })),
);

type PaneIcon = ComponentType<{ size?: number; "aria-hidden"?: boolean | "true" | "false" }>;

/** What the active page tells the sidebar and the toolbar about itself. */
export interface AppShellPane {
  recordCount: number;
  activeCollection?: string;
  activeCollectionTitle?: string;
  activeCollectionIcon?: PaneIcon;
  /** The breadcrumb's page name. Screens listed in `workspaceScreens` can leave it out. */
  title?: string;
  /** The life area before the title in the breadcrumb, with its hue. */
  areaLabel?: string;
  areaHue?: string;
  /** Set while a full record page is open: the breadcrumb's last step. */
  recordTitle?: string;
  /** Opens the page's own New record dialog. Pass a stable function. */
  onNewRecord?: () => void;
}

/** Layout modifiers the active page applies to the shared frame grid. */
export interface AppShellFrame {
  inspector?: "closed" | "open" | "expanded";
  inspectorWidth?: number;
  schemaTable?: string;
}

interface AppShellState {
  pane: AppShellPane;
  frame: AppShellFrame;
}

const defaultState: AppShellState = { pane: { recordCount: 0, activeCollection: "" }, frame: {} };

const AppShellContext = createContext<((state: AppShellState) => void) | null>(null);

function sameFields<T extends object>(left: T, right: T) {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]) as Set<keyof T>;
  return [...keys].every((key) => left[key] === right[key]);
}

/**
 * Registers the active page's navigation context and frame layout with the
 * persistent app shell. Pages render only their content; the shell owns the
 * sidebar, the toolbar and search.
 */
export function useAppShell(pane: AppShellPane, frame: AppShellFrame = {}) {
  const publish = useContext(AppShellContext);
  // Runs after every render: the shell ignores a state whose fields haven't changed.
  useLayoutEffect(() => {
    publish?.({ pane: { activeCollection: "", ...pane }, frame: { inspector: "closed", ...frame } });
  });
  // While the next screen loads, the toolbar must not keep this one's title or its New record action.
  useLayoutEffect(() => () => publish?.(defaultState), [publish]);
}

/** The table of the view that is open, where a new view starts. */
function useOpenTableID(pathname: string) {
  const views = useViewsQuery().data;
  const tables = useTablesQuery().data;
  const target = targetFromPath(pathname);
  const view = target?.targetKind === "View" ? views?.find((item) => item.viewID === target.targetID) : undefined;
  return view ? findRegistryTable(tables, view.tableName)?.tableID : undefined;
}

const inspectorClassName = {
  closed: "inspector-closed",
  open: "has-inspector",
  expanded: "has-inspector is-expanded",
} as const;

/** Below this width the sidebar opens as a sheet over the page. */
const sheetQuery = "(max-width: 767px)";

export function AppShell({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const sheet = useMediaQuery(sheetQuery);
  const [collapsed, setCollapsed] = useStoredState("gemsforge:sidebar-collapsed", false, parseBoolean);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [state, setState] = useState(defaultState);
  const [shellError, setShellError] = useState<string | null>(null);
  const [isAddingView, setIsAddingView] = useState(false);
  const openedTable = useOpenTableID(pathname);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const searchReturnFocus = useRef<HTMLElement | null>(null);
  const createPage = useCreateWorkspacePageMutation();
  const favourite = useFavouriteTarget(pathname, (error) =>
    setShellError(`Couldn't change Favourites: ${error instanceof Error ? error.message : String(error)}`),
  );
  const publish = useMemo(
    () => (next: AppShellState) =>
      setState((current) =>
        sameFields(current.pane, next.pane) && sameFields(current.frame, next.frame) ? current : next,
      ),
    [],
  );

  const { pane, frame } = state;
  const sidebarOpen = sheet ? sheetOpen : !collapsed;
  const sheetShown = sheet && sheetOpen;
  const title =
    pane.title ??
    pane.activeCollectionTitle ??
    workspaceScreens.find((screen) => screen.path === pathname)?.label ??
    "Gem Life";

  useEffect(() => {
    document.title = `Gem Life · ${pane.recordTitle ?? title}`;
  }, [pane.recordTitle, title]);

  useEffect(() => {
    setSheetOpen(false);
    setShellError(null);
  }, [pathname]);

  const toggleSidebar = useCallback(() => {
    if (sheet) setSheetOpen((open) => !open);
    else setCollapsed((value) => !value);
  }, [setCollapsed, sheet]);

  const closeSheet = useCallback(() => {
    setSheetOpen(false);
    requestAnimationFrame(() => toggleRef.current?.focus());
  }, []);

  // The sheet covers the page like a dialog: focus moves in, Escape closes it, and the page behind is inert.
  useEffect(() => {
    if (!sheetShown) return;
    sidebarRef.current?.querySelector<HTMLElement>("a, button")?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeSheet();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [closeSheet, sheetShown]);

  const openSearch = useCallback(() => {
    // The sheet closes with its focused link, so focus goes back to the button that opened it.
    const focused = sheetShown ? toggleRef.current : document.activeElement;
    searchReturnFocus.current = focused instanceof HTMLElement ? focused : null;
    setSheetOpen(false);
    setSearchOpen(true);
  }, [sheetShown]);
  const closeSearch = useCallback((restoreFocus: boolean) => {
    setSearchOpen(false);
    if (restoreFocus) requestAnimationFrame(() => searchReturnFocus.current?.focus());
  }, []);

  const toggleFavourite = favourite?.toggle;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.repeat) return;
      const key = event.key.toLowerCase();
      if (key === "k") {
        event.preventDefault();
        if (searchOpen) closeSearch(true);
        else openSearch();
      } else if (key === "d" && toggleFavourite) {
        event.preventDefault();
        toggleFavourite();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [closeSearch, openSearch, searchOpen, toggleFavourite]);

  const newPage = useCallback(() => {
    setShellError(null);
    createPage.mutate(
      { title: "Untitled" },
      {
        onSuccess: (page) => void navigate(pagePath(page.pageID)),
        onError: (error) => setShellError(`Couldn't create the page: ${error.message}`),
      },
    );
  }, [createPage, navigate]);

  const newView = useCallback(() => setIsAddingView(true), []);

  const style =
    frame.inspectorWidth === undefined
      ? undefined
      : ({ "--inspector-width": `${frame.inspectorWidth}px` } as CSSProperties);

  return (
    <AppShellContext.Provider value={publish}>
      <section
        className={`wireframe-demo wireframe-standalone wireframe-app-shell ${inspectorClassName[frame.inspector ?? "closed"]}${sidebarOpen ? "" : " is-sidebar-closed"}`}
        style={style}
        data-schema-table={frame.schemaTable}
      >
        {sheetShown ? (
          <button
            type="button"
            className="workspace-sheet-backdrop"
            aria-label="Close sidebar"
            tabIndex={-1}
            onClick={closeSheet}
          />
        ) : null}
        <WorkspaceSidebar
          ref={sidebarRef}
          open={sidebarOpen}
          onClose={sheet ? closeSheet : undefined}
          recordCount={pane.recordCount}
          activeCollection={pane.activeCollection}
          activeCollectionIcon={pane.activeCollectionIcon}
        />
        <div className="workspace-shell-content" inert={sheetShown}>
          <WorkspaceToolbar
            toggleRef={toggleRef}
            sidebarOpen={sidebarOpen}
            onToggleSidebar={toggleSidebar}
            title={title}
            areaLabel={pane.areaLabel}
            areaHue={pane.areaHue}
            recordTitle={pane.recordTitle}
            collectionTitle={pane.activeCollectionTitle}
            onSearch={openSearch}
            onNewRecord={pane.onNewRecord}
            onNewPage={newPage}
            onNewView={newView}
            favourite={favourite}
          />
          <div className="workspace-shell-notices">
            {shellError ? (
              <p className="workspace-shell-notice" role="alert">
                {shellError}
              </p>
            ) : null}
            <LocalSessionProblem />
          </div>
          {children}
        </div>
        {searchOpen ? (
          <CommandPalette
            onClose={closeSearch}
            collectionTitle={pane.activeCollectionTitle}
            onNewRecord={pane.onNewRecord}
            onNewPage={newPage}
            onNewView={newView}
            onToggleSidebar={toggleSidebar}
            favourite={favourite}
          />
        ) : null}
        {isAddingView ? (
          <Suspense fallback={null}>
            <ViewSettingsDialog
              tableID={openedTable}
              // The menu or search that opened it is gone by the time it closes.
              fallbackFocus={() => document.getElementById("main-content")}
              onClose={() => setIsAddingView(false)}
              onSaved={(view) => {
                setIsAddingView(false);
                void navigate(viewPath(view.viewID));
              }}
            />
          </Suspense>
        ) : null}
      </section>
    </AppShellContext.Provider>
  );
}
