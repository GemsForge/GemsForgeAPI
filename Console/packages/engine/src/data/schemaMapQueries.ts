import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { TableFieldInput } from "../types";
import { tableRegistryQueryKeys, useTablesQuery } from "./tableRegistryQueries";

export const schemaMapQueryKey = ["schema-map"] as const;

/**
 * The hub's tables, fields and links (#673). It waits for the table registry, because reading that is
 * what registers new tables, and asks again each time the map opens: other screens change the schema too.
 */
export function useSchemaMapQuery() {
  const tables = useTablesQuery();
  const map = useQuery({
    queryKey: schemaMapQueryKey,
    queryFn: ({ signal }) => api.getSchemaMap(signal),
    enabled: tables.isSuccess,
    refetchOnMount: "always",
  });
  return tables.isError ? { ...map, error: tables.error, refetch: tables.refetch } : map;
}

/** Everything that lists tables or their columns, after one of them changed. */
function useRefreshSchema() {
  const client = useQueryClient();
  return async () => {
    // Reading the registry adds a new table to it, so the map is asked only after that.
    await client.invalidateQueries({ queryKey: tableRegistryQueryKeys.tables });
    void client.invalidateQueries({ queryKey: ["live-schema"] });
    void client.invalidateQueries({ queryKey: ["schema-page-tables"] });
    void client.invalidateQueries({ queryKey: ["schema-page-records"] });
    void client.invalidateQueries({ queryKey: ["schema-page-query"] });
    void client.invalidateQueries({ queryKey: ["table-column-definitions"] });
    await client.invalidateQueries({ queryKey: schemaMapQueryKey });
  };
}

/** Checks a new field and describes it. Nothing changes. */
export function usePreviewTableFieldMutation() {
  return useMutation({ mutationFn: (input: TableFieldInput) => api.previewTableField(input) });
}

/** Adds the previewed field, after the API has made a verified backup. */
export function useCreateTableFieldMutation() {
  const refresh = useRefreshSchema();
  return useMutation({ mutationFn: api.createTableField, onSuccess: refresh });
}

/** Checks a new, empty table. Every table gets its key, hub and title columns from the API. */
export function usePreviewNewTableMutation() {
  return useMutation({ mutationFn: (tableName: string) => api.previewUserTable({ tableName, columns: [] }) });
}

/**
 * Creates the previewed table, then gives it its screen, title and Space. Those last steps can fail
 * after the table exists, so `unfinished` carries that error instead of reporting that nothing was made.
 */
export function useCreateNewTableMutation() {
  const refresh = useRefreshSchema();
  return useMutation({
    mutationFn: async (input: {
      confirmationToken: string;
      physicalName: string;
      title: string;
      spaceID: string;
    }): Promise<{ unfinished: unknown }> => {
      await api.createUserTable(input.confirmationToken);
      try {
        await api.createSchemaPage(input.physicalName);
        const row = (await api.listTables()).find((table) => table.physicalName === input.physicalName);
        if (!row) throw new Error("The new table isn't in the table list yet.");
        await api.patchTable(row.tableID, { title: input.title, spaceID: input.spaceID });
        return { unfinished: null };
      } catch (error) {
        return { unfinished: error };
      }
    },
    onSuccess: refresh,
  });
}
