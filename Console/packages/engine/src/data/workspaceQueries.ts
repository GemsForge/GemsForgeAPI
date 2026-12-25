import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api, type SidebarPin, type SidebarPinTarget, type WorkspacePage, type WorkspaceViewSummary } from "../api";

/** Spaces, pages, saved views and Favourites: what the compact shell's sidebar, ⌘K and routes read (#668). */
export const workspaceQueryKeys = {
  views: ["workspace-views"] as const,
  spaces: ["workspace-spaces"] as const,
  pages: ["workspace-pages"] as const,
  pins: ["sidebar-pins"] as const,
  /** Every page's backlinks: an edit to one page can change any other's. */
  backlinks: ["page-backlinks"] as const,
  notebooks: ["notebooks"] as const,
};

export function useViewsQuery() {
  return useQuery({ queryKey: workspaceQueryKeys.views, queryFn: ({ signal }) => api.listViews(signal) });
}

export function useSpacesQuery() {
  return useQuery({ queryKey: workspaceQueryKeys.spaces, queryFn: ({ signal }) => api.listSpaces(signal) });
}

export function useWorkspacePagesQuery() {
  return useQuery({
    queryKey: workspaceQueryKeys.pages,
    queryFn: ({ signal }) => api.listWorkspacePages(signal),
  });
}

/** The pages that mention or link to this one (#702). Asked again on each visit, since any page can add one. */
export function usePageBacklinksQuery(pageID: string) {
  return useQuery({
    queryKey: [...workspaceQueryKeys.backlinks, pageID],
    queryFn: ({ signal }) => api.listPageBacklinks(pageID, signal),
    refetchOnMount: "always",
  });
}

export function useNotebooksQuery() {
  return useQuery({ queryKey: workspaceQueryKeys.notebooks, queryFn: ({ signal }) => api.listNotebooks(signal) });
}

export function useSidebarPinsQuery() {
  return useQuery({ queryKey: workspaceQueryKeys.pins, queryFn: ({ signal }) => api.listSidebarPins(signal) });
}

/**
 * Puts a just-saved view into the loaded list of views, so its address works without another request.
 * A table's autosave doesn't say whether the view reads shared fields, so what was known stays.
 */
export function cacheSavedView(client: QueryClient, view: WorkspaceViewSummary | null | undefined) {
  if (!view?.viewID) return;
  client.setQueryData<WorkspaceViewSummary[]>(workspaceQueryKeys.views, (current) =>
    current
      ? current.some((item) => item.viewID === view.viewID)
        ? current.map((item) => (item.viewID === view.viewID ? { ...item, ...view } : item))
        : [...current, view]
      : current,
  );
}

/**
 * Gives a table that has no saved view its first one, so it can open at `/v/:viewId`. It uses the
 * same route as the collection's autosave, which accepts Console table names such as `ExpenseTransaction`.
 */
export function useCreateFirstViewMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (tableName: string) => api.saveTableViewWorkspaceState(tableName, "Gallery", "{}"),
    onSuccess: (view) => cacheSavedView(client, view),
  });
}

export function useCreateWorkspacePageMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (payload: { title: string; spaceID?: string }) => api.createWorkspacePage(payload),
    onSuccess: (page) =>
      client.setQueryData<WorkspacePage[]>(workspaceQueryKeys.pages, (current) => [...(current ?? []), page]),
    onSettled: () => client.invalidateQueries({ queryKey: workspaceQueryKeys.pages, exact: true }),
  });
}

export function useRenameWorkspacePageMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ page, title }: { page: WorkspacePage; title: string }) =>
      api.renameWorkspacePage(page.pageID, title, page.version),
    onSettled: () => client.invalidateQueries({ queryKey: workspaceQueryKeys.pages, exact: true }),
  });
}

export function useWorkspacePageLayoutMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ page, layout }: { page: WorkspacePage; layout: WorkspacePage["layout"] }) =>
      api.setWorkspacePageLayout(page.pageID, layout, page.version),
    onSuccess: (saved) =>
      client.setQueryData<WorkspacePage[]>(workspaceQueryKeys.pages, (pages) =>
        pages?.map((page) => (page.pageID === saved.pageID ? saved : page)),
      ),
    onSettled: () => client.invalidateQueries({ queryKey: workspaceQueryKeys.pages, exact: true }),
  });
}

/** Adds or removes a Favourite. The API answers with the existing pin when the target is already pinned. */
export function useToggleSidebarPinMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ target, pin }: { target: SidebarPinTarget; pin?: SidebarPin }) => {
      if (pin) await api.deleteSidebarPin(pin.pinID);
      else await api.createSidebarPin(target);
    },
    onSettled: () => client.invalidateQueries({ queryKey: workspaceQueryKeys.pins }),
  });
}
