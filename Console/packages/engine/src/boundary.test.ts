import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { describe, expect, it } from "vitest";

const engine = resolve(process.cwd(), "packages/engine/src");
const imported =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\bmock\s*\(\s*|\bimportActual(?:<[^>]*>)?\s*\(\s*|@import\s+)["']([^"']+)["']/g;

/** Every import in a source file, static, dynamic, mocked or in CSS. */
function importsIn(source: string) {
  return [...source.matchAll(imported)].map((match) => match[1]);
}

/** Whether an import, seen from a folder of the engine, leads to an app instead of the engine or a package. */
function reachesAnApp(specifier: string, folder: string) {
  if (specifier.startsWith(".")) return !`${resolve(folder, specifier)}${sep}`.startsWith(`${engine}${sep}`);
  return specifier.startsWith("/") || specifier.startsWith("src/");
}

// The apps depend on the engine, never the other way round, so either app can change alone (#780).
describe("engine boundary", () => {
  it("imports nothing from an app", () => {
    const files = readdirSync(engine, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.(tsx?|css)$/.test(file) && file !== "boundary.test.ts")
      .map((file) => join(engine, file));
    expect(files.length).toBeGreaterThan(100);
    const escapes = files.flatMap((file) =>
      importsIn(readFileSync(file, "utf8"))
        .filter((specifier) => reachesAnApp(specifier, dirname(file)))
        .map((specifier) => `${file.slice(engine.length + 1)} imports ${specifier}`),
    );
    expect(escapes).toEqual([]);
  });

  it("notices each way of importing an app's file", () => {
    const folder = join(engine, "features/workspace");
    const app = "../../../../../src/App";
    expect(existsSync(resolve(folder, `${app}.tsx`))).toBe(true);
    const lines = [
      `import { App } from "${app}";`,
      `import "${app}";`,
      `const load = () => import("${app}");`,
      `vi.mock("${app}");`,
      `@import "${app}";`,
    ];
    for (const line of lines) {
      expect(
        importsIn(line).filter((specifier) => reachesAnApp(specifier, folder)),
        line,
      ).toEqual([app]);
    }
    expect(reachesAnApp("./PageBlocks", folder)).toBe(false);
    expect(reachesAnApp("../../api", folder)).toBe(false);
    expect(reachesAnApp("react", folder)).toBe(false);
  });
});
