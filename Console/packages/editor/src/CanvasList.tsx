import { useState, type KeyboardEvent } from "react";
import type { AppBlocks } from "./appBlocks";
import {
  arrowText,
  canPlace,
  canvasArrows,
  canvasItems,
  connectItems,
  deleteSelected,
  itemKind,
  itemName,
  labelArrow,
  placeItem,
  selectArrow,
  selectItem,
  shownBoxes,
  turnArrowAround,
} from "./canvas";
import type { BlockCommand } from "./commands";
import type { PageSession } from "./session";

/** A field that changes the page once, when it is left or on Enter, so one undo brings the old value back. */
export function SettledField({
  label,
  value,
  onSave,
  isNumber = false,
}: {
  label: string;
  value: string;
  onSave: (value: string) => void;
  isNumber?: boolean;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const settle = () => {
    if (typed !== null && typed.trim() !== value) onSave(typed.trim());
    setTyped(null);
  };
  return (
    <input
      type={isNumber ? "number" : "text"}
      step={isNumber ? 10 : undefined}
      aria-label={label}
      placeholder={isNumber ? undefined : "Label"}
      value={typed ?? value}
      onChange={(event) => setTyped(event.currentTarget.value)}
      onBlur={settle}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          settle();
        } else if (event.key === "Escape") setTyped(null);
      }}
    />
  );
}

/** A choice of what to connect an item to. It goes back to its first words after each one. */
export function ConnectChoice({
  session,
  itemID,
  app,
  label,
  onConnected,
}: {
  session: PageSession;
  itemID: string;
  app?: AppBlocks;
  label: string;
  onConnected?: () => void;
}) {
  const others = canvasItems(session.editor.state.doc).filter(({ id }) => id !== itemID);
  return (
    <select
      aria-label={label}
      value=""
      disabled={others.length === 0}
      onChange={(event) => {
        session.apply(connectItems(itemID, event.currentTarget.value));
        onConnected?.();
      }}
    >
      <option value="">Connect to…</option>
      {others.map(({ id, node }) => (
        <option key={id} value={id}>
          {itemName(node, app)}
        </option>
      ))}
    </select>
  );
}

/** The canvas in words: every item and connection, with what can be done to each. */
export function CanvasList({
  session,
  app,
  isReadOnly,
  onShow,
}: {
  session: PageSession;
  app?: AppBlocks;
  isReadOnly: boolean;
  /** Goes back to the canvas with this selected. */
  onShow: (command: BlockCommand) => void;
}) {
  const { state } = session.editor;
  const boxes = shownBoxes(state);
  const arrows = canvasArrows(state.doc);
  const remove = (select: BlockCommand) => {
    session.apply(select);
    session.apply(deleteSelected);
  };
  const undo = (event: KeyboardEvent) => {
    const isField = event.target instanceof HTMLInputElement && event.target.type === "text";
    if (event.key.toLowerCase() !== "z" || !(event.metaKey || event.ctrlKey) || isReadOnly || isField) return;
    event.preventDefault();
    if (event.shiftKey) session.editor.commands.redo();
    else session.editor.commands.undo();
  };
  return (
    // Undo works here as it does in the page.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div className="block-editor-canvas-list" onKeyDown={undo}>
      <h2>Items</h2>
      <ul aria-label="Items">
        {canvasItems(state.doc).map(({ id, node }) => {
          const name = itemName(node, app);
          const box = boxes.get(id);
          const move = (side: "x" | "y") => (value: string) => {
            if (value !== "" && box) session.apply(placeItem(id, { [side]: Number(value) }));
          };
          return (
            <li key={id}>
              <span className="block-editor-canvas-name">
                <button type="button" title="Show on the canvas" onClick={() => onShow(selectItem(id))}>
                  {name}
                </button>
                <small>{itemKind(node)}</small>
              </span>
              {isReadOnly || !box ? null : (
                <span className="block-editor-canvas-acts">
                  {canPlace(node) ? (
                    <>
                      <span aria-hidden="true">Across</span>
                      <SettledField
                        isNumber
                        label={`Across, ${name}`}
                        value={String(Math.round(box.x))}
                        onSave={move("x")}
                      />
                      <span aria-hidden="true">Down</span>
                      <SettledField
                        isNumber
                        label={`Down, ${name}`}
                        value={String(Math.round(box.y))}
                        onSave={move("y")}
                      />
                    </>
                  ) : null}
                  <ConnectChoice session={session} itemID={id} app={app} label={`Connect ${name} to`} />
                  <button type="button" aria-label={`Delete ${name}`} onClick={() => remove(selectItem(id))}>
                    Delete
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <h2>Connections</h2>
      {arrows.length === 0 ? <p>Nothing is connected yet.</p> : null}
      <ul aria-label="Connections">
        {arrows.map((arrow) => {
          const words = arrowText({ ...arrow, label: "" }, app);
          return (
            <li key={arrow.id}>
              <span className="block-editor-canvas-name">
                {arrow.from && arrow.to ? (
                  <button type="button" title="Show on the canvas" onClick={() => onShow(selectArrow(arrow.id))}>
                    {words}
                  </button>
                ) : (
                  words
                )}
                {isReadOnly && arrow.label ? <small>{arrow.label}</small> : null}
              </span>
              {isReadOnly ? null : (
                <span className="block-editor-canvas-acts">
                  <SettledField
                    label={`Label of ${words}`}
                    value={arrow.label}
                    onSave={(label) => session.apply(labelArrow(arrow.id, label))}
                  />
                  <button
                    type="button"
                    aria-label={`Turn around ${words}`}
                    onClick={() => session.apply(turnArrowAround(arrow.id))}
                  >
                    Turn around
                  </button>
                  <button type="button" aria-label={`Delete ${words}`} onClick={() => remove(selectArrow(arrow.id))}>
                    Delete
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
