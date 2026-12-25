import { whenPagesSaved } from "../workspace/gemLifeEditor";

/**
 * The two Gem Life apps (#675). They are built together and served from one address, so the sign-in in
 * a tab's session storage and the owner's files work in both.
 */
export type GemLifeApp = "console" | "avatar";

const base = import.meta.env.BASE_URL.replace(/\/$/, "");
const roots: Record<GemLifeApp, string> = { console: base, avatar: `${base}/avatar` };

/** The app's own address, as its router needs it. */
export const appBasename = (app: GemLifeApp) => roots[app] || "/";

/** The full address of a screen in an app, such as `/app/avatar/my-space`. */
export const appAddress = (app: GemLifeApp, path: string) => `${roots[app]}${path}`;

const handoverKey = "gem-life.handover.v1";

/**
 * Opens a screen in the other app, in this window. Words still being saved are waited for first, since
 * leaving the page would cut the request off. Replaces the current entry, so Back skips the address that led here.
 * `state` is what a link inside one app would pass along, such as "open a new record".
 */
export async function leaveFor(app: GemLifeApp, path: string, state?: unknown, isWanted: () => boolean = () => true) {
  await whenPagesSaved();
  if (!isWanted()) return;
  const address = appAddress(app, path);
  try {
    if (state) window.sessionStorage.setItem(handoverKey, JSON.stringify({ address, state }));
    else window.sessionStorage.removeItem(handoverKey);
  } catch {
    // Without storage the screen still opens, only without what was passed along.
  }
  appWindow.replace(address);
}

/** The state the other app passed along for this address. */
export function readHandover(): unknown {
  try {
    const kept = window.sessionStorage.getItem(handoverKey);
    if (!kept) return undefined;
    const { address, state } = JSON.parse(kept) as { address?: string; state?: unknown };
    return address === `${window.location.pathname}${window.location.search}${window.location.hash}`
      ? state
      : undefined;
  } catch {
    return undefined;
  }
}

/** Forgets it, so a reload or a later visit doesn't act on it again. */
export function clearHandover() {
  try {
    window.sessionStorage.removeItem(handoverKey);
  } catch {
    // Without storage nothing was kept.
  }
}

/** The one place that leaves the page, so tests can watch it. */
export const appWindow = { replace: (address: string) => window.location.replace(address) };
