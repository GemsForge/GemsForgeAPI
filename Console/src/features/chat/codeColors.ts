import { common, createLowlight } from "lowlight";

/** What a piece of code is. The theme has a color for each: `--gem-code-keyword` and so on. */
export type CodeToken =
  "comment" | "keyword" | "string" | "number" | "function" | "type" | "punctuation" | "added" | "removed";

/** The library's names for pieces of code, grouped as the page editor groups them, so code looks the same in both. */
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

const library = createLowlight(common);

/** Longer code stays plain, because an answer is colored again with each word that arrives. */
const longest = 20_000;
/** Some languages' rules take seconds over one very long run of letters, such as a picture saved as text. */
const longRun = /[\w+/=]{2000}/;

export interface CodePiece {
  text: string;
  token: CodeToken | null;
}

type Found = ReturnType<typeof library.highlight>["children"][number];

/** The code in pieces, in order. Together they are exactly the code. An unknown language is one plain piece. */
export function colorCode(language: string, code: string): CodePiece[] {
  const name = language.toLowerCase();
  if (!library.registered(name) || code.length > longest || longRun.test(code)) return [{ text: code, token: null }];
  const pieces: CodePiece[] = [];
  const visit = (node: Found, around: CodeToken | null) => {
    if (node.type === "text") pieces.push({ text: node.value, token: around });
    if (node.type !== "element") return;
    const names = [node.properties.className ?? []].flat().map((item) => String(item).replace(/^hljs-/, ""));
    // The library's last name is the closest one: a title that is a class, a variable of the language.
    const known = names.reverse().find((item) => tokens.has(item));
    const token = known === undefined ? around : (tokens.get(known) ?? null);
    for (const child of node.children) visit(child, token);
  };
  for (const node of library.highlight(name, code).children) visit(node, null);
  return pieces;
}
