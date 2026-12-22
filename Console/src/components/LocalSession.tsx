import { createContext, useContext, type ReactNode } from "react";
import { useLocalSession } from "../hooks/useLocalSession";

const LocalSessionContext = createContext<ReturnType<typeof useLocalSession> | null>(null);

/** Local API state and "End local session", for the foot of the sidebar (#668). */
export function LocalSessionStatus() {
  const session = useContext(LocalSessionContext);
  if (!session) return null;
  return (
    <section className="local-session-status" aria-label="Device-local session">
      <span role="status" title="Device-local workspace">
        {session.health.isLoading
          ? "Checking local API…"
          : session.health.error
            ? "Local API unavailable"
            : "Local API available"}
      </span>
      <button
        type="button"
        title="End the local session"
        disabled={session.ending || session.pendingWrites > 0}
        onClick={() => void session.end()}
      >
        {session.ending ? "Ending…" : "End session"}
      </button>
    </section>
  );
}

/** Session problems, under the toolbar so they show while the sidebar is hidden. */
export function LocalSessionProblem() {
  const session = useContext(LocalSessionContext);
  if (!session?.error && !session?.health.error) return null;
  return (
    <div className="workspace-shell-notice" role="alert">
      {session.error ?? "Local API unavailable. Changes can't be saved."}
      {session.health.error ? (
        <button type="button" onClick={() => void session.health.refetch()}>
          Retry connection
        </button>
      ) : null}
    </div>
  );
}

export function LocalSession({ children }: { children: ReactNode }) {
  const session = useLocalSession();
  if (!session.active)
    return (
      <main className="local-session-ended">
        <h1>Local workspace ended</h1>
        <p>Cached records and unsaved drafts have been cleared. Your stored records were not deleted.</p>
        <p>This is device-local access, not account sign-in.</p>
        <button className="primary-button" onClick={session.resume}>
          Open local workspace
        </button>
      </main>
    );
  return (
    <LocalSessionContext value={session}>
      <div key={session.generation}>{children}</div>
    </LocalSessionContext>
  );
}
