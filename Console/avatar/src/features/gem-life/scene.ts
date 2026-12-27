import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { placePathText } from "@gemsforge/engine/data/placeQueries";
import type { Place } from "@gemsforge/engine/types";
import { assetPath, fetchGemLifeFile, slug } from "./assets";

const label = z.string().min(1).max(80);
/** The ID of one of the owner's places (#709). */
const placeID = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);

/** What an object or shortcut opens. Every kind ends in a Console route; see `actionPath`. */
const action = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("route"), to: z.string().regex(/^\/[A-Za-z0-9/_\-:.?=&]*$/) }),
  z.object({ kind: z.literal("scene"), scene: slug }),
  z.object({ kind: z.literal("panel"), binding: z.object({ table: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/) }) }),
]);

const clock = z.object({
  type: z.literal("clock"),
  id: slug,
  show: z.enum(["time", "date", "date-time"]).default("date-time"),
});
const shortcut = z.object({ type: z.literal("shortcut"), id: slug, label, action });

const sceneSchema = z.object({
  schema_version: z.literal("1.0.0"),
  id: slug,
  title: label,
  description: z.string().max(200).optional(),
  backgrounds: z.object({
    desktop: z.object({ relative_path: assetPath }),
    phone: z.object({ relative_path: assetPath }),
  }),
  hotspots: z.object({ relative_path: assetPath }).optional(),
  avatar: z.object({ outfit: slug.optional(), mode: z.enum(["live", "still"]).default("still") }).optional(),
  objects: z
    .array(z.object({ id: slug, label, hint: z.string().max(120).optional(), action, place: placeID.optional() }))
    .min(1),
  // Widgets that read a saved view (list, focus, moodlets, measure) need a view id from the owner's own
  // database, so the files shipped with the Console use only these two (#630).
  hud: z.object({
    top_bar: z.array(z.discriminatedUnion("type", [clock, shortcut])).max(3),
    panel: z.array(shortcut).max(8),
  }),
});

const fraction = z.number().min(0).max(1);
const cameraHotspots = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  objects: z.array(
    z.object({
      id: slug,
      bbox: z.tuple([fraction, fraction, fraction, fraction]),
      place: placeID.or(z.literal("")).optional(),
    }),
  ),
});
const hotspotsSchema = z.object({
  scene: slug,
  cameras: z.object({ desktop: cameraHotspots.optional(), phone: cameraHotspots.optional() }),
});

export type Scene = z.infer<typeof sceneSchema>;
export type SceneObject = Scene["objects"][number];
export type SceneAction = SceneObject["action"];
export type SceneCamera = "desktop" | "phone";
export type SceneHotspots = z.infer<typeof hotspotsSchema>;

export const parseScene = (data: unknown): Scene => sceneSchema.parse(data);
export const parseHotspots = (data: unknown): SceneHotspots => hotspotsSchema.parse(data);
export const scenePath = (sceneID: string) => `gem-life/${sceneID}/scene.json`;

/** Console route of each scene. A scene id that isn't here can't be opened, so tests check the shipped files. */
export const sceneRoutes: Readonly<Record<string, string>> = {
  "my-space": "/my-space",
  "create-my-gem": "/my-gem",
};

/** The route an action opens. A panel opens its table's own page, so records are never copied into a room. */
export function actionPath(target: SceneAction): string {
  if (target.kind === "route") return target.to;
  if (target.kind === "panel") return `/schema/${encodeURIComponent(target.binding.table)}`;
  return sceneRoutes[target.scene] ?? "/";
}

export interface LoadedScene {
  scene: Scene;
  /** Null when the scene has none or they can't be read; the room then shows its objects as chips. */
  hotspots: SceneHotspots | null;
}

/**
 * Makes each object that stands for one of the owner's places open that place (#709). The place that names
 * the object comes first, then the scene file's `place`, then the hotspot's. A place that isn't there any
 * more is passed over, so the object keeps what it opened before.
 */
export function withPlaces({ scene, hotspots }: LoadedScene, places: readonly Place[]): LoadedScene {
  const areas = [hotspots?.cameras.desktop, hotspots?.cameras.phone].flatMap((camera) => camera?.objects ?? []);
  const objects = scene.objects.map((object) => {
    const named = [object.place, ...areas.filter((area) => area.id === object.id).map((area) => area.place)];
    const place =
      places.find((item) => item.sceneID === scene.id && item.sceneObjectID === object.id) ??
      named.map((id) => places.find((item) => item.placeID === id)).find(Boolean);
    if (!place) return object;
    return {
      ...object,
      label: `${object.label.split(" · ")[0]} · ${place.name}`,
      hint: placePathText(place.path),
      action: { kind: "route" as const, to: `/places/${encodeURIComponent(place.placeID)}` },
    };
  });
  return { scene: { ...scene, objects }, hotspots };
}

async function fetchScene(sceneID: string, signal: AbortSignal): Promise<LoadedScene> {
  const scene = await fetchGemLifeFile(scenePath(sceneID), parseScene, signal);
  if (!scene.hotspots) return { scene, hotspots: null };
  try {
    return { scene, hotspots: await fetchGemLifeFile(scene.hotspots.relative_path, parseHotspots, signal) };
  } catch (error) {
    if (signal.aborted) throw error;
    return { scene, hotspots: null };
  }
}

export function useSceneQuery(sceneID: string) {
  return useQuery({ queryKey: ["gem-life", "scene", sceneID], queryFn: ({ signal }) => fetchScene(sceneID, signal) });
}
