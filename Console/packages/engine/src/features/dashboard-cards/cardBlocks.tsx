import type { AppBlocks } from "@gemsforge/editor";
import { CardBlock } from "./CardBlock";
import { cardDefinition, cardDefinitions } from "./cardDefinitions";
import { cardBlockKind, isCardBlock, readCardSettings } from "./cardSettings";

/** The 13 dashboard cards, as blocks of the page editor (#674). */
export const cardBlocks: AppBlocks = {
  matches: isCardBlock,
  choices: cardDefinitions.map(({ kind, name, words }) => ({
    label: name,
    words: `card dashboard ${words}`,
    block: { kind: cardBlockKind, props: { card: kind } },
  })),
  render: (block, change) => <CardBlock block={block} onChange={change} />,
  size: (block) => readCardSettings(block).size,
  text: (block) => {
    const { kind, question } = readCardSettings(block);
    return `${cardDefinition(kind).name}: ${question}`;
  },
};
