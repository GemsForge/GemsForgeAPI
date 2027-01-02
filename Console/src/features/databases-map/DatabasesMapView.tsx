import { useRef, useState, type KeyboardEvent } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from "lucide-react";
import { Link } from "react-router-dom";
import { GSelectField, GemButton } from "@gemsforge/ui-tamagui";
import { QueryFeedback } from "@gemsforge/engine/components/QueryFeedback";
import { useSchemaMapQuery } from "@gemsforge/engine/data/schemaMapQueries";
import { useTablesQuery } from "@gemsforge/engine/data/tableRegistryQueries";
import { useSpacesQuery, useViewsQuery } from "@gemsforge/engine/data/workspaceQueries";
import { useStoredState } from "@gemsforge/engine/hooks/useStoredState";
import type { SchemaMap, SchemaMapTable } from "@gemsforge/engine/types";
import { lifeAreaHue } from "@gemsforge/engine/features/workspace/lifeAreaGroups";
import { consoleTypes } from "@gemsforge/engine/features/workspace/propertyDefinitions";
import { CreateRelationDialog } from "../workspace/RelationDialogs";
import { countOf } from "../workspace/relationText";
import { WireframeSystemPage } from "../workspace/WireframeSystemPages";
import {
  builtInCollection,
  collectionPath,
  orderedSpaces,
} from "@gemsforge/engine/features/workspace/workspaceTargets";
import { AddFieldDialog, AddTableDialog } from "./SchemaDialogs";
import { MOVE_STEP, SchemaMapCanvas } from "./SchemaMapCanvas";
import { defaultPositions, onCanvas, parsePositions, type Point, type Positions } from "./schemaMapLayout";
import { linkKindLabels, linksOf, managedPaths, reviewItems, visibleMap, type ReviewItem } from "./schemaMapModel";
import "./databases-map.css";

const tabs = [
  { id: "map", label: "Map" },
  { id: "tables", label: "Table list" },
  { id: "fields", label: "Fields" },
] as const;
type TabID = (typeof tabs)[number]["id"];

/** GSelectField can't hold an empty value, so "every Space" uses this. */
const allSpaces = "all";
const noPositions: Positions = {};

type OpenDialog = { kind: "field" | "relation" | "table"; tableID?: string };

/**
 * The Databases map (#673): the hub's tables as boxes, with a solid line for each Relation property
 * and a dashed line for each link only the database knows. The Table list and Fields tabs show the
 * same schema as text, and the + buttons build tables, fields and relations after a preview.
 *
 * Moved boxes are kept in this browser. Table IDs differ in every hub, so one hub's layout never
 * touches another's.
 */
export function DatabasesMapView() {
  const query = useSchemaMapQuery();
  const spaces = orderedSpaces(useSpacesQuery().data ?? []);
  const tables = useTablesQuery().data;
  const views = useViewsQuery().data;
  const [tab, setTab] = useState<TabID>("map");
  const [spaceID, setSpaceID] = useState("");
  const [showsFiles, setShowsFiles] = useState(false);
  const [selectedID, setSelectedID] = useState<string>();
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [moved, setMoved] = useStoredState<Positions>("gemsforge:databases-map", noPositions, parsePositions);
  const tabRefs = useRef<Partial<Record<TabID, HTMLButtonElement | null>>>({});

  const whole = query.data;
  const map = whole ? visibleMap(whole, spaceID, showsFiles) : undefined;
  const placed = map
    ? defaultPositions(
        map.tables,
        map.links,
        spaces.map((space) => space.spaceID),
      )
    : noPositions;
  const positions = { ...placed, ...moved };
  const selected = map?.tables.find((table) => table.tableID === selectedID);

  const spaceOf = (tableID: string) => {
    const id = whole?.tables.find((table) => table.tableID === tableID)?.spaceID;
    const space = spaces.find((candidate) => candidate.spaceID === id);
    return { name: space?.name ?? "No Space", hue: lifeAreaHue(space?.hueToken) };
  };
  const pathOf = (tableID: string) => {
    const table = whole?.tables.find((candidate) => candidate.tableID === tableID);
    if (table?.managedBy) return managedPaths[table.managedBy] ?? "/";
    const name = table?.physicalName ?? "";
    const entry = builtInCollection(name) ?? {
      label: name,
      tableName: name,
      path: `/schema/${encodeURIComponent(name)}`,
    };
    return collectionPath(entry, views);
  };
  const linkCount = (tableID: string) => (map ? linksOf(tableID, map).length : 0);

  const moveTable = (table: SchemaMapTable, to: Point) => {
    setMoved((current) => ({ ...current, [table.tableID]: to }));
    setAnnouncement(`${table.title} is ${to.x} across and ${to.y} down.`);
  };
  /** Shows a table on the map and puts keyboard focus on its box. */
  const showOnMap = (tableID: string) => {
    setSelectedID(tableID);
    setTab("map");
    requestAnimationFrame(() => {
      const box = document.querySelector<HTMLElement>(`[data-table-id="${CSS.escape(tableID)}"]`);
      box?.focus({ preventScroll: true });
      box?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    });
  };
  const changeTab = (event: KeyboardEvent) => {
    const index = tabs.findIndex((item) => item.id === tab);
    const next = {
      ArrowRight: (index + 1) % tabs.length,
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setTab(tabs[next].id);
    tabRefs.current[tabs[next].id]?.focus();
  };

  return (
    <WireframeSystemPage
      title="Databases map"
      description="Your tables, their fields and how they link, read from the live database."
      count={map?.tables.length ?? 0}
      countLabel={{ singular: "table", plural: "tables" }}
      showCount={Boolean(map)}
    >
      <div className="databases-map-bar">
        <div className="databases-map-tabs" role="tablist" aria-label="Show the schema as">
          {tabs.map(({ id, label }) => (
            <button
              key={id}
              ref={(element) => {
                tabRefs.current[id] = element;
              }}
              type="button"
              role="tab"
              id={`databases-map-tab-${id}`}
              aria-selected={tab === id}
              aria-controls="databases-map-panel"
              tabIndex={tab === id ? 0 : -1}
              onClick={() => setTab(id)}
              onKeyDown={changeTab}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="databases-map-space">
          <GSelectField
            id="databases-map-space"
            label="Space"
            value={spaceID || allSpaces}
            options={[
              { value: allSpaces, label: "All" },
              ...spaces.map((space) => ({ value: space.spaceID, label: space.name })),
            ]}
            onChange={(value) => setSpaceID(value === allSpaces ? "" : value)}
            wireframe
          />
        </div>
        <button
          type="button"
          className="databases-map-toggle"
          aria-pressed={showsFiles}
          onClick={() => setShowsFiles((shows) => !shows)}
        >
          File links
        </button>
        <div className="databases-map-actions">
          {(["field", "relation", "table"] as const).map((kind) => (
            <GemButton
              key={kind}
              type="button"
              {...(kind === "table" ? {} : { variant: "outlined", tone: "secondary" })}
              aria-haspopup="dialog"
              disabled={!whole}
              onClick={() => setDialog({ kind, tableID: selected?.tableID })}
            >
              {{ field: "+ Field", relation: "+ Relation", table: "+ Table" }[kind]}
            </GemButton>
          ))}
        </div>
      </div>
      <QueryFeedback query={query} />
      <p className="table-kit-visually-hidden" role="status">
        {announcement}
      </p>
      {whole && map ? (
        <div className="databases-map-layout">
          <div id="databases-map-panel" role="tabpanel" aria-labelledby={`databases-map-tab-${tab}`}>
            {map.tables.length === 0 ? (
              <section className="wireframe-empty-state">
                <strong>No tables here yet</strong>
                <p>{spaceID ? "This Space has no tables." : "Add your first table with + Table."}</p>
              </section>
            ) : tab === "map" ? (
              <>
                <SchemaMapCanvas
                  map={map}
                  positions={positions}
                  selectedID={selected?.tableID}
                  showsFiles={showsFiles}
                  spaceOf={spaceOf}
                  pathOf={pathOf}
                  linkCount={linkCount}
                  onSelect={setSelectedID}
                  onMove={(tableID, to) => {
                    const table = map.tables.find((candidate) => candidate.tableID === tableID);
                    if (table) moveTable(table, to);
                  }}
                />
                <MapLegend
                  showsFiles={showsFiles}
                  canReset={Object.keys(moved).length > 0}
                  onReset={() => {
                    setMoved(() => noPositions);
                    setAnnouncement("Every box is back in its first place.");
                  }}
                />
              </>
            ) : tab === "tables" ? (
              <TableList
                map={map}
                spaceName={(tableID) => spaceOf(tableID).name}
                pathOf={pathOf}
                onShow={showOnMap}
                onAdd={(kind, tableID) => setDialog({ kind, tableID })}
              />
            ) : (
              <FieldList map={map} />
            )}
          </div>
          <aside className="databases-map-aside" aria-label="Relationships">
            {selected ? (
              <SelectedTable
                table={selected}
                map={map}
                spaceName={spaceOf(selected.tableID).name}
                path={pathOf(selected.tableID)}
                onMove={
                  tab === "map"
                    ? (by) => {
                        const from = positions[selected.tableID];
                        moveTable(selected, onCanvas({ x: from.x + by.x, y: from.y + by.y }));
                      }
                    : undefined
                }
              />
            ) : null}
            <ReviewList
              items={reviewItems(whole, spaceID)}
              isShown={(tableID) => map.tables.some((table) => table.tableID === tableID)}
              onShow={showOnMap}
            />
          </aside>
        </div>
      ) : null}
      {dialog?.kind === "field" && whole ? (
        <AddFieldDialog tables={whole.tables} tableID={dialog.tableID} onClose={() => setDialog(null)} />
      ) : null}
      {dialog?.kind === "relation" ? (
        <CreateRelationDialog
          canChooseTable
          table={tables?.find((table) => table.tableID === dialog.tableID)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "table" ? (
        <AddTableDialog spaces={spaces} spaceID={spaceID} onClose={() => setDialog(null)} />
      ) : null}
    </WireframeSystemPage>
  );
}

function MapLegend({ showsFiles, canReset, onReset }: { showsFiles: boolean; canReset: boolean; onReset: () => void }) {
  return (
    <div className="databases-map-legend">
      <ul aria-label="What the lines mean">
        <li>
          <svg width="32" height="8" aria-hidden="true">
            <path className="databases-map-line is-relation" d="M 0 4 H 32" />
          </svg>
          Relation: shows in views
        </li>
        <li>
          <svg width="32" height="8" aria-hidden="true">
            <path className="databases-map-line is-database" d="M 0 4 H 32" />
          </svg>
          Database link only{showsFiles ? ", or a file" : ""}
        </li>
        <li>The top colour is the table&rsquo;s Space</li>
      </ul>
      {canReset ? (
        <GemButton type="button" variant="quiet" tone="secondary" size="xs" onClick={onReset}>
          Reset layout
        </GemButton>
      ) : null}
    </div>
  );
}

const moves = [
  { label: "left", icon: ArrowLeft, by: { x: -MOVE_STEP, y: 0 } },
  { label: "right", icon: ArrowRight, by: { x: MOVE_STEP, y: 0 } },
  { label: "up", icon: ArrowUp, by: { x: 0, y: -MOVE_STEP } },
  { label: "down", icon: ArrowDown, by: { x: 0, y: MOVE_STEP } },
] as const;

function SelectedTable({
  table,
  map,
  spaceName,
  path,
  onMove,
}: {
  table: SchemaMapTable;
  map: SchemaMap;
  spaceName: string;
  path: string;
  onMove?: (by: Point) => void;
}) {
  const links = linksOf(table.tableID, map);
  return (
    <section className="databases-map-selected" aria-labelledby="databases-map-selected">
      <h2 id="databases-map-selected">{table.title}</h2>
      <p>
        {spaceName} · {countOf(table.fields.length, "field")} · {countOf(links.length, "link")}
      </p>
      {table.managedBy ? <p>View only here. The {table.managedBy} page changes it.</p> : null}
      {links.length ? (
        <ul>
          {links.map(({ link, other }) => (
            <li key={link.id}>
              <span>
                {link.name}
                <small>
                  {link.sourceTableID === table.tableID ? "To" : "From"} {other?.title ?? "Files"}
                </small>
              </span>
              <span className="databases-map-pill">{linkKindLabels[link.kind]}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="databases-map-selected-actions">
        <Link to={path}>{table.managedBy ? `Open the ${table.managedBy} page` : `Open ${table.title}`}</Link>
        {onMove ? (
          <div role="group" aria-label={`Move ${table.title}`}>
            {moves.map(({ label, icon: Icon, by }) => (
              <button
                key={label}
                type="button"
                aria-label={`Move ${label}`}
                title={`Move ${label}`}
                onClick={() => onMove(by)}
              >
                <Icon size={14} aria-hidden="true" />
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </section>
  );
}

function ReviewList({
  items,
  isShown,
  onShow,
}: {
  items: readonly ReviewItem[];
  isShown: (tableID: string) => boolean;
  onShow: (tableID: string) => void;
}) {
  return (
    <section className="databases-map-review" aria-labelledby="databases-map-review">
      <h2 id="databases-map-review">Relationships to review</h2>
      {items.length === 0 ? (
        <p>Nothing to review: every table is linked, and every link shows in views.</p>
      ) : (
        <>
          <p>Links that views don&rsquo;t show, and tables linked to nothing.</p>
          <ul>
            {items.map((item) => {
              // With a Space chosen, a link can start in a table that isn't on the map.
              const tableID =
                item.kind === "Link only" && !isShown(item.table.tableID) ? item.target.tableID : item.table.tableID;
              return (
                <li key={item.kind === "Link only" ? item.link.id : item.table.tableID}>
                  <button type="button" onClick={() => onShow(tableID)}>
                    <span>
                      {item.kind === "Link only" ? `${item.table.title} → ${item.target.title}` : item.table.title}
                      {item.kind === "Link only" ? <small>{item.link.name}</small> : null}
                    </span>
                    <span className="databases-map-pill">{item.kind}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

function TableList({
  map,
  spaceName,
  pathOf,
  onShow,
  onAdd,
}: {
  map: SchemaMap;
  spaceName: (tableID: string) => string;
  pathOf: (tableID: string) => string;
  onShow: (tableID: string) => void;
  onAdd: (kind: "field" | "relation", tableID: string) => void;
}) {
  return (
    <div className="databases-map-table" role="region" aria-label="Table list" tabIndex={0}>
      <table>
        <thead>
          <tr>
            <th scope="col">Table</th>
            <th scope="col">Space</th>
            <th scope="col">Fields</th>
            <th scope="col">Links to</th>
            <th scope="col">Actions</th>
          </tr>
        </thead>
        <tbody>
          {map.tables.map((table) => {
            const others = linksOf(table.tableID, map).map(({ link, other }) => ({
              id: link.id,
              text: `${other?.title ?? "Files"} (${linkKindLabels[link.kind]})`,
            }));
            return (
              <tr key={table.tableID}>
                <th scope="row">
                  <Link to={pathOf(table.tableID)}>{table.title}</Link>
                </th>
                <td>{spaceName(table.tableID)}</td>
                <td>{table.fields.length}</td>
                <td>
                  {others.length ? (
                    <ul>
                      {others.map((other) => (
                        <li key={other.id}>{other.text}</li>
                      ))}
                    </ul>
                  ) : (
                    "Not linked"
                  )}
                </td>
                <td>
                  <div className="databases-map-row-actions">
                    <button
                      type="button"
                      aria-label={`Show on map: ${table.title}`}
                      onClick={() => onShow(table.tableID)}
                    >
                      Show on map
                    </button>
                    {table.managedBy ? null : (
                      <button
                        type="button"
                        aria-label={`+ Relation for ${table.title}`}
                        onClick={() => onAdd("relation", table.tableID)}
                      >
                        + Relation
                      </button>
                    )}
                    {table.canAddFields ? (
                      <button
                        type="button"
                        aria-label={`+ Field for ${table.title}`}
                        onClick={() => onAdd("field", table.tableID)}
                      >
                        + Field
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function FieldList({ map }: { map: SchemaMap }) {
  return (
    <div className="databases-map-table" role="region" aria-label="Fields" tabIndex={0}>
      <table>
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">Type</th>
            <th scope="col">Stored as</th>
            <th scope="col">Links to</th>
          </tr>
        </thead>
        {map.tables.map((table) => {
          const links = linksOf(table.tableID, map);
          return (
            <tbody key={table.tableID}>
              <tr>
                <th scope="rowgroup" colSpan={4}>
                  {table.title}
                </th>
              </tr>
              {table.fields.map((field) => {
                const held = links.find(({ link }) =>
                  field.columnName
                    ? link.sourceTableID === table.tableID && link.columnName === field.columnName
                    : link.id === field.key.replace(/:target$/, ""),
                );
                return (
                  <tr key={field.key}>
                    <th scope="row">{field.name}</th>
                    <td>
                      {consoleTypes[field.type]}
                      {field.isKey ? " · Key" : field.isRequired ? " · Required" : ""}
                    </td>
                    <td>{field.columnName ? `${field.columnName} (${field.dataType || "any"})` : "Not a column"}</td>
                    <td>{held ? `${held.other?.title ?? "Files"} (${linkKindLabels[held.link.kind]})` : "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          );
        })}
      </table>
    </div>
  );
}
