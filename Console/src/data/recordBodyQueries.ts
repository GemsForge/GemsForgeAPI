import { useQuery } from "@tanstack/react-query";
import { api } from "../api";

export const recordBodyQueryKeys = {
  excerpts: (tableName: string) => ["record-body-excerpts", tableName] as const,
};

/** The start of each record's text. The text itself is read and saved by `RecordEditorAdapter`. */
export function useRecordBodyExcerptsQuery(tableName: string) {
  return useQuery({
    queryKey: recordBodyQueryKeys.excerpts(tableName),
    queryFn: ({ signal }) => api.listRecordBodyExcerpts(tableName, signal),
  });
}
