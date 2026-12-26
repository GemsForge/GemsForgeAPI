import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { assetPath, fetchGemLifeFile, slug } from "../gem-life/assets";

/**
 * The avatar manifest (`avatar.schema.json` in /schemas/gem-life, #627). The schema is the full
 * contract and tests check the shipped file against it; this parser guards only what the Console reads.
 */
const asset = z.object({ relative_path: assetPath });

const avatarManifestSchema = z
  .object({
    schema_version: z.literal("1.0.0"),
    alt_text: z.string().min(1),
    /** The look the model was made from. Placeholder models have none. */
    built_for_look: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
    default_outfit: slug,
    outfits: z
      .array(
        z.object({
          id: slug,
          label: z.string().min(1),
          model: z.object({ relative_path: assetPath.regex(/\.glb$/) }),
          still: asset,
          scenes: z.array(slug).optional(),
          /** The outfit drawn for a room, by scene id (#776). Rooms without one show the still. */
          room_pictures: z.record(slug, z.object({ desktop: asset, phone: asset })).optional(),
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

export const parseAvatarManifest = (data: unknown): AvatarManifest => avatarManifestSchema.parse(data);

export function useAvatarManifestQuery() {
  return useQuery({
    queryKey: ["gem-life", "avatar-manifest"],
    queryFn: ({ signal }) => fetchGemLifeFile(avatarManifestPath, parseAvatarManifest, signal),
  });
}
