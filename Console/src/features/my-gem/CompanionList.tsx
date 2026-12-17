import { useState, type FormEvent } from "react";
import { APIError, type GemCompanion } from "../../api";
import { presentError } from "../../components/errorPresentation";
import { QueryFeedback } from "../../components/QueryFeedback";
import {
  useDeleteCompanionMutation,
  useGemCompanionsQuery,
  useSaveCompanionMutation,
} from "../../data/gemProfileQueries";

const saveMessage = (error: Error) =>
  error instanceof APIError && error.status === 409
    ? "This companion was changed somewhere else. The list now shows the saved copy. Save again to keep yours."
    : presentError(error).message;

/** The control that opened this one is gone, so keyboard focus moves here instead of being lost. */
const focusOnMount = (element: HTMLElement | null) => element?.focus();

/** The owner's companions, each saved on its own to the companions table (#632). */
export function CompanionList({ surveyAnswer }: { surveyAnswer?: string }) {
  const companions = useGemCompanionsQuery();
  const remove = useDeleteCompanionMutation();
  const [open, setOpen] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  return (
    <section className="gem-question" aria-labelledby="companions-heading">
      <h4 id="companions-heading">Companions</h4>
      <p className="gem-question-help">
        Who lives with you. Each one is saved as you add it.
        {surveyAnswer ? ` Your survey says: ${surveyAnswer}` : null}
      </p>
      <QueryFeedback query={companions} />
      {companions.data?.length === 0 && open !== "new" ? <p>No companions yet.</p> : null}
      <ul className="gem-companions">
        {companions.data?.map((companion) =>
          open === companion.id ? (
            <li key={companion.id}>
              <CompanionForm companion={companion} onClose={() => setOpen(null)} />
            </li>
          ) : (
            <li key={companion.id}>
              <span>
                <strong>{companion.name}</strong> · {companion.kind}
                {companion.details ? ` · ${companion.details}` : null}
              </span>
              {confirming === companion.id ? (
                <span role="group" aria-label={`Delete ${companion.name}?`} className="gem-companion-actions">
                  <span>Delete {companion.name}? This can&apos;t be undone.</span>
                  <button
                    type="button"
                    className="gem-room-button"
                    disabled={remove.isPending}
                    onClick={() => remove.mutate(companion.id, { onSuccess: () => setConfirming(null) })}
                  >
                    Delete
                  </button>
                  <button
                    type="button"
                    className="gem-room-button"
                    ref={focusOnMount}
                    onClick={() => setConfirming(null)}
                  >
                    Keep
                  </button>
                </span>
              ) : (
                <span className="gem-companion-actions">
                  <button
                    type="button"
                    className="gem-room-button"
                    aria-label={`Edit ${companion.name}`}
                    onClick={() => setOpen(companion.id)}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="gem-room-button"
                    aria-label={`Delete ${companion.name}`}
                    onClick={() => {
                      remove.reset();
                      setConfirming(companion.id);
                    }}
                  >
                    Delete
                  </button>
                </span>
              )}
            </li>
          ),
        )}
      </ul>
      {remove.error ? <p role="alert">{presentError(remove.error).message}</p> : null}
      {open === "new" ? (
        <CompanionForm companion={null} onClose={() => setOpen(null)} />
      ) : companions.data ? (
        <button type="button" className="gem-room-button" onClick={() => setOpen("new")}>
          Add a companion
        </button>
      ) : null}
    </section>
  );
}

function CompanionForm({ companion, onClose }: { companion: GemCompanion | null; onClose: () => void }) {
  const save = useSaveCompanionMutation();
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? "").trim();
    save.mutate(
      { companion, input: { name: field("name"), kind: field("kind"), details: field("details") || null } },
      { onSuccess: onClose },
    );
  };
  return (
    <form
      className="gem-companion-form"
      aria-label={companion ? `Edit ${companion.name}` : "Add a companion"}
      onSubmit={submit}
    >
      <label>
        Name
        <input name="name" required pattern=".*\S.*" maxLength={80} defaultValue={companion?.name} ref={focusOnMount} />
      </label>
      <label>
        Kind, such as cat or dog
        <input name="kind" required pattern=".*\S.*" maxLength={40} defaultValue={companion?.kind} />
      </label>
      <label>
        Details, such as breed (optional)
        <input name="details" maxLength={300} defaultValue={companion?.details ?? ""} />
      </label>
      {save.error ? <p role="alert">{saveMessage(save.error)}</p> : null}
      <div className="gem-companion-actions">
        <button type="submit" className="gem-room-button" disabled={save.isPending}>
          {companion ? "Save companion" : "Add"}
        </button>
        <button type="button" className="gem-room-button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
