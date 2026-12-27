import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import { placeQueryKeys } from "./placeQueries";
import { schemaMapQueryKey } from "./schemaMapQueries";
import type { RecordLinkAdd, RelationCreate, RelationPatch, RelationSide } from "../types";

/** Flexible relations and their links (#700). Lists and links share the `all` prefix, so one change refreshes both sides. */
export const relationQueryKeys = {
  all: ["relations"] as const,
  table: (tableID: string) => ["relations", "table", tableID] as const,
  record: (tableID: string, recordID: string) => ["relations", "record", tableID, recordID] as const,
  /** Outside `all`, so removing a relation doesn't ask for its count again once it is gone. */
  removal: (relationID: string) => ["relation-removal", relationID] as const,
  options: (relationID: string, side: RelationSide, recordID: string, search: string) =>
    ["relations", "options", relationID, side, recordID, search] as const,
};

/** The most records the picker asks for at once; a search narrows them. */
export const RELATION_OPTION_LIMIT = 50;

/** The relations a table shows, including those another table shows there. Waits while no table is chosen. */
export function useTableRelationsQuery(tableID: string) {
  return useQuery({
    enabled: Boolean(tableID),
    queryKey: relationQueryKeys.table(tableID),
    queryFn: ({ signal }) => api.listRelations(tableID, signal),
  });
}

/** A record's relations with the records linked in each. */
export function useRecordRelationsQuery(tableID: string, recordID: string) {
  return useQuery({
    queryKey: relationQueryKeys.record(tableID, recordID),
    queryFn: ({ signal }) => api.getRecordRelations(tableID, recordID, signal),
  });
}

/** How many links a removal takes. Never served from the cache: the owner confirms this number. */
export function useRelationRemovalQuery(relationID: string, enabled: boolean) {
  return useQuery({
    queryKey: relationQueryKeys.removal(relationID),
    queryFn: ({ signal }) => api.getRelationRemoval(relationID, signal),
    enabled,
    staleTime: 0,
    gcTime: 0,
  });
}

/** Records that can be linked, each marked when it already is. The last results stay while a search loads. */
export function useRelationOptionsQuery(relationID: string, side: RelationSide, recordID: string, search: string) {
  return useQuery({
    queryKey: relationQueryKeys.options(relationID, side, recordID, search),
    queryFn: ({ signal }) =>
      api.listRelationOptions(relationID, { side, recordID, search, limit: RELATION_OPTION_LIMIT }, signal),
    placeholderData: (previous) => previous,
  });
}

function useInvalidateRelations() {
  const client = useQueryClient();
  return () => {
    // The map draws relations too. Not awaited, so a slow map never holds up a saved relation.
    void client.invalidateQueries({ queryKey: schemaMapQueryKey });
    // A place lists the records linked to it.
    void client.invalidateQueries({ queryKey: placeQueryKeys.all });
    return client.invalidateQueries({ queryKey: relationQueryKeys.all });
  };
}

/** Checks a new relation and describes it. Nothing is saved. */
export function usePreviewRelationMutation() {
  return useMutation({ mutationFn: (input: RelationCreate) => api.previewRelation(input) });
}

export function useCreateRelationMutation() {
  const invalidate = useInvalidateRelations();
  return useMutation({ mutationFn: (input: RelationCreate) => api.createRelation(input), onSuccess: invalidate });
}

export function usePatchRelationMutation() {
  const invalidate = useInvalidateRelations();
  return useMutation({
    mutationFn: ({ relationID, patch }: { relationID: string; patch: RelationPatch }) =>
      api.patchRelation(relationID, patch),
    onSuccess: invalidate,
  });
}

/** `expectedLinkCount` is the number the owner confirmed; the API refuses when it has changed. */
export function useRemoveRelationMutation() {
  const invalidate = useInvalidateRelations();
  return useMutation({
    mutationFn: ({ relationID, expectedLinkCount }: { relationID: string; expectedLinkCount: number }) =>
      api.removeRelation(relationID, expectedLinkCount),
    onSuccess: invalidate,
  });
}

export function useAddRecordLinksMutation() {
  const invalidate = useInvalidateRelations();
  return useMutation({
    mutationFn: ({ relationID, input }: { relationID: string; input: RecordLinkAdd }) =>
      api.addRecordLinks(relationID, input),
    onSuccess: invalidate,
  });
}

export function useRemoveRecordLinkMutation() {
  const invalidate = useInvalidateRelations();
  return useMutation({
    mutationFn: ({ relationID, linkID }: { relationID: string; linkID: string }) =>
      api.removeRecordLink(relationID, linkID),
    onSuccess: invalidate,
  });
}
