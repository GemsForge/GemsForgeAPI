import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  api,
  APIError,
  type GemLook,
  type GemProfile,
  type ProfileAnswer,
  type ProfileSection,
} from "@gemsforge/engine/api";
import { presentError } from "@gemsforge/engine/components/errorPresentation";
import { gemProfileQueryKeys, useGemLookQuery, useGemProfileQuery } from "@gemsforge/engine/data/gemProfileQueries";
import { profileVersion } from "./profileQuestions";

/** Unsaved answers by field, such as `you.pronouns`. Null clears the answer. */
type Edits = Record<string, ProfileAnswer | null>;
type SaveState = { kind: "idle" | "saving" | "saved" } | { kind: "conflict" | "error"; message: string };

const isLook = (field: string) => field.startsWith("look.");
const isEmpty = (answer: ProfileAnswer) => (typeof answer === "string" ? !answer.trim() : answer.length === 0);

/** Lays edits over saved sections. Everything not edited, including sections with no screen here, is kept. */
function withEdits(sections: Record<string, ProfileSection>, edits: Edits): Record<string, ProfileSection> {
  const next = structuredClone(sections);
  for (const [field, answer] of Object.entries(edits)) {
    const [section, id] = field.split(".");
    next[section] ??= {};
    if (answer === null) delete next[section][id];
    else next[section][id] = answer;
  }
  return next;
}

/**
 * Create My Gem's answers (#632). Look and facts are two requests to two tables, so one can save when the
 * other fails. Edits stay here until their own save succeeds. After a conflict they sit on top of the
 * newer saved copy, ready to save again or discard.
 */
export function useProfileDraft() {
  const client = useQueryClient();
  const profile = useGemProfileQuery();
  const look = useGemLookQuery();
  const [edits, setEdits] = useState<Edits>({});
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const unsaved = Object.keys(edits).length > 0;

  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const saved: Record<string, ProfileSection> | undefined =
    profile.data && look.data ? { ...profile.data.sections, look: look.data.look } : undefined;
  const sections = saved && withEdits(saved, edits);

  const answer = (field: string): ProfileAnswer | undefined => {
    const [section, id] = field.split(".");
    return sections?.[section]?.[id];
  };

  const change = (field: string, next: ProfileAnswer) => {
    const [section, id] = field.split(".");
    const value = isEmpty(next) ? null : next;
    setSave({ kind: "idle" });
    setEdits((current) => {
      const { [field]: _previous, ...rest } = current;
      const unchanged = JSON.stringify(saved?.[section]?.[id] ?? null) === JSON.stringify(value);
      return unchanged ? rest : { ...rest, [field]: value };
    });
  };

  /** Saves one table. The edits it carried are dropped only if they were not changed again meanwhile. */
  const saveTable = async (submitted: Edits, key: readonly string[], send: () => Promise<GemProfile | GemLook>) => {
    if (Object.keys(submitted).length === 0) return;
    try {
      client.setQueryData(key, await send());
      setEdits((current) =>
        Object.fromEntries(Object.entries(current).filter(([field, value]) => submitted[field] !== value)),
      );
    } catch (error) {
      if (error instanceof APIError && error.status === 409) client.setQueryData(key, error.details);
      throw error;
    }
  };

  const saveAll = async () => {
    if (!profile.data || !look.data || !unsaved || save.kind === "saving") return;
    const lookEdits = Object.fromEntries(Object.entries(edits).filter(([field]) => isLook(field)));
    const factEdits = Object.fromEntries(Object.entries(edits).filter(([field]) => !isLook(field)));
    const { sections: facts, revision } = profile.data;
    const { look: savedLook, revision: lookRevision } = look.data;
    setSave({ kind: "saving" });
    const results = await Promise.allSettled([
      saveTable(lookEdits, gemProfileQueryKeys.look, () =>
        api.saveGemLook({
          schemaVersion: profileVersion,
          look: withEdits({ look: savedLook }, lookEdits).look,
          baseRevision: lookRevision,
        }),
      ),
      saveTable(factEdits, gemProfileQueryKeys.profile, () =>
        api.saveGemProfile({
          schemaVersion: profileVersion,
          sections: withEdits(facts, factEdits),
          baseRevision: revision,
        }),
      ),
    ]);
    const errors = results.flatMap((result) => (result.status === "rejected" ? [result.reason as unknown] : []));
    if (errors.length === 0) return setSave({ kind: "saved" });
    const conflict = errors.every((error) => error instanceof APIError && error.status === 409);
    setSave(
      conflict
        ? {
            kind: "conflict",
            message:
              "Your profile was changed somewhere else. Your edits are kept here, on top of the newer copy. Save again to keep them.",
          }
        : { kind: "error", message: `Not saved. ${presentError(errors[0]).message} Your edits are kept here.` },
    );
  };

  const discard = () => {
    setEdits({});
    setSave({ kind: "idle" });
  };

  return { profile, look, ready: Boolean(saved), answer, change, saveAll, discard, unsaved, save };
}
