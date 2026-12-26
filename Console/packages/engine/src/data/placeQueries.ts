import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { FilePlace, InventoryLocationMatch, PlaceStep, PlaceWrite } from "../types";

/** Places and what is kept in them (#709). One prefix, so any change refreshes every path that shows it. */
export const placeQueryKeys = {
  all: ["places"] as const,
  contents: (placeID: string) => ["places", "contents", placeID] as const,
  file: (fileID: string) => ["places", "file", fileID] as const,
  locations: ["places", "inventory-locations"] as const,
  /** Outside `all`, so deleting a place doesn't ask for its count again once it is gone. */
  removal: (placeID: string) => ["place-removal", placeID] as const,
};

/** Home › Office › Cabinet A. */
export const placePathText = (path: readonly PlaceStep[]) => path.map((step) => step.name).join(" › ");

/** Every place in the hub, each with its full path. */
export function usePlacesQuery(enabled = true) {
  return useQuery({
    queryKey: [...placeQueryKeys.all, "list"],
    queryFn: ({ signal }) => api.listPlaces(signal),
    enabled,
    retry: false,
  });
}

export function usePlaceContentsQuery(placeID: string) {
  return useQuery({
    queryKey: placeQueryKeys.contents(placeID),
    queryFn: ({ signal }) => api.getPlaceContents(placeID, signal),
  });
}

/** What goes with a place. Never served from the cache: the owner confirms this number. */
export function usePlaceRemovalQuery(placeID: string) {
  return useQuery({
    queryKey: placeQueryKeys.removal(placeID),
    queryFn: ({ signal }) => api.getPlaceRemoval(placeID, signal),
    staleTime: 0,
    gcTime: 0,
  });
}

export function useInventoryLocationsQuery() {
  return useQuery({
    queryKey: placeQueryKeys.locations,
    queryFn: ({ signal }) => api.getInventoryLocations(signal),
    retry: false,
  });
}

/** A record's links name its places, so a changed place refreshes them too. */
function useInvalidatePlaces() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: ["relations"] });
    return client.invalidateQueries({ queryKey: placeQueryKeys.all });
  };
}

export function useCreatePlaceMutation() {
  const invalidate = useInvalidatePlaces();
  return useMutation({ mutationFn: (payload: PlaceWrite) => api.createPlace(payload), onSuccess: invalidate });
}

export function usePatchPlaceMutation() {
  const invalidate = useInvalidatePlaces();
  return useMutation({
    mutationFn: ({ placeID, patch }: { placeID: string; patch: PlaceWrite }) => api.patchPlace(placeID, patch),
    onSuccess: invalidate,
  });
}

export function useRemovePlaceMutation() {
  const invalidate = useInvalidatePlaces();
  return useMutation({
    mutationFn: ({ placeID, expectedLinkCount }: { placeID: string; expectedLinkCount: number }) =>
      api.removePlace(placeID, expectedLinkCount),
    // Not awaited: the deleted place's page moves on before the list comes back without it.
    onSuccess: () => void invalidate(),
  });
}

export function useEnsurePlaceRelationMutation() {
  const invalidate = useInvalidatePlaces();
  return useMutation({ mutationFn: (tableID: string) => api.ensurePlaceRelation(tableID), onSuccess: invalidate });
}

export function useMatchInventoryLocationsMutation() {
  const invalidate = useInvalidatePlaces();
  return useMutation({
    mutationFn: (matches: InventoryLocationMatch[]) => api.matchInventoryLocations(matches),
    onSuccess: invalidate,
  });
}

/** The place a file's paper original is kept. */
export function useFilePlaceQuery(fileID: string) {
  return useQuery({
    queryKey: placeQueryKeys.file(fileID),
    queryFn: ({ signal }) => api.getFilePlace(fileID, signal),
    retry: false,
  });
}

/** `placeID: ""` forgets the file's place. */
export function useFilePlaceMutation(fileID: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (placeID: string): Promise<FilePlace> => {
      if (placeID) return api.saveFilePlace(fileID, placeID);
      await api.removeFilePlace(fileID);
      return { path: [] };
    },
    onSuccess: (place) => {
      client.setQueryData(placeQueryKeys.file(fileID), place);
      void client.invalidateQueries({ queryKey: [...placeQueryKeys.all, "contents"] });
    },
  });
}
