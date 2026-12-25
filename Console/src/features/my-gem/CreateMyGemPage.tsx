import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { APIError } from "@gemsforge/engine/api";
import { QueryFeedback } from "@gemsforge/engine/components/QueryFeedback";
import { AvatarViewer } from "./AvatarViewer";
import { useAvatarManifestQuery, type AvatarManifest } from "./avatarManifest";
import { CompanionList } from "./CompanionList";
import { companionsField, profileSections, sectionPrivacy } from "./profileQuestions";
import { QuestionField } from "./QuestionField";
import { useProfileDraft } from "./useProfileDraft";

/** Explains when the model on screen doesn't show the chosen look yet: each look needs its own render. */
function renderNote(manifest: AvatarManifest | undefined, answer: ReturnType<typeof useProfileDraft>["answer"]) {
  if (!manifest) return null;
  const built = manifest.built_for_look;
  if (!built) return "This is a placeholder Gem. Your choices are saved, and show once your own Gem is rendered.";
  const current = Object.entries(built).every(
    ([id, made]) => JSON.stringify(answer(`look.${id}`)) === JSON.stringify(made),
  );
  return current ? null : "Your Gem was rendered before some of these choices. They show after the next render.";
}

/**
 * Create My Gem (#621, #632): the live avatar, with the survey's sections beside it. Look and facts are
 * saved to separate tables; moving to another section saves, and so does the Save button.
 */
export function CreateMyGemPage() {
  const manifest = useAvatarManifestQuery();
  const draft = useProfileDraft();
  const [search, setSearch] = useSearchParams();
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  const index = Math.max(
    0,
    profileSections.findIndex((item) => item.id === search.get("section")),
  );
  const section = profileSections[index];
  const firstError = draft.profile.error ?? draft.look.error;
  const notSetUp = firstError instanceof APIError && firstError.status === 503;
  const note = section.id === "look" ? renderNote(manifest.data, draft.answer) : null;

  useEffect(() => {
    if (moved.current) heading.current?.focus();
  }, [section.id]);

  const open = (next: number) => {
    void draft.saveAll();
    moved.current = true;
    setSearch({ section: profileSections[next].id }, { replace: true });
  };

  return (
    <div className="create-my-gem">
      <div className="content-heading">
        <div>
          <h2>Create My Gem</h2>
          <p className="muted">Choose your look and say who you are. Every question is optional.</p>
        </div>
      </div>
      <div className="gem-room gem-studio">
        <nav className="gem-room-panel gem-studio-rail" aria-label="Create My Gem sections">
          <ol>
            {profileSections.map((item, position) => (
              <li key={item.id}>
                <button
                  type="button"
                  className="gem-room-button"
                  aria-current={position === index ? "step" : undefined}
                  onClick={() => open(position)}
                >
                  {item.title}
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <div className="gem-studio-avatar">
          {manifest.data ? (
            <AvatarViewer label="Your Gem" manifest={manifest.data} />
          ) : manifest.error ? (
            <div role="alert">
              <p>Your avatar's outfits couldn't be loaded.</p>
              <button type="button" className="secondary-button" onClick={() => void manifest.refetch()}>
                Try again
              </button>
            </div>
          ) : (
            <p role="status">Loading your avatar…</p>
          )}
        </div>
        <section className="gem-room-panel gem-studio-choices" aria-labelledby="gem-section-heading">
          <div>
            <h3 id="gem-section-heading" ref={heading} tabIndex={-1}>
              {section.title}
            </h3>
            <p>{section.intro}</p>
            <p className="gem-question-help">{sectionPrivacy(section.questions)}</p>
            {note ? <p className="gem-question-help">{note}</p> : null}
          </div>
          {notSetUp ? (
            <div role="status" className="gem-question">
              <p>
                <strong>Your profile isn&apos;t set up in this database yet,</strong> so choices can&apos;t be saved.
                Preview and run the repository migration first. You can still turn your Gem and try its outfits.
              </p>
            </div>
          ) : draft.ready ? (
            section.questions.map((question) =>
              question.field === companionsField ? (
                <CompanionList key={question.field} surveyAnswer={draft.answer(question.field)?.toString()} />
              ) : (
                <QuestionField
                  key={question.field}
                  question={question}
                  value={draft.answer(question.field)}
                  onChange={(answer) => draft.change(question.field, answer)}
                />
              ),
            )
          ) : (
            <QueryFeedback query={draft.profile.error ? draft.profile : draft.look} />
          )}
        </section>
        <div className="gem-room-panel gem-studio-footer">
          <button type="button" className="gem-room-button" disabled={index === 0} onClick={() => open(index - 1)}>
            Back
          </button>
          <div className="gem-studio-save">
            <SaveStatus draft={draft} />
            <button
              type="button"
              className="gem-room-button"
              disabled={!draft.unsaved || draft.save.kind === "saving"}
              onClick={() => void draft.saveAll()}
            >
              Save
            </button>
            {draft.save.kind === "conflict" || draft.save.kind === "error" ? (
              <button type="button" className="gem-room-button" onClick={draft.discard}>
                Discard my edits
              </button>
            ) : null}
          </div>
          <button
            type="button"
            className="gem-room-button"
            disabled={index === profileSections.length - 1}
            onClick={() => open(index + 1)}
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}

function SaveStatus({ draft }: { draft: ReturnType<typeof useProfileDraft> }) {
  const { save, unsaved } = draft;
  if (save.kind === "conflict" || save.kind === "error") return <p role="alert">{save.message}</p>;
  const text = save.kind === "saving" ? "Saving…" : unsaved ? "Not saved yet." : save.kind === "saved" ? "Saved." : "";
  return <p role="status">{text}</p>;
}
