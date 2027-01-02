import { Fragment, useEffect, useId, type CSSProperties, type ReactNode, type Ref } from "react";
import {
  ChevronRight,
  FileText,
  Folder,
  LayoutDashboard,
  MessagesSquare,
  Plus,
  Settings2,
  Star,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { GemLogo } from "@gemsforge/ui-tamagui";
import type { WorkspacePage } from "@gemsforge/engine/api";
import { LocalSessionStatus } from "@gemsforge/engine/components/LocalSession";
import { findRegistryTable } from "@gemsforge/engine/data/tableRegistryQueries";
import { useSidebarPinsQuery } from "@gemsforge/engine/data/workspaceQueries";
import { parseStringList, useStoredState } from "@gemsforge/engine/hooks/useStoredState";
import {
  groupByArea,
  lifeAreaHue,
  useLifeAreaCatalog,
  type AreaSection,
} from "@gemsforge/engine/features/workspace/lifeAreaGroups";
import { getPropertyIconByName } from "@gemsforge/engine/features/workspace/propertyIcons";
import { useBuiltInRecordCounts, useWorkspaceNavigation } from "./useWorkspaceNavigation";
import { SidebarRow, type RowIcon } from "./SidebarRow";
import { viewLayoutIcon } from "@gemsforge/engine/features/workspace/viewLayoutIcons";
import { WireframePageLinks } from "./WireframePageLinks";
import { workspaceScreens } from "./consoleScreens";
import {
  collectionPath,
  collectionTitle,
  orderedSpaces,
  pagePath,
  resolveTarget,
  savedViewsForTable,
  targetFromPath,
  viewPath,
  type CollectionEntry,
  type ResolvedTarget,
} from "@gemsforge/engine/features/workspace/workspaceTargets";

const targetIcons: Record<ResolvedTarget["kind"], RowIcon> = {
  table: Table2,
  page: FileText,
  dash: LayoutDashboard,
};

function SidebarSection({
  label,
  expanded,
  onToggle,
  children,
}: {
  label: string;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="sidebar-section" aria-label={label}>
      <button
        type="button"
        className="sidebar-section-toggle"
        aria-expanded={expanded}
        aria-controls={id}
        onClick={onToggle}
      >
        <ChevronRight size={12} aria-hidden="true" />
        {label}
      </button>
      <div id={id} hidden={!expanded}>
        {children}
      </div>
    </section>
  );
}

const recentKey = "gemsforge:sidebar-recent";
const storedRecents = 12;
const shownRecents = 5;

/** IDs of the views and pages opened last, newest first. Only IDs are stored, never names or records. */
function useRecentTargets() {
  const { pathname } = useLocation();
  const [recent, setRecent] = useStoredState<string[]>(recentKey, [], parseStringList);
  const target = targetFromPath(pathname);
  const current = target ? `${target.targetKind}:${target.targetID}` : undefined;
  useEffect(() => {
    if (!current) return;
    setRecent((items) =>
      items[0] === current ? items : [current, ...items.filter((item) => item !== current)].slice(0, storedRecents),
    );
  }, [current, setRecent]);
  return recent.map((item) => {
    const [targetKind, ...id] = item.split(":");
    return { targetKind, targetID: id.join(":") };
  });
}

/** Nested pages under one parent, in the API's order. A page is never listed inside itself. */
function PageRows({
  pages,
  parentID,
  spaceID,
  depth,
}: {
  pages: readonly WorkspacePage[];
  parentID: string | null;
  spaceID?: string | null;
  depth: number;
}): ReactNode {
  return pages
    .filter((page) => page.parentPageID === parentID && (spaceID === undefined || page.spaceID === spaceID))
    .map((page) => (
      <div key={page.pageID}>
        <SidebarRow
          to={pagePath(page.pageID)}
          label={page.title}
          icon={page.icon ? getPropertyIconByName(page.icon).icon : FileText}
          depth={depth}
        />
        {depth < 6 ? <PageRows pages={pages} parentID={page.pageID} depth={depth + 1} /> : null}
      </div>
    ));
}

const moreScreens = new Set([
  "/",
  "/my-space",
  "/my-gem",
  "/budget",
  "/workspace",
  "/domains",
  "/life-areas",
  "/databases-map",
  "/forgekeeper",
]);

type WorkspaceSidebarProps = {
  ref?: Ref<HTMLElement>;
  open: boolean;
  /** Set while the sidebar is a sheet: shows its own Close button. */
  onClose?: () => void;
  recordCount: number;
  activeCollection?: string;
  activeCollectionIcon?: RowIcon;
};

/**
 * Favourites, Spaces, tables by life area, and Recent (#668). It stays mounted while hidden, so its
 * scroll position and open sections survive moving between pages.
 */
export function WorkspaceSidebar({
  ref,
  open,
  onClose,
  recordCount,
  activeCollection = "",
  activeCollectionIcon,
}: WorkspaceSidebarProps) {
  const { views, tables, pages = [], spaces = [], entries } = useWorkspaceNavigation();
  const counts = useBuiltInRecordCounts();
  const pins = useSidebarPinsQuery().data ?? [];
  const recent = useRecentTargets();
  const catalog = useLifeAreaCatalog();
  // Holds area IDs (#699) and the names of the sections below; anything else is ignored.
  const [collapsed, setCollapsed] = useStoredState<string[]>(
    "gemsforge:sidebar-collapsed-domains",
    [],
    parseStringList,
  );
  const [opened, setOpened] = useStoredState<string[]>("gemsforge:sidebar-opened", [], parseStringList);
  const toggleIn = (items: string[], key: string) =>
    items.includes(key) ? items.filter((item) => item !== key) : [...items, key];
  const section = (key: string) => ({
    expanded: !collapsed.includes(key),
    onToggle: () => setCollapsed((items) => toggleIn(items, key)),
  });

  // A record's page belongs to its table, so only freestanding pages are listed. A page whose parent or
  // Space is missing (in Trash, for example) moves to the top instead of disappearing.
  const ownPages = pages.filter((page) => !page.recordTableID);
  const knownIDs = new Set([...ownPages.map((page) => page.pageID), ...spaces.map((space) => space.spaceID)]);
  const known = (id: string | null) => (id && knownIDs.has(id) ? id : null);
  const treePages = ownPages.map((page) => ({
    ...page,
    parentPageID: known(page.parentPageID),
    spaceID: known(page.spaceID),
  }));

  const spaceRoute = (targetID: string) => {
    const space = spaces.find((item) => item.spaceID === targetID);
    const first = treePages.find((page) => page.spaceID === targetID && !page.parentPageID);
    return space && first
      ? { key: targetID, title: space.name, path: pagePath(first.pageID), kind: "page" as const }
      : undefined;
  };
  const favourites = pins.flatMap((pin) => {
    const resolved =
      pin.targetKind === "Space" ? spaceRoute(pin.targetID) : resolveTarget(pin, { views, pages, tables });
    return resolved ? [{ pinID: pin.pinID, ...resolved }] : [];
  });
  // A table's Table, List and Gallery views count as one recent place.
  const recentRows = recent
    .flatMap((target) => resolveTarget(target, { views, pages, tables }) ?? [])
    .filter((row, index, rows) => rows.findIndex((other) => other.key === row.key) === index)
    .slice(0, shownRecents);

  const areaSections = groupByArea(entries, catalog);
  const domainGroups = areaSections.reduce<Array<{ domainTitle?: string; sections: AreaSection<CollectionEntry>[] }>>(
    (groups, areaSection) => {
      const last = groups[groups.length - 1];
      if (last && last.domainTitle === areaSection.domainTitle) last.sections.push(areaSection);
      else groups.push({ domainTitle: areaSection.domainTitle, sections: [areaSection] });
      return groups;
    },
    [],
  );

  const renderArea = (area: AreaSection<CollectionEntry>) => {
    const { expanded, onToggle } = section(area.key);
    const id = `sidebar-area-${area.key}`;
    return (
      <div key={area.key} className="sidebar-area">
        <button
          type="button"
          className="sidebar-area-toggle"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={onToggle}
          style={area.hue ? ({ "--gem-domain-hue": area.hue } as CSSProperties) : undefined}
        >
          <span className="workspace-dot" aria-hidden="true" />
          {area.label}
          <ChevronRight size={12} aria-hidden="true" />
        </button>
        <div id={id} hidden={!expanded}>
          {area.items.map((entry) => {
            const active = entry.label === activeCollection;
            const icon = findRegistryTable(tables, entry.tableName)?.icon;
            return (
              <Fragment key={entry.tableName}>
                <SidebarRow
                  to={collectionPath(entry, views)}
                  label={collectionTitle(entry.tableName, tables)}
                  icon={
                    active && activeCollectionIcon ? activeCollectionIcon : getPropertyIconByName(icon || "Folder").icon
                  }
                  hue={area.hue}
                  count={active ? recordCount : counts[entry.tableName]}
                  active={active}
                />
                {savedViewsForTable(views, entry.tableName).map((view) => (
                  <SidebarRow
                    key={view.viewID}
                    to={viewPath(view.viewID)}
                    label={view.name}
                    icon={viewLayoutIcon(view.viewType)}
                    depth={1}
                  />
                ))}
              </Fragment>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <nav
      ref={ref}
      id="workspace-sidebar"
      className="workspace-sidebar"
      aria-label="Workspace navigation"
      hidden={!open}
    >
      <div className="workspace-sidebar-brand">
        <Link to="/" aria-label="Gem Life home">
          <GemLogo compact />
          <span>Gem Life</span>
        </Link>
        {onClose ? (
          <button type="button" className="workspace-toolbar-button" aria-label="Close sidebar" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      <div className="workspace-sidebar-scroll">
        <SidebarRow to="/chat" label="Chat" icon={MessagesSquare} />
        <SidebarSection label="Favourites" {...section("favourites")}>
          {favourites.length === 0 ? (
            <p className="sidebar-empty">Pin a table or page from its page actions.</p>
          ) : (
            favourites.map((item) => (
              <SidebarRow
                key={item.pinID}
                to={item.path}
                label={item.title}
                icon={item.kind === "table" ? Star : targetIcons[item.kind]}
              />
            ))
          )}
        </SidebarSection>
        <SidebarSection label="Spaces" {...section("spaces")}>
          {orderedSpaces(spaces).map((space) => {
            const { expanded, onToggle } = section(space.spaceID);
            const id = `sidebar-space-${space.spaceID}`;
            const hue = lifeAreaHue(space.hueToken);
            return (
              <div key={space.spaceID}>
                <button
                  type="button"
                  className="sidebar-row sidebar-space-toggle"
                  aria-expanded={expanded}
                  aria-controls={id}
                  onClick={onToggle}
                  style={
                    {
                      "--sidebar-depth": space.depth,
                      ...(hue ? { "--gem-domain-hue": hue } : {}),
                    } as CSSProperties
                  }
                >
                  <ChevronRight size={12} aria-hidden="true" />
                  <span className={hue ? "sidebar-row-icon has-hue" : "sidebar-row-icon"} aria-hidden="true">
                    <Folder size={15} />
                  </span>
                  <span className="sidebar-row-label">{space.name}</span>
                </button>
                <div id={id} hidden={!expanded}>
                  <PageRows pages={treePages} parentID={null} spaceID={space.spaceID} depth={space.depth + 1} />
                </div>
              </div>
            );
          })}
          <PageRows pages={treePages} parentID={null} spaceID={null} depth={0} />
          {/* Until the workspace move creates Spaces, the ForgeKeeper pages they will hold stay listed here. */}
          {spaces.length === 0 ? <WireframePageLinks /> : null}
        </SidebarSection>
        <SidebarSection label="Tables" {...section("tables")}>
          {domainGroups.map((group) => {
            const areas = group.sections.map(renderArea);
            if (!group.domainTitle) return areas;
            const id = `sidebar-domain-${group.sections[0].key}`;
            return (
              <div key={id} className="sidebar-domain" role="group" aria-labelledby={id}>
                <span id={id} className="sidebar-domain-label">
                  {group.domainTitle}
                </span>
                {areas}
              </div>
            );
          })}
          <SidebarRow to="/new-table" label="New table" icon={Plus} />
        </SidebarSection>
        {recentRows.length > 0 ? (
          <SidebarSection label="Recent" {...section("recent")}>
            {recentRows.map((item) => (
              <SidebarRow key={item.key} to={item.path} label={item.title} icon={targetIcons[item.kind]} />
            ))}
          </SidebarSection>
        ) : null}
        <SidebarSection
          label="More"
          expanded={opened.includes("more")}
          onToggle={() => setOpened((items) => toggleIn(items, "more"))}
        >
          {workspaceScreens
            .filter((screen) => moreScreens.has(screen.path))
            .map((screen) => (
              <SidebarRow
                key={screen.path}
                to={screen.path}
                label={screen.label}
                icon={screen.icon}
                end={screen.path === "/"}
              />
            ))}
        </SidebarSection>
      </div>
      <div className="workspace-sidebar-footer">
        <SidebarRow to="/trash" label="Trash" icon={Trash2} />
        <SidebarRow to="/application-settings" label="Application Settings" icon={Settings2} />
        <LocalSessionStatus />
      </div>
    </nav>
  );
}
