import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { TrashEntryInput } from "../types";
import { lifeQueryKeys } from "./lifeQueries";
import { presentationQueryKeys } from "./presentationQueries";
import { placeQueryKeys } from "./placeQueries";
import { relationQueryKeys } from "./relationQueries";
import { workflowQueryKeys } from "./workflowQueries";
import { workspaceQueryKeys } from "./workspaceQueries";

export const trashQueryKeys = {
  entries: ["trash"] as const,
};

export function useTrashEntriesQuery() {
  return useQuery({
    queryKey: trashQueryKeys.entries,
    queryFn: ({ signal }) => api.listTrash(signal),
  });
}

/** Refreshes Trash, and the server-run record lists, relation links and pages, which leave out archived records. */
async function refreshAfterTrashChange(client: QueryClient, tableName: string | undefined) {
  await Promise.all([
    client.invalidateQueries({ queryKey: trashQueryKeys.entries }),
    client.invalidateQueries({ queryKey: relationQueryKeys.all }),
    // A place leaves out things in Trash (#709).
    client.invalidateQueries({ queryKey: placeQueryKeys.all }),
    client.invalidateQueries({ queryKey: workspaceQueryKeys.pages }),
    client.invalidateQueries({ queryKey: workspaceQueryKeys.backlinks }),
    ...(tableName ? [client.invalidateQueries({ queryKey: workflowQueryKeys.schemaPageQueries(tableName) })] : []),
  ]);
}

function cachedTrashEntry(client: QueryClient, entryID: string) {
  return client
    .getQueryData<Awaited<ReturnType<typeof api.listTrash>>>(trashQueryKeys.entries)
    ?.find((entry) => entry.entryID === entryID);
}

export function useArchiveRecordMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: TrashEntryInput) => api.archiveRecord(input),
    onSuccess: (_entry, input) => refreshAfterTrashChange(client, input.tableName),
  });
}

export function useRestoreTrashEntryMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (entryID: string) => api.restoreTrashEntry(entryID),
    onSuccess: (_result, entryID) => refreshAfterTrashChange(client, cachedTrashEntry(client, entryID)?.tableName),
  });
}

const recordListQueryByTable: Record<string, readonly unknown[]> = {
  Addresses: lifeQueryKeys.addresses,
  Education: lifeQueryKeys.education,
  Employment: lifeQueryKeys.employment,
  ExpenseTransaction: lifeQueryKeys.transactions,
  Transactions: lifeQueryKeys.transactions,
  GemHues: lifeQueryKeys.gemHues,
  Services: lifeQueryKeys.serviceAccounts,
};

export function usePermanentlyDeleteTrashEntryMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (entryID: string) => api.permanentlyDeleteTrashEntry(entryID),
    onSuccess: async (_result, entryID) => {
      const removed = cachedTrashEntry(client, entryID);
      await refreshAfterTrashChange(client, removed?.tableName);
      if (removed) {
        const listQueryKey = recordListQueryByTable[removed.tableName];
        if (listQueryKey) await client.invalidateQueries({ queryKey: listQueryKey });
        await client.invalidateQueries({ queryKey: workflowQueryKeys.schemaPageRecords(removed.tableName) });
        await client.invalidateQueries({
          queryKey: presentationQueryKeys.recordPresentations(removed.tableName),
        });
      }
    },
  });
}
