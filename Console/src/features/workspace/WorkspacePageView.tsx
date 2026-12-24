import { Link } from "react-router-dom";
import { FileText } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { BlockEditor } from "@gemsforge/editor";
import "@gemsforge/editor/editor.css";
import type { WorkspacePage } from "../../api";
import {
  useRenameWorkspacePageMutation,
  useSpacesQuery,
  useViewsQuery,
  useWorkspacePageLayoutMutation,
  useWorkspacePagesQuery,
} from "../../data/workspaceQueries";
import { useTablesQuery } from "../../data/tableRegistryQueries";
import { cardBlocks } from "../dashboard-cards/cardBlocks";
import { useAppShell } from "./AppShell";
import { pageEditorAdapter } from "./gemLifeEditor";
import { lifeAreaHue } from "./lifeAreaGroups";
import { getPropertyIconByName } from "./propertyIcons";
import { WireframePageView } from "./WireframePageView";
import { openingView, pagePath, viewPath } from "./workspaceTargets";

const layouts = [
  { value: "Document", label: "Document" },
  { value: "Dashboard", label: "Dashboard" },
] as const;

/** A workspace page at `/p/:pageId`: its title, blocks and child pages. */
export function WorkspacePageView({ page }: { page: WorkspacePage }) {
  const pages = useWorkspacePagesQuery().data ?? [];
  const space = useSpacesQuery().data?.find((item) => item.spaceID === page.spaceID);
  const tables = useTablesQuery().data;
  const views = useViewsQuery().data;
  const editor = pageEditorAdapter(useQueryClient(), page.pageID);
  const rename = useRenameWorkspacePageMutation();
  const layout = useWorkspacePageLayoutMutation();
  const children = pages.filter((item) => item.parentPageID === page.pageID);
  const table = tables?.find((item) => item.tableID === page.recordTableID);
  const tableView = table ? openingView(views, table.physicalName) : undefined;
  const Icon = page.icon ? getPropertyIconByName(page.icon).icon : FileText;
  useAppShell({
    title: page.title,
    areaLabel: space?.name,
    areaHue: lifeAreaHue(space?.hueToken),
    recordCount: 0,
  });

  return (
    <WireframePageView
      title={page.title}
      description=""
      recordCount={0}
      showCount={false}
      tableIcon={<Icon size={16} aria-hidden="true" />}
      onTitleChange={(title) => {
        if (title !== page.title) rename.mutate({ page, title });
      }}
    >
      {rename.isError ? (
        <p className="wireframe-system-error" role="alert">
          Couldn't rename the page: {rename.error.message}
        </p>
      ) : null}
      {layout.isError ? (
        <p className="wireframe-system-error" role="alert">
          Couldn't change the layout: {layout.error.message}
        </p>
      ) : null}
      {tableView && page.recordID ? (
        <p className="workspace-page-note">
          <Link to={`${viewPath(tableView.viewID)}/record/${encodeURIComponent(page.recordID)}`}>
            Open the {table?.title} record
          </Link>
        </p>
      ) : null}
      <div className="workspace-page-layout" role="group" aria-label="Page layout">
        {layouts.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={page.layout === value}
            disabled={layout.isPending}
            onClick={() => {
              if (page.layout !== value) layout.mutate({ page, layout: value });
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className={`workspace-page-editor${page.layout === "Dashboard" ? " is-dashboard" : ""}`}>
        <BlockEditor
          adapter={editor}
          label="Page content"
          appBlocks={cardBlocks}
          layout={page.layout === "Dashboard" ? "grid" : "document"}
        />
      </div>
      {children.length > 0 ? (
        <nav className="workspace-page-children" aria-label="Pages inside this page">
          {children.map((child) => (
            <Link key={child.pageID} to={pagePath(child.pageID)}>
              <FileText size={15} aria-hidden="true" />
              {child.title}
            </Link>
          ))}
        </nav>
      ) : null}
    </WireframePageView>
  );
}
