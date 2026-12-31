import { useState, type FormEvent } from "react";
import { Target } from "lucide-react";
import { Link } from "react-router-dom";
import { GemButton, GemTextField, GSelectField } from "@gemsforge/ui-tamagui";
import type { AppBlockChanges, EditorBlock } from "@gemsforge/editor";
import { QueryFeedback } from "@gemsforge/engine/components/QueryFeedback";
import { useFirstViewRowQuery } from "@gemsforge/engine/data/viewQueries";
import { useViewsQuery } from "@gemsforge/engine/data/workspaceQueries";
import { useViewOptions } from "@gemsforge/engine/features/workspace/useViewOptions";
import { layoutRecord } from "@gemsforge/engine/features/workspace/viewValues";
import { WorkspaceDialog } from "@gemsforge/engine/features/workspace/WorkspaceDialog";
import { viewPath } from "@gemsforge/engine/features/workspace/workspaceTargets";
import { readFocus, writeHud, type FocusWidget } from "../gem-life/hudSettings";
import { PanelFrame } from "./PanelFrame";
import { ViewsNote } from "./ViewsNote";

/** The one thing to focus on (#836): the first record of a view the owner chose, in that view's own order. */
export function FocusBlock({ block, onChange }: { block: EditorBlock; onChange: (changes: AppBlockChanges) => void }) {
  const widget = readFocus(block);
  return (
    <PanelFrame
      title={widget?.title ?? "Focus"}
      icon={Target}
      isSet={widget !== null}
      ask="Nothing is chosen yet. Pick a saved view, and its first record shows here."
      action="Choose a view"
      settings={(close) => (
        <FocusSettings
          widget={widget}
          onClose={close}
          onSave={(next) => {
            onChange(writeHud(block, next));
            close();
          }}
        />
      )}
    >
      {widget ? <FocusRecord widget={widget} /> : null}
    </PanelFrame>
  );
}

function FocusRecord({ widget }: { widget: FocusWidget }) {
  const viewID = widget.binding.view_id;
  const views = useViewsQuery();
  const isGone = views.data !== undefined && !views.data.some((view) => view.viewID === viewID);
  const first = useFirstViewRowQuery(isGone ? null : viewID);
  if (isGone) return <p>The view this panel read is gone. Arrange the room and choose another one.</p>;
  const { data } = first;
  const row = data?.rows[0];
  const record = data && row && layoutRecord(row, data);
  return (
    <>
      <QueryFeedback query={first} />
      {data && !record ? <p>Nothing in this view right now.</p> : null}
      {record ? (
        <Link to={record.href} className="gem-focus">
          {record.title}
        </Link>
      ) : null}
      {data ? (
        <div className="gem-focus-more">
          {record?.facts?.length ? (
            <dl>
              {record.facts.map((fact) => (
                <div key={fact.id}>
                  <dt>{fact.label}</dt>
                  <dd>{fact.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
          <Link to={viewPath(viewID)}>{data.total > 1 ? `Open the view (${data.total})` : "Open the view"}</Link>
        </div>
      ) : null}
    </>
  );
}

function FocusSettings({
  widget,
  onClose,
  onSave,
}: {
  widget: FocusWidget | null;
  onClose: () => void;
  onSave: (widget: FocusWidget) => void;
}) {
  const views = useViewsQuery();
  const options = useViewOptions();
  const [title, setTitle] = useState(widget?.title ?? "Focus");
  const [viewID, setViewID] = useState(widget?.binding.view_id ?? "");
  const [problem, setProblem] = useState(false);
  const view = views.data?.find((item) => item.viewID === viewID);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!view) return setProblem(true);
    onSave({
      type: "focus",
      id: widget?.id ?? "focus",
      title: title.trim() || "Focus",
      binding: { table: view.tableName, view_id: view.viewID },
    });
  };
  return (
    <WorkspaceDialog
      title="Focus settings"
      description="Shows the first record of a saved view. The view's own filter and sort decide which one that is."
      onClose={onClose}
      className="view-settings"
    >
      <form className="relation-dialog-step" onSubmit={submit} noValidate>
        <GemTextField
          id="focus-title"
          label="Title"
          value={title}
          maxLength={80}
          onChange={(event) => setTitle(event.currentTarget.value)}
        />
        <GSelectField
          id="focus-view"
          label="View to read"
          value={view?.viewID ?? ""}
          options={options}
          onChange={(next) => {
            setProblem(false);
            setViewID(next);
          }}
          wireframe
        />
        <ViewsNote views={views} />
        {problem ? (
          <p className="wireframe-value-save-error" role="alert">
            Choose a view first.
          </p>
        ) : null}
        <div className="wireframe-property-details-actions">
          <GemButton type="button" variant="outlined" tone="secondary" onClick={onClose}>
            Cancel
          </GemButton>
          <GemButton type="submit">Save focus</GemButton>
        </div>
      </form>
    </WorkspaceDialog>
  );
}
