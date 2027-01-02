import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { Link, Navigate, Outlet, Route, Routes, useLocation, useOutletContext, useParams } from "react-router-dom";
import type { UseQueryResult } from "@tanstack/react-query";
import { Theme } from "tamagui";
import {
  useAddressesQuery,
  useEducationQuery,
  useEmploymentQuery,
  useGemHuesQuery,
  useTransactionsQuery,
  useServiceAccountsQuery,
} from "@gemsforge/engine/data/lifeQueries";
import { OpenInApp } from "@gemsforge/engine/features/apps/OtherApp";
import { ScreenBoundary } from "@gemsforge/engine/components/ScreenBoundary";
import { useHubRefresh } from "@gemsforge/engine/data/hubRefresh";
import { QueryFeedback } from "@gemsforge/engine/components/QueryFeedback";
import { Notice } from "../components/Notice";
import { LocalSession } from "@gemsforge/engine/components/LocalSession";
import { hasNativeHost } from "@gemsforge/engine/bridge";
import { RequireAuth } from "@gemsforge/engine/auth/RequireAuth";
import { SignInPage } from "@gemsforge/engine/auth/SignInPage";
import { AppShell, useAppShell } from "../features/workspace/AppShell";
import { OpenViewContext, type ScreenState } from "@gemsforge/engine/features/workspace/viewAddress";
import { recordPath } from "@gemsforge/engine/features/workspace/viewValues";
import {
  builtInCollection,
  builtInCollections,
  drawsFromRows,
  openingView,
  viewPath,
} from "@gemsforge/engine/features/workspace/workspaceTargets";
import { useTablesQuery } from "@gemsforge/engine/data/tableRegistryQueries";
import { useSchemaPageTablesQuery } from "@gemsforge/engine/data/workflowQueries";
import {
  useCreateFirstViewMutation,
  useViewsQuery,
  useWorkspacePagesQuery,
} from "@gemsforge/engine/data/workspaceQueries";
/** It draws nothing, so if it can't load only the menu bar goes without, not the workspace. */
const MenuBarLink = lazy(() =>
  import("@gemsforge/engine/features/menu-bar/MenuBarLink")
    .then((module) => ({ default: module.MenuBarLink }))
    .catch(() => ({ default: () => null })),
);
const EducationWireframeView = lazy(() =>
  import("../features/education/EducationWireframeView").then((module) => ({ default: module.EducationWireframeView })),
);
const EmploymentWireframeView = lazy(() =>
  import("../features/employment/EmploymentWireframeView").then((module) => ({
    default: module.EmploymentWireframeView,
  })),
);
const AddressesWireframeView = lazy(() =>
  import("../features/addresses/AddressesWireframeView").then((module) => ({ default: module.AddressesWireframeView })),
);
const TransactionsWireframeView = lazy(() =>
  import("../features/transactions/TransactionsWireframeView").then((module) => ({
    default: module.TransactionsWireframeView,
  })),
);
const GemHuesWireframeView = lazy(() =>
  import("../features/gem-hues/GemHuesWireframeView").then((module) => ({ default: module.GemHuesWireframeView })),
);
const ServiceCatalogWireframeView = lazy(() =>
  import("../features/service-accounts/ServiceCatalogWireframeView").then((module) => ({
    default: module.ServiceCatalogWireframeView,
  })),
);
const WireframeSchemaPage = lazy(() =>
  import("../features/schema/WireframeSchemaPage").then((module) => ({ default: module.WireframeSchemaPage })),
);
const WorkspaceView = lazy(() =>
  import("../features/workspace/WorkspaceView").then((module) => ({ default: module.WorkspaceView })),
);
const SavedViewScreen = lazy(() =>
  import("../features/workspace/SavedViewScreen").then((module) => ({ default: module.SavedViewScreen })),
);
const WorkspacePageView = lazy(() =>
  import("../features/workspace/WorkspacePageView").then((module) => ({ default: module.WorkspacePageView })),
);
const WireframeDemoView = lazy(() =>
  import("../features/workspace/WireframeDemoView").then((module) => ({ default: module.WireframeDemoView })),
);
const WireframeHomePage = lazy(() =>
  import("../features/workspace/WireframeSystemPages").then((module) => ({ default: module.WireframeHomePage })),
);
const WireframeDatabasesPage = lazy(() =>
  import("../features/workspace/WireframeSystemPages").then((module) => ({ default: module.WireframeDatabasesPage })),
);
const WireframeSettingsPage = lazy(() =>
  import("../features/workspace/WireframeSystemPages").then((module) => ({ default: module.WireframeSettingsPage })),
);
const WireframeTrashPage = lazy(() =>
  import("../features/workspace/WireframeSystemPages").then((module) => ({ default: module.WireframeTrashPage })),
);
const WireframeImportPage = lazy(() =>
  import("../features/workspace/WireframeSystemPages").then((module) => ({ default: module.WireframeImportPage })),
);
const WireframeDomainsPage = lazy(() =>
  import("../features/workspace/WireframeMvpWorkflowPages").then((module) => ({
    default: module.WireframeDomainsPage,
  })),
);
const AccountsView = lazy(() =>
  import("../features/accounts/AccountsView").then((module) => ({ default: module.AccountsView })),
);
const ImportView = lazy(() =>
  import("../features/accounts/ImportView").then((module) => ({ default: module.ImportView })),
);
const BanksView = lazy(() =>
  import("../features/accounts/BanksView").then((module) => ({ default: module.BanksView })),
);
const ChatView = lazy(() => import("../features/chat/ChatView").then((module) => ({ default: module.ChatView })));
const BudgetView = lazy(() =>
  import("../features/budget/BudgetView").then((module) => ({ default: module.BudgetView })),
);
const LifeAreasView = lazy(() =>
  import("../features/life-areas/LifeAreasView").then((module) => ({ default: module.LifeAreasView })),
);
const PlacesView = lazy(() =>
  import("../features/places/PlacesView").then((module) => ({ default: module.PlacesView })),
);
const PlaceView = lazy(() => import("../features/places/PlaceView").then((module) => ({ default: module.PlaceView })));
const InventoryLocationsView = lazy(() =>
  import("../features/places/InventoryLocationsView").then((module) => ({ default: module.InventoryLocationsView })),
);
const DatabasesMapView = lazy(() =>
  import("../features/databases-map/DatabasesMapView").then((module) => ({ default: module.DatabasesMapView })),
);
const WireframeForgeKeeperPage = lazy(() =>
  import("../features/workspace/WireframeMvpWorkflowPages").then((module) => ({
    default: module.WireframeForgeKeeperPage,
  })),
);
const WireframeLocalDatabaseCreationPage = lazy(() =>
  import("../features/workspace/WireframeMvpWorkflowPages").then((module) => ({
    default: module.WireframeLocalDatabaseCreationPage,
  })),
);
const WireframeSchemaBuilderPage = lazy(() =>
  import("../features/workspace/WireframeMvpWorkflowPages").then((module) => ({
    default: module.WireframeSchemaBuilderPage,
  })),
);
const WireframeNewTablePage = lazy(() =>
  import("../features/schema/WireframeNewTablePage").then((module) => ({
    default: module.WireframeNewTablePage,
  })),
);
const WireframeLiveDatabasePage = lazy(() =>
  import("../features/workspace/WireframeMvpWorkflowPages").then((module) => ({
    default: module.WireframeLiveDatabasePage,
  })),
);

type Notifications = { onError: (error: unknown) => void; onSuccess: (message: string) => void };

type ShellNotifications = Notifications & { notice: { message: string; kind: "error" | "success" } | null };

function WireframeCanvas() {
  useHubRefresh();
  const location = useLocation();
  const [notice, setNotice] = useState<ShellNotifications["notice"]>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const onError = useCallback((error: unknown) => {
    clearTimeout(timer.current);
    setNotice({ message: error instanceof Error ? error.message : "Request failed.", kind: "error" });
  }, []);
  const onSuccess = useCallback((message: string) => {
    clearTimeout(timer.current);
    setNotice({ message, kind: "success" });
    timer.current = setTimeout(() => setNotice(null), 3500);
  }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  // Changing a table's layout changes its address without opening another screen (see viewAddress.ts).
  const navigationState = location.state as ScreenState;
  // Every chat is the same screen, so an answer keeps arriving while another chat is open (#862).
  const screenPath = location.pathname.startsWith("/chat/") ? "/chat" : location.pathname;
  const screenKey = navigationState?.screenKey ?? screenPath;
  const shownScreen = useRef<string | null>(null);
  useEffect(() => {
    if (navigationState?.screenKey && shownScreen.current === screenKey) return;
    shownScreen.current = screenKey;
    setNotice(
      typeof navigationState?.successMessage === "string"
        ? { message: navigationState.successMessage, kind: "success" }
        : null,
    );
    const main = document.getElementById("main-content");
    // focus() alone keeps the previous route's scroll when main is partly visible,
    // which can leave a short page scrolled out of view.
    main?.focus({ preventScroll: true });
    main?.scrollIntoView?.({ block: "start" });
  }, [navigationState, screenKey]);

  // The signed-in canvas is a light surface; Tamagui components inside it must
  // resolve the light theme rather than the app's dark default.
  return (
    <Theme name="light">
      <div className="wireframe-canvas">
        <main className="wireframe-canvas-content" id="main-content" tabIndex={-1} aria-label="Gem Life screen">
          <AppShell>
            <ScreenBoundary key={screenKey}>
              <Suspense fallback={<p role="status">Loading screen…</p>}>
                <Outlet context={{ onError, onSuccess, notice } satisfies ShellNotifications} />
              </Suspense>
            </ScreenBoundary>
          </AppShell>
        </main>
      </div>
    </Theme>
  );
}

/** Content column for screens that do not render their own MVP2 page view. */
function ShellPage({ children, title }: { children: ReactNode; title?: string }) {
  const { notice } = useOutletContext<ShellNotifications>();
  useAppShell({ title, recordCount: 0 });
  return (
    <section className="wireframe-demo-main wireframe-shell-page">
      <Notice message={notice?.message ?? null} kind={notice?.kind} />
      {children}
    </section>
  );
}

/** Retired `*-wireframe` URLs keep working by redirecting to their canonical route. */
const retiredWireframeRoutes = [
  ["home-wireframe", ""],
  ["domains-wireframe", "/domains"],
  ["forgekeeper-wireframe", "/forgekeeper"],
  ["education-wireframe", "/education"],
  ["employment-wireframe", "/employment"],
  ["addresses-wireframe", "/addresses"],
  ["transactions-wireframe", "/transactions"],
  ["gemhues-wireframe", "/gemhues"],
  ["service-catalog-wireframe", "/service-accounts"],
  ["local-databases-wireframe", "/local-databases"],
  ["local-database-wireframe", "/local-databases/new"],
  ["schema-builder-wireframe", "/schema-builder"],
  ["schema-wireframe", "/schema"],
  ["live-database-wireframe", "/live-database"],
  ["trash-wireframe", "/trash"],
  ["application-settings-wireframe", "/application-settings"],
] as const;

function RetiredWireframeRedirect({ from, to }: { from: string; to: string }) {
  const location = useLocation();
  const rest = location.pathname.slice(from.length + 1);
  return <Navigate replace to={{ pathname: `${to}${rest}` || "/", search: location.search, hash: location.hash }} />;
}

function DomainPagesRedirect() {
  const { domainID = "" } = useParams();
  return <Navigate replace to={`/forgekeeper/domain/${encodeURIComponent(domainID)}`} />;
}

function QueryScreen<T>({ query, children }: { query: UseQueryResult<T, Error>; children: (data: T) => ReactNode }) {
  return (
    <>
      <QueryFeedback query={query} />
      {query.data !== undefined && children(query.data)}
    </>
  );
}

function EducationWireframe() {
  const query = useEducationQuery(true);
  return <QueryScreen query={query}>{(records) => <EducationWireframeView records={records} />}</QueryScreen>;
}
function EmploymentWireframe() {
  const query = useEmploymentQuery(true);
  return <QueryScreen query={query}>{(records) => <EmploymentWireframeView records={records} />}</QueryScreen>;
}
function AddressesWireframe() {
  const query = useAddressesQuery(true);
  return <QueryScreen query={query}>{(records) => <AddressesWireframeView records={records} />}</QueryScreen>;
}
function TransactionsWireframe() {
  const query = useTransactionsQuery(true);
  return <QueryScreen query={query}>{(records) => <TransactionsWireframeView records={records} />}</QueryScreen>;
}
function GemHuesWireframe() {
  const query = useGemHuesQuery(true);
  return <QueryScreen query={query}>{(records) => <GemHuesWireframeView records={records} />}</QueryScreen>;
}
function ServiceCatalogWireframe() {
  const query = useServiceAccountsQuery(true);
  return <QueryScreen query={query}>{(records) => <ServiceCatalogWireframeView records={records} />}</QueryScreen>;
}
const builtInScreens: Record<(typeof builtInCollections)[number]["tableName"], ComponentType> = {
  Education: EducationWireframe,
  Employment: EmploymentWireframe,
  Addresses: AddressesWireframe,
  ExpenseTransaction: TransactionsWireframe,
  GemHues: GemHuesWireframe,
  Services: ServiceCatalogWireframe,
};

/** A table's screen: its own Console screen, or the one for custom tables. */
function TableScreen({ tableName }: { tableName: string }) {
  const builtIn = builtInCollection(tableName);
  if (!builtIn) return <WireframeSchemaPage tableName={tableName} />;
  const Screen = builtInScreens[builtIn.tableName];
  return <Screen />;
}

/** Table addresses accept the table itself and `record/:id`; anything else is not found. */
const isTableAddress = (rest: string) => !rest || /^record\/[^/]+$/.test(rest);

/** `/v/:viewId`: one saved view (#668), on its table's screen or its own (#667). Records open under their table. */
function ViewRoute() {
  const { viewId = "", "*": rest = "" } = useParams();
  const views = useViewsQuery();
  const view = views.data?.find((item) => item.viewID === viewId);
  if (!isTableAddress(rest)) return <NotFoundPage />;
  if (!view && (views.isPending || views.isFetching)) return <p role="status">Loading view…</p>;
  if (!view && views.isError)
    return (
      <ShellPage>
        <QueryFeedback query={views} />
      </ShellPage>
    );
  if (!view) return <NotFoundPage />;
  if (drawsFromRows(view)) return rest ? <NotFoundPage /> : <SavedViewScreen key={view.viewID} view={view} />;
  return (
    <OpenViewContext value={view}>
      <TableScreen tableName={view.tableName} />
    </OpenViewContext>
  );
}

/** `/p/:pageId`: one workspace page (#668). A record's page opens on the record itself (#702). */
function PageRoute() {
  const { pageId = "" } = useParams();
  const pages = useWorkspacePagesQuery();
  const tables = useTablesQuery();
  const page = pages.data?.find((item) => item.pageID === pageId);
  if (!page && (pages.isPending || pages.isFetching)) return <p role="status">Loading page…</p>;
  if (!page && pages.isError)
    return (
      <ShellPage>
        <QueryFeedback query={pages} />
      </ShellPage>
    );
  if (!page) return <NotFoundPage />;
  if (page.recordID && tables.isPending) return <p role="status">Loading page…</p>;
  const table = tables.data?.find((item) => item.tableID === page.recordTableID);
  if (page.recordID && table)
    return <Navigate replace to={recordPath({ tableName: table.physicalName, recordID: page.recordID })} />;
  return <WorkspacePageView page={page} />;
}

/**
 * A table's address from before `/v/:viewId`, such as `/education` or `/schema/:tableName`. It moves to
 * the view the table opens with, keeping the record, search and hash, and gives a table without a view
 * its first one. When views can't be read or saved, the table still opens here.
 */
function TableRedirect({ tableName }: { tableName: string }) {
  const { "*": rest = "" } = useParams();
  const location = useLocation();
  const views = useViewsQuery();
  const schemaTables = useSchemaPageTablesQuery();
  const { mutate: createFirstView, isError: createFailed } = useCreateFirstViewMutation();
  const requested = useRef(false);
  const known =
    builtInCollection(tableName) !== undefined ||
    schemaTables.data?.tables.some((table) => table.name === tableName) === true;
  const view = openingView(views.data, tableName);
  const needsView = views.isSuccess && !view && known && isTableAddress(rest);
  useEffect(() => {
    if (!needsView || requested.current) return;
    requested.current = true;
    createFirstView(tableName);
  }, [createFirstView, needsView, tableName]);

  if (!isTableAddress(rest)) return <NotFoundPage />;
  if (view)
    return (
      <Navigate
        replace
        to={{
          pathname: `${viewPath(view.viewID)}${rest ? `/${rest}` : ""}`,
          search: location.search,
          hash: location.hash,
        }}
        state={location.state}
      />
    );
  // Opening the table asks for its views again after a failure; it must not close while that runs.
  const waiting =
    (views.isPending && views.errorUpdateCount === 0) ||
    (needsView && !createFailed) ||
    (!known && schemaTables.isPending);
  return waiting ? <p role="status">Loading records…</p> : <TableScreen tableName={tableName} />;
}

function SchemaTableRedirect() {
  const { tableName = "" } = useParams();
  return <TableRedirect key={tableName} tableName={tableName} />;
}

function Workspace() {
  return (
    <ShellPage>
      <WorkspaceView onSuccess={useOutletContext<ShellNotifications>().onSuccess} />
    </ShellPage>
  );
}
function WireframeDemo() {
  return <WireframeDemoView />;
}
function NotFound() {
  return (
    <section>
      <h2>Page not found</h2>
      <p>This Gem Life route or record does not exist.</p>
      <Link to="/">Return home</Link>
    </section>
  );
}

function NotFoundPage() {
  return (
    <ShellPage title="Page not found">
      <NotFound />
    </ShellPage>
  );
}

/** Sign-in and recovery share the signed-in canvas's light theme so auth fields and errors resolve light values. */
function AuthLayout() {
  return (
    <Theme name="light">
      <Outlet />
    </Theme>
  );
}

/** Explicit routes ensure direct links, Back/Forward, and unknown paths agree. */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AuthLayout />}>
        <Route path="login" element={<SignInPage />} />
        <Route path="/" element={<Navigate to="/login" replace />} />
      </Route>
      <Route element={<RequireAuth />}>
        <Route
          element={
            <LocalSession>
              <WireframeCanvas />
              {hasNativeHost() ? (
                <Suspense fallback={null}>
                  <MenuBarLink />
                </Suspense>
              ) : null}
            </LocalSession>
          }
        >
          <Route index element={<WireframeHomePage />} />
          <Route path="wireframe-demo" element={<WireframeDemo />} />
          {/* The rooms moved to the avatar app (#675); their old addresses open there. */}
          {["my-space", "my-gem", "health-wellness"].map((path) => (
            <Route path={path} element={<OpenInApp app="avatar" />} key={path} />
          ))}
          <Route path="workspace" element={<Workspace />} />
          <Route path="domains" element={<WireframeDomainsPage />} />
          <Route path="budget" element={<BudgetView />} />
          <Route path="chat/:conversationID?" element={<ChatView />} />
          <Route path="accounts" element={<AccountsView />} />
          <Route path="accounts/import" element={<ImportView />} />
          <Route path="accounts/banks" element={<BanksView />} />
          <Route path="life-areas" element={<LifeAreasView />} />
          <Route path="places" element={<PlacesView />} />
          <Route path="places/match-locations" element={<InventoryLocationsView />} />
          <Route path="places/:placeID" element={<PlaceView />} />
          <Route path="databases-map" element={<DatabasesMapView />} />
          <Route path="domains/:domainID" element={<DomainPagesRedirect />} />
          <Route path="forgekeeper" element={<WireframeForgeKeeperPage kind="roots" />} />
          <Route path="forgekeeper/domain/:domainID" element={<WireframeForgeKeeperPage kind="domain" />} />
          <Route path="forgekeeper/:pageID/children" element={<WireframeForgeKeeperPage kind="children" />} />
          <Route path="v/:viewId/*" element={<ViewRoute />} />
          <Route path="p/:pageId" element={<PageRoute />} />
          {builtInCollections.map(({ path, tableName }) => (
            <Route
              path={`${path.slice(1)}/*`}
              element={<TableRedirect key={tableName} tableName={tableName} />}
              key={path}
            />
          ))}
          <Route path="expenses" element={<Navigate to="/transactions" replace />} />
          <Route path="local-databases" element={<WireframeDatabasesPage />} />
          <Route path="local-databases/new" element={<WireframeLocalDatabaseCreationPage />} />
          <Route path="new-table" element={<WireframeNewTablePage />} />
          <Route path="schema-builder" element={<WireframeSchemaBuilderPage />} />
          <Route path="schema/:tableName/*" element={<SchemaTableRedirect />} />
          <Route path="live-database" element={<WireframeLiveDatabasePage />} />
          <Route path="trash" element={<WireframeTrashPage />} />
          <Route path="application-settings" element={<WireframeSettingsPage />} />
          <Route path="import" element={<WireframeImportPage />} />
          {retiredWireframeRoutes.map(([from, to]) => (
            <Route path={`${from}/*`} element={<RetiredWireframeRedirect from={from} to={to} />} key={from} />
          ))}
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Route>
    </Routes>
  );
}
