import { useTablesQuery } from "../../data/tableRegistryQueries";
import { useViewsQuery } from "../../data/workspaceQueries";

/** Every saved view, with its table's title as the sidebar shows it: many tables have a view called Gallery. */
export function useViewOptions() {
  const views = useViewsQuery().data ?? [];
  const tables = useTablesQuery().data;
  return views.map((view) => {
    const table = tables?.find((item) => item.physicalName === view.tableName);
    return {
      value: view.viewID,
      label: `${view.name || "Untitled view"} (${table?.title ?? view.tableName})`,
    };
  });
}
