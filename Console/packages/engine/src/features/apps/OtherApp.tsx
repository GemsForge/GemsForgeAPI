import { useEffect, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { clearHandover, leaveFor, readHandover, type GemLifeApp } from "./apps";

/** A route that belongs to the other app: opens the same address there, or the one given. */
export function OpenInApp({ app, path }: { app: GemLifeApp; path?: string }) {
  const { pathname, search, hash, state } = useLocation();
  const target = path ?? `${pathname}${search}${hash}`;
  useEffect(() => {
    let isWanted = true;
    void leaveFor(app, target, state, () => isWanted);
    return () => {
      isWanted = false;
    };
  }, [app, state, target]);
  return <p role="status">{app === "avatar" ? "Opening your avatar app…" : "Opening the Console…"}</p>;
}

/** Puts back what the other app passed along before the first screen reads it. Goes inside the router. */
export function ArriveFromApp({ children }: { children: ReactNode }) {
  const [handedOver] = useState(readHandover);
  const [hasArrived, setHasArrived] = useState(handedOver === undefined);
  const navigate = useNavigate();
  const { pathname, search, hash, state } = useLocation();
  useEffect(() => {
    clearHandover();
    if (hasArrived) return;
    // The router applies the state a moment after it is asked to.
    if (state === handedOver) setHasArrived(true);
    else void navigate({ pathname, search, hash }, { replace: true, state: handedOver });
  }, [handedOver, hasArrived, hash, navigate, pathname, search, state]);
  return hasArrived ? children : null;
}
