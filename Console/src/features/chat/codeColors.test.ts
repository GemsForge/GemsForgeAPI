import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { colorCode, type CodeToken } from "./codeColors";

const text = (language: string, code: string) =>
  colorCode(language, code)
    .map((piece) => piece.text)
    .join("");
const found = (language: string, code: string, token: CodeToken) =>
  colorCode(language, code)
    .filter((piece) => piece.token === token)
    .map((piece) => piece.text);

describe("colorCode", () => {
  it.each([
    ["ts", 'const seeds = "beans"; // sow', ["const"]],
    ["cs", 'public string Seeds => "beans"; // sow', ["public"]],
    ["swift", 'let seeds = "beans" // sow', ["let"]],
    ["sql", "SELECT Name FROM Seeds WHERE Bed = 'north' -- sow", ["SELECT", "FROM", "WHERE"]],
    ["sh", 'if true; then echo "beans"; fi # sow', ["if", "then", "fi"]],
    ["SQL", "SELECT 1", ["SELECT"]],
  ])("colors %s and keeps its text", (language, code, keywords) => {
    expect(found(language, code, "keyword")).toEqual(expect.arrayContaining(keywords));
    expect(text(language, code)).toBe(code);
  });

  it.each([
    ["html", '<b class="bed">Beans</b>'],
    ["css", ".bed { color: green; }"],
    ["json", '{ "bed": 4, "sown": true }'],
    ["diff", "-peas\n+beans"],
  ])("colors %s and keeps its text", (language, code) => {
    expect(colorCode(language, code).some((piece) => piece.token)).toBe(true);
    expect(text(language, code)).toBe(code);
  });

  it.each([
    ["an unknown language", "gardening", "sow beans"],
    ["very long code", "ts", "const a = 1;\n".repeat(2000)],
    ["a very long run of letters", "ts", `const a = "${"x".repeat(2500)}"`],
  ])("leaves %s plain", (_, language, code) => {
    expect(colorCode(language, code)).toEqual([{ text: code, token: null }]);
  });

  it("has readable colors: at least 4.5:1 on the block's background", () => {
    const css = readFileSync(resolve("packages/engine/src/styles.css"), "utf8");
    const light = (name: string) => {
      const hex = new RegExp(`--gem-code-${name}: #([0-9a-f]{6});`).exec(css)![1];
      const [r, g, b] = [0, 2, 4]
        .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
        .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const names = "text comment keyword string number function type punctuation added removed".split(" ");
    for (const name of names) expect((light("bg") + 0.05) / (light(name) + 0.05), name).toBeGreaterThanOrEqual(4.5);
  });
});
