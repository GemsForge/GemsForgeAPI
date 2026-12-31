import type { useViewsQuery } from "@gemsforge/engine/data/workspaceQueries";

/** Why a settings dialog has no view to offer. */
export function ViewsNote({ views }: { views: ReturnType<typeof useViewsQuery> }) {
  if (views.isError && !views.data)
    return (
      <p className="wireframe-value-save-error" role="alert">
        Couldn&apos;t load your views: {views.error.message}
      </p>
    );
  return views.data?.length === 0 ? (
    <p className="relation-dialog-note">There are no saved views yet. Open a table and save a view first.</p>
  ) : null;
}
