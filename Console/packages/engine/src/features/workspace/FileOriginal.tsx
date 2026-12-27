import { useLayoutEffect, useRef, useState } from "react";
import { GemButton, GemTextField } from "@gemsforge/ui-tamagui";
import { APIError } from "../../api";
import { hasNativeHost } from "../../bridge";
import { useFileSourceMutation, useFileSourceQuery, type FileSourceChange } from "../../data/fileQueries";
import type { FileSource } from "../../types";
import { FileKeptAt } from "./FileKeptAt";
import { WorkspaceDialog } from "./WorkspaceDialog";

const messageOf = (error: unknown) =>
  error instanceof APIError && error.status !== 500 ? error.message : "That didn't work. Try again.";

const day = (date: string) => new Date(date).toLocaleDateString(undefined, { dateStyle: "medium" });

/** What is known about whether the original is still in its place. */
function statusOf(source: FileSource): string {
  const seen = source.lastSeenAt ? `Last seen ${day(source.lastSeenAt)}.` : "";
  if (source.checkResult === "missing") return `Missing: it isn't there any more. ${seen}`.trim();
  if (source.checkResult === "moved") return "Moved. It is now here:";
  if (source.kind === "mac" && !seen) return "Not checked yet.";
  return seen;
}

function Breadcrumb({ steps, label }: { steps: string[]; label: string }) {
  return (
    <ol className="file-original-place" aria-label={label}>
      {steps.map((step, index) => (
        <li key={index}>{step}</li>
      ))}
    </ol>
  );
}

/**
 * Where a file's original lives, on the Mac, in Google Drive or on the web, and the ways to get to it (#708).
 * The path or link comes from the file's own `source` route and goes nowhere else.
 */
export function FileOriginal({ fileID, name }: { fileID: string; name: string }) {
  const query = useFileSourceQuery(fileID);
  const change = useFileSourceMutation(fileID);
  const [draft, setDraft] = useState<string | null>(null);
  const region = useRef<HTMLElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const isEditing = draft !== null;
  const wasEditing = useRef(false);
  // The button that was pressed may be gone by now. A dialog must not lose the keyboard, and a record's
  // field closes when the focus leaves it, so this runs before the browser says that it did.
  useLayoutEffect(() => {
    if (isEditing) {
      if (!wasEditing.current) field.current?.focus();
    } else if (
      document.activeElement === document.body &&
      (wasEditing.current || (!change.isIdle && !change.isPending))
    )
      region.current?.focus();
    wasEditing.current = isEditing;
  }, [isEditing, change.isIdle, change.isPending]);

  if (query.isPending) return <p className="file-original">Loading where the original is…</p>;
  if (query.isError)
    return (
      <div className="file-original">
        <p role="alert">Where the original is could not be loaded.</p>
        <GemButton density="compact" tone="secondary" onClick={() => void query.refetch()}>
          Try again
        </GemButton>
      </div>
    );

  const source = query.data;
  // A disabled button would lose the focus, so a press during a request is left out instead.
  const run = (next: FileSourceChange, onSuccess?: () => void) => {
    if (!change.isPending) change.mutate(next, { onSuccess });
  };
  const save = (location: string) => run({ action: "save", location }, () => setDraft(null));
  const edit = (text: string | null) => {
    change.reset();
    setDraft(text);
  };
  const button = (label: string, onClick: () => void) => (
    <GemButton density="compact" tone="secondary" onClick={onClick}>
      {label}
    </GemButton>
  );
  return (
    <section
      ref={region}
      tabIndex={-1}
      className="file-original"
      aria-label={`Original of ${name}`}
      aria-busy={change.isPending}
    >
      <h3>Original</h3>
      <div aria-live="polite">
        {source.kind === "none" ? (
          <p>Its place isn't known.</p>
        ) : (
          <>
            <Breadcrumb steps={source.breadcrumb} label="Where the original is" />
            <p>{statusOf(source)}</p>
            {source.movedToBreadcrumb ? <Breadcrumb steps={source.movedToBreadcrumb} label="Where it is now" /> : null}
          </>
        )}
      </div>
      {change.isError ? <p role="alert">{messageOf(change.error)}</p> : null}
      {draft === null ? (
        <div className="file-original-actions">
          {source.movedTo ? button("Use the new place", () => save(source.movedTo!)) : null}
          {source.kind === "mac" && hasNativeHost()
            ? button("Reveal in Finder", () => run({ action: "reveal" }))
            : null}
          {source.kind === "mac" ? button("Still there?", () => run({ action: "check" })) : null}
          {source.kind === "drive" || source.kind === "web" ? (
            <GemButton asChild density="compact" tone="secondary">
              <a href={source.location!} target="_blank" rel="noopener noreferrer">
                {source.kind === "drive" ? "Open in Drive" : "Open link"}
              </a>
            </GemButton>
          ) : null}
          {button(source.kind === "none" ? "Add its place" : "Change", () => edit(source.location ?? ""))}
          {source.kind === "none" ? null : button("Forget", () => run({ action: "remove" }))}
        </div>
      ) : (
        // Not a form: the file may already be inside one.
        <div className="file-original-edit">
          <GemTextField
            ref={field}
            label="Full path or web link"
            value={draft}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            onChange={(event) => setDraft((event.target as unknown as HTMLInputElement).value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              if (draft.trim()) save(draft);
            }}
          />
          <p>In the Finder, select the file and press ⌥⌘C to copy its path.</p>
          <div className="file-original-actions">
            <GemButton density="compact" disabled={!draft.trim()} onClick={() => save(draft)}>
              Save
            </GemButton>
            {button("Cancel", () => edit(null))}
          </div>
        </div>
      )}
    </section>
  );
}

/** Gives a page editor's Image and File blocks "Where the original is…", and the dialog it opens. */
export function useFileOriginalDialog() {
  const [file, setFile] = useState<{ fileID: string; name: string } | null>(null);
  return {
    fileAction: { label: "Where the original is…", run: setFile },
    dialog: file ? (
      <WorkspaceDialog title={file.name} description="Where this file came from." onClose={() => setFile(null)}>
        <FileOriginal key={file.fileID} fileID={file.fileID} name={file.name} />
        <FileKeptAt key={`${file.fileID}-place`} fileID={file.fileID} name={file.name} />
      </WorkspaceDialog>
    ) : null,
  };
}
