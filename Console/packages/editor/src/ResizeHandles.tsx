import { useRef, useState, type PointerEvent } from "react";
import { draggedSize, gridColumns } from "./gridSize";
import type { ResizeHandle } from "./session";

interface Drag {
  handle: ResizeHandle;
  x: number;
  y: number;
  /** The box or line that shows the new size, in window coordinates. */
  shown: { left: number; top: number; width: number; height: number };
  apply: () => void;
}

/**
 * Edges and corners to drag with a mouse. The size buttons in the page tools do the same by keyboard, touch
 * and screen reader. The page changes once, when the drag ends, so one undo brings the old size back.
 */
export function ResizeHandles({
  handles,
  onGrid,
  onColumn,
  onBusy,
}: {
  handles: readonly ResizeHandle[];
  onGrid: (id: string, size: { width: number; height?: number }) => void;
  onColumn: (rowID: string, index: number, width: number) => void;
  /** Says when a drag starts and ends, so the handles stay where they are meanwhile. */
  onBusy: (busy: boolean) => void;
}) {
  const drag = useRef<Drag | null>(null);
  const [shown, setShown] = useState<Drag["shown"] | null>(null);

  const move = (event: PointerEvent) => {
    const { current } = drag;
    if (!current) return;
    const { handle } = current;
    const dx = event.clientX - current.x;
    if (handle.kind === "grid") {
      const { size, width, height } = draggedSize(
        handle.box,
        handle.size,
        { dx, dy: event.clientY - current.y },
        handle.grid,
      );
      current.shown = { left: handle.box.left, top: handle.box.top, width, height };
      current.apply = () => onGrid(handle.id, size);
    } else {
      const width = Math.min(Math.max(handle.width + Math.round(dx / handle.step), handle.min), handle.max);
      const left = handle.left + (width - handle.width) * handle.step;
      current.shown = { left: left - 1, top: handle.top, width: 2, height: handle.height };
      current.apply = () => onColumn(handle.id, handle.index, width);
    }
    setShown(current.shown);
  };
  const stop = (save: boolean) => {
    const { current } = drag;
    if (!current) return;
    drag.current = null;
    setShown(null);
    onBusy(false);
    if (save) current.apply();
  };

  return (
    <>
      {handles.map((handle) => (
        <span
          key={handle.kind === "grid" ? handle.id : `${handle.id}-${handle.index}`}
          className={`block-editor-resize is-${handle.kind}`}
          aria-hidden="true"
          title={handle.kind === "grid" ? "Drag to resize" : "Drag to change the column widths"}
          style={
            handle.kind === "grid"
              ? { left: handle.box.left + handle.box.width, top: handle.box.top + handle.box.height }
              : { left: handle.left, top: handle.top, height: handle.height }
          }
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture?.(event.pointerId);
            drag.current = {
              handle,
              x: event.clientX,
              y: event.clientY,
              shown: { left: 0, top: 0, width: 0, height: 0 },
              apply: () => undefined,
            };
            onBusy(true);
          }}
          onPointerMove={move}
          onPointerUp={() => stop(true)}
          onPointerCancel={() => stop(false)}
        />
      ))}
      {shown ? <div className="block-editor-resizing" style={shown} /> : null}
    </>
  );
}

/** A size with a button on each side of it. The buttons stay focused, so they can be pressed again. */
export function SizeStepper({
  label,
  value,
  less,
  more,
}: {
  label: string;
  value: string;
  less: { label: string; run: (() => void) | null };
  more: { label: string; run: (() => void) | null };
}) {
  const button = ({ label: name, run }: typeof less, sign: string) => (
    <button
      type="button"
      aria-label={name}
      title={name}
      aria-disabled={run === null}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => run?.()}
    >
      {sign}
    </button>
  );
  return (
    <span className="block-editor-stepper" role="group" aria-label={label}>
      {button(less, "−")}
      <span aria-live="polite">
        {label} {value}
      </span>
      {button(more, "+")}
    </span>
  );
}

export const outOfGrid = (width: number) => `${width} of ${gridColumns}`;
