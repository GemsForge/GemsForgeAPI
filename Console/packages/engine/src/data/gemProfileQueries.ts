import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type GemCompanion, type GemCompanionInput } from "../api";

export const gemProfileQueryKeys = {
  profile: ["gem-profile"] as const,
  look: ["gem-look"] as const,
  companions: ["gem-companions"] as const,
};

export function useGemProfileQuery() {
  return useQuery({ queryKey: gemProfileQueryKeys.profile, queryFn: ({ signal }) => api.getGemProfile(signal) });
}

export function useGemLookQuery() {
  return useQuery({ queryKey: gemProfileQueryKeys.look, queryFn: ({ signal }) => api.getGemLook(signal) });
}

export function useGemCompanionsQuery() {
  return useQuery({ queryKey: gemProfileQueryKeys.companions, queryFn: ({ signal }) => api.listGemCompanions(signal) });
}

/** Adds a companion, or changes the one given. The list reloads either way, so a conflict shows the saved copy. */
export function useSaveCompanionMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ companion, input }: { companion: GemCompanion | null; input: GemCompanionInput }) =>
      companion
        ? api.updateGemCompanion(companion.id, { ...input, baseRevision: companion.revision })
        : api.createGemCompanion(input),
    onSettled: () => client.invalidateQueries({ queryKey: gemProfileQueryKeys.companions }),
  });
}

export function useDeleteCompanionMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.deleteGemCompanion(id),
    onSettled: () => client.invalidateQueries({ queryKey: gemProfileQueryKeys.companions }),
  });
}
