import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router-dom";
import type { SchemaMap } from "@gemsforge/engine/types";
import { countOf } from "../workspace/relationText";
import { BOX, canvasSize, FILES_ID, linkPaths, onCanvas, type Point, type Positions } from "./schemaMapLayout";

/** How far one arrow key or Move button moves a box. */
export const MOVE_STEP = 24;
/** A press has to travel this far to count as a drag, so a shaky click still selects. */
const DRAG_THRESHOLD = 4;

const arrows: Readonly<Record<string, Point>> = {
  ArrowLeft: { x: -MOVE_STEP, y: 0 },
  ArrowRight: { x: MOVE_STEP, y: 0 },
  ArrowUp: { x: 0, y: -MOVE_STEP },
  ArrowDown: { x: 0, y: MOVE_STEP },
};

type SchemaMapCanvasProps = {
  map: SchemaMap;
  positions: Positions;
  selectedID?: string;
  showsFiles: boolean;
  /** A table's Space, for its second line and its top colour. */
  spaceOf: (tableID: string) => { name: string; hue?: string };
  pathOf: (tableID: string) => string;
  linkCount: (tableID: string) => number;
  onSelect: (tableID: string) => void;
  onMove: (tableID: string, to: Point) => void;
};

/**
 * The map itself (#673). Every box is a button in the page's tab order with its Open link after it.
 * The lines are decoration: the same links are listed as text in the panel and on the other tabs.
 */
export function SchemaMapCanvas({
  map,
  positions,
  selectedID,
  showsFiles,
  spaceOf,
  pathOf,
  linkCount,
  onSelect,
  onMove,
}: SchemaMapCanvasProps) {
  const helpID = useId();
  const markerID = useId();
  const [dragged, setDragged] = useState<{ tableID: string; point: Point } | null>(null);
  const press = useRef<{ tableID: string; x: number; y: number; from: Point; moved: boolean } | null>(null);
  const shown = dragged ? { ...positions, [dragged.tableID]: dragged.point } : positions;
  const boxIDs = [...map.tables.map((table) => table.tableID), ...(showsFiles ? [FILES_ID] : [])];
  const size = canvasSize(boxIDs.flatMap((id) => shown[id] ?? []));
  const place = (id: string): CSSProperties => ({ left: shown[id]?.x, top: shown[id]?.y, ...BOX });

  // A new link can move the selected box to another group, so the map follows it there.
  const canvasRef = useRef<HTMLDivElement>(null);
  const selectedPoint = selectedID ? positions[selectedID] : undefined;
  const drawnLinks = useRef(map.links.length);
  useEffect(() => {
    if (drawnLinks.current === map.links.length) return;
    drawnLinks.current = map.links.length;
    const canvas = canvasRef.current;
    if (!canvas || !selectedPoint) return;
    canvas.scrollLeft = selectedPoint.x + BOX.width / 2 - canvas.clientWidth / 2;
    canvas.scrollTop = selectedPoint.y + BOX.height / 2 - canvas.clientHeight / 2;
  }, [map.links.length, selectedPoint]);

  const startPress = (event: PointerEvent, tableID: string) => {
    // A finger scrolls the map; the panel's Move buttons move a box there.
    if (event.pointerType === "touch" || event.button !== 0) return;
    press.current = { tableID, x: event.clientX, y: event.clientY, from: positions[tableID], moved: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const movePress = (event: PointerEvent) => {
    const current = press.current;
    if (!current) return;
    const by = { x: event.clientX - current.x, y: event.clientY - current.y };
    if (!current.moved && Math.hypot(by.x, by.y) < DRAG_THRESHOLD) return;
    current.moved = true;
    setDragged({ tableID: current.tableID, point: onCanvas({ x: current.from.x + by.x, y: current.from.y + by.y }) });
  };
  const endPress = (keeps: boolean) => {
    if (keeps && press.current?.moved && dragged) onMove(dragged.tableID, dragged.point);
    press.current = null;
    setDragged(null);
  };
  const moveByKey = (event: KeyboardEvent, tableID: string) => {
    const by = arrows[event.key];
    if (!by || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const from = positions[tableID];
    onMove(tableID, onCanvas({ x: from.x + by.x, y: from.y + by.y }));
  };

  return (
    <div ref={canvasRef} className="databases-map-canvas">
      <p id={helpID} className="table-kit-visually-hidden">
        Press Enter to select a table. Arrow keys move its box.
      </p>
      <div className="databases-map-surface" style={{ width: size.width, height: size.height }}>
        <svg width={size.width} height={size.height} aria-hidden="true" focusable="false">
          <defs>
            <marker
              id={markerID}
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerUnits="userSpaceOnUse"
              markerWidth="10"
              markerHeight="10"
              orient="auto"
            >
              <path d="M 0 0 L 8 4 L 0 8 z" />
            </marker>
          </defs>
          {linkPaths(map.links, shown).map(({ link, path }) => (
            <path
              key={link.id}
              d={path}
              data-kind={link.kind}
              className={link.kind === "Relation" ? "databases-map-line is-relation" : "databases-map-line is-database"}
              // A file link has no target table, which must not match having no table selected.
              data-selected={(selectedID && [link.sourceTableID, link.targetTableID].includes(selectedID)) || undefined}
              markerEnd={`url(#${markerID})`}
            />
          ))}
        </svg>
        <ul aria-label="Tables on the map">
          {map.tables.map((table) => {
            const space = spaceOf(table.tableID);
            const count = linkCount(table.tableID);
            return (
              <li
                key={table.tableID}
                className="databases-map-box"
                data-selected={table.tableID === selectedID || undefined}
                data-dragging={dragged?.tableID === table.tableID || undefined}
                style={
                  { ...place(table.tableID), ...(space.hue ? { "--gem-domain-hue": space.hue } : {}) } as CSSProperties
                }
              >
                <button
                  type="button"
                  data-table-id={table.tableID}
                  aria-pressed={table.tableID === selectedID}
                  aria-describedby={helpID}
                  onPointerDown={(event) => startPress(event, table.tableID)}
                  onPointerMove={movePress}
                  onPointerUp={() => endPress(true)}
                  onPointerCancel={() => endPress(false)}
                  onClick={() => onSelect(table.tableID)}
                  onKeyDown={(event) => moveByKey(event, table.tableID)}
                >
                  <strong>{table.title}</strong>
                  <span className="table-kit-visually-hidden">, </span>
                  <small>{space.name}</small>
                  <span className="table-kit-visually-hidden">, {countOf(count, "link")}</span>
                </button>
                <Link to={pathOf(table.tableID)} aria-label={`Open ${table.title}`} title={`Open ${table.title}`}>
                  <ArrowUpRight size={14} aria-hidden="true" />
                </Link>
              </li>
            );
          })}
          {showsFiles ? (
            <li className="databases-map-box is-files" style={place(FILES_ID)}>
              <span>
                <strong>Files</strong>
                <small>Not a table</small>
              </span>
            </li>
          ) : null}
        </ul>
      </div>
    </div>
  );
}
