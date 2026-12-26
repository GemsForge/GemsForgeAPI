import type { AppBlocks } from "@gemsforge/editor";
import {
  avatarBlockKind,
  avatarBlockName,
  avatarBlockNames,
  type AvatarBlockName,
} from "@gemsforge/engine/features/workspace/avatarBlocks";
import { workspaceBlocks } from "@gemsforge/engine/features/workspace/workspaceBlocks";
import type { ComponentType } from "react";
import { WellnessAddBlock, WellnessTodayBlock } from "../features/health/WellnessBlocks";
import { MyGemBlock } from "../features/my-gem/MyGemBlock";
import { RoomBlock } from "../features/my-space/RoomBlock";
import { TodayPanel } from "../features/my-space/TodayPanel";

const drawings: Record<AvatarBlockName, ComponentType> = {
  room: RoomBlock,
  today: TodayPanel,
  "my-gem": MyGemBlock,
  "wellness-today": WellnessTodayBlock,
  "wellness-add": WellnessAddBlock,
};

/** Everything the Console draws in a page, and the avatar app's own blocks drawn for real. */
export const avatarAppBlocks: AppBlocks = {
  ...workspaceBlocks,
  choices: [
    ...(Object.keys(drawings) as AvatarBlockName[]).map((avatar) => ({
      label: avatarBlockNames[avatar].name,
      words: "avatar gem life room",
      block: { kind: avatarBlockKind, props: { avatar } },
    })),
    ...workspaceBlocks.choices,
  ],
  render: (block, change) => {
    const name = avatarBlockName(block);
    if (!name) return workspaceBlocks.render(block, change);
    const Drawing = drawings[name];
    return (
      <div className="avatar-block" data-own-buttons="">
        <Drawing />
      </div>
    );
  },
};
