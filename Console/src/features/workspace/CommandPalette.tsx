import { useEffect, useId, useRef, useState, type ComponentType, type KeyboardEvent } from "react";
import { Eye, FileText, Network, PanelLeft, Plus, Search, Rows3, Star, Table2 } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { shortcutLabel } from "./WorkspaceToolbar";
import type { FavouriteTarget } from "./useFavouriteTarget";
import { useBuiltInRecords, useWorkspaceNavigation } from "./useWorkspaceNavigation";
import { useForgeKeeperLinks } from "./WireframePageLinks";
import { areaForTable, useLifeAreaCatalog } from "@gemsforge/engine/features/workspace/lifeAreaGroups";
import { workspaceScreens } from "./consoleScreens";
import {
  builtInCollections,
  collectionPath,
  collectionTitle,
  drawsFromRows,
  pagePath,
  viewPath,
} from "@gemsforge/engine/features/workspace/workspaceTargets";

type PaletteItem = {
  id: string;
  label: string;
  /** Shown muted after the label. */
  hint?: string;
  /** What the search matches; the label and hint when left out. */
  text?: string;
  icon: ComponentType<{ size?: number; "aria-hidden"?: "true" }>;
  shortcut?: string;
  run: () => void;
  /** The action moves focus itself (a dialog or another page), so search doesn't take it back. */
  movesFocus?: boolean;
};

const recordLimit = 8;

type CommandPaletteProps = {
  onClose: (restoreFocus: boolean) => void;
  collectionTitle?: string;
  onNewRecord?: () => void;
  onNewPage: () => void;
  onNewView: () => void;
  onToggleSidebar: () => void;
  favourite?: FavouriteTarget;
};

/** ⌘K: finds tables, pages, screens and loaded records, and runs the toolbar's commands (#668). */
export function CommandPalette({
  onClose,
  collectionTitle: openCollection,
  onNewRecord,
  onNewPage,
  onNewView,
  onToggleSidebar,
  favourite,
}: CommandPaletteProps) {
  const navigate = useNavigate();
  const listID = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState(0);
  const { views, tables, pages = [], spaces = [], entries } = useWorkspaceNavigation();
  const { links } = useForgeKeeperLinks();
  const catalog = useLifeAreaCatalog();
  const records = useBuiltInRecords();
  useEffect(() => inputRef.current?.focus(), []);

  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (item: PaletteItem) => {
    const text = (item.text ?? `${item.label} ${item.hint ?? ""}`).toLowerCase();
    return terms.every((term) => text.includes(term));
  };
  const open = (to: string) => () => void navigate(to);

  const places: PaletteItem[] = [
    ...entries.map((entry) => ({
      id: `table-${entry.tableName}`,
      label: collectionTitle(entry.tableName, tables),
      hint: areaForTable(entry.tableName, catalog)?.name,
      text: `${collectionTitle(entry.tableName, tables)} ${entry.label} ${areaForTable(entry.tableName, catalog)?.name ?? ""}`,
      icon: Table2,
      run: open(collectionPath(entry, views)),
      movesFocus: true,
    })),
    ...(views ?? []).filter(drawsFromRows).map((view) => ({
      id: `view-${view.viewID}`,
      label: view.name,
      hint: `${view.viewType} · ${collectionTitle(view.tableName, tables)}`,
      icon: Eye,
      run: open(viewPath(view.viewID)),
      movesFocus: true,
    })),
    ...pages.map((page) => ({
      id: `page-${page.pageID}`,
      label: page.title,
      hint: spaces.find((space) => space.spaceID === page.spaceID)?.name,
      icon: FileText,
      run: open(pagePath(page.pageID)),
      movesFocus: true,
    })),
    ...links.map((link) => ({
      id: link.key,
      label: link.label,
      hint: "ForgeKeeper",
      icon: link.kind === "domain" ? Network : FileText,
      run: open(link.to),
      movesFocus: true,
    })),
    ...workspaceScreens.map((screen) => ({
      id: `screen-${screen.path}`,
      label: screen.label,
      icon: screen.icon,
      run: open(screen.path),
      movesFocus: true,
    })),
  ];
  // Records are only listed for a search: the whole workspace would bury the pages.
  const recordItems: PaletteItem[] =
    terms.length === 0
      ? []
      : builtInCollections.flatMap((entry) =>
          (records[entry.tableName] ?? []).map((record) => ({
            id: `record-${entry.tableName}-${record.id}`,
            label: record.title,
            hint: collectionTitle(entry.tableName, tables),
            text: `${record.title.toLowerCase()} ${record.text}`,
            icon: Rows3,
            run: open(`${collectionPath(entry, views)}/record/${encodeURIComponent(record.id)}`),
            movesFocus: true,
          })),
        );
  const actions: PaletteItem[] = [
    ...(onNewRecord
      ? [
          {
            id: "new-record",
            label: `New record${openCollection ? ` in ${openCollection}` : ""}`,
            icon: Plus,
            run: onNewRecord,
            movesFocus: true,
          },
        ]
      : []),
    { id: "new-page", label: "New page", icon: Plus, run: onNewPage, movesFocus: true },
    { id: "new-view", label: "New view", icon: Plus, run: onNewView, movesFocus: true },
    { id: "new-table", label: "New table", icon: Plus, run: open("/new-table"), movesFocus: true },
    ...(favourite
      ? [
          {
            id: "favourite",
            label: favourite.pinned ? "Remove from Favourites" : "Add to Favourites",
            icon: Star,
            shortcut: shortcutLabel("D"),
            run: favourite.toggle,
          },
        ]
      : []),
    { id: "sidebar", label: "Show or hide the sidebar", icon: PanelLeft, run: onToggleSidebar },
  ];

  const groups = [
    { label: "Pages and tables", items: places.filter(matches) },
    { label: "Records", items: recordItems.filter(matches).slice(0, recordLimit) },
    { label: "Actions", items: actions.filter(matches) },
  ].filter((group) => group.items.length > 0);
  const flat = groups.flatMap((group) => group.items);
  const activeIndex = Math.min(selected, flat.length - 1);
  const activeID = flat[activeIndex]?.id;
  const optionID = (id: string) => `${listID}-${id}`;

  useEffect(() => {
    if (activeID) document.getElementById(`${listID}-${activeID}`)?.scrollIntoView?.({ block: "nearest" });
  }, [activeID, listID]);

  const run = (item: PaletteItem) => {
    onClose(!item.movesFocus);
    item.run();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const moves: Record<string, number> = {
      ArrowDown: activeIndex + 1 >= flat.length ? 0 : activeIndex + 1,
      ArrowUp: activeIndex <= 0 ? flat.length - 1 : activeIndex - 1,
    };
    if (event.key in moves) {
      event.preventDefault();
      setSelected(moves[event.key]);
    } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (flat[activeIndex]) run(flat[activeIndex]);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    } else if (event.key === "Tab") {
      // The search box is the dialog's only stop; the results are reached with the arrow keys.
      event.preventDefault();
    }
  };

  return (
    <div className="command-palette-layer">
      <button
        type="button"
        className="command-palette-backdrop"
        aria-label="Close search"
        tabIndex={-1}
        onClick={() => onClose(true)}
      />
      <div className="command-palette" role="dialog" aria-modal="true" aria-label="Search or run a command">
        <div className="command-palette-input">
          <Search size={16} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label="Search pages, tables, records and commands"
            aria-expanded="true"
            aria-controls={listID}
            aria-autocomplete="list"
            aria-activedescendant={activeID ? optionID(activeID) : undefined}
            placeholder="Search or run a command"
            autoComplete="off"
            spellCheck={false}
            value={search}
            onChange={(event) => {
              setSearch(event.currentTarget.value);
              setSelected(0);
            }}
            onKeyDown={onKeyDown}
          />
          <kbd aria-hidden="true">Esc</kbd>
        </div>
        <div id={listID} className="command-palette-list" role="listbox" aria-label="Results">
          {groups.map((group) => (
            <div key={group.label} role="group" aria-label={group.label}>
              <div className="command-palette-group" aria-hidden="true">
                {group.label}
              </div>
              {group.items.map((item) => (
                // The combobox input keeps focus and handles the keys, so options take only the pointer.
                // eslint-disable-next-line jsx-a11y/interactive-supports-focus
                <div
                  key={item.id}
                  id={optionID(item.id)}
                  role="option"
                  aria-selected={item.id === activeID}
                  className="command-palette-option"
                  onMouseMove={() => setSelected(flat.indexOf(item))}
                  onClick={() => run(item)}
                >
                  <item.icon size={15} aria-hidden="true" />
                  <span className="command-palette-option-label">{item.label}</span>
                  {item.hint ? <small>{item.hint}</small> : null}
                  {item.shortcut ? <kbd aria-hidden="true">{item.shortcut}</kbd> : null}
                </div>
              ))}
            </div>
          ))}
        </div>
        <p className="command-palette-status" role="status">
          {flat.length === 0 ? `Nothing matches “${search.trim()}”` : ""}
        </p>
      </div>
    </div>
  );
}
