import { FileText } from "lucide-react";
import type { WorkspacePage } from "@gemsforge/engine/api";
import {
  useRenameWorkspacePageMutation,
  useSpacesQuery,
  useWorkspacePageLayoutMutation,
} from "@gemsforge/engine/data/workspaceQueries";
import { useAppShell } from "./AppShell";
import { lifeAreaHue } from "@gemsforge/engine/features/workspace/lifeAreaGroups";
import { PageBlocks } from "@gemsforge/engine/features/workspace/PageBlocks";
import { getPropertyIconByName } from "@gemsforge/engine/features/workspace/propertyIcons";
import { WireframePageView } from "./WireframePageView";

const layouts = [
  { value: "Document", label: "Document" },
  { value: "Dashboard", label: "Dashboard" },
  { value: "Canvas", label: "Canvas" },
] as const;

/** A workspace page at `/p/:pageId`: its title and layout over the shared page blocks. */
export function WorkspacePageView({ page }: { page: WorkspacePage }) {
  const space = useSpacesQuery().data?.find((item) => item.spaceID === page.spaceID);
  const rename = useRenameWorkspacePageMutation();
  const layout = useWorkspacePageLayoutMutation();
  const Icon = page.icon ? getPropertyIconByName(page.icon).icon : FileText;
  useAppShell({
    title: page.title,
    areaLabel: space?.name,
    areaHue: lifeAreaHue(space?.hueToken),
    recordCount: 0,
  });

  return (
    <WireframePageView
      title={page.title}
      description=""
      recordCount={0}
      showCount={false}
      tableIcon={<Icon size={16} aria-hidden="true" />}
      onTitleChange={(title) => {
        if (title !== page.title) rename.mutate({ page, title });
      }}
    >
      {rename.isError ? (
        <p className="wireframe-system-error" role="alert">
          Couldn't rename the page: {rename.error.message}
        </p>
      ) : null}
      {layout.isError ? (
        <p className="wireframe-system-error" role="alert">
          Couldn't change the layout: {layout.error.message}
        </p>
      ) : null}
      <div className="workspace-page-layout" role="group" aria-label="Page layout">
        {layouts.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={page.layout === value}
            disabled={layout.isPending}
            onClick={() => {
              if (page.layout !== value) layout.mutate({ page, layout: value });
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <PageBlocks page={page} />
    </WireframePageView>
  );
}
