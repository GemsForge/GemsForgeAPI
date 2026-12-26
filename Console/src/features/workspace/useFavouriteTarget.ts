import { useCallback } from "react";
import { useSidebarPinsQuery, useToggleSidebarPinMutation } from "@gemsforge/engine/data/workspaceQueries";
import { targetFromPath } from "@gemsforge/engine/features/workspace/workspaceTargets";

export type FavouriteTarget = { pinned: boolean; toggle: () => void };

/** The open view or page as a Favourite, or undefined on screens that can't be pinned. */
export function useFavouriteTarget(pathname: string, onError: (error: unknown) => void): FavouriteTarget | undefined {
  const pins = useSidebarPinsQuery().data;
  const { mutate, isPending } = useToggleSidebarPinMutation();
  const target = targetFromPath(pathname);
  const targetKind = target?.targetKind;
  const targetID = target?.targetID;
  const pin = pins?.find((item) => item.targetKind === targetKind && item.targetID === targetID);
  const toggle = useCallback(() => {
    if (!targetKind || !targetID || !pins || isPending) return;
    mutate({ target: { targetKind, targetID }, pin }, { onError });
  }, [isPending, mutate, onError, pin, pins, targetID, targetKind]);
  return target && pins ? { pinned: Boolean(pin), toggle } : undefined;
}
