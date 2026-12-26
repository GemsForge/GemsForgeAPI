/** Where a block is on a canvas page, in canvas units: one is a pixel at 100%. */
export interface CanvasPlace {
  x: number;
  y: number;
  /** A side that isn't set takes the block's usual size. */
  width?: number;
  /** The least height. The block grows when its contents need more. */
  height?: number;
}

export interface CanvasBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CanvasPoint {
  x: number;
  y: number;
}

/** How the canvas is seen: `x` and `y` are where its origin is in the window onto it, in pixels. */
export interface CanvasCamera extends CanvasPoint {
  zoom: number;
}

export const minItemWidth = 120;
export const maxItemWidth = 1600;
export const minItemHeight = 40;
export const maxItemHeight = 2000;
/** The space between a block and one that follows it without a place of its own. */
export const itemGap = 16;
export const minZoom = 0.25;
export const maxZoom = 2;
/** Far enough for any page, and near enough that every number stays exact. */
const farthest = 100_000;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

/** The place as it is saved: whole numbers, within the canvas. */
export function tidyPlace({ x, y, width, height }: CanvasPlace): CanvasPlace {
  return {
    x: Math.round(clamp(x, -farthest, farthest)),
    y: Math.round(clamp(y, -farthest, farthest)),
    ...(width === undefined ? {} : { width: Math.round(clamp(width, minItemWidth, maxItemWidth)) }),
    ...(height === undefined ? {} : { height: Math.round(clamp(height, minItemHeight, maxItemHeight)) }),
  };
}

/** The place saved in a block's `props.canvas`, or null when there is none this editor can use. */
export function readCanvasPlace(value: unknown): CanvasPlace | null {
  if (!value || typeof value !== "object") return null;
  const { x, y, width, height } = value as Record<string, unknown>;
  const at = { x: number(x), y: number(y) };
  if (at.x === undefined || at.y === undefined) return null;
  return tidyPlace({ x: at.x, y: at.y, width: number(width), height: number(height) });
}

const samePlace = (left: CanvasPlace | null, right: CanvasPlace | null) =>
  left?.x === right?.x && left?.y === right?.y && left?.width === right?.width && left?.height === right?.height;

/** `props` with this place. What else was saved in `canvas` is handed back as it came. */
export function withCanvasPlace(props: Record<string, unknown>, place: CanvasPlace | null): Record<string, unknown> {
  const { canvas, ...rest } = props;
  if (samePlace(readCanvasPlace(canvas), place)) return props;
  const { x: _x, y: _y, width: _width, height: _height, ...others } = (canvas ?? {}) as Record<string, unknown>;
  const next = { ...others, ...place };
  return Object.keys(next).length > 0 ? { ...rest, canvas: next } : rest;
}

/** The box around all of them, or null when there are none. */
export function boundsOf(boxes: Iterable<CanvasBox>): CanvasBox | null {
  const all = [...boxes];
  if (all.length === 0) return null;
  const x = Math.min(...all.map((box) => box.x));
  const y = Math.min(...all.map((box) => box.y));
  return {
    x,
    y,
    width: Math.max(...all.map((box) => box.x + box.width)) - x,
    height: Math.max(...all.map((box) => box.y + box.height)) - y,
  };
}

/** Shows the whole box, never larger than 100%. One that can't fit shows its start. */
export function fitCamera(box: CanvasBox, view: { width: number; height: number }, margin = 32): CanvasCamera {
  const zoom = clamp(
    Math.min((view.width - margin * 2) / box.width, (view.height - margin * 2) / box.height, 1),
    minZoom,
    1,
  );
  const start = (size: number, room: number) => Math.max((room - size * zoom) / 2, margin);
  return { zoom, x: start(box.width, view.width) - box.x * zoom, y: start(box.height, view.height) - box.y * zoom };
}

/** Changes the zoom and keeps the point under `at` (in the window onto the canvas) where it is. */
export function zoomAt(camera: CanvasCamera, zoom: number, at: CanvasPoint): CanvasCamera {
  const next = clamp(zoom, minZoom, maxZoom);
  const by = next / camera.zoom;
  return { zoom: next, x: at.x - (at.x - camera.x) * by, y: at.y - (at.y - camera.y) * by };
}

/** The camera moved just enough to show the box, given in pixels in the window onto the canvas. */
export function cameraShowing(
  camera: CanvasCamera,
  box: CanvasBox,
  view: { width: number; height: number },
  margin = 24,
): CanvasCamera {
  const shift = (start: number, size: number, room: number) => {
    if (start < margin || size > room - margin * 2) return margin - start;
    return Math.min(room - margin - (start + size), 0);
  };
  const isShown = (start: number, size: number, room: number) => start >= 0 && start + size <= room;
  const x = isShown(box.x, box.width, view.width) ? 0 : shift(box.x, box.width, view.width);
  const y = isShown(box.y, box.height, view.height) ? 0 : shift(box.y, box.height, view.height);
  return x === 0 && y === 0 ? camera : { ...camera, x: camera.x + x, y: camera.y + y };
}

const centerOf = ({ x, y, width, height }: CanvasBox): CanvasPoint => ({ x: x + width / 2, y: y + height / 2 });

export interface ArrowLine {
  path: string;
  /** The triangle at its end. */
  head: string;
  /** The middle of the line, where its label goes. */
  middle: CanvasPoint;
}

/** A curve from the side of one box to the facing side of the other. */
export function arrowLine(from: CanvasBox, to: CanvasBox): ArrowLine {
  const a = centerOf(from);
  const b = centerOf(to);
  // The gap between the boxes decides, so a wide box above another is still left from below.
  const gapX = Math.abs(b.x - a.x) - (from.width + to.width) / 2;
  const gapY = Math.abs(b.y - a.y) - (from.height + to.height) / 2;
  const sideways = gapX >= gapY;
  const way = sideways ? Math.sign(b.x - a.x) || 1 : Math.sign(b.y - a.y) || 1;
  const side = ({ width, height }: CanvasBox, at: CanvasPoint, by: number): CanvasPoint =>
    sideways ? { x: at.x + (by * width) / 2, y: at.y } : { x: at.x, y: at.y + (by * height) / 2 };
  const start = side(from, a, way);
  const end = side(to, b, -way);
  const bend = Math.max(Math.abs(sideways ? end.x - start.x : end.y - start.y) / 2, 24) * way;
  const c1 = sideways ? { x: start.x + bend, y: start.y } : { x: start.x, y: start.y + bend };
  const c2 = sideways ? { x: end.x - bend, y: end.y } : { x: end.x, y: end.y - bend };
  const point = ({ x, y }: CanvasPoint) => `${Math.round(x)} ${Math.round(y)}`;
  // Straight into the side it ends at.
  const back = sideways ? { x: end.x - 10 * way, y: end.y } : { x: end.x, y: end.y - 10 * way };
  const across = sideways ? { x: 0, y: 5 } : { x: 5, y: 0 };
  return {
    head: `M ${point(end)} L ${point({ x: back.x + across.x, y: back.y + across.y })} L ${point({ x: back.x - across.x, y: back.y - across.y })} Z`,
    path: `M ${point(start)} C ${point(c1)}, ${point(c2)}, ${point(end)}`,
    middle: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
  };
}

/** The nearest box in a direction, for moving between items by keyboard. */
export function nearestBox(
  boxes: ReadonlyMap<string, CanvasBox>,
  fromID: string,
  { x: dx, y: dy }: CanvasPoint,
): string | null {
  const from = boxes.get(fromID);
  if (!from) return null;
  const start = centerOf(from);
  let best: { id: string; far: number } | null = null;
  for (const [id, box] of boxes) {
    const at = centerOf(box);
    const along = (at.x - start.x) * dx + (at.y - start.y) * dy;
    if (id === fromID || along <= 0) continue;
    // Straight ahead beats close by but off to the side.
    const far = along + 2 * Math.abs((at.x - start.x) * dy + (at.y - start.y) * dx);
    if (!best || far < best.far) best = { id, far };
  }
  return best?.id ?? null;
}
