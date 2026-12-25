import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type WorkspaceTable } from "../api";

export const tableRegistryQueryKeys = {
  tables: ["tables"] as const,
};

/**
 * Console table names that differ from the physical SQLite table. Mirrors the API's
 * `HubOwnedCustomTablePolicy.savedTableNameAliases`.
 */
export const consoleTableAliases: Readonly<Record<string, string>> = { ExpenseTransaction: "Transactions" };

/** The physical table a Console table name refers to: `ExpenseTransaction` → `Transactions`. */
export function physicalTableName(tableName: string) {
  return consoleTableAliases[tableName] ?? tableName;
}

/** The registry row for a Console table name, through its alias. */
export function findRegistryTable(tables: readonly WorkspaceTable[] | undefined, tableName: string) {
  const physicalName = physicalTableName(tableName);
  return tables?.find((table) => table.physicalName === physicalName);
}

/** The hub's table registry: each table's title and icon (#710). */
export function useTablesQuery() {
  return useQuery({
    queryKey: tableRegistryQueryKeys.tables,
    queryFn: ({ signal }) => api.listTables(signal),
  });
}

/** The registry row for one Console table name, or undefined while loading or when it isn't registered. */
export function useRegistryTable(tableName: string) {
  return findRegistryTable(useTablesQuery().data, tableName);
}

/** Renames a table or changes its icon in the registry, showing the change at once and undoing it if the save fails. */
export function useUpdateTableMutation() {
  const client = useQueryClient();
  const queryKey = tableRegistryQueryKeys.tables;
  return useMutation({
    mutationFn: ({ tableID, patch }: { tableID: string; patch: Partial<Pick<WorkspaceTable, "title" | "icon">> }) =>
      api.patchTable(tableID, patch),
    onMutate: async ({ tableID, patch }) => {
      await client.cancelQueries({ queryKey });
      const previous = client.getQueryData<WorkspaceTable[]>(queryKey);
      client.setQueryData<WorkspaceTable[]>(queryKey, (current) =>
        current?.map((table) => (table.tableID === tableID ? { ...table, ...patch } : table)),
      );
      return { previous };
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) client.setQueryData(queryKey, context.previous);
    },
    onSettled: () => client.invalidateQueries({ queryKey }),
  });
}
