import type { AppBlocks, EditorBlock } from "@gemsforge/editor";
import { AvatarBlockStandIn, avatarBlockName, avatarBlockNames } from "./avatarBlocks";
import { cardBlocks } from "../dashboard-cards/cardBlocks";
import { NotebookBlock, PageLinkBlock, ViewBlock } from "./LinkedBlocks";

/** The blocks that show something kept elsewhere in Gem Life (#702), as the block tables name their kinds. */
const linkedBlocks = {
  View: { name: "View", size: "L", Block: ViewBlock },
  PageLink: { name: "Link to page", size: "S", Block: PageLinkBlock },
  Notebook: { name: "Notebook", size: "M", Block: NotebookBlock },
} as const;
const linkedBlock = (block: Pick<EditorBlock, "kind">) =>
  Object.hasOwn(linkedBlocks, block.kind) ? linkedBlocks[block.kind as keyof typeof linkedBlocks] : undefined;

/** Everything Gem Life adds to the block editor: the dashboard cards (#674), the linked blocks and stand-ins for the avatar app's own blocks (#675). */
export const workspaceBlocks: AppBlocks = {
  matches: (block) =>
    avatarBlockName(block) !== undefined || linkedBlock(block) !== undefined || cardBlocks.matches(block),
  choices: [
    { label: "View", words: "table board list gallery calendar timeline records", block: { kind: "View", props: {} } },
    { label: "Link to page", words: "pagelink subpage", block: { kind: "PageLink", props: {} } },
    { label: "Notebook", words: "project decisions", block: { kind: "Notebook", props: {} } },
    ...cardBlocks.choices,
  ],
  render: (block, change) => {
    const avatar = avatarBlockName(block);
    if (avatar) return <AvatarBlockStandIn name={avatar} />;
    const linked = linkedBlock(block);
    return linked ? <linked.Block block={block} onChange={change} /> : cardBlocks.render(block, change);
  },
  size: (block) => {
    const avatar = avatarBlockName(block);
    return avatar ? avatarBlockNames[avatar].size : (linkedBlock(block)?.size ?? cardBlocks.size(block));
  },
  text: (block) => {
    const avatar = avatarBlockName(block);
    if (avatar) return avatarBlockNames[avatar].name;
    const linked = linkedBlock(block);
    if (!linked) return cardBlocks.text(block);
    const { name } = block.props;
    return typeof name === "string" && name ? `${linked.name}: ${name}` : linked.name;
  },
};
