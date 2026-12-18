import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import {
  parseWellnessRow,
  sourceColumnDefinition,
  wellnessTable,
  type WellnessEntry,
} from "../features/health/wellnessLog";
import { buildSchemaPageQuery } from "../features/schema/serverQuery";
import { workflowQueryKeys } from "./workflowQueries";

interface WellnessRows {
  entries: WellnessEntry[];
  /** Rows that lack a date, number, unit or source, so they can't be shown as a measure. */
  incomplete: number;
  /** True when the table holds more matching rows than one request returns. */
  more: boolean;
}

/** Newest first, from the table's own query route. Always refetched on arrival: rows can be edited in the Workspace. */
function useWellnessRows(filterColumn: string | undefined, filter: string, limit: number) {
  const request = buildSchemaPageQuery({
    search: "",
    filter,
    filterColumn,
    sortColumn: "EntryDate",
    direction: "desc",
    groupBy: "",
    limit,
    offset: 0,
  });
  return useQuery({
    queryKey: workflowQueryKeys.schemaPageQuery(wellnessTable, request),
    queryFn: ({ signal }) => api.querySchemaPageRecords(wellnessTable, request, signal),
    refetchOnMount: "always",
    select: (result): WellnessRows => {
      const entries = result.records.flatMap(({ row }) => parseWellnessRow(row) ?? []);
      return {
        entries,
        incomplete: result.records.length - entries.length,
        more: result.total > result.records.length,
      };
    },
  });
}

export const useWellnessDayQuery = (date: string) => useWellnessRows("EntryDate", date, 200);
export const useWellnessTargetsQuery = () => useWellnessRows("Source", "your-target", 200);
export const useRecentWellnessQuery = () => useWellnessRows(undefined, "", 10);

/**
 * Opens the table as a Workspace page, after creating it when given a confirmation token. Each step can be
 * repeated: if opening fails, the table list reloads and offers the created table.
 */
export function useOpenWellnessTableMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (confirmationToken: string | null) => {
      if (confirmationToken) await api.createUserTable(confirmationToken);
      await api.createSchemaPage(wellnessTable);
      // The picker only helps in the Workspace. The log works without it, so its failure isn't the owner's problem.
      await api.saveTableColumnDefinition(wellnessTable, "Source", sourceColumnDefinition).catch(() => undefined);
    },
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: workflowQueryKeys.schema }),
        client.invalidateQueries({ queryKey: workflowQueryKeys.schemaPageTables }),
      ]),
  });
}
