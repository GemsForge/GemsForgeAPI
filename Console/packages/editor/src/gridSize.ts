/** A block's size on a grid page. A side that isn't set takes the block's usual size. */
export interface GridSize {
  /** Columns of 12. */
  width?: number;
  /** Rows the block fills at least. It grows when its contents need more. */
  height?: number;
}

export const gridColumns = 12;
/** Narrower than this, words stop being readable. */
export const minGridWidth = 3;
export const maxGridHeight = 20;
/** A tablet page has 6 columns, and a block takes half or all of them so rows fill up. */
const tabletWidth = (width: number) => (width < gridColumns / 2 ? 3 : 6);

const whole = (value: unknown, min: number, max: number) =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : undefined;

/** The size saved in a block's `props.grid`, or null when there is none this editor can use. */
export function readGridSize(value: unknown): GridSize | null {
  if (!value || typeof value !== "object") return null;
  const width = whole((value as GridSize).width, minGridWidth, gridColumns);
  const height = whole((value as GridSize).height, 1, maxGridHeight);
  if (width === undefined && height === undefined) return null;
  return { ...(width === undefined ? {} : { width }), ...(height === undefined ? {} : { height }) };
}

/** `props` with this size. What else was saved in `grid` is handed back as it came. */
export function withGridSize(props: Record<string, unknown>, size: GridSize | null): Record<string, unknown> {
  const { grid, ...rest } = props;
  if (!size && !readGridSize(grid)) return props;
  const { width: _width, height: _height, ...others } = (grid ?? {}) as Record<string, unknown>;
  const next = { ...others, ...size };
  return Object.keys(next).length > 0 ? { ...rest, grid: next } : rest;
}

/** The settings `editor.css` reads to place a block on 12 columns, or 6 on a tablet. */
export const gridStyle = (width: number, height: number | undefined) =>
  `--_width: ${width}; --_tablet-width: ${tabletWidth(width)}; --_height: ${height ?? 0}`;

/** What a page's grid looks like now, in pixels. */
export interface GridMeasures {
  /** 12, or 6 on a tablet. */
  columns: number;
  /** One column with the gap after it. */
  step: number;
  gap: number;
  row: number;
}

/** The size a block gets when its corner is dragged by `dx` and `dy`, and the box that shows it. */
export function draggedSize(
  box: { width: number; height: number },
  current: { width: number; height?: number },
  { dx, dy }: { dx: number; dy: number },
  { columns, step, gap, row }: GridMeasures,
): { size: { width: number; height?: number }; width: number; height: number } {
  const tablet = columns < gridColumns;
  const dragged = (box.width + dx + gap) / step;
  const span = tablet
    ? tabletWidth(dragged < columns * 0.75 ? minGridWidth : columns)
    : Math.min(columns, Math.max(minGridWidth, Math.round(dragged)));
  // A block that still looks the same on a tablet keeps its desktop width.
  const width = tablet && tabletWidth(current.width) === span ? current.width : span;
  const rows = Math.min(maxGridHeight, Math.round((box.height + dy) / row));
  // Dragging sideways leaves the height alone.
  const height = Math.abs(dy) < row / 2 ? current.height : rows < 1 ? undefined : rows;
  return {
    size: { width, height },
    width: span * step - gap,
    height: Math.abs(dy) < row / 2 ? box.height : Math.max(rows, 1) * row,
  };
}
