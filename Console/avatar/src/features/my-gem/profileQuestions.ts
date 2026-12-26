import { z } from "zod";
import catalog from "../../../../../schemas/gem-life/profile/questions.json";

/** The survey's own questions, so the survey and Create My Gem can't differ (#632). */
const question = z.object({
  id: z.string(),
  section: z.string(),
  field: z.string(),
  type: z.enum(["text", "long", "date", "single", "multi"]),
  prompt: z.string(),
  help: z.string(),
  why: z.string(),
  privacy: z.enum(["shown", "private"]),
  options: z.array(z.object({ value: z.string(), label: z.string(), swatch: z.string().optional() })).default([]),
  max: z.number().int().positive().optional(),
  other: z.boolean().default(false),
});

const questionCatalog = z.object({
  version: z.string(),
  other_separators: z.array(z.string().length(1)).min(1),
  sections: z.array(z.object({ id: z.string(), title: z.string(), intro: z.string() })),
  questions: z.array(question),
});

export type ProfileQuestion = z.infer<typeof question>;

const parsed = questionCatalog.parse(catalog);

/** The schema version saves are written with. */
export const profileVersion = parsed.version;

/** Health belongs to the Health and Wellness room and privacy has no screen yet; saving keeps both as they are. */
const sectionsHere = ["look", "you", "culture", "life", "home"];

/** Companions have their own table, so their survey question is replaced by the companion list. */
export const companionsField = "home.companions";

export const profileSections = sectionsHere.map((id) => {
  const section = parsed.sections.find((item) => item.id === id);
  if (!section) throw new Error(`questions.json has no ${id} section.`);
  return { ...section, questions: parsed.questions.filter((item) => item.section === id) };
});

/** Says who can see a section's answers, from its questions. */
export function sectionPrivacy(questions: ProfileQuestion[]): string {
  if (questions.every((item) => item.privacy === "private")) return "Private: kept in your profile only.";
  if (questions.every((item) => item.privacy === "shown")) return "These answers may show on screen.";
  return "Some answers may show on screen. The ones marked Private stay in your profile only.";
}

/** Splits typed "other" answers where the survey says to: at semicolons and new lines, so one may contain a comma. */
export const splitOtherAnswers = (text: string) => {
  const parts = parsed.other_separators.reduce((items, mark) => items.flatMap((item) => item.split(mark)), [text]);
  return [...new Set(parts.map((item) => item.trim()).filter(Boolean))];
};
