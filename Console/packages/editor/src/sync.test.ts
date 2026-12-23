import { describe, expect, it } from "vitest";
import { blockKinds, stableJSON, type EditorBlock } from "./model";
import { applyStep, inReadingOrder, saveSteps } from "./sync";

const block = (id: string, parentID: string | null = null, text = id): EditorBlock => ({
  id,
  parentID,
  kind: "BulletedList",
  content: { text },
  props: {},
});

const replay = (saved: EditorBlock[], next: EditorBlock[]) => saveSteps(saved, next).reduce(applyStep, saved);

/** Repeatable random numbers, so a failure can be run again. */
function random(seed: number) {
  let state = seed;
  return (limit: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * limit);
  };
}

function randomEdit(blocks: EditorBlock[], pick: (limit: number) => number, name: string): EditorBlock[] {
  const at = pick(blocks.length + 1);
  const target = blocks[Math.min(at, blocks.length - 1)];
  const inside = (id: string) => {
    const ids = new Set([id]);
    for (const item of inReadingOrder(blocks)) if (item.parentID && ids.has(item.parentID)) ids.add(item.id);
    return ids;
  };
  switch (target ? pick(4) : 0) {
    case 0: {
      const parent = pick(2) && target ? target.id : null;
      return inReadingOrder([...blocks.slice(0, at), block(name, parent), ...blocks.slice(at)]);
    }
    case 1: {
      const gone = inside(target.id);
      // Sometimes the nested blocks are kept, as when a list item is turned into text.
      return pick(2)
        ? blocks.filter((item) => !gone.has(item.id))
        : inReadingOrder(
            blocks
              .filter((item) => item !== target)
              .map((item) => (item.parentID === target.id ? { ...item, parentID: target.parentID } : item)),
          );
    }
    case 2: {
      const own = inside(target.id);
      const homes = [null, ...blocks.filter((item) => !own.has(item.id)).map((item) => item.id)];
      const rest = blocks.filter((item) => item !== target);
      const to = pick(rest.length + 1);
      const moved = { ...target, parentID: homes[pick(homes.length)] };
      return inReadingOrder([...rest.slice(0, to), moved, ...rest.slice(to)]);
    }
    default:
      return blocks.map((item) =>
        item === target ? { ...item, kind: blockKinds[pick(blockKinds.length)], content: { text: name } } : item,
      );
  }
}

describe("saveSteps", () => {
  it("has nothing to save when nothing changed", () => {
    expect(saveSteps([block("a"), block("b", "a")], [block("a"), block("b", "a")])).toEqual([]);
  });

  it("creates a parent before the block inside it", () => {
    const steps = saveSteps([], [block("a"), block("b", "a")]);
    expect(steps.map((step) => step.type === "create" && step.block.id)).toEqual(["a", "b"]);
  });

  it("moves only the block that moved", () => {
    const steps = saveSteps(
      ["a", "b", "c", "d"].map((id) => block(id)),
      ["d", "a", "b", "c"].map((id) => block(id)),
    );
    expect(steps).toEqual([{ type: "move", id: "d", place: { parentID: null, beforeID: "a" } }]);
  });

  it("moves nested blocks out before deleting their parent", () => {
    const steps = saveSteps([block("a"), block("b", "a")], [block("b")]);
    expect(steps.map((step) => step.type)).toEqual(["move", "delete"]);
  });

  it("deletes a parent once, with everything inside it", () => {
    expect(saveSteps([block("a"), block("b", "a"), block("c", "b")], [])).toEqual([{ type: "delete", id: "a" }]);
  });

  it("swaps a parent and its child without a loop", () => {
    const next = [block("b"), block("a", "b")];
    expect(replay([block("a"), block("b", "a")], next)).toEqual(next);
  });

  it("reaches the same page after 2,000 random sets of edits", () => {
    for (let seed = 1; seed <= 2_000; seed += 1) {
      const pick = random(seed);
      let saved: EditorBlock[] = [];
      for (let index = 0; index < 8; index += 1) saved = randomEdit(saved, pick, `s${index}`);
      let next = saved;
      for (let index = 0; index < 1 + pick(6); index += 1) next = randomEdit(next, pick, `n${index}`);
      expect(stableJSON(replay(saved, next)), `seed ${seed}`).toBe(stableJSON(next));
    }
  });
});
