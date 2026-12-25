import { useMutation, useQueryClient } from "@tanstack/react-query";
import { inReadingOrder, type EditorBlock } from "@gemsforge/editor";
import { api, type WorkspacePage } from "@gemsforge/engine/api";
import { workspaceQueryKeys } from "@gemsforge/engine/data/workspaceQueries";
import { avatarBlockKind } from "@gemsforge/engine/features/workspace/avatarBlocks";
import { screenCover, type AvatarScreenDefinition } from "./avatarScreens";

/** The page the owner arranged for a screen. The oldest wins if two windows made one at the same moment. */
export const pageOfScreen = (pages: readonly WorkspacePage[] | undefined, screen: AvatarScreenDefinition) =>
  pages?.find((page) => page.cover === screenCover(screen));

/** A screen's own blocks, as the editor and the API hold them. */
export const defaultBlocks = (screen: AvatarScreenDefinition): EditorBlock[] =>
  screen.blocks.map(({ name, width }) => ({
    id: `${screen.id}-${name}`,
    parentID: null,
    kind: avatarBlockKind,
    content: {},
    props: { avatar: name, grid: { width } },
  }));

/**
 * Turns a screen into a workspace page the owner can arrange here or in the Console. The cover is set
 * last, so a page that was only half made is never shown as the screen.
 */
async function createScreenPage(screen: AvatarScreenDefinition) {
  const page = await api.createWorkspacePage({ title: screen.title, layout: "Dashboard" });
  try {
    let afterID: string | undefined;
    for (const { kind, content, props } of inReadingOrder(defaultBlocks(screen))) {
      const block = await api.createPageBlock(page.pageID, { kind, content, props, afterID });
      afterID = block.blockID;
    }
    const { version } = (await api.listWorkspacePages()).find((item) => item.pageID === page.pageID) ?? page;
    return await api.setWorkspacePageCover(page.pageID, screenCover(screen), version);
  } catch (error) {
    // Only this page, made a moment ago; the first failure is the one worth showing.
    await api.deleteWorkspacePage(page.pageID, page.version).catch(() => undefined);
    throw error;
  }
}

export function useArrangeScreenMutation(screen: AvatarScreenDefinition) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => createScreenPage(screen),
    onSuccess: (page) =>
      client.setQueryData<WorkspacePage[]>(workspaceQueryKeys.pages, (pages) => [
        ...(pages ?? []).filter((item) => item.pageID !== page.pageID),
        page,
      ]),
    onSettled: () => client.invalidateQueries({ queryKey: workspaceQueryKeys.pages }),
  });
}

/** Shows the screen's own blocks again. The arranged page stays under Pages, only no longer as this screen. */
export function useResetScreenMutation(screen: AvatarScreenDefinition) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const pages = (await api.listWorkspacePages()).filter((page) => page.cover === screenCover(screen));
      for (const page of pages) await api.setWorkspacePageCover(page.pageID, null, page.version);
    },
    onSettled: () => client.invalidateQueries({ queryKey: workspaceQueryKeys.pages }),
  });
}
