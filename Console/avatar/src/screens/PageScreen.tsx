import { useParams } from "react-router-dom";
import { QueryFeedback } from "@gemsforge/engine/components/QueryFeedback";
import { useWorkspacePagesQuery } from "@gemsforge/engine/data/workspaceQueries";
import { OpenInApp } from "@gemsforge/engine/features/apps/OtherApp";
import { PageBlocks } from "@gemsforge/engine/features/workspace/PageBlocks";
import { ScreenHeading } from "../shell/ScreenHeading";
import { avatarAppBlocks } from "./avatarAppBlocks";

/** Any workspace page, drawn by the same blocks as in the Console. A record's page opens on its record there. */
export function PageScreen() {
  const { pageId } = useParams();
  const pages = useWorkspacePagesQuery();
  const page = pages.data?.find((item) => item.pageID === pageId);
  if (page?.recordID) return <OpenInApp app="console" />;
  if (page)
    return (
      <>
        <ScreenHeading title={page.title} />
        <PageBlocks key={page.pageID} page={page} appBlocks={avatarAppBlocks} />
      </>
    );
  if (pages.isFetching) return <p role="status">Loading page…</p>;
  return (
    <>
      <ScreenHeading title="Page not found" description="It may have been deleted." />
      <QueryFeedback query={pages} />
    </>
  );
}
