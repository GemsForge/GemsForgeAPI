import { createElement } from "react";
import {
  BookOpenText,
  Dumbbell,
  Footprints,
  GlassWater,
  HeartPulse,
  Moon,
  Pill,
  Scale,
  Target,
  Utensils,
  type LucideIcon,
} from "lucide-react";

const icons: readonly [RegExp, LucideIcon][] = [
  [/\b(water|drink|hydrat\w*)\b/i, GlassWater],
  [/\b(walk\w*|steps?|runs?|running|movement|moved|hik\w*)\b/i, Footprints],
  [/\b(sleep|slept|nap|bedtime|rest|rested)\b/i, Moon],
  [/\b(heart|pulse|blood pressure)\b/i, HeartPulse],
  [/\b(gym|workout|exercise\w*|stretch\w*|yoga|strength)\b/i, Dumbbell],
  [/\b(read|reading|books?|chapters?|stud(y|ied)|journal\w*)\b/i, BookOpenText],
  [/\b(meals?|breakfast|lunch|dinner|ate|cooked|calories|protein)\b/i, Utensils],
  [/\b(medicine|medication|meds|vitamins?|pills?)\b/i, Pill],
  [/\bweight\b/i, Scale],
  [/\b(goals?|targets?)\b/i, Target],
];

/**
 * A small picture for something the owner named, such as a chip or a measure (#836). It is picked from the
 * name's own words and is decoration only: the name always carries the meaning, so a wrong or plain one misleads nobody.
 */
export function RecordIcon({ name, fallback }: { name: string; fallback: LucideIcon }) {
  const icon = icons.find(([words]) => words.test(name))?.[1] ?? fallback;
  return createElement(icon, { size: 18, "aria-hidden": true });
}
