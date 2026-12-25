import type { CSSProperties, RefObject } from "react";
import { Menu as DropdownMenu } from "tamagui";
import { ChevronDown, Ellipsis, PanelLeft, Plus, Search, Share2 } from "lucide-react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import type { FavouriteTarget } from "./useFavouriteTarget";
import { targetFromPath } from "@gemsforge/engine/features/workspace/workspaceTargets";

const isApple = /mac|iphone|ipad/i.test(globalThis.navigator?.platform ?? "");
/** The command key as this computer labels it, for shortcut hints. */
export const shortcutLabel = (key: string) => (isApple ? `⌘${key}` : `Ctrl ${key}`);

const shareReason = "Sharing needs the hosted Console (#581)";

type WorkspaceToolbarProps = {
  toggleRef: RefObject<HTMLButtonElement | null>;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  title: string;
  areaLabel?: string;
  areaHue?: string;
  recordTitle?: string;
  /** The open table's name, for "New record in …". */
  collectionTitle?: string;
  onSearch: () => void;
  onNewRecord?: () => void;
  onNewPage: () => void;
  onNewView: () => void;
  favourite?: FavouriteTarget;
};

/** The shell's one 44 px row: sidebar toggle, breadcrumb, search, New and page actions (#668). */
export function WorkspaceToolbar({
  toggleRef,
  sidebarOpen,
  onToggleSidebar,
  title,
  areaLabel,
  areaHue,
  recordTitle,
  collectionTitle,
  onSearch,
  onNewRecord,
  onNewPage,
  onNewView,
  favourite,
}: WorkspaceToolbarProps) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const target = targetFromPath(pathname);

  return (
    <header className="workspace-toolbar">
      <button
        ref={toggleRef}
        type="button"
        className="workspace-toolbar-button"
        aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
        title={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
        aria-expanded={sidebarOpen}
        aria-controls="workspace-sidebar"
        onClick={onToggleSidebar}
      >
        <PanelLeft size={16} aria-hidden="true" />
      </button>
      <nav className="workspace-breadcrumb" aria-label="Breadcrumb">
        <ol>
          {areaLabel ? (
            <li className="workspace-breadcrumb-area">
              <span
                className="workspace-dot"
                style={areaHue ? ({ "--gem-domain-hue": areaHue } as CSSProperties) : undefined}
                aria-hidden="true"
              />
              {areaLabel}
            </li>
          ) : null}
          <li className={recordTitle ? "workspace-breadcrumb-parent" : undefined}>
            {recordTitle ? (
              <Link to={pathname.replace(/\/record\/[^/]+$/, "")}>{title}</Link>
            ) : (
              <span aria-current="page">{title}</span>
            )}
          </li>
          {recordTitle ? (
            <li>
              <span aria-current="page">{recordTitle}</span>
            </li>
          ) : null}
        </ol>
      </nav>
      <button
        type="button"
        className="workspace-toolbar-search"
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K"
        onClick={onSearch}
      >
        <Search size={14} aria-hidden="true" />
        <span className="workspace-toolbar-search-label">Search or run</span>
        <kbd aria-hidden="true">{shortcutLabel("K")}</kbd>
      </button>
      <DropdownMenu placement="bottom-end" modal={false}>
        <DropdownMenu.Trigger asChild>
          <button type="button" className="workspace-toolbar-button is-labelled" aria-label="New">
            <Plus size={16} aria-hidden="true" />
            <span className="workspace-toolbar-label">New</span>
            <ChevronDown className="workspace-toolbar-label" size={12} aria-hidden="true" />
          </button>
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal zIndex={130}>
          <DropdownMenu.Content className="record-utilities-menu workspace-menu" aria-label="New" loop>
            {onNewRecord ? (
              <DropdownMenu.Item key="record" onSelect={onNewRecord} textValue="New record">
                <DropdownMenu.ItemTitle>New record in {collectionTitle ?? title}</DropdownMenu.ItemTitle>
              </DropdownMenu.Item>
            ) : null}
            <DropdownMenu.Item key="page" onSelect={onNewPage} textValue="New page">
              <DropdownMenu.ItemTitle>New page</DropdownMenu.ItemTitle>
            </DropdownMenu.Item>
            <DropdownMenu.Item key="view" onSelect={onNewView} textValue="New view">
              <DropdownMenu.ItemTitle>New view</DropdownMenu.ItemTitle>
            </DropdownMenu.Item>
            <DropdownMenu.Item key="table" onSelect={() => void navigate("/new-table")} textValue="New table">
              <DropdownMenu.ItemTitle>New table</DropdownMenu.ItemTitle>
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu>
      {target?.targetKind === "Page" ? (
        // Stays focusable, so the reason it is off can be read out.
        <button
          type="button"
          className="workspace-toolbar-button is-labelled workspace-toolbar-share"
          aria-disabled="true"
          aria-label={`Share. ${shareReason}`}
          title={shareReason}
        >
          <Share2 size={14} aria-hidden="true" />
          <span className="workspace-toolbar-label">Share</span>
        </button>
      ) : null}
      {target ? (
        <DropdownMenu placement="bottom-end" modal={false}>
          <DropdownMenu.Trigger asChild>
            <button type="button" className="workspace-toolbar-button" aria-label="Page actions" title="Page actions">
              <Ellipsis size={16} aria-hidden="true" />
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal zIndex={130}>
            <DropdownMenu.Content className="record-utilities-menu workspace-menu" aria-label="Page actions" loop>
              <DropdownMenu.Item
                key="favourite"
                disabled={!favourite}
                onSelect={() => favourite?.toggle()}
                textValue="Favourites"
              >
                <DropdownMenu.ItemTitle>
                  {favourite?.pinned ? "Remove from Favourites" : "Add to Favourites"}
                </DropdownMenu.ItemTitle>
                <kbd aria-hidden="true">{shortcutLabel("D")}</kbd>
              </DropdownMenu.Item>
              <DropdownMenu.Item key="share" disabled textValue="Share">
                <DropdownMenu.ItemTitle>Share</DropdownMenu.ItemTitle>
                <small>{shareReason}</small>
              </DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu>
      ) : null}
    </header>
  );
}
