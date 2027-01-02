import { createContext } from "react";

export interface Arranging {
  /** Whether a block's settings are saved here. A room that is only shown would lose them. */
  canSave: boolean;
  /** Starts arranging the room. Null while it can't. */
  start: (() => void) | null;
}

/** Any other page in the avatar app can always be edited, so that is what a block sees outside a room. */
export const ArrangingContext = createContext<Arranging>({ canSave: true, start: null });
