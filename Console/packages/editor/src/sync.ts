import { childrenByParent, stableJSON, type EditorBlock } from "./model";

/** Where a block goes among its siblings. Neither set means it is the only one. */
export interface Placement {
  parentID: string | null;
  afterID?: string;
  beforeID?: string;
}

/** One change to save. Steps are ordered so each can be applied, and saved, on its own. */
export type SaveStep =
  | { type: "create"; block: EditorBlock; place: Placement }
  | { type: "move"; id: string; place: Placement }
  | { type: "update"; id: string; changes: Partial<Pick<EditorBlock, "kind" | "content" | "props" | "extra">> }
  /** Deletes the block and every block still nested in it. */
  | { type: "delete"; id: string };

/** Blocks in reading order: each parent directly before the blocks nested in it. */
export function inReadingOrder(blocks: readonly EditorBlock[]): EditorBlock[] {
  const groups = childrenByParent(blocks);
  const ordered: EditorBlock[] = [];
  const visit = (parentID: string | null) => {
    for (const block of groups.get(parentID) ?? []) {
      ordered.push(block);
      visit(block.id);
    }
  };
  visit(null);
  return ordered;
}

/** The blocks that can stay where they are: the longest run already in the right order. */
function stationary(order: readonly string[], current: readonly string[]): Set<string> {
  const position = new Map(current.map((id, index) => [id, index]));
  const kept = order.filter((id) => position.has(id));
  const best: { length: number; previous: number }[] = [];
  let end = -1;
  kept.forEach((id, index) => {
    best[index] = { length: 1, previous: -1 };
    for (let earlier = 0; earlier < index; earlier += 1) {
      if (position.get(kept[earlier])! < position.get(id)! && best[earlier].length + 1 > best[index].length)
        best[index] = { length: best[earlier].length + 1, previous: earlier };
    }
    if (end < 0 || best[index].length > best[end].length) end = index;
  });
  const result = new Set<string>();
  for (let index = end; index >= 0; index = best[index].previous) result.add(kept[index]);
  return result;
}

/** The steps that turn `saved` into `next`. */
export function saveSteps(saved: readonly EditorBlock[], next: readonly EditorBlock[]): SaveStep[] {
  const steps: SaveStep[] = [];
  const savedByID = new Map(saved.map((block) => [block.id, block]));
  const nextIDs = new Set(next.map((block) => block.id));
  const savedGroups = childrenByParent(saved);
  const nextGroups = childrenByParent(next);
  // The siblings as they stand after the steps so far.
  const live = new Map([...savedGroups].map(([parent, blocks]) => [parent, blocks.map((block) => block.id)]));
  const parentOf = new Map([...savedGroups].flatMap(([parent, blocks]) => blocks.map((block) => [block.id, parent])));

  const place = (id: string, parentID: string | null, previous: string | undefined): Placement => {
    if (parentOf.has(id)) {
      const old = parentOf.get(id)!;
      live.set(
        old,
        live.get(old)!.filter((item) => item !== id),
      );
    }
    const siblings = live.get(parentID) ?? [];
    const placement: Placement = { parentID };
    if (previous !== undefined) placement.afterID = previous;
    else if (siblings.length > 0) placement.beforeID = siblings[0];
    const at = previous === undefined ? 0 : siblings.indexOf(previous) + 1;
    live.set(parentID, [...siblings.slice(0, at), id, ...siblings.slice(at)]);
    parentOf.set(id, parentID);
    return placement;
  };

  // Top down, so a block's parent is already in its final place: nothing can end up inside itself.
  const visit = (parentID: string | null) => {
    const order = (nextGroups.get(parentID) ?? []).map((block) => block.id);
    const stays = stationary(order, live.get(parentID) ?? []);
    let previous: string | undefined;
    for (const block of nextGroups.get(parentID) ?? []) {
      if (!savedByID.has(block.id)) {
        steps.push({ type: "create", block: { ...block, parentID }, place: place(block.id, parentID, previous) });
      } else if (!stays.has(block.id)) {
        steps.push({ type: "move", id: block.id, place: place(block.id, parentID, previous) });
      }
      previous = block.id;
      visit(block.id);
    }
  };
  visit(null);

  for (const block of next) {
    const old = savedByID.get(block.id);
    if (!old) continue;
    const changes: Extract<SaveStep, { type: "update" }>["changes"] = {};
    if (old.kind !== block.kind) changes.kind = block.kind;
    if (stableJSON(old.content) !== stableJSON(block.content)) changes.content = block.content;
    if (stableJSON(old.props) !== stableJSON(block.props)) changes.props = block.props;
    // Only the fields this page set count: a saved block can carry more of them than a new one does.
    const extra = Object.entries(block.extra ?? {}).filter(
      ([key, value]) => stableJSON(old.extra?.[key] ?? null) !== stableJSON(value ?? null),
    );
    if (extra.length > 0) changes.extra = Object.fromEntries(extra);
    if (Object.keys(changes).length > 0) steps.push({ type: "update", id: block.id, changes });
  }

  // Last, once every block worth keeping has left the deleted ones.
  for (const block of saved) {
    if (nextIDs.has(block.id)) continue;
    const parent = block.parentID !== null && savedByID.has(block.parentID) ? block.parentID : null;
    if (parent === null || nextIDs.has(parent)) steps.push({ type: "delete", id: block.id });
  }
  return steps;
}

/** `blocks` after one step, in reading order. */
export function applyStep(blocks: readonly EditorBlock[], step: SaveStep): EditorBlock[] {
  if (step.type === "update")
    return blocks.map((block) => {
      if (block.id !== step.id) return block;
      const { extra, ...changes } = step.changes;
      return { ...block, ...changes, ...(extra ? { extra: { ...block.extra, ...extra } } : {}) };
    });
  if (step.type === "delete") {
    const removed = new Set([step.id]);
    for (const block of inReadingOrder(blocks))
      if (block.parentID !== null && removed.has(block.parentID)) removed.add(block.id);
    return blocks.filter((block) => !removed.has(block.id));
  }
  const moving = step.type === "create" ? step.block : blocks.find((block) => block.id === step.id);
  if (!moving) return [...blocks];
  const rest = blocks.filter((block) => block.id !== moving.id);
  const { parentID, afterID, beforeID } = step.place;
  const at =
    afterID !== undefined
      ? rest.findIndex((block) => block.id === afterID) + 1
      : beforeID !== undefined
        ? rest.findIndex((block) => block.id === beforeID)
        : rest.length;
  return inReadingOrder([...rest.slice(0, at), { ...moving, parentID }, ...rest.slice(at)]);
}
