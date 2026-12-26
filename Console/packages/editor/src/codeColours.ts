import type { createLowlight } from "lowlight";
import { findLanguage } from "./languages";

/** What a piece of code is. The theme has a colour for each. */
export type CodeToken =
  "comment" | "keyword" | "string" | "number" | "function" | "type" | "punctuation" | "added" | "removed";

/** The library's names for pieces of code, and ours. A name that isn't here looks like what is around it. */
const tokens = new Map<string, CodeToken | null>(
  Object.entries({
    comment: "comment quote",
    keyword: "keyword literal meta name selector-tag selector-pseudo template-tag section language_",
    string: "string regexp char link code",
    number: "number symbol bullet",
    function: "title function_",
    type: "type class_ built_in attr attribute property selector-class selector-id selector-attr template-variable",
    punctuation: "punctuation operator",
    added: "addition",
    removed: "deletion",
  }).flatMap(([token, names]) => names.split(" ").map((name) => [name, token as CodeToken] as const)),
);
// Code inside a string, and a function's own words, are plain again.
for (const name of ["subst", "params"]) tokens.set(name, null);

export interface ColouredRange {
  from: number;
  to: number;
  token: CodeToken;
}

/** Longer code stays plain, so typing in it never waits. */
const longest = 100_000;
/** Some languages' rules take seconds over one very long run of letters, such as a picture saved as text. */
const longRun = /[\w+/=]{2000}/;

let library: ReturnType<typeof createLowlight> | undefined;
/** Languages with the rules of every language they hold. */
const ready = new Set<string>();
/** The languages asked for so far. One whose file didn't arrive is asked for again by the next page. */
const loads = new Map<string, Promise<void>>();

async function load(id: string): Promise<void> {
  const language = findLanguage(id)!;
  const { createLowlight } = await import("lowlight");
  library ??= createLowlight();
  const all = [language, ...language.holds.flatMap((name) => findLanguage(name) ?? [])];
  const grammars = await Promise.all(all.map(async (item) => [item.id, (await item.load()).default] as const));
  for (const [name, grammar] of grammars) if (!library.registered(name)) library.register(name, grammar);
  ready.add(id);
}

/** Gets a language's rules ready. Answers whether there is something new to colour with. */
export function loadLanguage(name: string): Promise<boolean> {
  const id = findLanguage(name)?.id;
  if (!id) return Promise.resolve(false);
  let loading = loads.get(id);
  if (!loading) {
    loading = load(id);
    loads.set(id, loading);
    loading.catch(() => loads.delete(id));
  }
  return loading.then(
    () => true,
    () => false,
  );
}

export const isLanguageReady = (name: string) => ready.has(findLanguage(name)?.id ?? "");

type Piece = ReturnType<ReturnType<typeof createLowlight>["highlight"]>["children"][number];

/** The coloured pieces of some code, in order and never overlapping. Empty until its language is ready. */
export function colourCode(name: string, code: string): ColouredRange[] {
  if (!library || !isLanguageReady(name) || code.length > longest || longRun.test(code)) return [];
  const ranges: ColouredRange[] = [];
  let at = 0;
  const visit = (piece: Piece, around: CodeToken | null) => {
    if (piece.type === "text") {
      const from = at;
      at += piece.value.length;
      if (around && at > from) ranges.push({ from, to: at, token: around });
    }
    if (piece.type !== "element") return;
    const names = [piece.properties.className ?? []].flat().map((name) => String(name).replace(/^hljs-/, ""));
    // The library's last name is the closest one: a title that is a class, a variable of the language.
    const known = names.reverse().find((name) => tokens.has(name));
    const token = known === undefined ? around : (tokens.get(known) ?? null);
    for (const child of piece.children) visit(child, token);
  };
  for (const piece of library.highlight(findLanguage(name)!.id, code).children) visit(piece, null);
  return ranges;
}
