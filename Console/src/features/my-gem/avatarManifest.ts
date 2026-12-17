import { useQuery } from "@tanstack/react-query";
import { z } from "zod";

/**
 * The avatar manifest (`avatar.schema.json` in /schemas/gem-life, #627). The schema is the full
 * contract and tests check the shipped file against it; this parser guards only what the Console reads.
 */
const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const assetPath = z.string().regex(/^(?!\/)(?!.*\.\.\/)[A-Za-z0-9._\-/]+$/);
const asset = z.object({ relative_path: assetPath });

const avatarManifestSchema = z
  .object({
    schema_version: z.literal("1.0.0"),
    alt_text: z.string().min(1),
    default_outfit: slug,
    outfits: z
      .array(
        z.object({
          id: slug,
          label: z.string().min(1),
          model: z.object({ relative_path: assetPath.regex(/\.glb$/) }),
          still: asset,
          scenes: z.array(slug).optional(),
        }),
      )
      .min(1),
    viewer: z
      .object({
        camera_target_height_m: z.number().min(0).max(3).optional(),
        camera_distance_m: z.number().min(0.5).max(10).optional(),
        turntable: z.boolean().default(true),
        auto_rotate: z.boolean().default(false),
      })
      .default({ turntable: true, auto_rotate: false }),
  })
  .refine((manifest) => manifest.outfits.some((outfit) => outfit.id === manifest.default_outfit), {
    message: "default_outfit must name one of the outfits.",
  });

export type AvatarManifest = z.infer<typeof avatarManifestSchema>;
export type AvatarOutfit = AvatarManifest["outfits"][number];

export const avatarManifestPath = "gem-life/avatar/avatar.json";

/** Turns a manifest's relative path into a URL under the app's base path. */
export const gemLifeAssetUrl = (relativePath: string) => `${import.meta.env.BASE_URL}${relativePath}`;

export const parseAvatarManifest = (data: unknown): AvatarManifest => avatarManifestSchema.parse(data);

async function fetchAvatarManifest(signal: AbortSignal): Promise<AvatarManifest> {
  // A static file beside the app's own assets, so it goes without the API's bearer token.
  const response = await fetch(gemLifeAssetUrl(avatarManifestPath), { signal, cache: "no-cache" });
  if (!response.ok) throw new Error(`The avatar manifest returned ${response.status}.`);
  return parseAvatarManifest(await response.json());
}

export function useAvatarManifestQuery() {
  return useQuery({
    queryKey: ["gem-life", "avatar-manifest"],
    queryFn: ({ signal }) => fetchAvatarManifest(signal),
  });
}
