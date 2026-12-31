import { Link } from "react-router-dom";
import type { AppBlockSize, EditorBlock } from "@gemsforge/editor";

/** The API's kind for a block that shows live data. `props.avatar` says which avatar block it is, as `props.card` does for a card. */
export const avatarBlockKind = "Metric";

/** What the avatar app draws in a page (#675), and the screen each block belongs to. */
export const avatarBlockNames = {
  room: { name: "Room", size: "L", path: "/my-space" },
  today: { name: "Today", size: "S", path: "/my-space" },
  focus: { name: "Focus", size: "S", path: "/my-space" },
  moodlets: { name: "Moodlets", size: "S", path: "/my-space" },
  numbers: { name: "Your numbers", size: "S", path: "/my-space" },
  "my-gem": { name: "Create My Gem", size: "L", path: "/my-gem" },
  "wellness-today": { name: "Wellness today", size: "M", path: "/health-wellness" },
  "wellness-add": { name: "Add to the wellness log", size: "M", path: "/health-wellness" },
} as const satisfies Record<string, { name: string; size: AppBlockSize; path: string }>;
export type AvatarBlockName = keyof typeof avatarBlockNames;

/** Which avatar block this is, or undefined for any other block. */
export function avatarBlockName({ kind, props }: Pick<EditorBlock, "kind" | "props">): AvatarBlockName | undefined {
  const { avatar } = props;
  return kind === avatarBlockKind && typeof avatar === "string" && Object.hasOwn(avatarBlockNames, avatar)
    ? (avatar as AvatarBlockName)
    : undefined;
}

/** Stands for an avatar block in the Console, so the page can still be read and arranged there. */
export function AvatarBlockStandIn({ name }: { name: AvatarBlockName }) {
  const block = avatarBlockNames[name];
  return (
    <section className="dash-card avatar-block-stand-in" aria-label={block.name}>
      <p>
        <strong>{block.name}</strong> is drawn by your avatar app. You can move, size or delete it here.
      </p>
      <Link to={block.path}>Open it in the avatar app</Link>
    </section>
  );
}
