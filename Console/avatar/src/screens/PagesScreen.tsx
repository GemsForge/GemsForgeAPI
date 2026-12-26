import { FileText, LayoutDashboard } from "lucide-react";
import { Link } from "react-router-dom";
import { QueryFeedback } from "@gemsforge/engine/components/QueryFeedback";
import { useWorkspacePagesQuery } from "@gemsforge/engine/data/workspaceQueries";
import { pagePath } from "@gemsforge/engine/features/workspace/workspaceTargets";
import { ScreenHeading } from "../shell/ScreenHeading";

/** The workspace's pages, without the ones that belong to a record. */
export function PagesScreen() {
  const query = useWorkspacePagesQuery();
  const pages = query.data?.filter((page) => !page.recordID);
  return (
    <>
      <ScreenHeading title="Pages" description="The same pages as in the Console. An edit here shows there too." />
      <QueryFeedback query={query} />
      {pages?.length === 0 ? <p>No pages yet. Add one in the Console.</p> : null}
      <ul className="avatar-app-pages">
        {pages?.map(({ pageID, title, layout }) => {
          const Icon = layout === "Dashboard" ? LayoutDashboard : FileText;
          return (
            <li key={pageID}>
              <Link to={pagePath(pageID)}>
                <Icon size={16} aria-hidden="true" />
                {title}
              </Link>
            </li>
          );
        })}
      </ul>
    </>
  );
}
