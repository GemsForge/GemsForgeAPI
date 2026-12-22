import { Link } from "react-router-dom";
import { FileText } from "lucide-react";
import type { WorkspaceBlock, WorkspacePage } from "../../api";
import {
  usePageBlocksQuery,
  useRenameWorkspacePageMutation,
  useSpacesQuery,
  useViewsQuery,
  useWorkspacePagesQuery,
} from "../../data/workspaceQueries";
import { useTablesQuery } from "../../data/tableRegistryQueries";
import { useAppShell } from "./AppShell";
import { lifeAreaHue } from "./lifeAreaGroups";
import { getPropertyIconByName } from "./propertyIcons";
import { WireframePageView } from "./WireframePageView";
import { openingView, pagePath, viewPath } from "./workspaceTargets";

const blockText = (block: WorkspaceBlock) => (typeof block.content.text === "string" ? block.content.text : "");

/** The words of a page's blocks, read only. The block editor is #666. */
function PageBlocks({ page }: { page: WorkspacePage }) {
  const blocks = usePageBlocksQuery(page.pageID);
  if (blocks.isPending) return <p role="status">Loading page…</p>;
  if (blocks.isError)
    return (
      <div role="alert">
        <p>This page's text could not be loaded.</p>
        <button type="button" className="secondary-button" onClick={() => void blocks.refetch()}>
          Try again
        </button>
      </div>
    );
  const written = blocks.data.filter((block) => blockText(block).trim());
  const hidden = blocks.data.filter((block) => !blockText(block).trim() && block.kind !== "Divider").length;
  return (
    <div className="workspace-page-blocks">
      {written.map((block) =>
        block.kind === "Heading" ? (
          <h3 key={block.blockID}>{blockText(block)}</h3>
        ) : (
          <p key={block.blockID}>{blockText(block)}</p>
        ),
      )}
      {written.length === 0 && hidden === 0 ? (
        <p className="workspace-page-note">This page is empty. Writing on pages arrives with the page editor.</p>
      ) : null}
      {hidden > 0 ? (
        <p className="workspace-page-note">
          {hidden === 1 ? "1 block" : `${hidden} blocks`} on this page can't be shown yet.
        </p>
      ) : null}
    </div>
  );
}

/** A workspace page at `/p/:pageId`: its title, text and child pages. */
export function WorkspacePageView({ page }: { page: WorkspacePage }) {
  const pages = useWorkspacePagesQuery().data ?? [];
  const space = useSpacesQuery().data?.find((item) => item.spaceID === page.spaceID);
  const tables = useTablesQuery().data;
  const views = useViewsQuery().data;
  const rename = useRenameWorkspacePageMutation();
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
      {tableView && page.recordID ? (
        <p className="workspace-page-note">
          <Link to={`${viewPath(tableView.viewID)}/record/${encodeURIComponent(page.recordID)}`}>
            Open the {table?.title} record
          </Link>
        </p>
      ) : null}
      <PageBlocks page={page} />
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
