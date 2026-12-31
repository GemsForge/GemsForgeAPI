import { Dumbbell, Gem, Sofa } from "lucide-react";
import type { AvatarBlockName } from "@gemsforge/engine/features/workspace/avatarBlocks";

export interface AvatarScreenDefinition {
  /** Also names the screen's page: see `screenCover`. */
  id: string;
  title: string;
  /** The name under its icon in the phone menu. Words from `title`, so voice control finds it by either. */
  shortTitle: string;
  description: string;
  path: string;
  icon: typeof Gem;
  /** What the screen shows until the owner arranges it, with each block's columns of 12. */
  blocks: readonly { name: AvatarBlockName; width: number }[];
}

/** The rooms, in the order the shell lists them. Each is a page of blocks (#675). */
export const avatarScreens: readonly AvatarScreenDefinition[] = [
  {
    id: "my-space",
    title: "My Space",
    shortTitle: "My Space",
    description: "Your living room. Pick an object to open what it stands for.",
    path: "/my-space",
    icon: Sofa,
    blocks: [
      { name: "room", width: 9 },
      { name: "today", width: 3 },
      { name: "focus", width: 5 },
      { name: "moodlets", width: 4 },
      { name: "numbers", width: 3 },
    ],
  },
  {
    id: "my-gem",
    title: "Create My Gem",
    shortTitle: "My Gem",
    description: "Choose your look and say who you are. Every question is optional.",
    path: "/my-gem",
    icon: Gem,
    blocks: [{ name: "my-gem", width: 12 }],
  },
  {
    id: "health-wellness",
    title: "Health and Wellness",
    shortTitle: "Health",
    description: "What you logged and the targets you set. Nothing here is scored or medical advice.",
    path: "/health-wellness",
    icon: Dumbbell,
    blocks: [
      { name: "wellness-today", width: 7 },
      { name: "wellness-add", width: 5 },
    ],
  },
];

/** The cover that marks a workspace page as this screen's arrangement. */
export const screenCover = (screen: Pick<AvatarScreenDefinition, "id">) => `gem-life/${screen.id}`;
