import { useEffect, useRef } from "react";
import type { AppBlocks } from "./appBlocks";
import {
  canPlace,
  currentArrow,
  currentItem,
  deleteSelected,
  labelArrow,
  placeItem,
  savedPlace,
  setNoteColour,
  shownBoxes,
  turnArrowAround,
} from "./canvas";
import { ConnectChoice, SettledField } from "./CanvasList";
import { maxItemHeight, maxItemWidth, minItemHeight, minItemWidth } from "./canvasPlace";
import { colourNames } from "./model";
import { SizeStepper } from "./ResizeHandles";
import type { PageSession } from "./session";

const sizeStep = 40;
const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** The page tools a canvas adds: a sticky note, and what can be done to the item or arrow in hand. */
export function CanvasTools({ session, app }: { session: PageSession; app?: AppBlocks }) {
  const { state } = session.editor;
  const item = currentItem(state);
  const arrow = currentArrow(state);
  const box = item && shownBoxes(state).get(item.id);
  const height = item && savedPlace(item.node)?.height;
  const resize = (change: { width?: number; height?: number }) => () => session.apply(placeItem(item!.id, change));
  const colour = item?.node.type.name === "note" ? String(item.node.attrs.color) : null;
  const tools = useRef<HTMLSpanElement>(null);
  const isNaming = useRef(false);
  const arrowID = arrow?.id;
  // The choice goes away with the item it was for, so the focus goes on to the new arrow's label.
  useEffect(() => {
    if (!arrowID || !isNaming.current) return;
    isNaming.current = false;
    tools.current?.querySelector("input")?.focus();
  }, [arrowID]);
  return (
    <span ref={tools} className="block-editor-canvas-tools" role="group" aria-label="Canvas tools">
      <button type="button" onClick={() => session.addToCanvas("note")}>
        Sticky note
      </button>
      {item && colour !== null ? (
        <select
          aria-label="Note colour"
          value={colour}
          onChange={(event) => session.apply(setNoteColour(item.id, event.currentTarget.value))}
        >
          {/* A colour from a newer version keeps its name until another is chosen. */}
          {[...new Set([...colourNames, colour])].map((name) => (
            <option key={name} value={name}>
              {capital(name)}
            </option>
          ))}
        </select>
      ) : null}
      {item ? (
        <ConnectChoice
          session={session}
          itemID={item.id}
          app={app}
          label="Connect this item to"
          onConnected={() => {
            isNaming.current = true;
          }}
        />
      ) : null}
      {item && box && canPlace(item.node) ? (
        <span className="block-editor-sizes">
          <SizeStepper
            label="Width"
            value={String(Math.round(box.width))}
            less={{ label: "Narrower", run: box.width > minItemWidth ? resize({ width: box.width - sizeStep }) : null }}
            more={{ label: "Wider", run: box.width < maxItemWidth ? resize({ width: box.width + sizeStep }) : null }}
          />
          <SizeStepper
            label="Height"
            value={height === undefined || height === null ? "fits" : String(height)}
            less={{
              label: "Shorter",
              run: height
                ? resize({ height: height - sizeStep < minItemHeight ? undefined : height - sizeStep })
                : null,
            }}
            more={{
              label: "Taller",
              run:
                (height ?? box.height) < maxItemHeight
                  ? resize({ height: Math.max(height ?? 0, box.height) + sizeStep })
                  : null,
            }}
          />
        </span>
      ) : null}
      {arrow ? (
        <>
          <SettledField
            key={arrow.id}
            label="Arrow label"
            value={arrow.label}
            onSave={(label) => session.apply(labelArrow(arrow.id, label))}
          />
          <button type="button" onClick={() => session.apply(turnArrowAround(arrow.id))}>
            Turn around
          </button>
          <button type="button" onClick={() => session.run(deleteSelected)}>
            Delete arrow
          </button>
        </>
      ) : null}
    </span>
  );
}
