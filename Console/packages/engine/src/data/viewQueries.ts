import {
  queryOptions,
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  api,
  type ViewRow,
  type ViewRowsQuery,
  type ViewSummaryQuery,
  type WorkspaceViewSummary,
  type WorkspaceViewWrite,
} from "../api";
import { cacheSavedView, workspaceQueryKeys } from "./workspaceQueries";

/** One saved view: its settings, its fields and its records (#667). */
export const viewQueryKeys = {
  detail: (viewID: string) => ["view", viewID, "detail"] as const,
  /** Every page of the view's records. */
  rows: (viewID: string) => ["view", viewID, "rows"] as const,
  tableFields: (tableID: string) => ["table-fields", tableID] as const,
};

/** The most records one request returns. */
export const VIEW_ROWS_LIMIT = 200;

export function useViewDetailQuery(viewID: string, enabled: boolean) {
  return useQuery({
    queryKey: viewQueryKeys.detail(viewID),
    queryFn: ({ signal }) => api.getView(viewID, signal),
    enabled,
    // Settings start from what is saved now, not from an earlier copy.
    staleTime: 0,
    gcTime: 0,
  });
}

export function tableFieldsOptions(tableID: string) {
  return {
    queryKey: viewQueryKeys.tableFields(tableID),
    queryFn: ({ signal }: { signal: AbortSignal }) => api.listTableFields(tableID, signal),
    // A column added or renamed elsewhere shows the next time settings open.
    staleTime: 0,
  };
}

/**
 * A view's records, a page at a time. Records change on other screens, so coming back always asks again;
 * the last answer stays on screen while a search or another month loads.
 */
export function useViewRowsQuery(viewID: string, query: ViewRowsQuery & { limit: number }) {
  return useInfiniteQuery({
    queryKey: [...viewQueryKeys.rows(viewID), query],
    queryFn: ({ pageParam, signal }) => api.listViewRows(viewID, { ...query, offset: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: (last) => {
      const next = last.offset + last.rows.length;
      return query.perGroup === undefined && last.rows.length > 0 && next < last.total ? next : undefined;
    },
    placeholderData: (previous) => previous,
    refetchOnMount: "always",
  });
}

/** The most records a dashboard card reads. */
export const CARD_ROWS_LIMIT = 1000;

/** Every record of a view, up to `CARD_ROWS_LIMIT`. Cards that show the same view share one answer. */
export const cardRowsOptions = (viewID: string) =>
  queryOptions({
    queryKey: [...viewQueryKeys.rows(viewID), "card"],
    queryFn: async ({ signal }) => {
      const page = (offset: number) => api.listViewRows(viewID, { limit: VIEW_ROWS_LIMIT, offset }, signal);
      const first = await page(0);
      const offsets: number[] = [];
      for (let offset = VIEW_ROWS_LIMIT; offset < Math.min(first.total, CARD_ROWS_LIMIT); offset += VIEW_ROWS_LIMIT)
        offsets.push(offset);
      const rows = new Map<string, ViewRow>();
      // A record that moves between pages while they load is still counted once.
      for (const answer of [first, ...(await Promise.all(offsets.map(page)))])
        for (const row of answer.rows) rows.set(`${row.sourceID ?? row.tableName}:${row.recordID}`, row);
      return { ...first, rows: [...rows.values()] };
    },
  });

export function useCardRowsQuery(viewID: string | null) {
  return useQuery({ ...cardRowsOptions(viewID ?? ""), enabled: viewID !== null, refetchOnMount: "always" });
}

/** The first record of a view, and how many there are. With a day, only that day's records count. */
export function useFirstViewRowQuery(viewID: string | null, day?: string) {
  return useQuery({ ...firstViewRowOptions(viewID ?? "", day), enabled: viewID !== null });
}

export const firstViewRowOptions = (viewID: string, day?: string) =>
  queryOptions({
    queryKey: [...viewQueryKeys.rows(viewID), "first", day ?? null],
    queryFn: ({ signal }) => api.listViewRows(viewID, { limit: 1, ...(day ? { from: day, to: day } : {}) }, signal),
    refetchOnMount: "always",
  });

/** The fields a view offers, without its records. */
export function useViewFieldsQuery(viewID: string | null) {
  return useQuery({
    queryKey: [...viewQueryKeys.rows(viewID ?? ""), "fields"],
    queryFn: async ({ signal }) => (await api.listViewRows(viewID!, { limit: 1 }, signal)).fields,
    enabled: viewID !== null,
    refetchOnMount: "always",
  });
}

export interface ViewQuestion {
  viewID: string;
  query: ViewSummaryQuery;
}

/** One number, worked out by the API over every record. */
export const viewSummaryOptions = (question: ViewQuestion | null) =>
  queryOptions({
    queryKey: [...viewQueryKeys.rows(question?.viewID ?? ""), "summary", question?.query],
    queryFn: ({ signal }) => api.getViewSummary(question!.viewID, question!.query, signal),
  });

/** One number for each question. A null question isn't asked. */
export function useViewSummaries(questions: ReadonlyArray<ViewQuestion | null>) {
  return useQueries({
    queries: questions.map((question) => ({
      ...viewSummaryOptions(question),
      enabled: question !== null,
      refetchOnMount: "always" as const,
    })),
  });
}

/** The later pages of a board's columns: one request for each column and page asked for. */
export function useViewGroupPages(
  viewID: string,
  pages: ReadonlyArray<{ group: string; offset: number }>,
  query: Pick<ViewRowsQuery, "search"> & { limit: number },
) {
  return useQueries({
    queries: pages.map((page) => ({
      queryKey: [...viewQueryKeys.rows(viewID), { ...query, ...page }],
      queryFn: ({ signal }: { signal: AbortSignal }) => api.listViewRows(viewID, { ...query, ...page }, signal),
      refetchOnMount: "always" as const,
    })),
  });
}

/** Creates the view, or replaces its settings when it has an ID. */
export function useSaveViewMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      viewID,
      tableName,
      configuration,
    }: {
      viewID?: string;
      tableName: string;
      configuration: WorkspaceViewWrite;
    }) => (viewID ? api.updateView(viewID, configuration) : api.createView(tableName, configuration)),
    onSuccess: async (saved) => {
      cacheSavedView(client, saved.view);
      await client.invalidateQueries({ queryKey: viewQueryKeys.rows(saved.view.viewID) });
    },
  });
}

/** `onDeleted` runs before the view leaves the list, since its own screen closes with it. */
export function useDeleteViewMutation(onDeleted?: () => void) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (viewID: string) => api.deleteView(viewID),
    onSuccess: async (_result, viewID) => {
      onDeleted?.();
      client.setQueryData<WorkspaceViewSummary[]>(workspaceQueryKeys.views, (views) =>
        views?.filter((view) => view.viewID !== viewID),
      );
      // The API takes a deleted view out of Favourites.
      await client.invalidateQueries({ queryKey: workspaceQueryKeys.pins });
    },
  });
}
