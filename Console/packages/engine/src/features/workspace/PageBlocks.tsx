import { Link } from "react-router-dom";
import { FileText } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { BlockEditor } from "@gemsforge/editor";
import "@gemsforge/editor/editor.css";
import type { WorkspacePage } from "../../api";
import { useWorkspacePagesQuery } from "../../data/workspaceQueries";
import { pageEditorAdapter } from "./gemLifeEditor";
import { PageBacklinks } from "./PageBacklinks";
import { usePageMentions } from "./usePageMentions";
import { workspaceBlocks } from "./workspaceBlocks";
import { pagePath } from "./workspaceTargets";

/**
 * A workspace page under its title: its blocks, the pages inside it and the pages that link to it.
 * Every app draws a page with this, so a block looks and saves the same in each (#675).
 */
export function PageBlocks({ page }: { page: WorkspacePage }) {
  const pages = useWorkspacePagesQuery().data ?? [];
  const mentions = usePageMentions();
  const editor = pageEditorAdapter(useQueryClient(), page.pageID);
  const children = pages.filter((item) => item.parentPageID === page.pageID);
  const isDashboard = page.layout === "Dashboard";
  return (
    <>
      <div className={`workspace-page-editor${isDashboard ? " is-dashboard" : ""}`}>
        <BlockEditor
          adapter={editor}
          label="Page content"
          appBlocks={workspaceBlocks}
          mentions={mentions}
          layout={isDashboard ? "grid" : "document"}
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
      <PageBacklinks pageID={page.pageID} />
    </>
  );
}
