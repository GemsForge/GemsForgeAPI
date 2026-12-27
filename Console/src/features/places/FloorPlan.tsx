import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { GemButton } from "@gemsforge/ui-tamagui";
import { api } from "@gemsforge/engine/api";
import type { Place } from "@gemsforge/engine/types";
import { placePath } from "./placeText";

type Point = { x: number; y: number };
const arrows: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};
/** Kept inside the picture, to a tenth of a percent. */
const clamp = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000;
const style = (pin: Point) => ({ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` });

/** The plan's picture as an address the page can show. The API needs the session, so a plain address can't be used. */
function usePlanImage(fileID: string) {
  const image = useQuery({
    queryKey: ["file-content", fileID, "image"],
    queryFn: ({ signal }) => api.getFileContent(fileID, signal),
    retry: false,
  });
  const [url, setURL] = useState<string | null>(null);
  useEffect(() => {
    if (!image.data) return;
    const next = URL.createObjectURL(image.data);
    setURL(next);
    return () => {
      URL.revokeObjectURL(next);
      setURL(null);
    };
  }, [image.data]);
  return { url, failed: image.isError };
}

/**
 * A place's floor plan with the places inside it pinned on it (#709). Pins are links. While they are
 * being moved each one is a button: drag it, or press the arrow keys (Shift for bigger steps).
 */
export function FloorPlan({
  place,
  inside,
  onPin,
}: {
  place: Place;
  inside: readonly Place[];
  /** Null takes the pin off the plan. Resolves to whether it was saved. */
  onPin: (place: Place, pin: Point | null) => Promise<boolean>;
}) {
  const { url, failed } = usePlanImage(place.floorPlanFileID!);
  const [editing, setEditing] = useState(false);
  const [moved, showMoved] = useState<Record<string, Point>>({});
  /** The same positions for saves that wait their turn, which would otherwise read an old render's. */
  const latest = useRef(moved);
  const setMoved = (next: Record<string, Point>) => {
    latest.current = next;
    showMoved(next);
  };
  const plan = useRef<HTMLDivElement>(null);
  const [focusPin, setFocusPin] = useState<string | null>(null);
  const pinned = inside.flatMap((child) => {
    const pin = moved[child.placeID] ?? child.pin;
    return pin ? [{ child, pin }] : [];
  });
  const unpinned = inside.filter((child) => !child.pin && !moved[child.placeID]);

  useEffect(() => {
    if (!focusPin) return;
    const pin = plan.current?.querySelector<HTMLElement>(`[data-pin="${CSS.escape(focusPin)}"]`);
    if (!pin) return;
    pin.focus();
    setFocusPin(null);
  }, [focusPin, inside]);

  const move = (child: Place, pin: Point) =>
    setMoved({ ...latest.current, [child.placeID]: { x: clamp(pin.x), y: clamp(pin.y) } });
  // One save at a time: quick key presses would otherwise lock the database against each other.
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const inTurn = (action: () => Promise<boolean>) => {
    const result = saving.current.then(action);
    saving.current = result;
    return result;
  };
  const save = (child: Place) =>
    inTurn(async () => {
      const pin = latest.current[child.placeID];
      // An earlier save in the queue already sent this position.
      if (!pin) return true;
      const saved = await onPin(child, pin);
      // Saved, the plan shows the stored pin. Refused, it goes back to where it was. A later move stays.
      if (latest.current[child.placeID] === pin) {
        const { [child.placeID]: _done, ...rest } = latest.current;
        setMoved(rest);
      }
      return saved;
    });

  const onKeyDown = (event: KeyboardEvent, child: Place, pin: Point) => {
    const step = arrows[event.key];
    if (!step) return;
    event.preventDefault();
    const size = event.shiftKey ? 0.05 : 0.01;
    move(child, { x: pin.x + step.x * size, y: pin.y + step.y * size });
  };
  const onPointerMove = (event: PointerEvent<HTMLElement>, child: Place) => {
    const box = plan.current?.getBoundingClientRect();
    if (!box?.width || !box.height || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    move(child, { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height });
  };

  if (failed) return <p role="alert">The floor plan could not be loaded.</p>;
  if (!url) return <p role="status">Loading the floor plan…</p>;
  return (
    <div className="places-plan-block">
      <div className="places-plan" ref={plan}>
        <img src={url} alt={`Floor plan of ${place.name}`} draggable={false} />
        {pinned.map(({ child, pin }) =>
          editing ? (
            <button
              key={child.placeID}
              type="button"
              data-pin={child.placeID}
              className="places-pin is-moving"
              style={style(pin)}
              aria-label={`Move ${child.name}: ${Math.round(pin.x * 100)}% across, ${Math.round(pin.y * 100)}% down`}
              onKeyDown={(event) => onKeyDown(event, child, pin)}
              onKeyUp={(event) => arrows[event.key] && void save(child)}
              onBlur={() => void save(child)}
              onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
              onPointerMove={(event) => onPointerMove(event, child)}
              onPointerUp={() => void save(child)}
            >
              {child.name}
            </button>
          ) : (
            <Link key={child.placeID} to={placePath(child.placeID)} className="places-pin" style={style(pin)}>
              {child.name}
            </Link>
          ),
        )}
      </div>
      {inside.length ? (
        <GemButton density="compact" tone="secondary" aria-pressed={editing} onClick={() => setEditing(!editing)}>
          {editing ? "Done moving pins" : "Move pins"}
        </GemButton>
      ) : (
        <p className="life-areas-hint">Add places inside {place.name} to pin them here.</p>
      )}
      {editing ? (
        <>
          <p className="life-areas-hint">Drag a pin, or select it and press the arrow keys. Shift moves it further.</p>
          <ul className="life-areas-list">
            {[...pinned.map((item) => item.child), ...unpinned].map((child) => {
              const isPinned = !unpinned.includes(child);
              return (
                <li className="life-areas-row" key={child.placeID}>
                  <span className="life-areas-name">{child.name}</span>
                  <GemButton
                    density="compact"
                    tone="secondary"
                    aria-label={`${isPinned ? "Remove pin for" : "Pin"} ${child.name}`}
                    onClick={() =>
                      void inTurn(() => onPin(child, isPinned ? null : { x: 0.5, y: 0.5 })).then(
                        (saved) => saved && !isPinned && setFocusPin(child.placeID),
                      )
                    }
                  >
                    {isPinned ? "Remove pin" : "Pin"}
                  </GemButton>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}
    </div>
  );
}
