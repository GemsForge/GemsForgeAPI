import { useId, useState } from "react";
import type { ProfileAnswer } from "@gemsforge/engine/api";
import { splitOtherAnswers, type ProfileQuestion } from "./profileQuestions";

export interface QuestionFieldProps {
  question: ProfileQuestion;
  value: ProfileAnswer | undefined;
  onChange: (answer: ProfileAnswer) => void;
}

function PrivacyTag({ privacy }: Pick<ProfileQuestion, "privacy">) {
  return <span className="gem-question-tag">{privacy === "private" ? "Private" : "May show on screen"}</span>;
}

/** One survey question as native controls. Every question is optional, so every answer can be cleared. */
export function QuestionField({ question, value, onChange }: QuestionFieldProps) {
  const id = useId();
  const hint = [question.help, question.why].filter(Boolean).join(" ");
  const describedBy = hint ? `${id}-hint` : undefined;
  const help = hint ? (
    <p id={describedBy} className="gem-question-help">
      {hint}
    </p>
  ) : null;

  if (question.type === "single" || question.type === "multi") {
    return (
      <fieldset className="gem-question" aria-describedby={describedBy}>
        <legend>
          {question.prompt} <PrivacyTag privacy={question.privacy} />
        </legend>
        {help}
        <Choices question={question} value={value} onChange={onChange} />
      </fieldset>
    );
  }

  const text = typeof value === "string" ? value : "";
  const shared = { id, value: text, "aria-describedby": describedBy };
  return (
    <div className="gem-question">
      <label htmlFor={id}>{question.prompt}</label> <PrivacyTag privacy={question.privacy} />
      {help}
      {question.type === "long" ? (
        <textarea {...shared} rows={5} maxLength={2000} onChange={(event) => onChange(event.target.value)} />
      ) : question.type === "date" ? (
        <input {...shared} type="date" onChange={(event) => onChange(event.target.value)} />
      ) : (
        <input {...shared} type="text" maxLength={300} onChange={(event) => onChange(event.target.value)} />
      )}
    </div>
  );
}

function Choices({ question, value, onChange }: QuestionFieldProps) {
  const name = useId();
  const multi = question.type === "multi";
  const known = new Set(question.options.map((option) => option.value));
  const picked = value === undefined ? [] : typeof value === "string" ? [value] : value;
  const others = picked.filter((item) => !known.has(item));
  const full = question.max !== undefined && picked.length >= question.max;
  const answer = (items: string[]) => onChange(multi ? items : (items.at(-1) ?? ""));

  return (
    <>
      {question.max ? <p className="gem-question-help">{`${picked.length} of ${question.max} picked.`}</p> : null}
      <div className="gem-choices">
        {question.options.map((option) => {
          const checked = picked.includes(option.value);
          return (
            <label key={option.value} className="gem-choice">
              <input
                type={multi ? "checkbox" : "radio"}
                name={name}
                checked={checked}
                disabled={multi && full && !checked}
                onChange={() =>
                  answer(
                    !multi
                      ? [option.value]
                      : checked
                        ? picked.filter((item) => item !== option.value)
                        : [...picked, option.value],
                  )
                }
              />
              {option.swatch ? <span className="gem-swatch" style={{ background: option.swatch }} /> : null}
              {option.label}
            </label>
          );
        })}
      </div>
      {question.other ? (
        <OtherAnswers
          multi={multi}
          others={others}
          onChange={(typed) => answer(multi ? [...picked.filter((item) => known.has(item)), ...typed] : typed)}
        />
      ) : null}
      {picked.length > 0 ? (
        <button
          type="button"
          className="gem-room-button"
          aria-label={`Clear: ${question.prompt}`}
          onClick={() => answer([])}
        >
          Clear
        </button>
      ) : null}
    </>
  );
}

/** Keeps the typed text while its parsed answers still match, so a trailing separator isn't eaten mid-word. */
function OtherAnswers({
  multi,
  others,
  onChange,
}: {
  multi: boolean;
  others: string[];
  onChange: (typed: string[]) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState("");
  const parse = (text: string) => (multi ? splitOtherAnswers(text) : [text.trim()].filter(Boolean));
  const text = parse(draft).join("\n") === others.join("\n") ? draft : others.join("\n");
  const change = (next: string) => {
    setDraft(next);
    onChange(parse(next));
  };
  return (
    <div className="gem-question-other">
      <label htmlFor={id}>
        {multi ? "Something else? One per line, or separated by semicolons" : "Something else?"}
      </label>
      {multi ? (
        <textarea id={id} rows={2} value={text} onChange={(event) => change(event.target.value)} />
      ) : (
        <input id={id} type="text" value={text} onChange={(event) => change(event.target.value)} />
      )}
    </div>
  );
}
