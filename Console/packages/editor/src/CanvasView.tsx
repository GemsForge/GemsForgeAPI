import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import type { AppBlocks } from "./appBlocks";
import {
  addItem,
  canPlace,
  canvasItems,
  canvasKey,
  connectItems,
  currentArrow,
  currentItem,
  drawnArrows,
  isItemSelected,
  itemHolding,
  itemName,
  placeItem,
  selectArrow,
  selectItem,
  showDrag,
  shownBoxes,
} from "./canvas";
import { CanvasList } from "./CanvasList";
import {
  arrowLine,
  boundsOf,
  cameraShowing,
  fitCamera,
  maxZoom,
  minItemHeight,
  minItemWidth,
  minZoom,
  zoomAt,
  type CanvasBox,
  type CanvasCamera,
  type CanvasPoint,
} from "./canvasPlace";
import type { PageSession } from "./session";

/** How far a pointer moves before a press becomes a drag, in pixels. */
const dragThreshold = 4;
const panStep = 60;
const zoomStep = 1.25;

type HandleKind = "move" | "resize" | "connect";

type Gesture = {
  pointerID: number;
  startX: number;
  startY: number;
  moved: boolean;
} & ({ kind: "pan"; x: number; y: number } | { kind: HandleKind; id: string; box: CanvasBox; height?: number });

/** Two fingers: how far apart they are and the point between them. */
interface Pinch extends CanvasPoint {
  apart: number;
}

const pinchOf = (points: ReadonlyMap<number, CanvasPoint>): Pinch | null => {
  if (points.size !== 2) return null;
  const [a, b] = [...points.values()];
  return { apart: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};

/**
 * The window onto a canvas page: moving around and zooming, the arrows, and the handles of an item. The
 * writing area is inside it (`children`) and stays the one editor of the page.
 */
export function CanvasView({
  session,
  app,
  isReadOnly,
  tools,
  camera: first,
  children,
}: {
  session: PageSession | null;
  app?: AppBlocks;
  isReadOnly: boolean;
  /** What can be done to the item in hand, beside the zoom. */
  tools: ReactNode;
  /** Where the canvas was before the page loaded again. Without it the page opens fitted. */
  camera?: CanvasCamera;
  children: ReactNode;
}) {
  const view = useRef<HTMLDivElement>(null);
  const [camera, setCamera] = useState<CanvasCamera>(first ?? { x: 24, y: 24, zoom: 1 });
  const now = useRef(camera);
  const isFitted = useRef(first !== undefined);
  const [isList, setIsList] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const [pull, setPull] = useState<{ id: string; to: CanvasPoint; over: string | null } | null>(null);
  const [isSpaceHeld, setIsSpaceHeld] = useState(false);
  const spaceHeld = useRef(false);
  const gesture = useRef<Gesture | null>(null);
  /** Whether the last press was on the canvas itself. Capturing a pointer hides what a double-click was on. */
  const isBackPressed = useRef(false);
  const fingers = useRef(new Map<number, CanvasPoint>());
  const pinch = useRef<Pinch | null>(null);
  const id = useId();

  const change = useCallback((next: (camera: CanvasCamera) => CanvasCamera) => {
    now.current = next(now.current);
    setCamera(now.current);
  }, []);
  const size = () => ({ width: view.current?.clientWidth ?? 0, height: view.current?.clientHeight ?? 0 });
  const inView = ({ clientX, clientY }: { clientX: number; clientY: number }): CanvasPoint => {
    const { left, top } = view.current!.getBoundingClientRect();
    return { x: clientX - left, y: clientY - top };
  };
  const onCanvas = (event: { clientX: number; clientY: number }): CanvasPoint => {
    const at = inView(event);
    const { x, y, zoom } = now.current;
    return { x: (at.x - x) / zoom, y: (at.y - y) / zoom };
  };
  const fit = useCallback(() => {
    const bounds = session && boundsOf(shownBoxes(session.editor.state).values());
    if (bounds) change(() => fitCamera(bounds, size()));
  }, [change, session]);
  const zoomTo = (next: (zoom: number) => number) =>
    change((camera) => zoomAt(camera, next(camera.zoom), { x: size().width / 2, y: size().height / 2 }));
  const pan = (x: number, y: number) => change((camera) => ({ ...camera, x: camera.x + x, y: camera.y + y }));

  // The page opens fitted, once the browser has measured what is on it.
  const measured = session ? (canvasKey.getState(session.editor.state)?.heights.size ?? 0) : 0;
  useLayoutEffect(() => {
    if (isFitted.current || measured === 0) return;
    isFitted.current = true;
    fit();
  }, [fit, measured]);

  useEffect(() => {
    if (!session) return;
    return session.showCanvas({
      camera: () => (isFitted.current ? now.current : undefined),
      center: () => {
        const { x, y, zoom } = now.current;
        const { width, height } = size();
        // A new item is about this far from its own middle to its corner.
        return { x: (width / 2 - x) / zoom - 110, y: (height / 2 - y) / zoom - 40 };
      },
      show: () => flushSync(() => setIsList(false)),
      reveal: () => {
        const element = view.current;
        if (!element || element.hidden) return;
        const area = element.getBoundingClientRect();
        const box = session.selectionBox(now.current);
        if (!box || area.width === 0) return;
        change((camera) => cameraShowing(camera, { ...box, x: box.x - area.left, y: box.y - area.top }, area));
        const top = Math.max(area.top, Math.min(box.y, area.bottom));
        if (top < 0 || top + Math.min(box.height, area.height) > window.innerHeight)
          element.scrollIntoView?.({ block: "nearest" });
      },
    });
  }, [change, session]);

  // The menu under the cursor is placed in the window, so it follows when the canvas or the page moves.
  useLayoutEffect(() => session?.placeMenu(), [camera, session]);
  useEffect(() => {
    const follow = ({ target }: Event) => {
      if (target instanceof Node && view.current && target.contains(view.current)) session?.placeMenu();
    };
    window.addEventListener("scroll", follow, true);
    return () => window.removeEventListener("scroll", follow, true);
  }, [session]);

  useEffect(() => {
    const element = view.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : 1;
      const { left, top } = element.getBoundingClientRect();
      const at = { x: event.clientX - left, y: event.clientY - top };
      // Browsers report a pinch on a trackpad as a wheel with Control held.
      if (event.ctrlKey || event.metaKey)
        change((camera) => zoomAt(camera, camera.zoom * Math.exp((-event.deltaY * unit) / 200), at));
      else if (event.shiftKey && event.deltaX === 0)
        change((camera) => ({ ...camera, x: camera.x - event.deltaY * unit }));
      else change((camera) => ({ ...camera, x: camera.x - event.deltaX * unit, y: camera.y - event.deltaY * unit }));
    };
    // React's own wheel listener can't stop the page around the canvas from scrolling.
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [change]);

  useEffect(() => {
    const hold = (held: boolean) => {
      spaceHeld.current = held;
      setIsSpaceHeld(held);
    };
    const down = (event: globalThis.KeyboardEvent) => {
      if (event.key !== " " || !view.current) return;
      const target = event.target as Element | null;
      const isOnItem = session !== null && target === session.editor.view.dom && isItemSelected(session.editor.state);
      const isIdle = target === view.current || (target === document.body && view.current.matches(":hover"));
      if (!isOnItem && !isIdle) return;
      event.preventDefault();
      if (!event.repeat) hold(true);
    };
    const up = (event: globalThis.KeyboardEvent) => {
      if (event.key === " " && spaceHeld.current) hold(false);
    };
    const leave = () => hold(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", leave);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", leave);
    };
  }, [session]);

  /** The item under a point, or under an element of the page. */
  const itemAt = (target: Element | null): string | null => {
    const page = session?.editor.view.dom;
    if (!page || !target || target === page || !page.contains(target)) return null;
    const top = Array.from(page.children).find((child) => child.contains(target));
    const found = top?.getAttribute("data-id");
    return found && itemHolding(session.editor.state.doc, found) ? found : null;
  };
  const isBackground = (target: Element) =>
    target === view.current || target === session?.editor.view.dom || target.matches("[data-canvas-back]");

  /** What a press starts: a handle, the edge of a note or a picture, or moving the canvas. */
  const pressed = (event: PointerEvent): Gesture | null => {
    const target = event.target as Element;
    const base = { pointerID: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false };
    const panning = { ...base, kind: "pan", x: event.clientX, y: event.clientY } as const;
    const handle = target.closest<HTMLElement>("[data-canvas-handle]");
    const holds = (kind: HandleKind, itemID: string): Gesture | null => {
      const item = session && itemHolding(session.editor.state.doc, itemID);
      const box = session && shownBoxes(session.editor.state).get(itemID);
      return item && box ? { ...base, kind, id: itemID, box } : null;
    };
    if (event.button === 1 || spaceHeld.current) return panning;
    // Control and a click is the Mac's right click, and its menu can keep the release from arriving.
    if (event.button !== 0 || event.ctrlKey) return null;
    if (handle && !isReadOnly) return holds(handle.dataset.canvasHandle as HandleKind, handle.dataset.item!);
    if (event.pointerType === "touch" || isBackground(target)) return panning;
    const itemID = itemAt(target);
    const isEdge = target.matches('[data-kind="Note"], [data-kind="Callout"], [data-kind="Image"] img, hr');
    if (isReadOnly || !itemID || !isEdge) return null;
    const item = itemHolding(session!.editor.state.doc, itemID)!;
    // The edge of a note inside another item belongs to that item's words.
    const isOwn = target.getAttribute("data-id") === itemID || item.node.type.name === "image";
    return isOwn && canPlace(item.node) ? holds("move", itemID) : null;
  };

  const stop = (save: boolean, event?: PointerEvent) => {
    const { current } = gesture;
    gesture.current = null;
    if (!current || current.kind === "pan" || !session) return;
    const { view: page } = session.editor;
    if (current.kind === "connect") {
      setPull(null);
      const over = save && event ? itemAt(document.elementFromPoint(event.clientX, event.clientY)) : null;
      if (over && current.moved) session.run(connectItems(current.id, over));
      return;
    }
    const drag = canvasKey.getState(page.state)?.drag;
    if (save && current.moved && drag) session.run(placeItem(current.id, drag.place));
    else if (save) session.run(selectItem(current.id));
    if (drag) showDrag(page, null);
  };

  const onPointerDown = (event: PointerEvent) => {
    // A dialog that one of the app's blocks opened is somewhere else on the screen.
    if (!view.current!.contains(event.target as Element)) return;
    isBackPressed.current = isBackground(event.target as Element);
    if (event.pointerType === "touch") {
      fingers.current.set(event.pointerId, inView(event));
      pinch.current = pinchOf(fingers.current);
      if (fingers.current.size > 1) return stop(false);
    }
    const next = pressed(event);
    if (!next) return;
    gesture.current = next;
    // A finger may be a tap that puts the cursor in the words, so only a drag takes it over.
    if (event.pointerType === "touch" && next.kind === "pan") return;
    if (next.kind !== "pan" || !isBackground(event.target as Element)) event.preventDefault();
    view.current!.setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent) => {
    if (fingers.current.has(event.pointerId)) {
      fingers.current.set(event.pointerId, inView(event));
      const { current: before } = pinch;
      const after = pinchOf(fingers.current);
      if (before && after) {
        pinch.current = after;
        change((camera) => {
          const zoomed = zoomAt(camera, camera.zoom * (after.apart / before.apart), before);
          return { ...zoomed, x: zoomed.x + after.x - before.x, y: zoomed.y + after.y - before.y };
        });
        return;
      }
    }
    const { current } = gesture;
    if (!current || current.pointerID !== event.pointerId) {
      if (event.pointerType === "mouse" && !(event.target as Element).closest("[data-canvas-handle]"))
        setHovered(itemAt(event.target as Element));
      return;
    }
    // The button was let go where the browser didn't say so.
    if (event.pointerType === "mouse" && event.buttons === 0) return stop(false);
    const dx = event.clientX - current.startX;
    const dy = event.clientY - current.startY;
    if (!current.moved) {
      if (Math.hypot(dx, dy) < dragThreshold) return;
      current.moved = true;
      view.current!.setPointerCapture?.(event.pointerId);
    }
    if (current.kind === "pan") {
      pan(event.clientX - current.x, event.clientY - current.y);
      current.x = event.clientX;
      current.y = event.clientY;
      return;
    }
    if (!session) return;
    const { zoom } = now.current;
    const { box } = current;
    if (current.kind === "connect") {
      const over = itemAt(document.elementFromPoint(event.clientX, event.clientY));
      return setPull({ id: current.id, to: onCanvas(event), over: over === current.id ? null : over });
    }
    const place =
      current.kind === "move"
        ? { x: box.x + dx / zoom, y: box.y + dy / zoom }
        : {
            x: box.x,
            y: box.y,
            width: Math.max(box.width + dx / zoom, minItemWidth),
            // Pulled mostly sideways, an item keeps fitting its contents.
            ...(Math.abs(dy) > 8 ? { height: Math.max(box.height + dy / zoom, minItemHeight) } : {}),
          };
    showDrag(session.editor.view, { id: current.id, place });
  };

  const release = (event: PointerEvent, save: boolean) => {
    fingers.current.delete(event.pointerId);
    pinch.current = pinchOf(fingers.current);
    if (gesture.current?.pointerID === event.pointerId) stop(save, event);
  };

  /** Keys on the canvas itself, which is a stop of its own for the Tab key. */
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return;
    const keys: Record<string, () => void> = {
      ArrowLeft: () => pan(panStep, 0),
      ArrowRight: () => pan(-panStep, 0),
      ArrowUp: () => pan(0, panStep),
      ArrowDown: () => pan(0, -panStep),
      "+": () => zoomTo((zoom) => zoom * zoomStep),
      "=": () => zoomTo((zoom) => zoom * zoomStep),
      "-": () => zoomTo((zoom) => zoom / zoomStep),
      "0": fit,
    };
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    keys[event.key]();
  };

  const state = session?.editor.state;
  const boxes = state ? shownBoxes(state) : new Map<string, CanvasBox>();
  const arrows = state ? drawnArrows(state.doc, boxes) : [];
  const chosenArrow = state && currentArrow(state);
  const current = state && currentItem(state);
  const drag = state && canvasKey.getState(state)?.drag;
  const framedID = drag?.id ?? pull?.id ?? hovered ?? current?.id;
  const framed = framedID ? boxes.get(framedID) : undefined;
  const framedItem = state && framedID ? itemHolding(state.doc, framedID) : null;
  const pulledFrom = pull && boxes.get(pull.id);
  const pulledTo = pull && ((pull.over && boxes.get(pull.over)) || { ...pull.to, width: 0, height: 0 });
  const percent = Math.round(camera.zoom * 100);
  const spot = current && isItemSelected(state) ? boxes.get(current.id) : undefined;
  const onView = ({ x, y, width, height }: CanvasBox) => ({
    left: x * camera.zoom + camera.x,
    top: y * camera.zoom + camera.y,
    width: width * camera.zoom,
    height: height * camera.zoom,
  });

  return (
    <>
      <div className="block-editor-canvas-bar" role="group" aria-label="Canvas view">
        <button
          type="button"
          aria-label="Zoom out"
          title="Zoom out"
          disabled={isList || camera.zoom <= minZoom}
          onClick={() => zoomTo((zoom) => zoom / zoomStep)}
        >
          −
        </button>
        <button
          type="button"
          aria-label={`Zoom ${percent}%, go to 100%`}
          title="Go to 100%"
          disabled={isList}
          onClick={() => zoomTo(() => 1)}
        >
          {percent}%
        </button>
        <button
          type="button"
          aria-label="Zoom in"
          title="Zoom in"
          disabled={isList || camera.zoom >= maxZoom}
          onClick={() => zoomTo((zoom) => zoom * zoomStep)}
        >
          +
        </button>
        <button type="button" disabled={isList} onClick={fit}>
          Fit to page
        </button>
        <button type="button" aria-pressed={isList} onClick={() => setIsList((shown) => !shown)}>
          List
        </button>
        {tools}
      </div>
      <p id={`${id}-help`} hidden>
        Arrow keys move the canvas, plus and minus zoom, and zero fits the page. List shows every item and connection as
        text.
      </p>
      {/* Pointer shortcuts: the page tools, the keys on an item and the list do the same. The canvas scrolls,
          so it takes the focus like any scrolling area. */}
      {/* eslint-disable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
      <div
        ref={view}
        className={`block-editor-canvas${isSpaceHeld ? " is-panning" : ""}`}
        role="group"
        aria-label="Canvas"
        aria-describedby={`${id}-help`}
        tabIndex={0}
        hidden={isList}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => release(event, true)}
        onPointerCancel={(event) => release(event, false)}
        onPointerLeave={() => setHovered(null)}
        onDragStart={(event) => {
          if (view.current?.contains(event.target as Element)) event.preventDefault();
        }}
        onDoubleClick={(event) => {
          if (session && !isReadOnly && isBackPressed.current && isBackground(event.target as Element))
            session.run(addItem("paragraph", onCanvas(event), true));
        }}
        onDragOver={(event) => {
          if (!isReadOnly && event.dataTransfer.types.includes("Files")) event.preventDefault();
        }}
        onDropCapture={(event) => {
          if (!view.current?.contains(event.target as Element)) return;
          event.preventDefault();
          event.stopPropagation();
          const files = Array.from(event.dataTransfer.files);
          if (!isReadOnly && files.length > 0) void session?.upload(files, undefined, onCanvas(event));
        }}
      >
        <div
          className="block-editor-world"
          data-canvas-back=""
          style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})` }}
        >
          {/* A screen reader finds each arrow in words in the page itself, and in the list. */}
          <svg className="block-editor-arrows" aria-hidden="true">
            {arrows.map((arrow) => (
              <g key={arrow.id} className={arrow.id === chosenArrow?.id ? "is-chosen" : undefined}>
                <path d={arrow.path} />
                <path className="block-editor-arrow-head" d={arrow.head} />
                <path
                  className="block-editor-arrow-area"
                  d={arrow.path}
                  onClick={() => session?.run(selectArrow(arrow.id))}
                />
              </g>
            ))}
            {pulledFrom && pulledTo ? <path d={arrowLine(pulledFrom, pulledTo).path} /> : null}
          </svg>
          {children}
          {arrows
            .filter(({ label }) => label)
            .map((arrow) => (
              <span
                key={arrow.id}
                className={`block-editor-arrow-label${arrow.id === chosenArrow?.id ? " is-chosen" : ""}`}
                aria-hidden="true"
                style={{ left: arrow.middle.x, top: arrow.middle.y }}
                onClick={() => session?.run(selectArrow(arrow.id))}
              >
                {arrow.label}
              </span>
            ))}
        </div>
        {pull?.over && boxes.has(pull.over) ? (
          <div className="block-editor-canvas-frame is-target" style={onView(boxes.get(pull.over)!)} />
        ) : null}
        {framed && framedItem && !isReadOnly ? (
          <div className="block-editor-canvas-frame" style={onView(framed)} aria-hidden="true">
            {canPlace(framedItem.node) ? (
              <>
                <span data-canvas-handle="move" data-item={framedID} title="Drag to move">
                  ⠿
                </span>
                <span data-canvas-handle="resize" data-item={framedID} title="Drag to resize" />
              </>
            ) : null}
            <span data-canvas-handle="connect" data-item={framedID} title="Drag to another item to connect them" />
          </div>
        ) : null}
      </div>
      {/* eslint-enable jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/no-noninteractive-tabindex */}
      <p className="block-editor-unseen" aria-live="polite">
        {spot && current
          ? `${itemName(current.node, app)}, selected at ${Math.round(spot.x)} across, ${Math.round(spot.y)} down`
          : ""}
      </p>
      {isList && session ? (
        <CanvasList
          session={session}
          app={app}
          isReadOnly={isReadOnly}
          onShow={(command) => {
            // The canvas has to be on screen before it can move to the item.
            flushSync(() => setIsList(false));
            session.run(command);
            session.canvas?.reveal();
          }}
        />
      ) : null}
      {state && canvasItems(state.doc).length === 1 && !isList && !isReadOnly ? (
        <p className="block-editor-canvas-tip">Double-click the canvas to write, or add a sticky note.</p>
      ) : null}
    </>
  );
}
