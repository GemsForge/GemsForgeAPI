import { useId } from "react";
import { FileText } from "lucide-react";
import { Link } from "react-router-dom";
import { useTablesQuery } from "../../data/tableRegistryQueries";
import { usePageBacklinksQuery, useSpacesQuery, useWorkspacePagesQuery } from "../../data/workspaceQueries";
import { pagePlace } from "./usePageMentions";
import { pagePath } from "./workspaceTargets";

/** The pages that mention or link to this one. Nothing shows while there are none. */
export function PageBacklinks({ pageID }: { pageID: string }) {
  const headingID = useId();
  const backlinks = usePageBacklinksQuery(pageID);
  const lists = {
    pages: useWorkspacePagesQuery().data,
    spaces: useSpacesQuery().data,
    tables: useTablesQuery().data,
  };
  // A page that mentions itself has no use for a link to where the reader already is.
  const sources = backlinks.data?.filter((page) => page.pageID !== pageID) ?? [];
  if (backlinks.isError && !backlinks.data)
    return (
      <p className="workspace-page-note" role="alert">
        Couldn't load the pages that link here: {backlinks.error.message}
      </p>
    );
  if (sources.length === 0) return null;
  return (
    <nav className="workspace-page-children" aria-labelledby={headingID}>
      <h2 id={headingID}>Linked from</h2>
      {sources.map((page) => (
        <Link key={page.pageID} to={pagePath(page.pageID)}>
          <FileText size={15} aria-hidden="true" />
          {page.title}
          <small>{pagePlace(page, lists)}</small>
        </Link>
      ))}
    </nav>
  );
}

/** The pages that link to a record's own page, once it has one. */
export function RecordBacklinks({ tableID, recordID }: { tableID: string; recordID: string }) {
  const page = useWorkspacePagesQuery().data?.find(
    (item) => item.recordTableID === tableID && item.recordID === recordID,
  );
  return page ? <PageBacklinks pageID={page.pageID} /> : null;
}
