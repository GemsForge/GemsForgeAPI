import React, {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ChevronDown,
  ChevronLeft,
  Archive,
  Expand,
  GalleryHorizontal,
  GripVertical,
  List,
  Table2,
  X,
} from "lucide-react";
import { AgGridReact } from "ag-grid-react";
import { themeQuartz, type ColDef, type ColDefField, type ICellRendererParams } from "ag-grid-community";
import {
  useLiveSchemaQuery,
  useSaveTableColumnDefinitionMutation,
  useSchemaPageQuery,
  useTableColumnDefinitionsQuery,
} from "@gemsforge/engine/data/workflowQueries";
import { useAppShell } from "./AppShell";
import { useViewAddress, type ScreenState } from "@gemsforge/engine/features/workspace/viewAddress";
import { WireframePageView } from "./WireframePageView";
import { AddRelationAction, RecordRelations } from "./RecordRelations";
import { WireframeRecordPageView } from "./WireframeRecordPageView";
import { RecordBacklinks } from "@gemsforge/engine/features/workspace/PageBacklinks";
import { WireframeRecordBody } from "./WireframeRecordBody";
import { PropertyIcon } from "@gemsforge/engine/features/workspace/PropertyIconPicker";
import { PROPERTY_ICON_LIBRARY, getPropertyIconByName } from "@gemsforge/engine/features/workspace/propertyIcons";
import { formatRecordNumber, inferRecordNumberFormat } from "@gemsforge/engine/table-kit";
import {
  RecordList,
  Table,
  TableSettingsMenu,
  type RecordPropertyDefinition,
  type TableActionsProps,
  type TablePropertyConfiguration,
  type TableRecord,
  useTablePropertyConfiguration,
} from "@gemsforge/engine/table-kit";
import { RecordUtilities } from "../../components/RecordUtilities";
import { type GalleryCardSize } from "@gemsforge/engine/table-kit";
import { useLocation, useNavigate } from "react-router-dom";
import { useMediaQuery } from "@gemsforge/engine/hooks/useMediaQuery";
import { GSelectField } from "@gemsforge/ui-tamagui";
import { GemButton } from "@gemsforge/ui-tamagui";
import { GemStatusPill } from "@gemsforge/ui-tamagui";
import { GemSectionHeading } from "@gemsforge/ui-tamagui";
import { Button, Menu as DropdownMenu, Theme } from "tamagui";
import { inferRecordPropertyKind, normalizeStorageType } from "@gemsforge/engine/table-kit/storageTypes";
import { formatAddress } from "../addresses/formatAddress";
import { matchesMultiSelectOption } from "@gemsforge/engine/table-kit/multiSelect";
import { inferWireframePropertyMetadata } from "@gemsforge/engine/features/workspace/propertyMetadata";
import { WireframeCover, WireframeCoverCardImage, type WireframeCover as WireframeCoverValue } from "./WireframeCover";
import {
  applyPropertyDefinition,
  findPropertyDefinition,
  PropertyDefinitionContext,
  propertyColumnName,
  propertySettingsInput,
  type PropertyDefinitionSource,
  toConsoleType,
} from "@gemsforge/engine/features/workspace/propertyDefinitions";
import {
  WireframePropertyIconProvider,
  type SaveWireframeProperty,
  type WireframeDateConfiguration,
} from "@gemsforge/engine/features/workspace/WireframePropertyEditor";
import { WireframePropertySettingsDialog, type WireframePropertyDetails } from "./WireframePropertySettingsDialog";
import { APIError, api } from "@gemsforge/engine/api";
import { useUploadImageMutation } from "@gemsforge/engine/data/workflowQueries";
import type { TableColumnColor, TableColumnDefinition } from "@gemsforge/engine/types";
import { useArchiveRecordMutation, useTrashEntriesQuery } from "@gemsforge/engine/data/trashQueries";
import {
  useDeleteRecordPresentationMutation,
  useRecordPresentationsQuery,
  useSaveRecordPresentationMutation,
  useSaveTableViewWorkspaceStateMutation,
  useTableViewsQuery,
} from "@gemsforge/engine/data/presentationQueries";
import {
  physicalTableName,
  useRegistryTable,
  useUpdateTableMutation,
} from "@gemsforge/engine/data/tableRegistryQueries";
import { useRecordBodyExcerptsQuery } from "@gemsforge/engine/data/recordBodyQueries";
import { buildSchemaPageQuery } from "@gemsforge/engine/features/schema/serverQuery";

export type WireframeRecord = { id: string };
// A view's saved state. A table's title and icon live in the table registry (#710). Views saved
// before then also hold `title` and `tableIcon`: the Console no longer reads or changes them, but
// carries them forward unchanged with when they were saved, so `workspace-move` can still copy
// the owner's latest choice into the registry and a rollback still has them.
type LegacyTablePresentation = {
  title?: string;
  titleSavedAt?: string;
  tableIcon?: string;
  tableIconSavedAt?: string;
};
type WireframeWorkspaceState = LegacyTablePresentation & {
  description?: string;
  activeViewId?: "table" | "list" | "gallery";
  selectedRecordId?: string | null;
  galleryCardSize?: GalleryCardSize;
  galleryFillMedia?: boolean;
  galleryImageSelection?: string;
  query?: string;
  sort?: string;
  direction?: "asc" | "desc";
  filter?: string;
  groupBy?: string;
  pageIndex?: number;
  pageSize?: number;
  propertyIcons?: Record<string, string>;
  propertyTypes?: Record<string, string>;
  propertySelectOptions?: Record<string, string[]>;
  dateConfigurations?: Record<string, WireframeDateConfiguration>;
  propertyConfigurations?: Record<string, TablePropertyConfiguration>;
  inspectorPropertyOrder?: string[];
};
export type WireframeCollectionConfig<T extends WireframeRecord> = {
  tableName?: string;
  supportsServerQuery?: boolean;
  /** False hides "Move record to Trash". Defaults to true. */
  supportsTrash?: boolean;
  title: string;
  description: string;
  headerBanner?: ReactNode;
  tableActions?: ReactNode;
  domainLabel?: string;
  domainHue?: string;
  recordEmoji?: string;
  activeCollection: string;
  records: readonly T[];
  /** Every row stored in the table, including rows in Trash. Set it when `records` holds only some of them. */
  storedRecordCount?: number;
  properties?: readonly RecordPropertyDefinition<T>[];
  /** Columns without a saved order follow `properties`, with the ID last (#830). */
  columnsFollowProperties?: boolean;
  searchValues: (record: T) => string[];
  cardTitle: (record: T) => string;
  cardSubtitle: (record: T) => string;
  cardStatus: (record: T) => string;
  cardMeta: (record: T) => string;
  cardImage?: (record: T) => { src: string; alt: string } | undefined;
  inspector: (record: T, schemaProperties?: readonly RecordPropertyDefinition<T>[]) => ReactNode;
  onCreateRecord?: () => void | Promise<void>;
  recordActions?: Omit<TableActionsProps, "onNew">;
  newRecordUtility?: TableActionsProps["newRecordUtility"];
  cover?: (record: T) => WireframeCoverValue | null | undefined;
  onCoverChange?: (record: T, cover: WireframeCoverValue | null) => Promise<void> | void;
  propertySettingsExtension?: (property: WireframePropertyDetails) => ReactNode;
};
const cardColors = ["#e8b17d", "#a8d2cf", "#9dc9e0", "#e8b3b7"];

const noDefinitions: readonly TableColumnDefinition[] = [];

/**
 * The newest `title` and `tableIcon` saved on a table's views before #710, field by field, with
 * when each was first saved. They are carried forward unchanged; nothing reads them for display.
 */
export function newestLegacyTablePresentation(
  candidates: readonly { updatedAt: number; state: LegacyTablePresentation }[],
): LegacyTablePresentation {
  const newestFirst = [...candidates].sort((left, right) => right.updatedAt - left.updatedAt);
  const savedAt = (entry: { updatedAt: number }, carried: unknown) =>
    typeof carried === "string"
      ? carried
      : Number.isFinite(entry.updatedAt)
        ? new Date(entry.updatedAt).toISOString()
        : undefined;
  const result: LegacyTablePresentation = {};
  const withTitle = newestFirst.find((entry) => typeof entry.state.title === "string" && entry.state.title.trim());
  if (withTitle) {
    result.title = withTitle.state.title;
    const at = savedAt(withTitle, withTitle.state.titleSavedAt);
    if (at) result.titleSavedAt = at;
  }
  const withIcon = newestFirst.find((entry) => typeof entry.state.tableIcon === "string" && entry.state.tableIcon);
  if (withIcon) {
    result.tableIcon = withIcon.state.tableIcon;
    const at = savedAt(withIcon, withIcon.state.tableIconSavedAt);
    if (at) result.tableIconSavedAt = at;
  }
  return result;
}

export function matchesCollectionFilter<T extends WireframeRecord>(
  record: T,
  filter: string,
  columnID: string | undefined,
  isMultiSelect: boolean,
  cardStatus: (record: T) => string,
) {
  if (!filter) return true;
  if (isMultiSelect && columnID) {
    return matchesMultiSelectOption(String((record as Record<string, unknown>)[columnID] ?? ""), filter);
  }
  return cardStatus(record) === filter;
}

export function WireframeCollectionView<T extends WireframeRecord>({
  config: ownConfig,
}: {
  config: WireframeCollectionConfig<T>;
}) {
  const schemaQuery = useLiveSchemaQuery();
  const definitionTableName = physicalTableName(ownConfig.tableName ?? ownConfig.title);
  const definitionsQuery = useTableColumnDefinitionsQuery(definitionTableName);
  const saveDefinition = useSaveTableColumnDefinitionMutation(definitionTableName);
  const columnDefinitions = definitionsQuery.data ?? noDefinitions;
  const definitionSource = useMemo<PropertyDefinitionSource>(
    () => ({
      tableName: definitionTableName,
      // Found through the Console alias. `schema` isn't, so an aliased page lists only its own properties.
      columns: schemaQuery.data?.tables.find((table) => table.name === definitionTableName)?.columns ?? [],
      definitions: columnDefinitions,
    }),
    [columnDefinitions, definitionTableName, schemaQuery.data],
  );
  // Every view and the inspector read each property with its stored name, icon and type (#564).
  const config = useMemo<WireframeCollectionConfig<T>>(
    () => ({
      ...ownConfig,
      properties: ownConfig.properties?.map((property) => applyPropertyDefinition(property, definitionSource)),
    }),
    [definitionSource, ownConfig],
  );
  const location = useLocation();
  const navigate = useNavigate();
  const recordPageID = location.pathname.match(/\/record\/([^/]+)$/)?.[1];
  const [view, setView] = useState<"table" | "list" | "gallery">("gallery");
  const [newRecordOpen, setNewRecordOpen] = useState(false);
  const [tableDescription, setTableDescription] = useState(config.description);
  const [mobileViewMenuOpen, setMobileViewMenuOpen] = useState(false);
  const [galleryCardSize, setGalleryCardSize] = useState<GalleryCardSize>("small");
  const [galleryFillMedia, setGalleryFillMedia] = useState(true);
  const [galleryImageSelection, setGalleryImageSelection] = useState("__canvas");
  const [propertyIcons, setPropertyIcons] = useState<Record<string, string>>({});
  const [propertyTypes, setPropertyTypes] = useState<Record<string, string>>({});
  const [propertySelectOptions, setPropertySelectOptions] = useState<Record<string, string[]>>({});
  const [dateConfigurations, setDateConfigurations] = useState<Record<string, WireframeDateConfiguration>>({});
  const [propertyConfigurations, setPropertyConfigurations] = useState<Record<string, TablePropertyConfiguration>>({});
  const [inspectorPropertyOrder, setInspectorPropertyOrder] = useState<string[]>();
  const [inspectorSortAnnouncement, setInspectorSortAnnouncement] = useState("");
  const [draggedInspectorPropertyID, setDraggedInspectorPropertyID] = useState<string | null>(null);
  const [inspectorDropTargetID, setInspectorDropTargetID] = useState<string | null>(null);
  const draggedInspectorPropertyRef = useRef<string | null>(null);
  const [selectedID, setSelectedID] = useState<string | null>(null);
  // At <=1100px the inspector covers the collection (see wireframe-mvp.css), so it behaves as a modal dialog.
  const compactInspector = useMediaQuery("(max-width: 1100px)");
  const inspectorRef = useRef<HTMLElement | null>(null);
  const [workspaceSelectionRevision, setWorkspaceSelectionRevision] = useState(0);
  const workspaceSelectedID = recordPageID ? decodeURIComponent(recordPageID) : selectedID;
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("");
  const [direction, setDirection] = useState<"asc" | "desc">("asc");
  const [filter, setFilter] = useState("");
  const [groupBy, setGroupBy] = useState("");
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(9);
  const [inspectorWidth, setInspectorWidth] = useState(384);
  const inspectorResizeRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const [propertyDetails, setPropertyDetails] = useState<WireframePropertyDetails | null>(null);
  const propertyDetailsOriginal = useRef<WireframePropertyDetails | null>(null);
  const [propertySaveError, setPropertySaveError] = useState<string | null>(null);
  const [propertyDetailsError, setPropertyDetailsError] = useState<string>();
  const propertyDetailsOpen = propertyDetails !== null;
  const propertyDetailsDialogRef = useRef<HTMLElement | null>(null);
  const propertyDetailsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const presentationTableName = config.tableName ?? config.title;
  // The table's title and icon come from its registry row (#710), found through the Console alias.
  const registryTable = useRegistryTable(presentationTableName);
  const updateTable = useUpdateTableMutation();
  const [tablePresentationError, setTablePresentationError] = useState<string | null>(null);
  const tableTitle = registryTable?.title ?? config.title;
  const tableIcon = registryTable?.icon ?? "Folder";
  const saveTablePresentation = registryTable
    ? (patch: { title?: string; icon?: string }) => {
        setTablePresentationError(null);
        updateTable.mutate(
          { tableID: registryTable.tableID, patch },
          {
            onError: (error) =>
              setTablePresentationError(
                `Couldn't save the table's ${patch.title !== undefined ? "title" : "icon"}: ${error instanceof Error ? error.message : String(error)}`,
              ),
          },
        );
      }
    : undefined;
  const serverRequest = useMemo(() => {
    const filterColumn =
      (config.properties ?? []).find((property) => /status/i.test(property.id))?.sourceField ??
      columnDefinitions.find((definition) => /status/i.test(definition.columnName))?.columnName;
    const sortColumn =
      sort === "title"
        ? (config.properties ?? []).find((property) => !property.primary)?.sourceField
        : sort === "status"
          ? filterColumn
          : sort === "meta"
            ? (config.properties ?? []).find((property) => property.kind === "date")?.sourceField
            : undefined;
    return buildSchemaPageQuery({
      search: query,
      filter,
      filterColumn,
      sortColumn,
      direction,
      groupBy,
      limit: pageSize,
      offset: pageIndex * pageSize,
    });
  }, [columnDefinitions, config.properties, direction, filter, groupBy, pageIndex, pageSize, query, sort]);
  const serverQuery = useSchemaPageQuery(presentationTableName, serverRequest, config.supportsServerQuery === true);
  const serverFailureAllowsFallback =
    serverQuery.isError &&
    serverQuery.error instanceof APIError &&
    (serverQuery.error.status === 0 || (serverQuery.error.status >= 500 && serverQuery.error.status <= 599));
  const clientFallbackAllowed = config.supportsServerQuery !== true || serverFailureAllowsFallback;
  const trashEntriesQuery = useTrashEntriesQuery();
  const archiveRecord = useArchiveRecordMutation();
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [emojiEditing, setEmojiEditing] = useState(false);
  const [emojiError, setEmojiError] = useState<{ recordID: string; message: string } | null>(null);
  const emojiInputRef = useRef<HTMLInputElement>(null);
  const emojiButtonRef = useRef<HTMLButtonElement>(null);
  // Set when Enter/Escape already decided the outcome, so the blur from moving focus doesn't save again.
  const emojiKeyHandled = useRef(false);
  // Move focus into the emoji dialog when it opens (replaces autoFocus for jsx-a11y).
  useEffect(() => {
    if (!emojiEditing) return;
    emojiKeyHandled.current = false;
    emojiInputRef.current?.focus();
  }, [emojiEditing]);
  const closeEmojiDialog = () => {
    emojiButtonRef.current?.focus();
    setEmojiEditing(false);
  };
  const archivedRecordIDs = useMemo(
    () =>
      new Set(
        (trashEntriesQuery.data ?? [])
          .filter((entry) => entry.tableName === presentationTableName)
          .map((entry) => entry.recordID),
      ),
    [presentationTableName, trashEntriesQuery.data],
  );
  const serverRows = useMemo(() => {
    // The page's own columns name the key. Waiting for the live schema gave every record the same empty
    // ID at first, which left duplicate cards that couldn't be opened.
    const primaryKey =
      config.properties?.find((property) => property.primary)?.id ??
      schemaQuery.data?.tables
        .find((table) => table.name === presentationTableName)
        ?.columns.find((column) => column.primaryKey)?.name;
    return (
      serverQuery.data?.records.map(
        (record) =>
          ({
            ...record.row,
            id: String((primaryKey ? record.row[primaryKey] : undefined) ?? ""),
          }) as T,
      ) ?? []
    );
  }, [config.properties, presentationTableName, schemaQuery.data, serverQuery.data]);
  const usingServerQuery = config.supportsServerQuery === true && serverQuery.isSuccess;
  const activeRecords = useMemo(
    () =>
      (usingServerQuery ? serverRows : clientFallbackAllowed ? config.records : []).filter(
        (record) => usingServerQuery || !archivedRecordIDs.has(record.id),
      ),
    [archivedRecordIDs, clientFallbackAllowed, config.records, serverRows, usingServerQuery],
  );
  const savedViewsQuery = useTableViewsQuery(presentationTableName);
  // At /v/:viewId the address picks the layout, and choosing another layout changes the address (#668).
  const addressedLayout = useViewAddress(presentationTableName, view, setView);
  const { mutateAsync: saveWorkspaceStateAsync } = useSaveTableViewWorkspaceStateMutation(presentationTableName);
  const workspaceHydrated = useRef(false);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const pendingSelectedID = useRef<string | null>(null);
  const skipWorkspaceSaveOnce = useRef(false);
  const layoutChosen = useRef(false);
  const lastSavedWorkspaceState = useRef("");
  const [legacyPresentation, setLegacyPresentation] = useState<LegacyTablePresentation>({});
  const workspaceSaveTimer = useRef<number | null>(null);
  useEffect(() => {
    if (!savedViewsQuery.isSuccess || workspaceHydrated.current) return;
    workspaceHydrated.current = true;
    const candidates = (
      [
        ["List", savedViewsQuery.data.List],
        ["Gallery", savedViewsQuery.data.Gallery],
        ["Table", savedViewsQuery.data.Table],
      ] as const
    )
      .filter((entry) => entry[1]?.view.workspaceState)
      .map((entry) => {
        try {
          return {
            updatedAt: Date.parse(entry[1]!.view.updatedAt ?? ""),
            state: JSON.parse(entry[1]!.view.workspaceState!) as WireframeWorkspaceState,
          };
        } catch {
          return null;
        }
      })
      .filter((entry): entry is { updatedAt: number; state: WireframeWorkspaceState } => entry !== null)
      .sort((left, right) => right.updatedAt - left.updatedAt);
    setLegacyPresentation(newestLegacyTablePresentation(candidates));
    const state = candidates[0]?.state;
    if (!state) {
      setWorkspaceReady(true);
      return;
    }
    // Applying persisted values causes several state updates. Do not let the
    // save effect write the component defaults while those updates settle. A layout
    // chosen while the views were loading still saves, with the persisted values.
    skipWorkspaceSaveOnce.current = !layoutChosen.current;
    if (typeof state.description === "string") setTableDescription(state.description);
    if (state.activeViewId && !addressedLayout) setView(state.activeViewId);
    if (state.selectedRecordId) pendingSelectedID.current = state.selectedRecordId;
    if (state.galleryCardSize) setGalleryCardSize(state.galleryCardSize);
    if (typeof state.galleryFillMedia === "boolean") setGalleryFillMedia(state.galleryFillMedia);
    if (state.galleryImageSelection) setGalleryImageSelection(state.galleryImageSelection);
    if (typeof state.query === "string") setQuery(state.query);
    if (typeof state.sort === "string") setSort(state.sort);
    if (state.direction) setDirection(state.direction);
    if (typeof state.filter === "string") setFilter(state.filter);
    if (typeof state.groupBy === "string") setGroupBy(state.groupBy);
    if (typeof state.pageIndex === "number") setPageIndex(state.pageIndex);
    if (typeof state.pageSize === "number") setPageSize(state.pageSize);
    if (state.propertyIcons && typeof state.propertyIcons === "object") {
      setPropertyIcons(
        Object.fromEntries(
          Object.entries(state.propertyIcons).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        ),
      );
    }
    if (state.propertyTypes && typeof state.propertyTypes === "object") {
      setPropertyTypes(
        Object.fromEntries(
          Object.entries(state.propertyTypes).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        ),
      );
    }
    if (state.propertySelectOptions && typeof state.propertySelectOptions === "object") {
      setPropertySelectOptions(
        Object.fromEntries(
          Object.entries(state.propertySelectOptions).filter(
            (entry): entry is [string, string[]] =>
              Array.isArray(entry[1]) && entry[1].every((option) => typeof option === "string"),
          ),
        ),
      );
    }
    if (state.dateConfigurations && typeof state.dateConfigurations === "object") {
      setDateConfigurations(
        Object.fromEntries(
          Object.entries(state.dateConfigurations).filter(
            (entry): entry is [string, WireframeDateConfiguration] =>
              typeof entry[1] === "object" &&
              entry[1] !== null &&
              ["iso", "local", "relative"].includes(entry[1].displayFormat) &&
              typeof entry[1].includeTime === "boolean",
          ),
        ),
      );
    }
    if (state.propertyConfigurations && typeof state.propertyConfigurations === "object") {
      setPropertyConfigurations(state.propertyConfigurations);
    }
    if (Array.isArray(state.inspectorPropertyOrder)) {
      setInspectorPropertyOrder([
        ...new Set(state.inspectorPropertyOrder.filter((id): id is string => typeof id === "string")),
      ]);
    }
    setWorkspaceReady(true);
  }, [addressedLayout, savedViewsQuery.data, savedViewsQuery.isSuccess, presentationTableName]);
  useEffect(() => {
    const pendingID = pendingSelectedID.current;
    if (!pendingID) return;
    pendingSelectedID.current = null;
    skipWorkspaceSaveOnce.current = true;
    // On compact screens a restored selection would open the full-screen inspector over the list on load;
    // the inspector opens only when the person picks a record there.
    if (compactInspector) return;
    if (activeRecords.some((record) => record.id === pendingID)) {
      setSelectedID(pendingID);
      return;
    }
    // The collection is mounted with its loaded record set. Clear the stale
    // selection and trigger a follow-up save after hydration updates settle.
    setSelectedID(null);
    setWorkspaceSelectionRevision((revision) => revision + 1);
  }, [activeRecords, savedViewsQuery.isSuccess, compactInspector]);
  const workspaceStateSnapshot: WireframeWorkspaceState = {
    description: tableDescription,
    activeViewId: view,
    selectedRecordId: workspaceSelectedID,
    galleryCardSize,
    galleryFillMedia,
    galleryImageSelection,
    query,
    sort,
    direction,
    filter,
    groupBy,
    pageIndex,
    pageSize,
    propertyIcons,
    propertyTypes,
    propertySelectOptions,
    dateConfigurations,
    propertyConfigurations,
    ...(inspectorPropertyOrder ? { inspectorPropertyOrder } : {}),
    ...legacyPresentation,
  };
  // Serialize once so the save effect depends on the snapshot's content rather
  // than on an object identity that changes every render.
  const serializedWorkspaceState = JSON.stringify(workspaceStateSnapshot);
  useEffect(() => {
    if (!workspaceHydrated.current || pendingSelectedID.current) return;
    if (skipWorkspaceSaveOnce.current) {
      skipWorkspaceSaveOnce.current = false;
      return;
    }
    const serialized = serializedWorkspaceState;
    if (serialized === lastSavedWorkspaceState.current) return;
    if (workspaceSaveTimer.current !== null) window.clearTimeout(workspaceSaveTimer.current);
    const timer = window.setTimeout(() => {
      workspaceSaveTimer.current = null;
      lastSavedWorkspaceState.current = serialized;
      const viewType = view === "gallery" ? "Gallery" : view === "table" ? "Table" : "List";
      void saveWorkspaceStateAsync({ viewType, workspaceState: serialized }).catch(() => {
        lastSavedWorkspaceState.current = "";
      });
    }, 250);
    workspaceSaveTimer.current = timer;
    return () => {
      window.clearTimeout(timer);
      if (workspaceSaveTimer.current === timer) workspaceSaveTimer.current = null;
    };
  }, [serializedWorkspaceState, view, workspaceSelectionRevision, presentationTableName, saveWorkspaceStateAsync]);
  /** A chosen layout always saves, even as the first change after loading, so its view gets an address. */
  const chooseLayout = (layout: typeof view) => {
    layoutChosen.current = true;
    skipWorkspaceSaveOnce.current = false;
    setView(layout);
  };
  const presentationsQuery = useRecordPresentationsQuery(presentationTableName);
  const bodyExcerptsQuery = useRecordBodyExcerptsQuery(presentationTableName);
  const savePresentation = useSaveRecordPresentationMutation(presentationTableName);
  const deletePresentation = useDeleteRecordPresentationMutation(presentationTableName);
  const { mutateAsync: uploadImageAsync } = useUploadImageMutation();
  type StoredPresentation = { cover: WireframeCoverValue | null; emoji: string | null };
  const storedPresentations = useMemo(() => {
    const result: Record<string, StoredPresentation> = {};
    for (const item of presentationsQuery.data ?? []) {
      try {
        const parsed = JSON.parse(item.presentation) as unknown;
        if (parsed && typeof parsed === "object" && "v" in parsed && (parsed as { v: unknown }).v === 2) {
          const p = parsed as { cover?: WireframeCoverValue | null; emoji?: string | null };
          result[item.recordID] = { cover: p.cover ?? null, emoji: p.emoji ?? null };
        } else {
          result[item.recordID] = { cover: parsed as WireframeCoverValue | null, emoji: null };
        }
      } catch {
        /* ignore malformed persisted presentation */
      }
    }
    return result;
  }, [presentationsQuery.data]);
  const storedCovers = useMemo(
    () => Object.fromEntries(Object.entries(storedPresentations).map(([k, v]) => [k, v.cover])),
    [storedPresentations],
  );
  const storedEmojis = useMemo(
    () => Object.fromEntries(Object.entries(storedPresentations).map(([k, v]) => [k, v.emoji])),
    [storedPresentations],
  );
  const selectedCardRef = useRef<HTMLButtonElement | null>(null);
  const inspectorExpanded = Boolean(recordPageID);
  const selected =
    activeRecords.find((record) => record.id === (recordPageID ? decodeURIComponent(recordPageID) : selectedID)) ??
    null;
  const selectedCover = selected ? (config.cover?.(selected) ?? storedCovers[selected.id]) : undefined;
  const selectedEmoji = selected ? (storedEmojis[selected.id] ?? config.recordEmoji ?? null) : null;
  const TableIcon = getPropertyIconByName(tableIcon).icon;
  const updateTableIcon = saveTablePresentation ? (icon: string) => saveTablePresentation({ icon }) : undefined;
  const persistPresentation = async (record: T, update: Partial<StoredPresentation>) => {
    const existing = storedPresentations[record.id] ?? { cover: null, emoji: null };
    const next: StoredPresentation = { ...existing, ...update };
    if (next.cover === null && next.emoji === null) {
      await deletePresentation.mutateAsync(record.id);
    } else {
      await savePresentation.mutateAsync({
        recordID: record.id,
        presentation: JSON.stringify({ v: 2, cover: next.cover, emoji: next.emoji }),
      });
    }
  };
  const persistCover = async (record: T, cover: WireframeCoverValue | null) => {
    await persistPresentation(record, { cover });
    await config.onCoverChange?.(record, cover);
  };
  const persistEmoji = async (record: T, emoji: string | null) => {
    setEmojiError(null);
    try {
      await persistPresentation(record, { emoji });
    } catch (error) {
      const reason = error instanceof Error ? ` ${error.message}` : "";
      setEmojiError({ recordID: record.id, message: `The emoji wasn't saved.${reason}` });
    }
  };
  const uploadCover = async (record: T, file: File) => {
    const metadata = await uploadImageAsync({
      file,
      kind: "image",
      ownerType: `RecordPresentation.${presentationTableName}`,
      ownerID: record.id,
    });
    return { id: metadata.id, url: api.fileContentURL(metadata.id) };
  };
  const schema = schemaQuery.data?.tables.find((table) => table.name === (config.tableName ?? config.title));
  const statusColumnID =
    (config.properties ?? []).find((property) => /status/i.test(property.id))?.sourceField ??
    schema?.columns.find((column) => /status/i.test(column.name))?.name;
  const filterColumnID = statusColumnID;
  const filterDefinition = useMemo(
    () => (filterColumnID ? findPropertyDefinition({ id: filterColumnID }, definitionSource) : undefined),
    [definitionSource, filterColumnID],
  );
  const filterColumnIsMultiSelect = filterDefinition?.propertyType === "MultiSelect";
  const statusFilterOptions = useMemo(() => {
    if (!filterColumnIsMultiSelect || !filterColumnID)
      return [...new Set(activeRecords.map((record) => config.cardStatus(record)))];
    const definitionOptions = filterDefinition?.options.map((option) => option.value);
    if (definitionOptions?.length) return definitionOptions;
    return [
      ...new Set(
        activeRecords.flatMap((record) => {
          const raw = (record as Record<string, unknown>)[filterColumnID];
          return typeof raw === "string"
            ? raw
                .split(";")
                .map((part) => part.trim())
                .filter(Boolean)
            : [];
        }),
      ),
    ];
  }, [activeRecords, config, filterColumnID, filterColumnIsMultiSelect, filterDefinition]);
  const schemaProperties = useMemo(
    () =>
      (schema ? createWireframeSchemaProperties<T>(schema.columns, activeRecords) : []).map((property) =>
        applyPropertyDefinition(property, definitionSource),
      ),
    [activeRecords, definitionSource, schema],
  );
  const clientQueryEnabled = !usingServerQuery && clientFallbackAllowed;
  const matchingRecords = useMemo(
    () =>
      activeRecords.filter(
        (record) =>
          !clientQueryEnabled ||
          (config.searchValues(record).some((value) => value.toLowerCase().includes(query.trim().toLowerCase())) &&
            matchesCollectionFilter(record, filter, filterColumnID, filterColumnIsMultiSelect, config.cardStatus)),
      ),
    [activeRecords, clientQueryEnabled, config, filter, filterColumnID, filterColumnIsMultiSelect, query],
  );
  const sortedRecords = useMemo(() => {
    if (!sort || usingServerQuery) return matchingRecords;
    return [...matchingRecords].sort((left, right) => {
      const leftValue =
        sort === "title" ? config.cardTitle(left) : sort === "status" ? config.cardStatus(left) : config.cardMeta(left);
      const rightValue =
        sort === "title"
          ? config.cardTitle(right)
          : sort === "status"
            ? config.cardStatus(right)
            : config.cardMeta(right);
      const result = leftValue.localeCompare(rightValue, undefined, { numeric: true });
      return direction === "asc" ? result : -result;
    });
  }, [config, direction, matchingRecords, sort, usingServerQuery]);
  const resultCount = usingServerQuery ? serverQuery.data.total : sortedRecords.length;
  // The sidebar counts the whole table, whatever the page size, search or filter (#830).
  const tableRecordCount =
    config.storedRecordCount === undefined
      ? activeRecords.length
      : Math.max(0, config.storedRecordCount - archivedRecordIDs.size);
  const pageCount = Math.max(1, Math.ceil(resultCount / pageSize));
  const visibleRecords = usingServerQuery
    ? sortedRecords
    : sortedRecords.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize);
  const propertyOptions = useMemo(() => {
    const first = activeRecords[0] as Record<string, unknown> | undefined;
    const ids = new Set(
      config.columnsFollowProperties
        ? (config.properties ?? [])
            .filter((property) => !property.primary)
            .map((property) => property.sourceField ?? property.id)
        : [],
    );
    const recordFields = first
      ? Object.entries(first)
          .filter(([, value]) => value == null || ["string", "number", "boolean"].includes(typeof value))
          .map(([id]) => id)
      : [];
    for (const id of recordFields) ids.add(id);
    for (const record of activeRecords) {
      for (const [id, value] of Object.entries(record)) if (isImageProperty(id, value)) ids.add(id);
    }
    for (const property of config.properties ?? []) ids.add(property.sourceField ?? property.id);
    if (config.cardImage) ids.add("image");
    for (const column of schema?.columns ?? []) ids.add(schemaColumnSourceField(column, activeRecords));
    return [...ids].map((id) => ({
      id,
      label:
        [...(config.properties ?? []), ...schemaProperties].find(
          (property) => property.id === id || property.sourceField === id,
        )?.label ?? propertyLabel(id),
      defaultVisible: id !== "id",
    }));
  }, [activeRecords, config, schema, schemaProperties]);
  const columnHeadings = useMemo(
    () =>
      propertyOptions.map(({ id, label }) => ({
        id,
        label,
        icon: findPropertyDefinition(
          config.properties?.find((property) => property.id === id || property.sourceField === id) ?? { id },
          definitionSource,
        )?.icon,
      })),
    [config.properties, definitionSource, propertyOptions],
  );
  const groupProperty = groupBy
    ? (config.properties?.find((property) => property.id === groupBy || property.sourceField === groupBy) ??
      schemaProperties.find((property) => property.id === groupBy || property.sourceField === groupBy))
    : undefined;
  const groupPropertyLabel =
    propertyOptions.find((property) => property.id === groupBy)?.label ?? propertyLabel(groupBy);
  const visibleRecordGroups = useMemo(() => {
    if (!groupBy) return [{ key: "all", label: "", records: visibleRecords }];
    const groups = new Map<string, { label: string; records: T[] }>();
    for (const record of visibleRecords) {
      const propertyValue = groupProperty?.getValue(record);
      const sourceValue = (record as Record<string, unknown>)[groupBy];
      const rawValue = propertyValue?.raw === undefined ? sourceValue : propertyValue.raw;
      const group = getWireframeGroup(rawValue, propertyValue?.status?.label, propertyValue?.display);
      const recordsInGroup = groups.get(group.key)?.records ?? [];
      recordsInGroup.push(record);
      groups.set(group.key, { label: group.label, records: recordsInGroup });
    }
    return [...groups].map(([key, group]) => ({ key, ...group }));
  }, [groupBy, groupProperty, visibleRecords]);
  const galleryDefaultConfiguration = useMemo(() => {
    // Gallery cards already have dedicated title, subtitle, status, and
    // metadata slots. Additional properties should appear only after the user
    // explicitly enables them in Property visibility.
    return { hiddenIds: propertyOptions.map((property) => property.id) };
  }, [propertyOptions]);
  const propertyConfiguration = useTablePropertyConfiguration({
    properties: propertyOptions,
    viewId: view,
    defaultConfiguration: view === "gallery" ? galleryDefaultConfiguration : undefined,
    configuration: propertyConfigurations[view],
    onConfigurationChange: (configuration) => {
      skipWorkspaceSaveOnce.current = false;
      setPropertyConfigurations((current) => ({ ...current, [view]: configuration }));
    },
  });
  const visiblePropertyIds = propertyConfiguration.visibleIds;
  const imagePropertyOptions = propertyOptions.filter(
    (property) =>
      isImageProperty(property.id, (activeRecords[0] as Record<string, unknown> | undefined)?.[property.id]) ||
      property.id === "image",
  );
  const galleryImageOptions = useMemo(
    () => [
      { value: "__canvas", label: "Canvas fallback" },
      { value: "__record-cover", label: "Record cover" },
      ...imagePropertyOptions.map((property) => ({ value: property.id, label: property.label })),
      ...(config.cardImage ? [{ value: "__record-image", label: "Record image" }] : []),
    ],
    [config.cardImage, imagePropertyOptions],
  );
  useEffect(() => {
    const available = new Set(galleryImageOptions.map((option) => option.value));
    if (!available.has(galleryImageSelection)) setGalleryImageSelection("__canvas");
  }, [galleryImageSelection, galleryImageOptions]);
  const resetPage = () => setPageIndex(0);
  const closeInspector = () => {
    setSelectedID(null);
    if (inspectorExpanded) navigate(location.pathname.replace(/\/record\/[^/]+$/, ""));
    requestAnimationFrame(() => selectedCardRef.current?.focus());
  };
  const selectedRecordID = selected?.id;
  // Compact dialog: move focus in when it opens; Escape closes; Tab stays inside (closeInspector
  // returns focus to the selected card).
  useEffect(() => {
    if (!compactInspector || !selectedRecordID || inspectorExpanded) return;
    // Remember what opened the dialog (a table cell, list row, or card) so focus can go back to it.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const frame = requestAnimationFrame(() =>
      inspectorRef.current?.querySelector<HTMLElement>('button[aria-label="Close inspector"]')?.focus(),
    );
    return () => {
      cancelAnimationFrame(frame);
      requestAnimationFrame(() => {
        const lost = !document.activeElement || document.activeElement === document.body;
        if (lost && opener?.isConnected) opener.focus();
      });
    };
  }, [compactInspector, selectedRecordID, inspectorExpanded]);
  const handleCompactInspectorKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape" && !event.defaultPrevented) {
      event.preventDefault();
      closeInspector();
      return;
    }
    if (event.key !== "Tab" || !inspectorRef.current) return;
    const focusable = [
      ...inspectorRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ].filter((element) => element.offsetParent !== null);
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  const moveSelectedToTrash = async () => {
    if (!selected) return;
    setArchiveError(null);
    try {
      await archiveRecord.mutateAsync({
        tableName: presentationTableName,
        recordID: selected.id,
        title: config.cardTitle(selected),
        snapshot: JSON.stringify(selected),
      });
      closeInspector();
    } catch (error) {
      setArchiveError(error instanceof Error ? error.message : "The record could not be moved to Trash.");
    }
  };
  useEffect(() => {
    const move = (event: PointerEvent) => {
      const resize = inspectorResizeRef.current;
      if (!resize) return;
      const nextWidth = resize.startWidth + (resize.startX - event.clientX);
      setInspectorWidth(Math.min(520, Math.max(280, nextWidth)));
    };
    const end = () => {
      inspectorResizeRef.current = null;
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", end);
    return () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", end);
    };
  }, []);
  const openRecordPage = () => {
    if (selected)
      navigate(`${location.pathname.replace(/\/record\/[^/]+$/, "")}/record/${encodeURIComponent(selected.id)}`);
  };
  const openPropertyDetails = (
    details: { id: string; label: string; value: string; type?: string; icon?: string; kind?: string },
    trigger: HTMLButtonElement,
  ) => {
    propertyDetailsTriggerRef.current = trigger;
    const columnDefinition = findPropertyDefinition({ id: details.id }, definitionSource);
    const savedType = columnDefinition ? toConsoleType(columnDefinition) : propertyTypes[details.id];
    const metadata = inferWireframePropertyMetadata({
      label: details.label,
      propertyType: savedType ?? details.type,
      iconName: details.icon,
    });
    const type = savedType ?? metadata.type;
    setPropertyDetailsError(undefined);
    const next: WireframePropertyDetails = {
      ...details,
      type,
      savedType: type,
      icon: columnDefinition?.icon ?? propertyIcons[details.id] ?? metadata.iconName,
      kind: details.kind,
      selectOptions: columnDefinition?.options.map((option) => option.value) ?? propertySelectOptions[details.id] ?? [],
      statusText: details.value,
      colorToken: columnDefinition?.options.find((option) => option.color)?.color ?? "mint",
    };
    propertyDetailsOriginal.current = next;
    setPropertyDetails(next);
  };
  useEffect(() => {
    if (!propertyDetailsOpen) return;
    const dialog = propertyDetailsDialogRef.current;
    if (!dialog) return;
    document.getElementById("wireframe-property-name")?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setPropertyDetails(null);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      if (propertyDetailsTriggerRef.current?.isConnected) propertyDetailsTriggerRef.current.focus();
    };
  }, [propertyDetailsOpen]);
  /** The physical column (or lookup) to save a property's settings on; undefined keeps them in the view. */
  const definitionColumn = (propertyID: string) =>
    propertyColumnName(
      [...(config.properties ?? []), ...schemaProperties].find((property) => property.id === propertyID) ?? {
        id: propertyID,
      },
      definitionSource,
    );
  const saveProperty = async (
    propertyID: string,
    edit: Parameters<SaveWireframeProperty>[1],
    color?: TableColumnColor,
  ) => {
    const columnName = definitionColumn(propertyID);
    if (columnName) {
      // Without the stored definition, a save would drop its option colors.
      if (!definitionsQuery.isSuccess)
        throw new Error(
          "This table's property settings couldn't be loaded, so nothing was saved. Reload and try again.",
        );
      const existing = columnDefinitions.find((definition) => definition.columnName === columnName);
      await saveDefinition.mutateAsync({
        columnName,
        input: propertySettingsInput({ ...edit, options: edit.selectOptions, color }, existing),
      });
      return;
    }
    if (edit.name !== undefined) throw new Error("This property has no column, so its name can't be changed.");
    skipWorkspaceSaveOnce.current = false;
    const { icon } = edit;
    if (icon !== undefined) setPropertyIcons((current) => ({ ...current, [propertyID]: icon }));
    setPropertyTypes((current) => ({ ...current, [propertyID]: edit.type }));
    setPropertySelectOptions((current) => ({ ...current, [propertyID]: edit.selectOptions }));
  };
  const saveDateConfiguration = (propertyID: string, configuration: WireframeDateConfiguration) => {
    const existing = columnDefinitions.find((definition) => definition.columnName === definitionColumn(propertyID));
    if (existing && ["Date", "CreatedTime", "LastEditedTime"].includes(existing.propertyType)) {
      setPropertySaveError(null);
      saveDefinition.mutate(
        {
          columnName: existing.columnName,
          input: {
            propertyType: existing.propertyType,
            options: [],
            dateFormat: configuration.displayFormat,
            includesTime: configuration.includeTime,
          },
        },
        {
          onError: (error) =>
            setPropertySaveError(
              `Couldn't save the date format: ${error instanceof Error ? error.message : String(error)}`,
            ),
        },
      );
      return;
    }
    skipWorkspaceSaveOnce.current = false;
    const nextDateConfigurations = { ...dateConfigurations, [propertyID]: configuration };
    setDateConfigurations(nextDateConfigurations);
    if (!workspaceHydrated.current) return;

    if (workspaceSaveTimer.current !== null) {
      window.clearTimeout(workspaceSaveTimer.current);
      workspaceSaveTimer.current = null;
    }
    const serialized = JSON.stringify({ ...workspaceStateSnapshot, dateConfigurations: nextDateConfigurations });
    lastSavedWorkspaceState.current = serialized;
    const viewType = view === "gallery" ? "Gallery" : view === "table" ? "Table" : "List";
    void saveWorkspaceStateAsync({ viewType, workspaceState: serialized }).catch(() => {
      lastSavedWorkspaceState.current = "";
    });
  };
  const reorderInspectorProperties = (order: string[], announcement: string) => {
    skipWorkspaceSaveOnce.current = false;
    setInspectorPropertyOrder(order);
    setInspectorSortAnnouncement(announcement);
  };
  const inspectorRenderOptions = {
    onDetails: openPropertyDetails,
    propertyDetailsID: propertyDetails?.id ?? null,
    propertyIcons,
    definitions: columnDefinitions,
    propertyOrder: inspectorPropertyOrder,
    onReorder: reorderInspectorProperties,
    draggedPropertyRef: draggedInspectorPropertyRef,
    draggedPropertyID: draggedInspectorPropertyID,
    dropTargetID: inspectorDropTargetID,
    setDraggedPropertyID: setDraggedInspectorPropertyID,
    setDropTargetID: setInspectorDropTargetID,
    announcement: inspectorSortAnnouncement,
  };
  /** The record's properties, with their definitions and the ways to save them. The same beside a view and on the record page. */
  const inspectorNode = selected ? (
    <PropertyDefinitionContext.Provider value={definitionSource}>
      <WireframePropertyIconProvider
        onSave={saveProperty}
        propertyTypes={propertyTypes}
        propertySelectOptions={propertySelectOptions}
        dateConfigurations={dateConfigurations}
        onDateConfigurationChange={saveDateConfiguration}
      >
        {propertySaveError ? (
          <p className="wireframe-system-error" role="alert">
            {propertySaveError}
          </p>
        ) : null}
        <WireframeInspector node={config.inspector(selected, schemaProperties)} options={inspectorRenderOptions} />
      </WireframePropertyIconProvider>
      {registryTable ? <RecordBacklinks tableID={registryTable.tableID} recordID={selected.id} /> : null}
      {registryTable ? (
        <RecordRelations
          key={selected.id}
          tableID={registryTable.tableID}
          recordID={selected.id}
          recordName={config.cardTitle(selected)}
        />
      ) : null}
    </PropertyDefinitionContext.Provider>
  ) : null;
  // The toolbar's and ⌘K's New record opens the same dialog as the view bar's button.
  const createRecordRef = useRef(config.onCreateRecord);
  useEffect(() => {
    createRecordRef.current = config.onCreateRecord;
  });
  const hasRecordUtility = Boolean(config.newRecordUtility);
  const canCreateRecord = hasRecordUtility || Boolean(config.onCreateRecord);
  const openNewRecord = useCallback(() => {
    if (hasRecordUtility) setNewRecordOpen(true);
    else createRecordRef.current?.();
  }, [hasRecordUtility]);
  const asksForNewRecord = (location.state as ScreenState)?.newRecord === true;
  useEffect(() => {
    if (!asksForNewRecord || !canCreateRecord) return;
    openNewRecord();
    // Asked once: Back, or a reload, must not open the dialog again.
    void navigate(location, { replace: true, state: { screenKey: location.pathname } satisfies ScreenState });
  }, [asksForNewRecord, canCreateRecord, location, navigate, openNewRecord]);
  useAppShell(
    {
      title: tableTitle,
      areaLabel: config.domainLabel,
      areaHue: config.domainHue,
      recordTitle: inspectorExpanded && selected ? config.cardTitle(selected) : undefined,
      // The full record page has no New record dialog to open.
      onNewRecord: canCreateRecord && !(inspectorExpanded && selected) ? openNewRecord : undefined,
      recordCount: tableRecordCount,
      activeCollection: config.activeCollection,
      activeCollectionTitle: tableTitle,
      activeCollectionIcon: TableIcon,
    },
    {
      inspector: selected ? (inspectorExpanded ? "expanded" : "open") : "closed",
      inspectorWidth,
      schemaTable: schema?.name ?? config.tableName ?? config.title,
    },
  );
  return (
    <>
      {inspectorExpanded && selected ? (
        <WireframeRecordPageView
          recordTitle={config.cardTitle(selected)}
          domainHue={config.domainHue}
          onBack={() => navigate(location.pathname.replace(/\/record\/[^/]+$/, ""))}
          onClose={closeInspector}
          emoji={selectedEmoji}
          cover={
            <WireframeCover
              recordKey={selected.id}
              value={selectedCover}
              onChange={(cover) => persistCover(selected, cover)}
              onUpload={(file) => uploadCover(selected, file)}
            />
          }
        >
          <WireframeRecordBody
            key={selected.id}
            tableName={presentationTableName}
            recordID={selected.id}
            title={config.cardTitle(selected)}
          />
          <div
            className="wireframe-inspector-resizer"
            aria-label="Resize record inspector"
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-valuemin={280}
            aria-valuemax={520}
            aria-valuenow={inspectorWidth}
            onPointerDown={(event) => {
              event.preventDefault();
              inspectorResizeRef.current = { startX: event.clientX, startWidth: inspectorWidth };
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                event.preventDefault();
                setInspectorWidth((width) =>
                  Math.min(520, Math.max(280, width + (event.key === "ArrowLeft" ? 16 : -16))),
                );
              }
            }}
          />
          {inspectorNode}
        </WireframeRecordPageView>
      ) : (
        <WireframePageView
          title={tableTitle}
          description={tableDescription}
          banner={config.headerBanner}
          domainHue={config.domainHue}
          recordCount={resultCount}
          tableIcon={<TableIcon size={16} aria-hidden="true" />}
          onTitleChange={saveTablePresentation ? (title) => saveTablePresentation({ title }) : undefined}
          onDescriptionChange={workspaceReady ? setTableDescription : undefined}
        >
          {tablePresentationError ? (
            <p className="wireframe-system-error" role="alert">
              {tablePresentationError}
            </p>
          ) : null}
          <div className="demo-toolbar">
            <div className="demo-view-tabs" role="tablist" aria-label={`${tableTitle} view mode`}>
              {(["table", "list", "gallery"] as const).map((mode) => (
                <button
                  className={view === mode ? "active" : ""}
                  type="button"
                  role="tab"
                  aria-selected={view === mode}
                  aria-label={`${mode[0].toUpperCase() + mode.slice(1)} view`}
                  title={`${mode[0].toUpperCase() + mode.slice(1)} view`}
                  onClick={() => chooseLayout(mode)}
                  key={mode}
                >
                  {mode === "table" ? (
                    <Table2 size={16} aria-hidden="true" />
                  ) : mode === "list" ? (
                    <List size={16} aria-hidden="true" />
                  ) : (
                    <GalleryHorizontal size={16} aria-hidden="true" />
                  )}
                  <span className="wireframe-view-label">{mode[0].toUpperCase() + mode.slice(1)}</span>
                </button>
              ))}
            </div>
            <DropdownMenu
              open={mobileViewMenuOpen}
              onOpenChange={setMobileViewMenuOpen}
              placement="bottom-start"
              modal={false}
            >
              <DropdownMenu.Trigger asChild>
                <Button
                  type="button"
                  size="xs"
                  className="wireframe-mobile-view-trigger"
                  aria-label={`Current view: ${view[0].toUpperCase() + view.slice(1)}`}
                >
                  {view === "table" ? (
                    <Table2 size={16} aria-hidden="true" />
                  ) : view === "list" ? (
                    <List size={16} aria-hidden="true" />
                  ) : (
                    <GalleryHorizontal size={16} aria-hidden="true" />
                  )}
                  <span>{view[0].toUpperCase() + view.slice(1)}</span>
                  <ChevronDown size={14} aria-hidden="true" />
                </Button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal zIndex={20}>
                <DropdownMenu.Content
                  className="record-utilities-menu wireframe-mobile-view-menu"
                  aria-label="Choose collection view"
                  loop
                >
                  <DropdownMenu.Label>View as</DropdownMenu.Label>
                  <DropdownMenu.RadioGroup
                    value={view}
                    onValueChange={(value) => {
                      chooseLayout(value as typeof view);
                      setMobileViewMenuOpen(false);
                    }}
                  >
                    {(["table", "list", "gallery"] as const).map((mode) => (
                      <DropdownMenu.RadioItem key={mode} value={mode} textValue={`${mode} view`}>
                        <DropdownMenu.ItemIndicator />
                        <DropdownMenu.ItemTitle>{mode[0].toUpperCase() + mode.slice(1)}</DropdownMenu.ItemTitle>
                      </DropdownMenu.RadioItem>
                    ))}
                  </DropdownMenu.RadioGroup>
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu>
            <RecordUtilities
              label={tableTitle}
              search={query}
              onSearch={(value) => {
                setQuery(value);
                resetPage();
              }}
              sort={sort}
              onSort={(value) => {
                setSort(value);
                resetPage();
              }}
              direction={direction}
              onDirection={() => setDirection((value) => (value === "asc" ? "desc" : "asc"))}
              filter={filter}
              onFilter={(value) => {
                setFilter(value);
                resetPage();
              }}
              sortOptions={[
                { value: "title", label: "Name" },
                { value: "status", label: "Status" },
                { value: "meta", label: "Metadata" },
              ]}
              filterOptions={statusFilterOptions}
              totalCount={usingServerQuery ? serverQuery.data.total : activeRecords.length}
              visibleCount={matchingRecords.length}
              compact
            />
            <TableSettingsMenu
              viewId={view}
              onViewChange={setView}
              properties={propertyOptions}
              propertyConfiguration={propertyConfiguration}
              maxVisibleProperties={view === "list" ? 5 : undefined}
              sort={sort}
              onSort={(value) => {
                setSort(value);
                resetPage();
              }}
              onDirection={() => setDirection((value) => (value === "asc" ? "desc" : "asc"))}
              direction={direction}
              sortOptions={[
                { value: "title", label: "Name" },
                { value: "status", label: "Status" },
                { value: "meta", label: "Metadata" },
              ]}
              filter={filter}
              onFilter={(value) => {
                setFilter(value);
                resetPage();
              }}
              filterOptions={statusFilterOptions}
              groupBy={groupBy}
              onGroupBy={(value) => {
                setGroupBy(value);
                resetPage();
              }}
              groupOptions={propertyOptions.map((property) => ({ value: property.id, label: property.label }))}
              galleryCardSize={galleryCardSize}
              onGalleryCardSizeChange={setGalleryCardSize}
              galleryFillMedia={galleryFillMedia}
              onGalleryFillMediaChange={setGalleryFillMedia}
              galleryImageSource={galleryImageSelection}
              galleryImageOptions={galleryImageOptions}
              onGalleryImageSourceChange={setGalleryImageSelection}
              tableIcon={tableIcon}
              tableIconOptions={PROPERTY_ICON_LIBRARY}
              onTableIconChange={updateTableIcon}
            />
            {registryTable ? <AddRelationAction table={registryTable} /> : null}
            {config.tableActions}
            <Theme name="light">
              <Table.Actions
                onNew={config.onCreateRecord}
                {...config.recordActions}
                newRecordUtility={
                  config.newRecordUtility
                    ? {
                        ...config.newRecordUtility,
                        open: newRecordOpen,
                        onOpenChange: setNewRecordOpen,
                      }
                    : config.newRecordUtility
                }
                newOptionsLabel="New record options"
                newLabel="New record"
              />
            </Theme>
          </div>
          {visibleRecords.length === 0 ? (
            <div className="wireframe-empty-state" role="status">
              <strong>No {tableTitle.toLowerCase()} records found</strong>
              <p>Try a different search.</p>
            </div>
          ) : (
            <div className={groupBy ? "wireframe-record-groups" : undefined}>
              {visibleRecordGroups.map((group) => (
                <section className={groupBy ? "wireframe-record-group" : undefined} key={group.key}>
                  {groupBy ? (
                    <h3 className="wireframe-record-group-heading">
                      <span>
                        {groupPropertyLabel}: {group.label}
                      </span>
                      <span className="wireframe-record-group-count">{group.records.length}</span>
                    </h3>
                  ) : null}
                  <div
                    className={`demo-results demo-${view} ${view === "gallery" ? `gallery-size-${galleryCardSize}` : ""} ${galleryFillMedia ? "gallery-fill-media" : "gallery-fit-media"}`}
                    role="group"
                    aria-label={`${tableTitle}${groupBy ? ` ${groupPropertyLabel}: ${group.label}` : ""} records`}
                  >
                    {view === "table" ? (
                      <WireframeAgGrid
                        records={group.records}
                        visiblePropertyIds={visiblePropertyIds}
                        properties={config.properties}
                        headings={columnHeadings}
                        idLast={config.columnsFollowProperties}
                        cardImage={config.cardImage}
                        onRecordSelect={setSelectedID}
                      />
                    ) : view === "list" ? (
                      <WireframeMvpList
                        config={config}
                        records={group.records}
                        visiblePropertyIds={visiblePropertyIds}
                        onRecordSelect={setSelectedID}
                      />
                    ) : (
                      group.records.map((record, index) =>
                        (() => {
                          const subtitleVisible = isGallerySlotVisible(
                            record,
                            config.cardSubtitle(record),
                            visiblePropertyIds,
                            config.properties,
                          );
                          const statusVisible = isGallerySlotVisible(
                            record,
                            config.cardStatus(record),
                            visiblePropertyIds,
                            config.properties,
                          );
                          const metaVisible = isGallerySlotVisible(
                            record,
                            config.cardMeta(record),
                            visiblePropertyIds,
                            config.properties,
                          );
                          const repeatedValues = [
                            config.cardTitle(record),
                            ...(subtitleVisible ? [config.cardSubtitle(record)] : []),
                            ...(statusVisible ? [config.cardStatus(record)] : []),
                            ...(metaVisible ? [config.cardMeta(record)] : []),
                          ];
                          return (
                            <button
                              ref={selectedID === record.id ? selectedCardRef : undefined}
                              type="button"
                              aria-pressed={selectedID === record.id}
                              className={`demo-place-card ${selectedID === record.id ? "selected" : ""}`}
                              onClick={() => setSelectedID(record.id)}
                              key={record.id}
                            >
                              {galleryImageSelection === "__record-cover" &&
                              (config.cover?.(record) ?? storedCovers[record.id]) ? (
                                <WireframeCoverCardImage
                                  cover={(config.cover?.(record) ?? storedCovers[record.id])!}
                                  alt={`${config.cardTitle(record)} cover`}
                                />
                              ) : galleryImageSelection !== "__canvas" &&
                                galleryImageSelection !== "__record-cover" &&
                                (galleryImageSelection === "__record-image"
                                  ? config.cardImage?.(record)?.src
                                  : galleryImageSource(record, galleryImageSelection)) ? (
                                <span className="demo-place-image">
                                  <img
                                    src={
                                      galleryImageSelection === "__record-image"
                                        ? config.cardImage?.(record)?.src
                                        : galleryImageSource(record, galleryImageSelection)
                                    }
                                    alt={config.cardImage?.(record)?.alt ?? `${config.cardTitle(record)} image`}
                                  />
                                </span>
                              ) : (
                                <span
                                  className="demo-place-image"
                                  style={{
                                    background: `linear-gradient(135deg, ${cardColors[index % cardColors.length]}, #527b82)`,
                                  }}
                                  aria-hidden="true"
                                />
                              )}
                              <span className="demo-place-copy">
                                <strong>{config.cardTitle(record)}</strong>
                                {subtitleVisible ? <small>{config.cardSubtitle(record)}</small> : null}
                                {statusVisible ? (
                                  <GemStatusPill wireframe>{config.cardStatus(record)}</GemStatusPill>
                                ) : null}
                                <span className="demo-place-properties" aria-label="Visible properties">
                                  {getGalleryCardProperties(
                                    record,
                                    visiblePropertyIds,
                                    config.properties,
                                    repeatedValues,
                                  ).map((property) => (
                                    <small
                                      className="demo-place-property"
                                      aria-label={`${property.label}: ${property.value}`}
                                      key={property.id}
                                    >
                                      {property.value}
                                    </small>
                                  ))}
                                </span>
                                {metaVisible ? (
                                  <small className="demo-place-meta">
                                    {config.cardMeta(record)} · {record.id}
                                  </small>
                                ) : null}
                              </span>
                            </button>
                          );
                        })(),
                      )
                    )}
                  </div>
                </section>
              ))}
            </div>
          )}
          <nav className="wireframe-pagination" aria-label={`${tableTitle} pages`}>
            <GemButton
              className="wireframe-design-button"
              type="button"
              variant="outlined"
              tone="wireframe"
              size="xs"
              aria-label={`Previous page of ${tableTitle}`}
              disabled={pageIndex === 0 || resultCount === 0}
              onClick={() => setPageIndex((page) => Math.max(0, page - 1))}
            >
              Previous
            </GemButton>
            <span role="status">
              {resultCount === 0
                ? "0 records"
                : `${pageIndex * pageSize + 1}–${Math.min(resultCount, (pageIndex + 1) * pageSize)} of ${resultCount}`}
            </span>
            <GSelectField
              label="Records per page"
              value={String(pageSize)}
              width="xs"
              density="compact"
              containerClassName="wireframe-pagination-page-size"
              size="$2"
              wireframe
              options={[9, 18, 27].map((size) => ({ value: String(size), label: String(size) }))}
              onChange={(value) => {
                setPageSize(Number(value));
                resetPage();
              }}
            />
            <GemButton
              className="wireframe-design-button"
              type="button"
              variant="outlined"
              tone="wireframe"
              size="xs"
              aria-label={`Next page of ${tableTitle}`}
              disabled={pageIndex >= pageCount - 1 || resultCount === 0}
              onClick={() => setPageIndex((page) => Math.min(pageCount - 1, page + 1))}
            >
              Next
            </GemButton>
          </nav>
        </WireframePageView>
      )}
      {selected ? (
        inspectorExpanded ? null : (
          <>
            <button
              type="button"
              className="wireframe-inspector-backdrop"
              aria-label="Close record inspector"
              onClick={closeInspector}
            />
            <aside
              ref={inspectorRef}
              className={`wireframe-demo-inspector ${inspectorExpanded ? "is-expanded" : ""}`}
              aria-labelledby="wireframe-inspector-title"
              role={compactInspector ? "dialog" : undefined}
              aria-modal={compactInspector ? true : undefined}
              onKeyDown={compactInspector ? handleCompactInspectorKeyDown : undefined}
              style={config.domainHue ? ({ "--gem-domain-hue": config.domainHue } as React.CSSProperties) : undefined}
            >
              <div className="demo-inspector-heading">
                <div aria-hidden="true" />
                <div className="demo-inspector-actions">
                  {inspectorExpanded ? (
                    <button
                      type="button"
                      aria-label="Back to collection"
                      title="Back to collection"
                      onClick={() => navigate(location.pathname.replace(/\/record\/[^/]+$/, ""))}
                    >
                      <ChevronLeft size={16} aria-hidden="true" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      aria-label="Open record page"
                      title="Open record page"
                      onClick={openRecordPage}
                    >
                      <Expand size={15} aria-hidden="true" />
                    </button>
                  )}
                  {config.supportsTrash !== false ? (
                    <button
                      type="button"
                      aria-label="Move record to Trash"
                      title="Move record to Trash"
                      disabled={archiveRecord.isPending}
                      onClick={() => void moveSelectedToTrash()}
                    >
                      <Archive size={15} aria-hidden="true" />
                    </button>
                  ) : null}
                  <button type="button" aria-label="Close inspector" title="Close inspector" onClick={closeInspector}>
                    <X size={15} aria-hidden="true" />
                  </button>
                </div>
              </div>
              {archiveError ? (
                <p className="wireframe-system-error" role="alert">
                  {archiveError}
                </p>
              ) : null}
              {emojiError?.recordID === selected.id ? (
                <p className="wireframe-system-error" role="alert">
                  {emojiError.message}
                </p>
              ) : null}
              <div className="wireframe-inspector-cover-wrap">
                <WireframeCover
                  recordKey={selected.id}
                  value={selectedCover}
                  onChange={(cover) => persistCover(selected, cover)}
                  onUpload={(file) => uploadCover(selected, file)}
                />
                {selectedEmoji || config.recordEmoji ? (
                  <div className="wireframe-inspector-emoji-anchor">
                    <button
                      ref={emojiButtonRef}
                      className="wireframe-inspector-record-emoji"
                      title="Change emoji"
                      onClick={() => setEmojiEditing((v) => !v)}
                      type="button"
                    >
                      {selectedEmoji ?? config.recordEmoji}
                    </button>
                    {emojiEditing && selected ? (
                      <div className="wireframe-inspector-emoji-picker" role="dialog" aria-label="Set emoji">
                        <input
                          className="wireframe-inspector-emoji-input"
                          type="text"
                          defaultValue={selectedEmoji ?? config.recordEmoji ?? ""}
                          placeholder="Paste an emoji…"
                          ref={emojiInputRef}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === "Escape") {
                              e.preventDefault();
                              if (e.key === "Enter") {
                                const v = e.currentTarget.value.trim() || null;
                                void persistEmoji(selected, v);
                              }
                              emojiKeyHandled.current = true;
                              closeEmojiDialog();
                            }
                          }}
                          onBlur={(e) => {
                            if (emojiKeyHandled.current) {
                              emojiKeyHandled.current = false;
                              return;
                            }
                            const v = e.currentTarget.value.trim() || null;
                            void persistEmoji(selected, v);
                            setEmojiEditing(false);
                          }}
                        />
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div className="wireframe-inspector-record-title">
                <GemSectionHeading
                  id="wireframe-inspector-title"
                  fontSize="$4"
                  lineHeight="$4"
                  color="$wireframeHeading"
                >
                  {config.cardTitle(selected)}
                </GemSectionHeading>
              </div>
              {inspectorNode}
              {bodyExcerptsQuery.data?.find((item) => item.recordID === selected.id)?.excerpt ? (
                <div className="wireframe-record-body-inspector">
                  <p>Page</p>
                  <p>{bodyExcerptsQuery.data.find((item) => item.recordID === selected.id)?.excerpt}</p>
                  <button type="button" onClick={openRecordPage}>
                    Open page
                  </button>
                </div>
              ) : (
                <button className="wireframe-record-body-open" type="button" onClick={openRecordPage}>
                  Open page
                </button>
              )}
            </aside>
          </>
        )
      ) : null}
      {propertyDetails ? (
        <WireframePropertySettingsDialog
          property={propertyDetails}
          dialogRef={propertyDetailsDialogRef}
          onChange={setPropertyDetails}
          onClose={() => setPropertyDetails(null)}
          saveError={propertyDetailsError}
          onSave={() => {
            void (async () => {
              const original = propertyDetailsOriginal.current;
              setPropertyDetailsError(undefined);
              try {
                await saveProperty(
                  propertyDetails.id,
                  {
                    type: propertyDetails.type,
                    typeChanged: propertyDetails.type !== original?.type,
                    selectOptions: propertyDetails.selectOptions ?? [],
                    ...(propertyDetails.label === original?.label ? {} : { name: propertyDetails.label }),
                    ...(propertyDetails.icon === original?.icon ? {} : { icon: propertyDetails.icon }),
                  },
                  propertyDetails.colorToken === original?.colorToken
                    ? undefined
                    : (propertyDetails.colorToken as TableColumnColor),
                );
                setPropertyDetails(null);
              } catch (error) {
                setPropertyDetailsError(error instanceof Error ? error.message : "This property could not be saved.");
              }
            })();
          }}
        >
          {config.propertySettingsExtension?.(propertyDetails)}
        </WireframePropertySettingsDialog>
      ) : null}
    </>
  );
}

function WireframeMvpList<T extends WireframeRecord>({
  config,
  records,
  visiblePropertyIds,
  onRecordSelect,
}: {
  config: WireframeCollectionConfig<T>;
  records: readonly T[];
  visiblePropertyIds: readonly string[];
  onRecordSelect: (id: string) => void;
}) {
  const tableRecords: readonly TableRecord<T>[] = records.map((record) => ({
    id: record.id,
    source: record,
    title: config.cardTitle(record),
    subtitle: config.cardSubtitle(record),
    status: { label: config.cardStatus(record) },
    icon: config
      .cardTitle(record)
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toLocaleUpperCase())
      .join(""),
    image: config.cardImage?.(record),
  }));
  const first = records[0] as Record<string, unknown> | undefined;
  const properties: readonly RecordPropertyDefinition<T>[] = first
    ? visiblePropertyIds
        .filter((field) => field !== "id")
        .map((field) => {
          const adapted = config.properties?.find(
            (property) => property.id === field || property.sourceField === field,
          );
          if (adapted) return adapted;
          return {
            id: field,
            label: field.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (character) => character.toUpperCase()),
            kind: isImageProperty(field, first[field]) ? "image" : typeof first[field] === "number" ? "number" : "text",
            getValue: (record: T) =>
              isImageProperty(field, (record as Record<string, unknown>)[field])
                ? {
                    raw: (record as Record<string, unknown>)[field],
                    display: "",
                    image: { src: String((record as Record<string, unknown>)[field]), alt: field },
                  }
                : {
                    raw: (record as Record<string, unknown>)[field],
                    display:
                      (record as Record<string, unknown>)[field] == null
                        ? "—"
                        : String((record as Record<string, unknown>)[field]),
                  },
          };
        })
    : [];
  return (
    <RecordList
      records={tableRecords}
      properties={properties}
      onExpansionChange={(id) => id && onRecordSelect(String(id))}
    />
  );
}

/** A column heading with the icon picked for its property (#564). */
function PropertyColumnHeading({ displayName, icon }: { displayName: string; icon: string }) {
  return (
    <span className="wireframe-column-heading">
      <PropertyIcon name={icon} />
      {displayName}
    </span>
  );
}

function WireframeAgGrid<T extends WireframeRecord>({
  records,
  visiblePropertyIds,
  properties = [],
  headings,
  idLast = false,
  cardImage,
  onRecordSelect,
}: {
  records: readonly T[];
  visiblePropertyIds: readonly string[];
  properties?: readonly RecordPropertyDefinition<T>[];
  /** The name of every column, and the icon picked for it. */
  headings: readonly { id: string; label: string; icon?: string | null }[];
  /** Puts the ID after the other columns instead of before them. */
  idLast?: boolean;
  cardImage?: (record: T) => { src: string; alt: string } | undefined;
  onRecordSelect: (id: string) => void;
}) {
  const primaryField = properties.find((property) => property.primary)?.id;
  const fields = idLast
    ? [...visiblePropertyIds.filter((field) => field !== "id" && field !== primaryField), "id"]
    : ["id", ...visiblePropertyIds.filter((field) => field !== "id")];
  const columns: ColDef<T>[] = fields.map((field) => {
    const property = properties.find((item) => item.id === field || item.sourceField === field);
    const heading = headings.find((item) => item.id === field);
    const headingIcon = heading?.icon;
    return {
      field: field as ColDefField<T>,
      headerName: property?.label ?? heading?.label ?? propertyLabel(field),
      ...(headingIcon
        ? { headerComponentParams: { innerHeaderComponent: PropertyColumnHeading, icon: headingIcon } }
        : {}),
      flex: 1,
      // A column whose cells hold a control beside the value, such as Reveal (#686), needs room for both.
      minWidth: property && records.some((record) => property.getValue(record).action) ? 220 : 140,
      valueGetter: ({ data }) => {
        if (!data) return undefined;
        if (field === "image") return cardImage?.(data)?.src;
        if (!property) return (data as Record<string, unknown>)[field];
        const value = property.getValue(data);
        return (
          value.raw ??
          (typeof value.display === "string" || typeof value.display === "number" ? value.display : undefined)
        );
      },
      valueFormatter: (params) => {
        if (!property || !params.data) return formatWireframeTableValue(field, params.value);
        const display = property.getValue(params.data).display;
        return typeof display === "string" || typeof display === "number"
          ? String(display)
          : display == null
            ? "—"
            : "";
      },
      cellRenderer: (params: ICellRendererParams<T>) => {
        if (!params.data) return "";
        const rawValue =
          field === "image"
            ? cardImage?.(params.data)?.src
            : property
              ? property.getValue(params.data).raw
              : (params.data as Record<string, unknown>)[field];
        if (isImageProperty(field, rawValue)) {
          return (
            <img
              className="wireframe-table-image"
              src={String(rawValue)}
              alt={field === "image" ? (cardImage?.(params.data)?.alt ?? "Record image") : `${field} preview`}
            />
          );
        }
        if (property) {
          const display = property.getValue(params.data).display;
          const value = property.getValue(params.data);
          if (["url", "email", "phone", "relation"].includes(property.kind ?? "") && value.href) {
            return (
              <a
                className="primitive-value-link"
                href={value.href}
                target="_blank"
                rel="noreferrer"
                onClick={(event) => event.stopPropagation()}
              >
                {typeof display === "string" ? display : value.href}
              </a>
            );
          }
          const text =
            typeof display === "string" || typeof display === "number" ? String(display) : display == null ? "—" : "";
          // A property's own control, such as the account number's Reveal button, sits beside its value (#686).
          return value.action ? (
            <span className="wireframe-table-value-action">
              <span className="wireframe-table-value-text">{text}</span>
              {value.action}
            </span>
          ) : (
            text
          );
        }
        return formatWireframeTableValue(field, rawValue);
      },
    };
  });
  return (
    <div className="wireframe-ag-grid">
      <AgGridReact<T>
        theme={themeQuartz}
        rowData={[...records]}
        columnDefs={columns}
        getRowId={({ data }) => data.id}
        onRowClicked={({ data, event }) => {
          // A press on a control inside a cell, such as Reveal (#686), is for that control, not the row.
          if (event?.target instanceof Element && event.target.closest("button")) return;
          if (data) onRecordSelect(data.id);
        }}
        onCellKeyDown={({ event }) => {
          // Enter on a cell that holds a control, such as Reveal (#686), moves focus into that control.
          if (!(event instanceof KeyboardEvent) || event.key !== "Enter") return;
          const control = event.target instanceof Element ? event.target.querySelector("button") : null;
          if (control) {
            event.preventDefault();
            control.focus();
          }
        }}
        domLayout="autoHeight"
      />
    </div>
  );
}

function isImageProperty(field: string, value: unknown): boolean {
  return (
    typeof value === "string" &&
    /(^|_|-)(image|logo|avatar|cover|photo|thumbnail)(s|$)/i.test(field.replace(/([a-z])([A-Z])/g, "$1_$2"))
  );
}

function propertyLabel(id: string): string {
  return id
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/^./, (character) => character.toUpperCase());
}

export function createWireframeSchemaProperties<T extends WireframeRecord>(
  columns: readonly { name: string; dataType: string; primaryKey: boolean }[],
  records: readonly T[] = [],
): readonly RecordPropertyDefinition<T>[] {
  return columns.map((column, order) => {
    const sourceField = schemaColumnSourceField(column, records);
    return {
      id: sourceField,
      sourceField,
      label: propertyLabel(sourceField),
      storageType: normalizeStorageType(column.dataType),
      kind: inferRecordPropertyKind(column),
      order,
      primary: column.primaryKey,
      getValue: (record) => {
        const raw = (record as Record<string, unknown>)[sourceField];
        if (/^(location|work)AddressID$/i.test(sourceField)) {
          const address = (record as Record<string, unknown>).address;
          const formatted =
            address && typeof address === "object"
              ? formatAddress(address as Parameters<typeof formatAddress>[0])
              : "Address unavailable";
          return { raw, display: formatted };
        }
        return { raw, display: raw == null || raw === "" ? "—" : String(raw) };
      },
    };
  });
}

function getWireframeGroup(
  rawValue: unknown,
  statusLabel?: string,
  display?: ReactNode,
): { key: string; label: string } {
  if (rawValue === null || rawValue === "") return { key: "empty", label: "Empty" };
  if (typeof rawValue === "string" || typeof rawValue === "number" || typeof rawValue === "boolean") {
    const label = String(rawValue).trim();
    return label ? { key: `${typeof rawValue}:${label}`, label } : { key: "empty", label: "Empty" };
  }
  if (statusLabel) return { key: `status:${statusLabel}`, label: statusLabel };
  if (typeof display === "string" || typeof display === "number") {
    const label = String(display).trim();
    return label && label !== "—" ? { key: `display:${label}`, label } : { key: "empty", label: "Empty" };
  }
  return rawValue === undefined ? { key: "empty", label: "Empty" } : { key: "other", label: "Other" };
}

function schemaColumnSourceField<T extends WireframeRecord>(
  column: { name: string; primaryKey: boolean },
  records: readonly T[],
): string {
  if (column.primaryKey) return "id";
  if (column.name.toLowerCase() === "dateupdated") return "updatedAt";
  const recordKeys = records.flatMap((record) => Object.keys(record));
  const matchingKey = recordKeys.find((key) => key.toLowerCase() === column.name.toLowerCase());
  return (
    matchingKey ??
    column.name
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/[_-]+/g, " ")
      .split(" ")
      .map((part, index) => (index === 0 ? part.toLowerCase() : `${part[0]?.toUpperCase() ?? ""}${part.slice(1)}`))
      .join("")
  );
}

function galleryImageSource(record: object, property: string): string | undefined {
  if (!property) return undefined;
  if (property === "image" || property === "logo") return undefined;
  const value = (record as Record<string, unknown>)[property];
  if (typeof value === "string") return value.trim() || undefined;
  if (value && typeof value === "object" && "src" in value && typeof value.src === "string") return value.src;
  return undefined;
}

function getGalleryCardProperties<T extends WireframeRecord>(
  record: T,
  visiblePropertyIds: readonly string[],
  properties: readonly RecordPropertyDefinition<T>[] = [],
  repeatedValues: readonly string[] = [],
) {
  const values = record as Record<string, unknown>;
  const seen = new Set(
    repeatedValues.flatMap((value) => value.split(/[·•|]/).map(normalizeGalleryValue)).filter(Boolean),
  );
  return visiblePropertyIds
    .filter(
      (id) =>
        id !== "id" &&
        (Object.hasOwn(values, id) ||
          properties.some((property) => property.id === id || property.sourceField === id)) &&
        !isImageProperty(id, values[id]),
    )
    .map((id) => {
      const property = properties.find((item) => item.id === id || item.sourceField === id);
      const adapted = property?.getValue(record);
      const rawDisplay = adapted?.display;
      const value =
        typeof rawDisplay === "string" || typeof rawDisplay === "number"
          ? String(rawDisplay)
          : typeof values[id] === "boolean"
            ? values[id]
              ? "Yes"
              : "No"
            : values[id] && typeof values[id] === "object"
              ? "—"
              : formatWireframeTableValue(id, values[id]);
      return {
        id,
        label:
          property?.label ??
          id.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (character) => character.toUpperCase()),
        value,
      };
    })
    .filter((property) => {
      const normalized = normalizeGalleryValue(property.value);
      if (!normalized || normalized === "—" || normalized === "unconfigured" || seen.has(normalized)) return false;
      seen.add(normalized);
      return true;
    })
    .slice(0, 5);
}

function isGallerySlotVisible<T extends WireframeRecord>(
  record: T,
  slotValue: string,
  visiblePropertyIds: readonly string[],
  properties: readonly RecordPropertyDefinition<T>[] = [],
): boolean {
  const normalizedSlotValue = normalizeGalleryValue(slotValue);
  return properties.some((property) => {
    const value = property.getValue(record).display;
    return (
      (typeof value === "string" || typeof value === "number") &&
      normalizeGalleryValue(String(value)) === normalizedSlotValue
    );
  });
}

function normalizeGalleryValue(value: string): string {
  return value.trim().toLocaleLowerCase();
}

function formatWireframeTableValue(field: string, value: unknown): string {
  if (typeof value !== "number") return value == null || value === "" ? "—" : String(value);
  return formatRecordNumber(value, inferRecordNumberFormat(field));
}
type InspectorRenderOptions = {
  onDetails: (
    details: { id: string; label: string; value: string; type?: string; icon?: string; kind?: string },
    trigger: HTMLButtonElement,
  ) => void;
  propertyDetailsID: string | null;
  propertyIcons: Readonly<Record<string, string>>;
  definitions: readonly TableColumnDefinition[];
  propertyOrder?: readonly string[];
  onReorder: (order: string[], announcement: string) => void;
  draggedPropertyRef: React.MutableRefObject<string | null>;
  draggedPropertyID: string | null;
  dropTargetID: string | null;
  setDraggedPropertyID: (id: string | null) => void;
  setDropTargetID: (id: string | null) => void;
  announcement: string;
};

function WireframeInspector({ node, options }: { node: ReactNode; options: InspectorRenderOptions }) {
  if (!isValidElement(node) || node.type !== "dl") return node;
  const rows = React.Children.toArray((node.props as { children?: ReactNode }).children).map((row, originalIndex) => {
    if (!isValidElement(row))
      return {
        row,
        originalIndex,
        propertyID: null,
        propertyKind: undefined,
        labelText: "",
        valueText: "",
        metadata: null,
      };
    const children = React.Children.toArray((row.props as { children?: ReactNode }).children);
    const label = children.find((child) => isValidElement(child) && child.type === "dt");
    const value = children.find((child) => isValidElement(child) && child.type === "dd");
    if (!isValidElement(label) || !isValidElement(value))
      return {
        row,
        originalIndex,
        propertyID: null,
        propertyKind: undefined,
        labelText: "",
        valueText: "",
        metadata: null,
      };
    const labelText = String((label.props as { children?: ReactNode }).children ?? "");
    const propertyID = String((label.props as { "data-property-id"?: string })["data-property-id"] ?? labelText);
    const propertyKind = (label.props as { "data-property-kind"?: string })["data-property-kind"];
    const data = label.props as {
      "data-property-type"?: string;
      "data-property-icon"?: string;
      "data-property-number-format"?: "decimal" | "currency" | "percent";
    };
    const metadata = inferWireframePropertyMetadata({
      label: labelText,
      kind: propertyKind,
      numberFormat: data["data-property-number-format"],
      propertyType: data["data-property-type"],
      iconName:
        options.definitions.find((definition) => definition.columnName === propertyID)?.icon ??
        options.propertyIcons[propertyID] ??
        data["data-property-icon"],
    });
    return {
      row,
      originalIndex,
      propertyID,
      propertyKind,
      labelText,
      valueText: String((value.props as { children?: ReactNode }).children ?? ""),
      metadata,
    };
  });
  const propertyIDs = rows.flatMap((entry) => (entry.propertyID ? [entry.propertyID] : []));
  const savedOrder = [...new Set(options.propertyOrder ?? [])].filter((id) => propertyIDs.includes(id));
  const order = [...savedOrder, ...propertyIDs.filter((id) => !savedOrder.includes(id))];
  rows.sort((left, right) => {
    const leftOrder = left.propertyID ? order.indexOf(left.propertyID) : Number.MAX_SAFE_INTEGER;
    const rightOrder = right.propertyID ? order.indexOf(right.propertyID) : Number.MAX_SAFE_INTEGER;
    return leftOrder - rightOrder || left.originalIndex - right.originalIndex;
  });
  const reorder = (sourceID: string, targetID: string, labelText: string) => {
    const sourceIndex = order.indexOf(sourceID);
    const targetIndex = order.indexOf(targetID);
    if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return;
    const nextOrder = [...order];
    nextOrder.splice(sourceIndex, 1);
    nextOrder.splice(targetIndex, 0, sourceID);
    options.onReorder(nextOrder, `${labelText} moved to position ${targetIndex + 1} of ${nextOrder.length}.`);
  };
  return (
    <>
      {cloneElement(
        node as React.ReactElement<{ children?: ReactNode }>,
        {},
        rows.map(({ row, propertyID, propertyKind, labelText, valueText, metadata }) => {
          if (!propertyID || !metadata || !isValidElement(row)) return row;
          const children = React.Children.toArray((row.props as { children?: ReactNode }).children);
          const value = children.find((child) => isValidElement(child) && child.type === "dd");
          return cloneElement(
            row as React.ReactElement<Record<string, unknown>>,
            {
              "data-inspector-property-row": propertyID,
              className: [
                (row.props as { className?: string }).className,
                options.dropTargetID === propertyID ? "is-drop-target" : "",
                options.draggedPropertyID === propertyID ? "is-being-dragged" : "",
              ]
                .filter(Boolean)
                .join(" "),
              onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
                if (!options.draggedPropertyRef.current) return;
                const target = document
                  .elementFromPoint(event.clientX, event.clientY)
                  ?.closest<HTMLElement>("[data-inspector-property-row]");
                options.setDropTargetID(target?.dataset.inspectorPropertyRow ?? null);
              },
              onPointerUp: (event: React.PointerEvent<HTMLDivElement>) => {
                const sourceID = options.draggedPropertyRef.current;
                if (!sourceID) return;
                const target = document
                  .elementFromPoint(event.clientX, event.clientY)
                  ?.closest<HTMLElement>("[data-inspector-property-row]");
                const targetID = target?.dataset.inspectorPropertyRow;
                if (targetID)
                  reorder(
                    sourceID,
                    targetID,
                    rows.find((entry) => entry.propertyID === sourceID)?.labelText ?? labelText,
                  );
                options.draggedPropertyRef.current = null;
                options.setDraggedPropertyID(null);
                options.setDropTargetID(null);
              },
              onPointerCancel: () => {
                options.draggedPropertyRef.current = null;
                options.setDraggedPropertyID(null);
                options.setDropTargetID(null);
              },
            },
            <>
              <dt data-property-id={propertyID}>
                <button
                  type="button"
                  className="wireframe-property-sort-handle"
                  aria-label={`Reorder ${labelText}`}
                  title="Drag to reorder, or use the Up and Down arrow keys"
                  onPointerDown={(event) => {
                    if (event.button !== 0) return;
                    event.preventDefault();
                    options.draggedPropertyRef.current = propertyID;
                    options.setDraggedPropertyID(propertyID);
                    options.setDropTargetID(propertyID);
                    event.currentTarget.setPointerCapture(event.pointerId);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                    const index = order.indexOf(propertyID);
                    const targetIndex = index + (event.key === "ArrowUp" ? -1 : 1);
                    if (targetIndex < 0 || targetIndex >= order.length) return;
                    event.preventDefault();
                    const nextOrder = [...order];
                    nextOrder.splice(index, 1);
                    nextOrder.splice(targetIndex, 0, propertyID);
                    options.onReorder(
                      nextOrder,
                      `${labelText} moved to position ${targetIndex + 1} of ${nextOrder.length}.`,
                    );
                  }}
                >
                  <GripVertical size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="wireframe-property-details-trigger"
                  aria-label={`Open details for ${labelText}`}
                  aria-haspopup="dialog"
                  aria-expanded={options.propertyDetailsID === propertyID}
                  onClick={(event) =>
                    options.onDetails(
                      {
                        label: labelText,
                        value: valueText,
                        type: metadata.type,
                        id: propertyID,
                        icon: metadata.iconName,
                        kind: propertyKind,
                      },
                      event.currentTarget,
                    )
                  }
                >
                  <PropertyIcon name={metadata.iconName} size={13} />
                </button>
                {labelText}
              </dt>
              {value}
            </>,
          );
        }),
      )}
      <span className="sr-only" role="status">
        {options.announcement}
      </span>
    </>
  );
}
