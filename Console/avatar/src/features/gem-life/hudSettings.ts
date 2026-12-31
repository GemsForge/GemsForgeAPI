import { z } from "zod";
import type { AppBlockChanges, EditorBlock } from "@gemsforge/editor";
import { slug } from "./assets";

/**
 * The HUD widgets a block keeps in `props.hud` (#836), in the shape of `schemas/gem-life/hud.schema.json`.
 * They name the owner's own saved views, so they can't ship in a room's `scene.json`.
 */
const viewBinding = z.object({ table: z.string().min(1), view_id: z.string().min(1) });

const focusSchema = z.object({
  type: z.literal("focus"),
  id: slug,
  title: z.string().min(1).max(80),
  binding: viewBinding,
});

export const moodletLimits = { items: 6, label: 24 } as const;
const moodletsSchema = z.object({
  type: z.literal("moodlets"),
  id: slug,
  items: z
    .array(
      z.object({
        id: slug,
        label: z.string().min(1).max(moodletLimits.label),
        source: z.enum(["measured", "you-logged"]),
        only_today: z.boolean().default(false),
        binding: viewBinding,
      }),
    )
    .min(1)
    .max(moodletLimits.items),
});

export type FocusWidget = z.infer<typeof focusSchema>;
export type MoodletsWidget = z.infer<typeof moodletsSchema>;
export type Moodlet = MoodletsWidget["items"][number];

type Props = Pick<EditorBlock, "props">;

/** The block's widget, or null when it has none that can be read; the block then asks for one. */
export const readFocus = ({ props }: Props): FocusWidget | null => focusSchema.safeParse(props.hud).data ?? null;
export const readMoodlets = ({ props }: Props): MoodletsWidget | null =>
  moodletsSchema.safeParse(props.hud).data ?? null;

/** Keeps the block's other props, such as its size on the page. */
export const writeHud = ({ props }: Props, hud: FocusWidget | MoodletsWidget): AppBlockChanges => ({
  props: { ...props, hud },
});
