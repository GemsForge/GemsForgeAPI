import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { LifeAreaWrite } from "../types";
import { lifeQueryKeys } from "./lifeQueries";

/** Life areas (#699) and the `Tables` registry rows that point at them. */
export const lifeAreaQueryKeys = {
  all: ["life-areas"] as const,
  list: (includeArchived: boolean) => ["life-areas", { includeArchived }] as const,
  tables: ["workspace-tables"] as const,
};

/** The hub's areas in their saved order; archived ones only when asked for. */
export function useLifeAreasQuery(includeArchived = false) {
  return useQuery({
    queryKey: lifeAreaQueryKeys.list(includeArchived),
    queryFn: ({ signal }) => api.listLifeAreas(includeArchived, signal),
  });
}

/** The table registry; listing it also registers any table the hub uses but hasn't registered. */
export function useWorkspaceTablesQuery() {
  return useQuery({
    queryKey: lifeAreaQueryKeys.tables,
    queryFn: ({ signal }) => api.listWorkspaceTables(signal),
  });
}

function useInvalidateAreas() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: lifeAreaQueryKeys.all });
}

export function useCreateLifeAreaMutation() {
  const invalidate = useInvalidateAreas();
  return useMutation({ mutationFn: (payload: LifeAreaWrite) => api.createLifeArea(payload), onSuccess: invalidate });
}

export function usePatchLifeAreaMutation() {
  const invalidate = useInvalidateAreas();
  return useMutation({
    mutationFn: ({ areaID, patch }: { areaID: string; patch: LifeAreaWrite }) => api.patchLifeArea(areaID, patch),
    onSuccess: invalidate,
  });
}

export function useOrderLifeAreasMutation() {
  const invalidate = useInvalidateAreas();
  return useMutation({ mutationFn: (areaIDs: string[]) => api.orderLifeAreas(areaIDs), onSuccess: invalidate });
}

export function useArchiveLifeAreaMutation() {
  const invalidate = useInvalidateAreas();
  return useMutation({
    mutationFn: ({ areaID, archived }: { areaID: string; archived: boolean }) =>
      archived ? api.archiveLifeArea(areaID) : api.restoreLifeArea(areaID),
    onSuccess: invalidate,
  });
}

/** `areaID: ""` clears the table's default area. */
export function useSetTableAreaMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ tableID, areaID }: { tableID: string; areaID: string }) =>
      api.setWorkspaceTableArea(tableID, areaID),
    onSuccess: () => client.invalidateQueries({ queryKey: lifeAreaQueryKeys.tables, exact: true }),
  });
}

/** `areaID: ""` clears the category's area. */
export function useSetCategoryAreaMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, name, areaID }: { id: number; name: string; areaID: string }) =>
      api.updateExpenseCategory({ id, name, areaID }),
    onSuccess: () => client.invalidateQueries({ queryKey: lifeQueryKeys.expenseCategories, exact: true }),
  });
}
