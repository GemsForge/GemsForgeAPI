import { useMemo, useState } from "react";
import { BlockEditor, createMemoryAdapter } from "@gemsforge/editor";
import "@gemsforge/editor/editor.css";
import { presentError } from "@gemsforge/engine/components/errorPresentation";
import { useWorkspacePagesQuery } from "@gemsforge/engine/data/workspaceQueries";
import { PageBlocks } from "@gemsforge/engine/features/workspace/PageBlocks";
import { ScreenHeading } from "../shell/ScreenHeading";
import { avatarAppBlocks } from "./avatarAppBlocks";
import type { AvatarScreenDefinition } from "./avatarScreens";
import { defaultBlocks, pageOfScreen, useArrangeScreenMutation, useResetScreenMutation } from "./screenPages";

/**
 * A room, drawn from blocks (#675). Until the owner arranges it, its blocks come from `avatarScreens` and
 * nothing is saved. Arrange turns it into a workspace page, which the Console can open too.
 */
export function AvatarScreen({ screen }: { screen: AvatarScreenDefinition }) {
  const pages = useWorkspacePagesQuery();
  const page = pageOfScreen(pages.data, screen);
  const arrange = useArrangeScreenMutation(screen);
  const reset = useResetScreenMutation(screen);
  const [isArranging, setIsArranging] = useState(false);
  const original = useMemo(() => createMemoryAdapter(defaultBlocks(screen)), [screen]);
  const isBusy = arrange.isPending || reset.isPending;
  const error = arrange.error ?? reset.error;
  const isEditing = isArranging && page !== undefined;

  return (
    <>
      <ScreenHeading title={screen.title} description={screen.description}>
        {isEditing ? (
          <button
            type="button"
            className="secondary-button"
            disabled={isBusy}
            onClick={() => reset.mutate(undefined, { onSuccess: () => setIsArranging(false) })}
          >
            Use the original layout
          </button>
        ) : null}
        <button
          type="button"
          className="secondary-button"
          disabled={isBusy || !pages.data}
          onClick={() => {
            arrange.reset();
            reset.reset();
            if (page) setIsArranging(!isArranging);
            else arrange.mutate(undefined, { onSuccess: () => setIsArranging(true) });
          }}
        >
          {isEditing ? "Done" : arrange.isPending ? "Getting it ready…" : "Arrange"}
        </button>
      </ScreenHeading>
      {error ? (
        <p role="alert" className="avatar-app-problem">
          The layout wasn&apos;t changed. {presentError(error).message}
        </p>
      ) : null}
      {isEditing ? (
        <p className="muted">
          Drag a block, or change its size in the page tools. If you go back to the original layout, this one stays
          under Pages.
        </p>
      ) : null}
      {pages.isPending ? (
        <p role="status">Opening the room…</p>
      ) : page ? (
        <PageBlocks page={page} appBlocks={avatarAppBlocks} isReadOnly={!isEditing} />
      ) : (
        <div className="workspace-page-editor is-dashboard">
          <BlockEditor adapter={original} label={screen.title} appBlocks={avatarAppBlocks} layout="grid" isReadOnly />
        </div>
      )}
    </>
  );
}
