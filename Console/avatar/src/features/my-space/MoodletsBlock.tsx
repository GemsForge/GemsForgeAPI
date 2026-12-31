import { useState, type FormEvent } from "react";
import { useQueries } from "@tanstack/react-query";
import { Check, PencilLine, Smile, TriangleAlert, Watch } from "lucide-react";
import { Link } from "react-router-dom";
import { GemButton, GemTextField, GSelectField } from "@gemsforge/ui-tamagui";
import type { AppBlockChanges, EditorBlock } from "@gemsforge/editor";
import { firstViewRowOptions } from "@gemsforge/engine/data/viewQueries";
import { useViewsQuery } from "@gemsforge/engine/data/workspaceQueries";
import { sourceLabels } from "@gemsforge/engine/features/health/wellnessLog";
import { useViewOptions } from "@gemsforge/engine/features/workspace/useViewOptions";
import { DialogCheckbox, WorkspaceDialog } from "@gemsforge/engine/features/workspace/WorkspaceDialog";
import { viewPath } from "@gemsforge/engine/features/workspace/workspaceTargets";
import { useNow } from "@gemsforge/engine/hooks/useNow";
import { moodletLimits, readMoodlets, writeHud, type Moodlet, type MoodletsWidget } from "../gem-life/hudSettings";
import { RecordIcon } from "../gem-life/RecordIcon";
import { PanelFrame } from "./PanelFrame";
import { ViewsNote } from "./ViewsNote";

/** Short chips such as "Walk done" (#836). A chip shows only while its view has a record, so none is guessed. */
export function MoodletsBlock({
  block,
  onChange,
}: {
  block: EditorBlock;
  onChange: (changes: AppBlockChanges) => void;
}) {
  const widget = readMoodlets(block);
  return (
    <PanelFrame
      title="Moodlets"
      icon={Smile}
      isSet={widget !== null}
      ask="No chips yet. Name one, such as Walk done, and pick the saved view that proves it."
      action="Add a chip"
      settings={(close) => (
        <MoodletSettings
          widget={widget}
          onClose={close}
          onSave={(next) => {
            onChange(writeHud(block, next));
            close();
          }}
        />
      )}
    >
      {widget ? <Chips items={widget.items} /> : null}
    </PanelFrame>
  );
}

/** Why the API couldn't read a chip's view. It refuses a day (422) when the view has no date field. */
const reasonFor = (item: Moodlet, error: Error) =>
  item.only_today && "status" in error && error.status === 422 ? "its view needs a date field." : error.message;

function Chips({ items }: { items: readonly Moodlet[] }) {
  const today = useNow().format("YYYY-MM-DD");
  const answers = useQueries({
    queries: items.map((item) => firstViewRowOptions(item.binding.view_id, item.only_today ? today : undefined)),
  });
  const chips = items.map((item, index) => ({ item, answer: answers[index] }));
  // An old answer says nothing about now, so a chip that can't be refreshed is unread, not done.
  const unread = chips.filter(({ answer }) => answer.error);
  const shown = chips.filter(({ answer }) => !answer.error && (answer.data?.total ?? 0) > 0);
  const isLoading = answers.some((answer) => answer.isLoading);
  return (
    <>
      {isLoading ? <p role="status">Loading records…</p> : null}
      {shown.length > 0 ? (
        <ul className="gem-moodlets" aria-label="Moodlets">
          {shown.map(({ item }) => {
            const Source = item.source === "measured" ? Watch : PencilLine;
            return (
              <li key={item.id}>
                <Link to={viewPath(item.binding.view_id)} title={`${item.label}, ${sourceLabels[item.source]}`}>
                  <RecordIcon name={item.label} fallback={Check} />
                  {item.label} <span className="sr-only">{sourceLabels[item.source]}</span>
                  <Source size={14} aria-hidden="true" className="gem-room-source" />
                </Link>
              </li>
            );
          })}
        </ul>
      ) : !isLoading && unread.length === 0 ? (
        <p>None right now. A chip shows once its view has a record.</p>
      ) : null}
      {unread.length > 0 ? (
        <div role="alert" className="gem-moodlets-unread">
          {unread.map(({ item, answer }) => (
            <p key={item.id}>
              <TriangleAlert size={18} aria-hidden="true" /> Couldn&apos;t check {item.label}:{" "}
              {answer.error ? reasonFor(item, answer.error) : null}
            </p>
          ))}
          <button
            type="button"
            className="gem-room-button"
            onClick={() => unread.forEach(({ answer }) => void answer.refetch())}
          >
            Try again
          </button>
        </div>
      ) : null}
    </>
  );
}

interface Draft extends Omit<Moodlet, "binding"> {
  viewID: string;
}
const sources = [
  { value: "you-logged", label: "You logged it" },
  { value: "measured", label: "A device measured it" },
];
const newDraft = (drafts: readonly Draft[]): Draft => ({
  id: `chip-${Math.max(0, ...drafts.map(({ id }) => Number(/^chip-(\d+)$/.exec(id)?.[1] ?? 0))) + 1}`,
  label: "",
  source: "you-logged",
  only_today: true,
  viewID: "",
});

function MoodletSettings({
  widget,
  onClose,
  onSave,
}: {
  widget: MoodletsWidget | null;
  onClose: () => void;
  onSave: (widget: MoodletsWidget) => void;
}) {
  const views = useViewsQuery();
  const options = useViewOptions();
  const [drafts, setDrafts] = useState<Draft[]>(
    () => widget?.items.map(({ binding, ...item }) => ({ ...item, viewID: binding.view_id })) ?? [newDraft([])],
  );
  const [problem, setProblem] = useState<string | null>(null);
  const viewOf = (draft: Draft) => views.data?.find((view) => view.viewID === draft.viewID);
  const change = (next: Draft[]) => {
    setProblem(null);
    setDrafts(next);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const items: Moodlet[] = [];
    for (const [index, draft] of drafts.entries()) {
      const view = viewOf(draft);
      const label = draft.label.trim();
      if (!view || !label) return setProblem(`Give chip ${index + 1} a name and a view, or remove it.`);
      const { id, source, only_today } = draft;
      items.push({ id, label, source, only_today, binding: { table: view.tableName, view_id: view.viewID } });
    }
    if (items.length === 0) return setProblem("Add at least one chip. To remove the panel, delete its block.");
    onSave({ type: "moodlets", id: widget?.id ?? "moodlets", items });
  };
  return (
    <WorkspaceDialog
      title="Moodlets settings"
      description="A chip shows only while its saved view has a record, so it is always backed by something you keep."
      onClose={onClose}
      className="view-settings"
    >
      <form className="relation-dialog-step" onSubmit={submit} noValidate>
        <ViewsNote views={views} />
        <fieldset className="view-settings-section" tabIndex={-1}>
          <legend>Chips</legend>
          {drafts.map((draft, index) => {
            const patch = (next: Partial<Draft>) =>
              change(drafts.map((item) => (item.id === draft.id ? { ...item, ...next } : item)));
            return (
              <div key={draft.id} role="group" aria-label={`Chip ${index + 1}`} className="view-settings-field">
                <div className="view-settings-field-head">
                  <GemTextField
                    id={`${draft.id}-label`}
                    label="Name"
                    value={draft.label}
                    maxLength={moodletLimits.label}
                    onChange={(event) => patch({ label: event.currentTarget.value })}
                  />
                  <button
                    type="button"
                    className="view-settings-remove"
                    aria-label={`Remove chip ${index + 1}`}
                    title={`Remove chip ${index + 1}`}
                    onClick={(event) => {
                      // The button goes away with its chip, so the section keeps the focus.
                      event.currentTarget.closest("fieldset")?.focus();
                      change(drafts.filter((item) => item.id !== draft.id));
                    }}
                  >
                    ×
                  </button>
                </div>
                <div className="view-settings-pair">
                  <GSelectField
                    id={`${draft.id}-view`}
                    label="View to read"
                    value={viewOf(draft)?.viewID ?? ""}
                    options={options}
                    onChange={(viewID) => patch({ viewID })}
                    wireframe
                  />
                  <GSelectField
                    id={`${draft.id}-source`}
                    label="Where it comes from"
                    value={draft.source}
                    options={sources}
                    onChange={(source) => patch({ source: source as Moodlet["source"] })}
                    wireframe
                  />
                </div>
                <DialogCheckbox
                  label="Only today's records (the view needs a date field)"
                  checked={draft.only_today}
                  onChange={(only_today) => patch({ only_today })}
                />
              </div>
            );
          })}
          {drafts.length < moodletLimits.items ? (
            <GemButton
              type="button"
              variant="outlined"
              tone="secondary"
              onClick={() => change([...drafts, newDraft(drafts)])}
            >
              Add a chip
            </GemButton>
          ) : null}
        </fieldset>
        {problem ? (
          <p className="wireframe-value-save-error" role="alert">
            {problem}
          </p>
        ) : null}
        <div className="wireframe-property-details-actions">
          <GemButton type="button" variant="outlined" tone="secondary" onClick={onClose}>
            Cancel
          </GemButton>
          <GemButton type="submit">Save chips</GemButton>
        </div>
      </form>
    </WorkspaceDialog>
  );
}
