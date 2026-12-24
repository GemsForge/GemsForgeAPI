import {
  Boxes,
  Database,
  DatabaseZap,
  Dumbbell,
  Gem,
  Hammer,
  House,
  Layers,
  Network,
  Settings2,
  ShieldCheck,
  Sofa,
  Trash2,
  Upload,
  Waypoints,
} from "lucide-react";
import type { WorkspacePage, WorkspaceSpace, WorkspaceTable, WorkspaceViewSummary } from "../../api";
import { findRegistryTable, physicalTableName } from "../../data/tableRegistryQueries";

/** Tables with their own Console screen. `path` is the address they had before `/v/:viewId` (#668). */
export const builtInCollections = [
  { label: "Gem Hues", tableName: "GemHues", path: "/gemhues" },
  { label: "Education", tableName: "Education", path: "/education" },
  { label: "Employment", tableName: "Employment", path: "/employment" },
  { label: "Addresses", tableName: "Addresses", path: "/addresses" },
  { label: "Expense Tracker", tableName: "ExpenseTransaction", path: "/transactions" },
  { label: "Services", tableName: "Services", path: "/service-accounts" },
] as const;

export type CollectionEntry = { label: string; tableName: string; path: string };

/** Screens that aren't a table view or a page. The sidebar's More section and ⌘K list them. */
export const workspaceScreens = [
  { label: "Home", path: "/", icon: House },
  { label: "My Space", path: "/my-space", icon: Sofa },
  { label: "Create My Gem", path: "/my-gem", icon: Gem },
  { label: "Health and Wellness", path: "/health-wellness", icon: Dumbbell },
  { label: "Workspace", path: "/workspace", icon: Boxes },
  { label: "Domains", path: "/domains", icon: Network },
  { label: "Life areas", path: "/life-areas", icon: Layers },
  { label: "Databases map", path: "/databases-map", icon: Waypoints },
  { label: "ForgeKeeper", path: "/forgekeeper", icon: ShieldCheck },
  { label: "Local Databases", path: "/local-databases", icon: Database },
  { label: "Schema Builder", path: "/schema-builder", icon: Hammer },
  { label: "Live Database", path: "/live-database", icon: DatabaseZap },
  { label: "Import data", path: "/import", icon: Upload },
  { label: "Trash", path: "/trash", icon: Trash2 },
  { label: "Application Settings", path: "/application-settings", icon: Settings2 },
] as const;

/** The built-in screen for a table, by its Console or physical name (`Transactions` is the Expense Tracker). */
export function builtInCollection(tableName: string) {
  return builtInCollections.find((item) => physicalTableName(item.tableName) === physicalTableName(tableName));
}

/** Built-in tables first, then the custom tables that have a page. */
export function collectionEntries(schemaTables: readonly { name: string }[] | undefined): CollectionEntry[] {
  return [
    ...builtInCollections,
    ...(schemaTables ?? [])
      .filter((table) => !builtInCollection(table.name))
      .map((table) => ({
        label: table.name,
        tableName: table.name,
        path: `/schema/${encodeURIComponent(table.name)}`,
      })),
  ];
}

const tableScreenLayouts = new Set<string>(["Table", "Grid", "List", "Gallery"]);

/**
 * Whether a view is drawn from the API's rows (`SavedViewScreen`) instead of its table's own screen:
 * every Board, Calendar and Timeline, and every view set up in View settings (#667).
 */
export function drawsFromRows(view: Pick<WorkspaceViewSummary, "viewType" | "readsSharedFields">) {
  return Boolean(view.readsSharedFields) || !tableScreenLayouts.has(view.viewType);
}

/** The table screen's layout for a view. Views it doesn't draw never reach it; see `drawsFromRows`. */
export function layoutForView(view: Pick<WorkspaceViewSummary, "viewType">): "table" | "list" | "gallery" {
  return view.viewType === "List" ? "list" : view.viewType === "Gallery" ? "gallery" : "table";
}

export function viewsForTable(views: readonly WorkspaceViewSummary[] | undefined, tableName: string) {
  return (views ?? []).filter((view) => physicalTableName(view.tableName) === physicalTableName(tableName));
}

/** The views a table has besides its own screen, in the API's order. The sidebar and ⌘K list them by name. */
export function savedViewsForTable(views: readonly WorkspaceViewSummary[] | undefined, tableName: string) {
  return viewsForTable(views, tableName).filter(drawsFromRows);
}

/**
 * The view a table opens with: the one used last, as before `/v/:viewId`, then its default, then its
 * first. Views with a screen of their own are never it. Undefined when the table has no view left.
 */
export function openingView(views: readonly WorkspaceViewSummary[] | undefined, tableName: string) {
  const candidates = viewsForTable(views, tableName).filter((view) => !drawsFromRows(view));
  const used = candidates
    .filter((view) => view.workspaceState)
    .sort((left, right) => (Date.parse(right.updatedAt ?? "") || 0) - (Date.parse(left.updatedAt ?? "") || 0));
  return used[0] ?? candidates.find((view) => view.isDefault) ?? candidates[0];
}

export const viewPath = (viewID: string) => `/v/${encodeURIComponent(viewID)}`;
export const pagePath = (pageID: string) => `/p/${encodeURIComponent(pageID)}`;

/** Where a table opens: its view, or the old address, which finds or creates one. */
export function collectionPath(entry: CollectionEntry, views: readonly WorkspaceViewSummary[] | undefined) {
  const view = openingView(views, entry.tableName);
  return view ? viewPath(view.viewID) : entry.path;
}

/** A table's name everywhere in the Console: its registry title (#710), then the Console's own label. */
export function collectionTitle(tableName: string, tables: readonly WorkspaceTable[] | undefined) {
  return findRegistryTable(tables, tableName)?.title.trim() || builtInCollection(tableName)?.label || tableName;
}

/** What `/v/:viewId` and `/p/:pageId` point at: the only things that can be a Favourite or Recent. */
export type OpenTarget = { targetKind: "View" | "Page"; targetID: string };

export function targetFromPath(pathname: string): OpenTarget | undefined {
  const match = pathname.match(/^\/(v|p)\/([^/]+)/);
  if (!match) return undefined;
  try {
    return { targetKind: match[1] === "v" ? "View" : "Page", targetID: decodeURIComponent(match[2]) };
  } catch {
    // A mistyped address such as `/v/%E0` isn't valid encoding: it points at nothing.
    return undefined;
  }
}

/** `key` is the same for every view a table's own screen draws; a view with its own screen has its own. */
export type ResolvedTarget = { key: string; title: string; path: string; kind: "table" | "page" | "dash" };

/** The live name and address of a target, or undefined once it has been deleted. */
export function resolveTarget(
  target: { targetKind: string; targetID: string },
  data: {
    views?: readonly WorkspaceViewSummary[];
    pages?: readonly WorkspacePage[];
    tables?: readonly WorkspaceTable[];
  },
): ResolvedTarget | undefined {
  if (target.targetKind === "View") {
    const view = data.views?.find((item) => item.viewID === target.targetID);
    if (!view) return undefined;
    if (drawsFromRows(view)) return { key: view.viewID, title: view.name, path: viewPath(view.viewID), kind: "table" };
    const title = collectionTitle(view.tableName, data.tables);
    // Views are named after their layout until the owner renames one; only a real name is worth showing.
    const named = view.name && view.name !== view.viewType && view.name !== view.tableName;
    return {
      key: view.tableName,
      title: named ? `${title}: ${view.name}` : title,
      path: viewPath(view.viewID),
      kind: "table",
    };
  }
  if (target.targetKind === "Page") {
    const page = data.pages?.find((item) => item.pageID === target.targetID);
    return page
      ? {
          key: page.pageID,
          title: page.title,
          path: pagePath(page.pageID),
          kind: page.layout === "Dashboard" ? "dash" : "page",
        }
      : undefined;
  }
  return undefined;
}

/** Child Spaces follow their parent, each level in its saved order. */
export function orderedSpaces(spaces: readonly WorkspaceSpace[]): Array<WorkspaceSpace & { depth: number }> {
  const known = new Set(spaces.map((space) => space.spaceID));
  const seen = new Set<string>();
  const walk = (parentID: string | null, depth: number): Array<WorkspaceSpace & { depth: number }> =>
    spaces
      .filter((space) =>
        parentID === null ? !space.parentSpaceID || !known.has(space.parentSpaceID) : space.parentSpaceID === parentID,
      )
      .sort((left, right) => left.sortOrder - right.sortOrder)
      .flatMap((space) => {
        if (seen.has(space.spaceID)) return [];
        seen.add(space.spaceID);
        return [{ ...space, depth }, ...walk(space.spaceID, depth + 1)];
      });
  return walk(null, 0);
}
