import type { TypedMenu } from "./session";

/** Under the cursor, or above it when the window ends first. The menu is 15rem wide and up to 20rem tall. */
export function menuPlace({ left, top, lineHeight }: Pick<TypedMenu, "left" | "top" | "lineHeight">) {
  const fits = top + 330 < window.innerHeight || top < 360;
  return {
    left: Math.max(8, Math.min(left, window.innerWidth - 256)),
    ...(fits ? { top: top + 4 } : { bottom: window.innerHeight - top + lineHeight + 12 }),
  };
}
