import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BlockEditor } from "@gemsforge/editor";
import "@gemsforge/editor/editor.css";
import { useRegistryTable } from "@gemsforge/engine/data/tableRegistryQueries";
import { useRenameWorkspacePageMutation, useWorkspacePagesQuery } from "@gemsforge/engine/data/workspaceQueries";
import { useFileOriginalDialog } from "@gemsforge/engine/features/workspace/FileOriginal";
import { recordEditorAdapter } from "@gemsforge/engine/features/workspace/gemLifeEditor";
import { usePageMentions } from "@gemsforge/engine/features/workspace/usePageMentions";
import { workspaceBlocks } from "@gemsforge/engine/features/workspace/workspaceBlocks";

/** A record's text as a page of blocks (#702). */
export function WireframeRecordBody({
  tableName,
  recordID,
  title,
}: {
  tableName: string;
  recordID: string;
  title: string;
}) {
  const adapter = recordEditorAdapter(useQueryClient(), tableName, recordID);
  const mentions = usePageMentions();
  const { fileAction, dialog } = useFileOriginalDialog();
  const table = useRegistryTable(tableName);
  const page = useWorkspacePagesQuery().data?.find(
    (item) => item.recordID === recordID && item.recordTableID === table?.tableID,
  );
  const { mutate: rename, isIdle: canRename } = useRenameWorkspacePageMutation();
  useEffect(() => adapter.setTitle(title), [adapter, title]);
  useEffect(() => {
    // The record may have been renamed since its page was made; mentions show the page's name.
    const name = title.trim().slice(0, 500);
    if (page && name && name !== page.title && canRename) rename({ page, title: name });
  }, [canRename, page, rename, title]);
  return (
    <section className="wireframe-record-body" aria-label="Record page body">
      <div className="workspace-page-editor">
        <BlockEditor
          adapter={adapter}
          label="Record page content"
          appBlocks={workspaceBlocks}
          mentions={mentions}
          fileAction={fileAction}
        />
        {dialog}
      </div>
    </section>
  );
}
