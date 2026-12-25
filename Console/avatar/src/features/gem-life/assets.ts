import { z } from "zod";

/**
 * Shared pieces for reading Gem Life files (/schemas/gem-life). The JSON Schemas are the full contract
 * and tests check every shipped file against them; these parsers guard only what the Console reads.
 */
export const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);

/** A relative path from the app's base: never absolute, a URL or a parent folder. */
export const assetPath = z.string().regex(/^(?!\/)(?!.*\.\.\/)[A-Za-z0-9._\-/]+$/);

/** Turns a manifest's relative path into a URL under the app's base path. */
export const gemLifeAssetUrl = (relativePath: string) => `${import.meta.env.BASE_URL}${relativePath}`;

/** Reads a static Gem Life JSON file. It sits beside the app's own assets, so it needs no session token. */
export async function fetchGemLifeFile<T>(
  relativePath: string,
  parse: (data: unknown) => T,
  signal: AbortSignal,
): Promise<T> {
  const response = await fetch(gemLifeAssetUrl(relativePath), { signal, cache: "no-cache" });
  if (!response.ok) throw new Error(`${relativePath} returned ${response.status}.`);
  return parse(await response.json());
}
