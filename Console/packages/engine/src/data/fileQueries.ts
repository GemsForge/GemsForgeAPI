import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { FileSource } from "../types";

export const fileQueryKeys = {
  metadata: (id: string) => ["file-metadata", id] as const,
  source: (id: string) => ["file-metadata", id, "source"] as const,
};

/** Metadata is cacheable server state; preview bytes stay scoped to the viewer. */
export function useFileMetadataQuery(id: string) {
  return useQuery({
    queryKey: fileQueryKeys.metadata(id),
    queryFn: ({ signal }) => api.getFileMetadata(id, signal),
    retry: false,
  });
}

/** Where the file's original lives (#708). */
export function useFileSourceQuery(id: string) {
  return useQuery({
    queryKey: fileQueryKeys.source(id),
    queryFn: ({ signal }) => api.getFileSource(id, signal),
    retry: false,
  });
}

export type FileSourceChange = { action: "save"; location: string } | { action: "check" | "reveal" | "remove" };

/** Changes or checks a file's original, and shows the answer at once. */
export function useFileSourceMutation(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (change: FileSourceChange): Promise<FileSource> => {
      if (change.action === "save") return api.saveFileSource(id, change.location);
      if (change.action !== "remove") return api.checkFileSource(id, change.action);
      await api.removeFileSource(id);
      return { kind: "none", breadcrumb: [] };
    },
    onMutate: () => client.cancelQueries({ queryKey: fileQueryKeys.source(id) }),
    onSuccess: (source) => client.setQueryData(fileQueryKeys.source(id), source),
  });
}
