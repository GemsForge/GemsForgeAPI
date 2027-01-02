import { nativePathOf } from "./bridge/filePicker";
import type {
  AccountBalance,
  BankFile,
  BankFilePreview,
  BankImport,
  BankImportCreate,
  BankLineDecision,
  BankLinks,
  Address,
  AddressCreate,
  Budget,
  FinanceOverview,
  FinancialAccount,
  FinancialAccountWrite,
  BudgetCategory,
  BudgetTransactionCreate,
  ChatAgent,
  ChatConversation,
  ChatConversationDetail,
  ChatSkill,
  ChatStreamEvent,
  Domain,
  DomainCreate,
  Education,
  EducationCreate,
  Employment,
  EmploymentCreate,
  ExpenseTransaction,
  ExpenseCategory,
  FileSource,
  LifeArea,
  LifeAreaWrite,
  FilePlace,
  InventoryLocationMatch,
  InventoryLocations,
  Place,
  PlaceContents,
  PlaceRemoval,
  PlaceWrite,
  RecordLink,
  RecordLinkAdd,
  RecordRelation,
  RelationCreate,
  RelationOption,
  RelationPatch,
  RelationPreview,
  RelationRemoval,
  RelationSide,
  TableRelation,
  Merchant,
  ExpenseSubcategory,
  FileMetadata,
  ForgeKeeperPage,
  ForgeKeeperPatch,
  GemHue,
  GemHueCreate,
  GemHueImportPreview,
  HubOwnershipPreview,
  HubOwnershipAssignment,
  HomeInventoryCSVImportResult,
  HomeInventoryCSVPreview,
  LiveSchema,
  ImportableSQLTables,
  NewTableCSVPreview,
  NewTableCSVRequest,
  NewTableCSVResult,
  TableCSVImportPreview,
  TableCSVImportResult,
  SchemaPageTables,
  SchemaPageTable,
  SchemaPageRecords,
  SchemaPageQueryRequest,
  SchemaPageQueryResult,
  SchemaPageRecord,
  SchemaPageRecordCreation,
  TablePropertyDefinition,
  TablePropertyDefinitionInput,
  SchemaMap,
  TableColumnDefinition,
  TableFieldCreation,
  TableFieldInput,
  TableFieldPreview,
  TableColumnDefinitionInput,
  TableColumnDefinitionWrite,
  TableColumnDefinitionBackfill,
  TableColumnDateFormat,
  TableColumnDisplayFormat,
  TableColumnOption,
  TableColumnPropertyType,
  RelatedRecordOption,
  TablePropertyValue,
  LocalDatabaseCapabilities,
  LocalDatabaseCreationResult,
  SchemaBuilderGuidance,
  ServiceAccount,
  ServiceAccountCreate,
  TransactionCreate,
  TableBuilderRequest,
  UserTableCreationResult,
  UserTablePreview,
  TableDropPreview,
  TableDropResult,
} from "./types";
import { getBearerToken, notifySessionExpired } from "./auth/session";

export interface SavedTableView {
  view: {
    viewID: string;
    tableName: string;
    name: string;
    viewType: "Table" | "List" | "Gallery" | "Grid";
    workspaceState: string | null;
    updatedAt: string | null;
  };
  columns: Array<{
    columnName: string;
    isVisible: boolean;
    sortOrder: number;
    width: number | null;
  }>;
  queries: unknown[];
}

export interface SavedTableViewInput {
  viewType: "Table" | "List" | "Gallery" | "Grid";
  name: string;
  columns: Array<{
    columnName: string;
    isVisible: boolean;
    sortOrder: number;
    width: number | null;
  }>;
  queries: unknown[];
  workspaceState: string;
}

/** One row of the hub's table registry (`GET /tables`): the only home of a table's title and icon (#710). */
export interface WorkspaceTable {
  tableID: string;
  physicalName: string;
  title: string;
  icon: string | null;
  spaceID: string | null;
  /** The table's default life area (#699), or null for none. */
  areaID: string | null;
  isBuiltIn: boolean;
}

/** The layouts a saved view can use. A Grid view opens as a table. */
export type WorkspaceViewType = "Table" | "List" | "Gallery" | "Grid" | "Board" | "Calendar" | "Timeline";

/** One saved view of a table (`GET /views`), addressed by ID at `/v/:viewId` (#668). */
export interface WorkspaceViewSummary {
  viewID: string;
  tableName: string;
  name: string;
  viewType: WorkspaceViewType;
  isDefault: boolean;
  sortOrder: number;
  workspaceState: string | null;
  updatedAt: string | null;
  /**
   * The view names its fields by shared keys: it reads several tables, or was set up in View settings
   * (#667). Only the `/views` routes send it.
   */
  readsSharedFields?: boolean;
}

/** One field a view can show, filter, sort, group or place records by (#667). */
export interface ViewField {
  key: string;
  name: string;
  type: TableColumnPropertyType;
  displayFormat?: TableColumnDisplayFormat | null;
  dateFormat?: TableColumnDateFormat | null;
  includesTime?: boolean | null;
  options: TableColumnOption[];
  /** The value a condition takes. Without one, a field can only be empty or not empty. */
  filterValueType?: ViewQueryValueType | null;
  isMultiSelect: boolean;
  canFilter: boolean;
  canSort: boolean;
  canGroup: boolean;
  isDate: boolean;
  isNumber: boolean;
  isVisible: boolean;
  /** The records to choose from when the field holds another table's IDs. */
  choices?: Array<{ value: string; label: string }> | null;
}

export type ViewQueryValueType = "Text" | "Integer" | "Decimal" | "Boolean" | "Date" | "DateTime" | "Null";

/** One node of a view's saved filter and sorts. Conditions and sorts name a `fieldKey` or a column. */
export interface ViewQueryNode {
  id: string;
  parentQueryID?: string | null;
  nodeType: "Group" | "Condition" | "Sort" | "RecordGroup";
  columnName?: string | null;
  fieldKey?: string | null;
  sourceID?: string | null;
  comparisonOperator?: string | null;
  valueType?: ViewQueryValueType | null;
  value?: string | null;
  booleanOperator?: "AND" | "OR" | null;
  direction?: "Ascending" | "Descending" | null;
  sortOrder: number;
}

/** A view with its configuration and the tables it reads (`GET /views/:viewID`). */
export interface WorkspaceViewDetail {
  view: WorkspaceViewSummary & { groupByField?: string | null; dateField?: string | null };
  columns: Array<{ columnName: string; fieldKey?: string | null; isVisible: boolean; sortOrder: number }>;
  queries: Array<Omit<ViewQueryNode, "id"> & { viewQueryID: string }>;
  sources: Array<{ sourceID: string; tableID: string; alias: string; fieldMap: Record<string, string> }>;
}

/** Replaces a view's configuration. `""` clears the group or date field. */
export interface WorkspaceViewWrite {
  name: string;
  viewType: WorkspaceViewType;
  columns: Array<{ columnName: string; fieldKey: string; isVisible: boolean; sortOrder: number }>;
  queries: ViewQueryNode[];
  groupByField: string;
  dateField: string;
  sources: Array<{ tableID: string; alias: string; fieldMap: Record<string, string> }>;
}

/** One record in a view. `labels` holds the titles that stand for other records' IDs. */
export interface ViewRow {
  tableName: string;
  recordID: string;
  sourceID?: string | null;
  title?: string | null;
  fields: Record<string, string | null>;
  labels: Record<string, string>;
  group?: string | null;
  /** The day the record sits on, `YYYY-MM-DD`. */
  date?: string | null;
}

/** A page of a view's records from every table it reads (`GET /views/:viewID/rows`). */
export interface ViewRows {
  viewID: string;
  viewType: WorkspaceViewType;
  groupByField?: string | null;
  dateField?: string | null;
  fields: ViewField[];
  sources: Array<{
    sourceID?: string | null;
    tableID?: string | null;
    tableName: string;
    title: string;
    total: number;
  }>;
  groups: Array<{ value?: string | null; label?: string | null; total: number }>;
  rows: ViewRow[];
  total: number;
  /** Records the date field leaves out because it is empty. */
  undated: number;
  limit: number;
  offset: number;
  /** What the view could not do, such as filter by a field that is gone. */
  notices: string[];
}

/** `group: ""` reads the records without a value. `from` and `to` are days, both included. */
export interface ViewRowsQuery {
  limit?: number;
  offset?: number;
  search?: string;
  group?: string;
  perGroup?: number;
  from?: string;
  to?: string;
}

/** What to work out over a view's records. `used` measures `field` against `totalField`, or counts `equals`. */
export type ViewSummaryQuery =
  | { function: "count" }
  | { function: "sum"; field: string }
  | { function: "used"; field: string; totalField: string }
  | { function: "used"; field: string; equals: string };

/** One number from a view (`GET /views/:viewID/summary`). */
export interface ViewSummary {
  value: number;
  /** What `value` is measured against; only for `used`. */
  total?: number | null;
  /** The records it was worked out from. */
  rowCount: number;
  displayFormat?: TableColumnDisplayFormat | null;
}

/** A Space groups pages in the sidebar (`GET /spaces`); life areas group tables. */
export interface WorkspaceSpace {
  spaceID: string;
  name: string;
  icon: string | null;
  hueToken: string | null;
  parentSpaceID: string | null;
  sortOrder: number;
}

/** A workspace page (`GET /pages`), addressed by ID at `/p/:pageId`. */
export interface WorkspacePage {
  pageID: string;
  spaceID: string | null;
  parentPageID: string | null;
  title: string;
  icon: string | null;
  /** A picture's name, or the avatar screen this page is (`gem-life/my-space`, #675). */
  cover: string | null;
  layout: "Document" | "Dashboard" | "Canvas";
  recordTableID: string | null;
  recordID: string | null;
  version: number;
  updatedAt: string | null;
}

/** One block of a page. `content.text` holds the words of the writing blocks. */
export interface WorkspaceBlock {
  blockID: string;
  parentBlockID: string | null;
  kind: string;
  content: Record<string, unknown>;
  props: Record<string, unknown>;
  viewID: string | null;
  notebookID: string | null;
  version: number;
}

/** What a block write sends. `""` as `parentBlockID` puts the block at the top level. */
export interface WorkspaceBlockWrite {
  kind?: string;
  content?: Record<string, unknown>;
  props?: Record<string, unknown>;
  parentBlockID?: string;
  viewID?: string;
  notebookID?: string;
  afterID?: string;
  beforeID?: string;
}

export type SidebarPinTarget = { targetKind: "Space" | "Page" | "View"; targetID: string };

/** One Favourite in the sidebar (`GET /sidebar-pins`). */
export interface SidebarPin extends SidebarPinTarget {
  pinID: string;
  sortOrder: number;
}

export interface RecordBody {
  recordID: string;
  markdown: string;
  revision: number;
  updatedAt: string | null;
  /** The record's own page, once its text has been edited there (#702). `markdown` then stays as it was. */
  pageID?: string | null;
}

/** A record's text as blocks, saved together on its first edit. `id` only names a block inside the request. */
export interface RecordPageWrite {
  title: string;
  baseRevision: number;
  blocks: Array<{
    id: string;
    parentID?: string;
    kind: string;
    content: Record<string, unknown>;
    props: Record<string, unknown>;
    viewID?: string;
    notebookID?: string;
  }>;
}

/** The new page and its blocks, in the order they were sent. */
export interface RecordPage {
  page: WorkspacePage;
  blocks: WorkspaceBlock[];
}

/** A project notebook (`GET /notebooks`). Its `key` is its address. */
export interface NotebookSummary {
  notebookID: string;
  key: string;
  title: string;
  purpose: string;
  updatedAt: string | null;
  counts: { slots: number; blocked: number; open: number; proposed: number; decided: number };
}

export interface RecordBodyExcerpt {
  recordID: string;
  excerpt: string;
  updatedAt: string | null;
}

/** One profile answer: text, or a list of texts (#631). */
export type ProfileAnswer = string | string[];
export type ProfileSection = Record<string, ProfileAnswer>;

export interface GemProfile {
  schemaVersion: string;
  sections: Record<string, ProfileSection>;
  revision: number;
  updatedAt: string | null;
}

export interface GemLook {
  schemaVersion: string;
  look: ProfileSection;
  revision: number;
  updatedAt: string | null;
}

export interface GemCompanionInput {
  name: string;
  kind: string;
  details: string | null;
}

export interface GemCompanion extends GemCompanionInput {
  id: string;
  revision: number;
  updatedAt: string | null;
}

export interface NotionImportPreview {
  readOnly: boolean;
  expiresAt: string;
  resources: Array<{
    notionID: string;
    title: string;
    notionObject: "page" | "data_source";
    target: string;
    rowCount: number;
    properties: Array<{
      name: string;
      notionType: string;
      proposedStorage: string;
      requiresReview: boolean;
    }>;
    unmappedProperties: string[];
    /** Page contents with no place in Gem Life, and the page or row they are in (#707). */
    skippedBlocks: Array<{ page: string; kind: string; count: number }>;
  }>;
  totalRows: number;
  unmappedProperties: string[];
  warnings: string[];
}

export interface APIAuthenticationSession {
  sessionToken: string;
  expiresAt: string;
}

export class APIError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "APIError";
  }
}

async function checkedFetch(path: string, options: RequestInit = {}): Promise<Response> {
  let response: Response;
  const headers = new Headers(options.headers);
  const isPublicAuthRequest = path === "/auth/local";
  const bearerToken = path === "/health" || isPublicAuthRequest ? null : getBearerToken();
  if (bearerToken) headers.set("Authorization", `Bearer ${bearerToken}`);
  try {
    response = await fetch(path, { cache: "no-store", ...options, headers });
  } catch (error) {
    if (options.signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error;
    throw new APIError("Cannot reach Gem Life. Check that the local API is running.", 0);
  }
  if (!response.ok) {
    if (response.status === 401 && bearerToken) notifySessionExpired();
    const problem = await response.json().catch(() => ({}));
    throw new APIError(
      typeof problem?.reason === "string" ? problem.reason : `${response.status} ${response.statusText}`,
      response.status,
      problem,
    );
  }
  return response;
}

/** The API leaves empty fields out of its answers; the page editor compares them, so they are null here. */
const readBlock = (block: WorkspaceBlock): WorkspaceBlock => ({
  ...block,
  parentBlockID: block.parentBlockID ?? null,
  viewID: block.viewID ?? null,
  notebookID: block.notebookID ?? null,
});

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !(options.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const response = await checkedFetch(path, { ...options, headers });
  return response.status === 204 ? (null as T) : ((await response.json()) as T);
}

export const api = {
  getGemProfile: (signal?: AbortSignal) => request<GemProfile>("/gem-profile", { signal }),
  saveGemProfile: (profile: Pick<GemProfile, "schemaVersion" | "sections"> & { baseRevision: number }) =>
    request<GemProfile>("/gem-profile", { method: "PUT", body: JSON.stringify(profile) }),
  getGemLook: (signal?: AbortSignal) => request<GemLook>("/gem-look", { signal }),
  saveGemLook: (look: Pick<GemLook, "schemaVersion" | "look"> & { baseRevision: number }) =>
    request<GemLook>("/gem-look", { method: "PUT", body: JSON.stringify(look) }),
  listGemCompanions: (signal?: AbortSignal) => request<GemCompanion[]>("/gem-companions", { signal }),
  createGemCompanion: (companion: GemCompanionInput) =>
    request<GemCompanion>("/gem-companions", { method: "POST", body: JSON.stringify(companion) }),
  updateGemCompanion: (id: string, companion: GemCompanionInput & { baseRevision: number }) =>
    request<GemCompanion>(`/gem-companions/${encodeURIComponent(id)}`, {
      method: "PUT",
      body: JSON.stringify(companion),
    }),
  deleteGemCompanion: (id: string) => request<null>(`/gem-companions/${encodeURIComponent(id)}`, { method: "DELETE" }),
  previewNotionImport: (signal?: AbortSignal) => request<NotionImportPreview>("/notion-import/preview", { signal }),
  getTableView: (tableName: string, viewType: SavedTableViewInput["viewType"], signal?: AbortSignal) =>
    request<SavedTableView>(`/table-views/${encodeURIComponent(tableName)}/${encodeURIComponent(viewType)}`, {
      signal,
    }),
  saveTableView: (tableName: string, viewType: SavedTableViewInput["viewType"], payload: SavedTableViewInput) =>
    request<SavedTableView>(`/table-views/${encodeURIComponent(tableName)}/${encodeURIComponent(viewType)}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  listTables: (signal?: AbortSignal) => request<WorkspaceTable[]>("/tables", { signal }),
  /** `areaID: ""` clears the table's default life area (#699). */
  patchTable: (tableID: string, patch: Partial<Pick<WorkspaceTable, "title" | "icon" | "areaID" | "spaceID">>) =>
    request<WorkspaceTable>(`/tables/${encodeURIComponent(tableID)}`, { method: "PATCH", body: JSON.stringify(patch) }),
  saveTableViewWorkspaceState: (tableName: string, viewType: SavedTableViewInput["viewType"], workspaceState: string) =>
    request<WorkspaceViewSummary>(
      `/table-views/${encodeURIComponent(tableName)}/${encodeURIComponent(viewType)}/workspace-state`,
      { method: "PUT", body: JSON.stringify({ workspaceState }) },
    ),
  saveTableViewColumns: (
    tableName: string,
    viewType: SavedTableViewInput["viewType"],
    columns: SavedTableViewInput["columns"],
  ) =>
    request<SavedTableView>(`/table-views/${encodeURIComponent(tableName)}/${encodeURIComponent(viewType)}/columns`, {
      method: "PUT",
      body: JSON.stringify({ columns }),
    }),
  /** Every saved view of the hub. */
  listViews: (signal?: AbortSignal) => request<WorkspaceViewSummary[]>("/views", { signal }),
  getView: (viewID: string, signal?: AbortSignal) =>
    request<WorkspaceViewDetail>(`/views/${encodeURIComponent(viewID)}`, { signal }),
  createView: (tableName: string, configuration: WorkspaceViewWrite) =>
    request<WorkspaceViewDetail>("/views", {
      method: "POST",
      body: JSON.stringify({ tableName, name: configuration.name, viewType: configuration.viewType, configuration }),
    }),
  updateView: (viewID: string, configuration: WorkspaceViewWrite) =>
    request<WorkspaceViewDetail>(`/views/${encodeURIComponent(viewID)}`, {
      method: "PUT",
      body: JSON.stringify(configuration),
    }),
  deleteView: (viewID: string) => request<null>(`/views/${encodeURIComponent(viewID)}`, { method: "DELETE" }),
  listViewRows: (viewID: string, query: ViewRowsQuery, signal?: AbortSignal) => {
    const parameters = new URLSearchParams();
    for (const [name, value] of Object.entries(query)) if (value !== undefined) parameters.set(name, String(value));
    return request<ViewRows>(`/views/${encodeURIComponent(viewID)}/rows?${parameters}`, { signal });
  },
  getViewSummary: (viewID: string, query: ViewSummaryQuery, signal?: AbortSignal) =>
    request<ViewSummary>(`/views/${encodeURIComponent(viewID)}/summary?${new URLSearchParams(Object.entries(query))}`, {
      signal,
    }),
  listTableFields: (tableID: string, signal?: AbortSignal) =>
    request<ViewField[]>(`/tables/${encodeURIComponent(tableID)}/fields`, { signal }),
  listSpaces: (signal?: AbortSignal) => request<WorkspaceSpace[]>("/spaces", { signal }),
  listWorkspacePages: (signal?: AbortSignal) => request<WorkspacePage[]>("/pages", { signal }),
  createWorkspacePage: (payload: { title: string; spaceID?: string; layout?: WorkspacePage["layout"] }) =>
    request<WorkspacePage>("/pages", { method: "POST", body: JSON.stringify(payload) }),
  /** `version` guards against overwriting a newer edit: a stale one answers 409. */
  renameWorkspacePage: (pageID: string, title: string, version: number) =>
    request<WorkspacePage>(`/pages/${encodeURIComponent(pageID)}`, {
      method: "PATCH",
      headers: { "If-Match": String(version) },
      body: JSON.stringify({ title }),
    }),
  /** Sets or, with null, clears the page's cover. */
  setWorkspacePageCover: (pageID: string, cover: string | null, version: number) =>
    request<WorkspacePage>(`/pages/${encodeURIComponent(pageID)}`, {
      method: "PATCH",
      headers: { "If-Match": String(version) },
      body: JSON.stringify({ cover: cover ?? "" }),
    }),
  deleteWorkspacePage: (pageID: string, version: number) =>
    request<null>(`/pages/${encodeURIComponent(pageID)}`, {
      method: "DELETE",
      headers: { "If-Match": String(version) },
    }),
  /** Switches a page between writing down the page and laying its blocks on a grid. */
  setWorkspacePageLayout: (pageID: string, layout: WorkspacePage["layout"], version: number) =>
    request<WorkspacePage>(`/pages/${encodeURIComponent(pageID)}`, {
      method: "PATCH",
      headers: { "If-Match": String(version) },
      body: JSON.stringify({ layout }),
    }),
  /** The pages that mention or link to this one. */
  listPageBacklinks: (pageID: string, signal?: AbortSignal) =>
    request<WorkspacePage[]>(`/pages/${encodeURIComponent(pageID)}/backlinks`, { signal }),
  listNotebooks: (signal?: AbortSignal) => request<NotebookSummary[]>("/notebooks", { signal }),
  listPageBlocks: (pageID: string, signal?: AbortSignal) =>
    request<WorkspaceBlock[]>(`/pages/${encodeURIComponent(pageID)}/blocks`, { signal }).then((blocks) =>
      blocks.map(readBlock),
    ),
  createPageBlock: (pageID: string, block: WorkspaceBlockWrite & { kind: string }) =>
    request<WorkspaceBlock>(`/pages/${encodeURIComponent(pageID)}/blocks`, {
      method: "POST",
      body: JSON.stringify(block),
    }).then(readBlock),
  /** `version` guards against overwriting a newer edit: a stale one answers 409. */
  updateBlock: (blockID: string, changes: WorkspaceBlockWrite, version: number) =>
    request<WorkspaceBlock>(`/blocks/${encodeURIComponent(blockID)}`, {
      method: "PATCH",
      headers: { "If-Match": String(version) },
      body: JSON.stringify(changes),
    }).then(readBlock),
  /** Deletes the block and the blocks nested in it. */
  deleteBlock: (blockID: string, version: number) =>
    request<null>(`/blocks/${encodeURIComponent(blockID)}`, {
      method: "DELETE",
      headers: { "If-Match": String(version) },
    }),
  listSidebarPins: (signal?: AbortSignal) => request<SidebarPin[]>("/sidebar-pins", { signal }),
  createSidebarPin: (target: SidebarPinTarget) =>
    request<SidebarPin>("/sidebar-pins", { method: "POST", body: JSON.stringify(target) }),
  deleteSidebarPin: (pinID: string) =>
    request<null>(`/sidebar-pins/${encodeURIComponent(pinID)}`, { method: "DELETE" }),
  listMerchants: (signal?: AbortSignal) => request<Merchant[]>("/merchants", { signal }),
  getHealth: async (signal?: AbortSignal) => {
    const response = await checkedFetch("/health", { signal });
    if ((await response.text()).trim() !== "ok")
      throw new APIError("The local API returned an unexpected health response.", response.status);
    return true;
  },
  localSignIn: (username: string, password: string) =>
    request<APIAuthenticationSession>("/auth/local", { method: "POST", body: JSON.stringify({ username, password }) }),
  logout: () => request<void>("/auth/logout", { method: "POST" }),
  listDomains: (signal?: AbortSignal) => request<Domain[]>("/domains", { signal }),
  createDomain: (payload: DomainCreate) =>
    request<Domain>("/domains", { method: "POST", body: JSON.stringify(payload) }),
  patchDomain: (domainID: string, patch: Partial<Pick<Domain, "title" | "description">>) =>
    request<Domain>(`/domains/${encodeURIComponent(domainID)}`, { method: "PATCH", body: JSON.stringify(patch) }),
  listPagesForDomain: (domainID: string, signal?: AbortSignal) =>
    request<ForgeKeeperPage[]>(`/domains/${encodeURIComponent(domainID)}/forgekeeper`, { signal }),
  listRootPages: (signal?: AbortSignal) => request<ForgeKeeperPage[]>("/forgekeeper/roots", { signal }),
  listChildren: (pageID: number, signal?: AbortSignal) =>
    request<ForgeKeeperPage[]>(`/forgekeeper/${pageID}/children`, { signal }),
  patchPage: (pageID: number, patch: ForgeKeeperPatch) =>
    request<ForgeKeeperPage>(`/forgekeeper/${pageID}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  listGemHues: (signal?: AbortSignal) => request<GemHue[]>("/gemhues", { signal }),
  createGemHue: (payload: GemHueCreate) =>
    request<GemHue>("/gemhues", { method: "POST", body: JSON.stringify(payload) }),
  previewGemHueImport: (rows: GemHueCreate[]) =>
    request<GemHueImportPreview>("/gemhues/import/preview", { method: "POST", body: JSON.stringify(rows) }),
  importGemHues: (rows: GemHueCreate[]) =>
    request<{ importedCount: number }>("/gemhues/import", {
      method: "POST",
      body: JSON.stringify({ rows, confirmImport: true }),
    }),
  previewHubOwnership: () => request<HubOwnershipPreview>("/operator/hub-ownership/preview"),
  assignHubOwnership: (expectedUnownedCounts: Record<string, number>) =>
    request<HubOwnershipAssignment>("/operator/hub-ownership/assign", {
      method: "POST",
      body: JSON.stringify({ confirmation: "assign-unowned-records-to-my-hub", expectedUnownedCounts }),
    }),
  getGemHue: (hueID: string, signal?: AbortSignal) =>
    request<GemHue>(`/gemhues/${encodeURIComponent(hueID)}`, { signal }),
  patchGemHue: (hueID: string, patch: Partial<GemHue>) =>
    request<GemHue>(`/gemhues/${encodeURIComponent(hueID)}`, { method: "PATCH", body: JSON.stringify(patch) }),
  getGemHueImage: (hueID: string, signal?: AbortSignal) =>
    checkedFetch(`/gemhues/${encodeURIComponent(hueID)}/image`, { signal }),
  patchGemHueImage: (hueID: string, fileMetadataID: string | null) =>
    request<{ fileMetadataID: string | null }>(`/gemhues/${encodeURIComponent(hueID)}/image`, {
      method: "PATCH",
      body: JSON.stringify({ fileMetadataID }),
    }),
  listEducation: (signal?: AbortSignal) => request<Education[]>("/education", { signal }),
  createEducation: (payload: EducationCreate) =>
    request<Education>("/education", { method: "POST", body: JSON.stringify(payload) }),
  getEducation: (educationID: string, signal?: AbortSignal) =>
    request<Education>(`/education/${encodeURIComponent(educationID)}`, { signal }),
  patchEducation: (educationID: string, patch: Partial<Education>) =>
    request<Education>(`/education/${encodeURIComponent(educationID)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  listEmployment: (signal?: AbortSignal) => request<Employment[]>("/employment", { signal }),
  createEmployment: (payload: EmploymentCreate) =>
    request<Employment>("/employment", { method: "POST", body: JSON.stringify(payload) }),
  getEmployment: (employmentID: string, signal?: AbortSignal) =>
    request<Employment>(`/employment/${encodeURIComponent(employmentID)}`, { signal }),
  patchEmployment: (employmentID: string, patch: Partial<Employment>) =>
    request<Employment>(`/employment/${encodeURIComponent(employmentID)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  listAddresses: (signal?: AbortSignal) => request<Address[]>("/addresses", { signal }),
  createAddress: (payload: AddressCreate) =>
    request<Address>("/addresses", { method: "POST", body: JSON.stringify(payload) }),
  getAddress: (addressID: string, signal?: AbortSignal) =>
    request<Address>(`/addresses/${encodeURIComponent(addressID)}`, { signal }),
  patchAddress: (addressID: string, patch: Partial<Address>) =>
    request<Address>(`/addresses/${encodeURIComponent(addressID)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  listTransactions: (signal?: AbortSignal) => request<ExpenseTransaction[]>("/transactions", { signal }),
  listExpenseCategories: (signal?: AbortSignal) => request<ExpenseCategory[]>("/expense-categories", { signal }),
  /** `areaID: ""` clears the category's area; leaving it out keeps it. */
  updateExpenseCategory: (category: Pick<ExpenseCategory, "id" | "name"> & { areaID?: string }) =>
    request<ExpenseCategory>(`/expense-categories/${category.id}`, { method: "PUT", body: JSON.stringify(category) }),
  createExpenseCategory: (name: string) =>
    request<ExpenseCategory>("/expense-categories", { method: "POST", body: JSON.stringify({ name }) }),
  /** `month` is `YYYY-MM`. */
  getBudget: (month: string, signal?: AbortSignal) => request<Budget>(`/budget?month=${month}`, { signal }),
  /** A field that is left out keeps its saved value. */
  setBudgetTarget: (categoryID: number, target: Partial<Pick<BudgetCategory, "kind" | "monthlyAmount">>) =>
    request<void>(`/budget/targets/${categoryID}`, { method: "PUT", body: JSON.stringify(target) }),
  /** Chooses a transaction's service, or clears it with null (#848). */
  setBudgetService: (transactionID: string, serviceID: number | null) =>
    request<void>(`/budget/transactions/${encodeURIComponent(transactionID)}/service`, {
      method: "PUT",
      body: JSON.stringify({ serviceID }),
    }),
  /** Chooses the account a transaction was paid from, or clears it with null (#859). */
  setBudgetAccount: (transactionID: string, accountID: number | null) =>
    request<void>(`/budget/transactions/${encodeURIComponent(transactionID)}/account`, {
      method: "PUT",
      body: JSON.stringify({ accountID }),
    }),
  getFinanceOverview: (month: string, signal?: AbortSignal) =>
    request<FinanceOverview>(`/finances/overview?month=${month}`, { signal }),
  createFinancialAccount: (account: FinancialAccountWrite) =>
    request<FinancialAccount>("/financial-accounts", { method: "POST", body: JSON.stringify(account) }),
  updateFinancialAccount: (accountID: number, account: FinancialAccountWrite) =>
    request<void>(`/financial-accounts/${accountID}`, { method: "PUT", body: JSON.stringify(account) }),
  listAccountBalances: (accountID: number, signal?: AbortSignal) =>
    request<AccountBalance[]>(`/financial-accounts/${accountID}/balances`, { signal }),
  /** A second balance for the same date replaces the first. */
  setAccountBalance: (accountID: number, balance: Pick<AccountBalance, "date" | "amount">) =>
    request<void>(`/financial-accounts/${accountID}/balances`, { method: "PUT", body: JSON.stringify(balance) }),
  removeAccountBalance: (accountID: number, balanceID: number) =>
    request<void>(`/financial-accounts/${accountID}/balances/${balanceID}`, { method: "DELETE" }),
  listBankImports: (signal?: AbortSignal) => request<BankImport[]>("/bank-imports", { signal }),
  /** Reads a bank's file and compares it. Saves nothing (#850). */
  previewBankFile: (file: BankFile) =>
    request<BankFilePreview>("/bank-imports/preview", { method: "POST", body: JSON.stringify(file) }),
  importBankFile: (input: BankImportCreate) =>
    request<BankImport>("/bank-imports", { method: "POST", body: JSON.stringify(input) }),
  /** Removes the entries the import added and puts back the balance it replaced. */
  undoBankImport: (importID: number) => request<void>(`/bank-imports/${importID}`, { method: "DELETE" }),
  /** Banks linked through Plaid (#851). Keys and bank tokens never come here. */
  listBankLinks: (signal?: AbortSignal) => request<BankLinks>("/bank-links", { signal }),
  /** Opens a page at Plaid for a new bank, or to approve one again. */
  openBankLinkPage: (bankLinkID?: number) =>
    request<{ url: string }>("/bank-links/page", { method: "POST", body: JSON.stringify({ bankLinkID }) }),
  finishBankLinkPage: () =>
    request<{ state: "Waiting" | "Stopped" | "Linked" }>("/bank-links/page/finish", { method: "POST" }),
  matchBankLinkAccount: (bankLinkAccountID: number, match: { accountID?: number; isNew?: boolean }) =>
    request<void>(`/bank-links/accounts/${bankLinkAccountID}`, { method: "PUT", body: JSON.stringify(match) }),
  updateBankLink: (bankLinkID: number) => request<void>(`/bank-links/${bankLinkID}/update`, { method: "POST" }),
  unlinkBank: (bankLinkID: number) => request<void>(`/bank-links/${bankLinkID}`, { method: "DELETE" }),
  getWaitingBankLines: (accountID: number, signal?: AbortSignal) =>
    request<BankFilePreview>(`/bank-links/waiting/${accountID}`, { signal }),
  saveWaitingBankLines: (accountID: number, input: { key: string; decisions: BankLineDecision[] }) =>
    request<void>(`/bank-links/waiting/${accountID}`, { method: "POST", body: JSON.stringify(input) }),
  listChatAgents: (signal?: AbortSignal) => request<ChatAgent[]>("/chat/agents", { signal }),
  listChatSkills: (signal?: AbortSignal) => request<ChatSkill[]>("/chat/skills", { signal }),
  /** The owner's yes or no to one change the agent asked about. */
  answerChatChange: (conversationID: string, changeID: string, isAllowed: boolean) =>
    request<void>(`/chat/conversations/${encodeURIComponent(conversationID)}/changes/${encodeURIComponent(changeID)}`, {
      method: "POST",
      body: JSON.stringify({ isAllowed }),
    }),
  listChats: (signal?: AbortSignal) => request<ChatConversation[]>("/chat/conversations", { signal }),
  getChat: (conversationID: string, signal?: AbortSignal) =>
    request<ChatConversationDetail>(`/chat/conversations/${encodeURIComponent(conversationID)}`, { signal }),
  deleteChat: (conversationID: string) =>
    request<void>(`/chat/conversations/${encodeURIComponent(conversationID)}`, { method: "DELETE" }),
  stopChat: (conversationID: string) =>
    request<void>(`/chat/conversations/${encodeURIComponent(conversationID)}/stop`, { method: "POST" }),
  /**
   * Asks a question and calls `onEvent` for each line while the answer is written. Aborting only stops
   * listening: the answer still finishes and is saved.
   */
  askChat: async (
    { files = [], ...question }: { conversationID?: string; text: string; skill?: string; files?: readonly File[] },
    onEvent: (event: ChatStreamEvent) => void,
    signal?: AbortSignal,
  ) => {
    let body: string | FormData = JSON.stringify(question);
    if (files.length > 0) {
      body = new FormData();
      for (const [name, value] of Object.entries(question)) if (value !== undefined) body.append(name, value);
      for (const file of files) body.append("files[]", file, file.name);
    }
    const response = await checkedFetch("/chat/ask", {
      method: "POST",
      headers: typeof body === "string" ? { "Content-Type": "application/json" } : {},
      body,
      signal,
    });
    const reader = response.body?.getReader();
    if (!reader) return;
    const decoder = new TextDecoder();
    let waiting = "";
    for (;;) {
      const { done, value } = await reader.read();
      waiting += decoder.decode(value, { stream: !done });
      const lines = waiting.split("\n");
      waiting = lines.pop() ?? "";
      for (const line of lines) if (line) onEvent(JSON.parse(line) as ChatStreamEvent);
      if (done) return;
    }
  },
  logBudgetTransaction: (transaction: BudgetTransactionCreate) =>
    request<ExpenseTransaction>("/budget/transactions", { method: "POST", body: JSON.stringify(transaction) }),
  listLifeAreas: (includeArchived: boolean, signal?: AbortSignal) =>
    request<LifeArea[]>(`/life-areas${includeArchived ? "?includeArchived=true" : ""}`, { signal }),
  createLifeArea: (payload: LifeAreaWrite) =>
    request<LifeArea>("/life-areas", { method: "POST", body: JSON.stringify(payload) }),
  patchLifeArea: (areaID: string, patch: LifeAreaWrite) =>
    request<LifeArea>(`/life-areas/${encodeURIComponent(areaID)}`, { method: "PATCH", body: JSON.stringify(patch) }),
  orderLifeAreas: (areaIDs: string[]) =>
    request<LifeArea[]>("/life-areas/order", { method: "PUT", body: JSON.stringify({ areaIDs }) }),
  archiveLifeArea: (areaID: string) =>
    request<LifeArea>(`/life-areas/${encodeURIComponent(areaID)}/archive`, { method: "POST" }),
  restoreLifeArea: (areaID: string) =>
    request<LifeArea>(`/life-areas/${encodeURIComponent(areaID)}/restore`, { method: "POST" }),
  listRelations: (tableID: string, signal?: AbortSignal) =>
    request<TableRelation[]>(`/relations?tableID=${encodeURIComponent(tableID)}`, { signal }),
  previewRelation: (input: RelationCreate) =>
    request<RelationPreview>("/relations/preview", { method: "POST", body: JSON.stringify(input) }),
  createRelation: (input: RelationCreate) =>
    request<TableRelation>("/relations", { method: "POST", body: JSON.stringify(input) }),
  patchRelation: (relationID: string, patch: RelationPatch) =>
    request<TableRelation>(`/relations/${encodeURIComponent(relationID)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  getRelationRemoval: (relationID: string, signal?: AbortSignal) =>
    request<RelationRemoval>(`/relations/${encodeURIComponent(relationID)}/removal`, { signal }),
  removeRelation: (relationID: string, expectedLinkCount: number) =>
    request<null>(`/relations/${encodeURIComponent(relationID)}?expectedLinkCount=${expectedLinkCount}`, {
      method: "DELETE",
    }),
  getRecordRelations: (tableID: string, recordID: string, signal?: AbortSignal) =>
    request<RecordRelation[]>(`/relations/records?${new URLSearchParams({ tableID, recordID })}`, { signal }),
  listRelationOptions: (
    relationID: string,
    query: { side: RelationSide; recordID: string; search: string; limit: number },
    signal?: AbortSignal,
  ) =>
    request<RelationOption[]>(
      `/relations/${encodeURIComponent(relationID)}/options?${new URLSearchParams({ ...query, limit: String(query.limit) })}`,
      { signal },
    ),
  addRecordLinks: (relationID: string, input: RecordLinkAdd) =>
    request<RecordLink[]>(`/relations/${encodeURIComponent(relationID)}/links`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  removeRecordLink: (relationID: string, linkID: string) =>
    request<null>(`/relations/${encodeURIComponent(relationID)}/links/${encodeURIComponent(linkID)}`, {
      method: "DELETE",
    }),
  listPlaces: (signal?: AbortSignal) => request<Place[]>("/places", { signal }),
  createPlace: (payload: PlaceWrite) => request<Place>("/places", { method: "POST", body: JSON.stringify(payload) }),
  patchPlace: (placeID: string, patch: PlaceWrite) =>
    request<Place>(`/places/${encodeURIComponent(placeID)}`, { method: "PATCH", body: JSON.stringify(patch) }),
  getPlaceContents: (placeID: string, signal?: AbortSignal) =>
    request<PlaceContents>(`/places/${encodeURIComponent(placeID)}/contents`, { signal }),
  getPlaceRemoval: (placeID: string, signal?: AbortSignal) =>
    request<PlaceRemoval>(`/places/${encodeURIComponent(placeID)}/removal`, { signal }),
  removePlace: (placeID: string, expectedLinkCount: number) =>
    request<null>(`/places/${encodeURIComponent(placeID)}?expectedLinkCount=${expectedLinkCount}`, {
      method: "DELETE",
    }),
  /** The relation that shows a table's records on places, as the Places side sees it. Made when missing. */
  ensurePlaceRelation: (tableID: string) =>
    request<TableRelation>("/places/relations", { method: "POST", body: JSON.stringify({ tableID }) }),
  getInventoryLocations: (signal?: AbortSignal) =>
    request<InventoryLocations>("/places/inventory-locations", { signal }),
  /** Backs up the database first, then links the items. */
  matchInventoryLocations: (matches: InventoryLocationMatch[]) =>
    request<{ linkedItemCount: number; backupFileName: string }>("/places/inventory-locations", {
      method: "POST",
      body: JSON.stringify({ matches }),
    }),
  getFilePlace: (fileID: string, signal?: AbortSignal) =>
    request<FilePlace>(`/file-metadata/${encodeURIComponent(fileID)}/place`, { signal }),
  saveFilePlace: (fileID: string, placeID: string) =>
    request<FilePlace>(`/file-metadata/${encodeURIComponent(fileID)}/place`, {
      method: "PUT",
      body: JSON.stringify({ placeID }),
    }),
  removeFilePlace: (fileID: string) =>
    request<void>(`/file-metadata/${encodeURIComponent(fileID)}/place`, { method: "DELETE" }),
  listExpenseSubcategories: (categoryID: number | null, signal?: AbortSignal) =>
    request<ExpenseSubcategory[]>(`/expense-subcategories${categoryID === null ? "" : `?categoryID=${categoryID}`}`, {
      signal,
    }),
  createTransaction: (payload: TransactionCreate) =>
    request<ExpenseTransaction>("/transactions", { method: "POST", body: JSON.stringify(payload) }),
  getTransaction: (transactionID: string, signal?: AbortSignal) =>
    request<ExpenseTransaction>(`/transactions/${encodeURIComponent(transactionID)}`, { signal }),
  patchTransaction: (transactionID: string, patch: Partial<ExpenseTransaction>) =>
    request<ExpenseTransaction>(`/transactions/${encodeURIComponent(transactionID)}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  listServiceAccounts: (signal?: AbortSignal) => request<ServiceAccount[]>("/service-accounts", { signal }),
  createServiceAccount: (payload: ServiceAccountCreate) =>
    request<ServiceAccount>("/service-accounts", { method: "POST", body: JSON.stringify(payload) }),
  getServiceAccount: (serviceID: number, signal?: AbortSignal) =>
    request<ServiceAccount>(`/service-accounts/${serviceID}`, { signal }),
  /** The one request that returns a service's full account number (#676); callers must not cache it. */
  revealServiceAccountNumber: (serviceID: number) =>
    request<ServiceAccount>(`/service-accounts/${serviceID}?reveal=accountNumber`, { cache: "no-store" }),
  patchServiceAccount: (serviceID: number, patch: Partial<ServiceAccount>) =>
    request<ServiceAccount>(`/service-accounts/${serviceID}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  uploadImage: async (file: File, fileKind: string, ownerType?: string, ownerID?: string) => {
    const form = new FormData();
    form.append("file", file);
    form.append("fileKind", fileKind);
    if (ownerType && ownerID) {
      form.append("ownerType", ownerType);
      form.append("ownerID", ownerID);
    }
    const path = nativePathOf(file);
    if (path) form.append("sourcePath", path);
    const response = await checkedFetch("/file-uploads", { method: "POST", body: form });
    return (await response.json()) as FileMetadata;
  },
  listRecordPresentations: (tableName: string, signal?: AbortSignal) =>
    request<{ recordID: string; presentation: string }[]>(`/record-presentations/${encodeURIComponent(tableName)}`, {
      signal,
    }),
  saveRecordPresentation: (tableName: string, recordID: string, presentation: string) =>
    request<{ recordID: string; presentation: string }>(
      `/record-presentations/${encodeURIComponent(tableName)}/${encodeURIComponent(recordID)}`,
      {
        method: "PUT",
        body: JSON.stringify({ presentation }),
      },
    ),
  deleteRecordPresentation: (tableName: string, recordID: string) =>
    request<void>(`/record-presentations/${encodeURIComponent(tableName)}/${encodeURIComponent(recordID)}`, {
      method: "DELETE",
    }),
  listRecordBodyExcerpts: (tableName: string, signal?: AbortSignal) =>
    request<RecordBodyExcerpt[]>(`/record-bodies/${encodeURIComponent(tableName)}`, { signal }),
  getRecordBody: (tableName: string, recordID: string, signal?: AbortSignal) =>
    request<RecordBody>(`/record-bodies/${encodeURIComponent(tableName)}/${encodeURIComponent(recordID)}`, { signal }),
  /** Gives the record its own page. 409 when it has one already, or its Markdown changed since it was read. */
  createRecordPage: (tableName: string, recordID: string, page: RecordPageWrite) =>
    request<RecordPage>(`/record-bodies/${encodeURIComponent(tableName)}/${encodeURIComponent(recordID)}/page`, {
      method: "POST",
      body: JSON.stringify(page),
    }).then((made) => ({ ...made, blocks: made.blocks.map(readBlock) })),
  patchAddressAttachment: (addressID: string, fileMetadataID: string | null) =>
    request<Address>(`/addresses/${encodeURIComponent(addressID)}/attachment`, {
      method: "PATCH",
      body: JSON.stringify({ fileMetadataID }),
    }),
  patchTransactionImage: (transactionID: string, fileMetadataID: string | null) =>
    request<ExpenseTransaction>(`/transactions/${encodeURIComponent(transactionID)}/image`, {
      method: "PATCH",
      body: JSON.stringify({ fileMetadataID }),
    }),
  fileContentURL: (fileMetadataID: string) => `/file-metadata/${encodeURIComponent(fileMetadataID)}/content`,
  getFileMetadata: (id: string, signal?: AbortSignal) =>
    request<FileMetadata>(`/file-metadata/${encodeURIComponent(id)}`, { signal }),
  getFileSource: (id: string, signal?: AbortSignal) =>
    request<FileSource>(`/file-metadata/${encodeURIComponent(id)}/source`, { signal }),
  /** Takes a full path on the Mac or a web link; the API tells which it is. */
  saveFileSource: (id: string, location: string) =>
    request<FileSource>(`/file-metadata/${encodeURIComponent(id)}/source`, {
      method: "PUT",
      body: JSON.stringify({ location }),
    }),
  removeFileSource: (id: string) =>
    request<void>(`/file-metadata/${encodeURIComponent(id)}/source`, { method: "DELETE" }),
  /** Looks for the file at its saved path. `reveal` also shows it in the Finder when it is there. */
  checkFileSource: (id: string, action: "check" | "reveal") =>
    request<FileSource>(`/file-metadata/${encodeURIComponent(id)}/source/${action}`, { method: "POST" }),
  getFileContent: async (id: string, signal: AbortSignal) => {
    const response = await checkedFetch(api.fileContentURL(id), { signal });
    return response.blob();
  },
  getLocalDatabaseCapabilities: (signal?: AbortSignal) =>
    request<LocalDatabaseCapabilities>("/local-databases/capabilities", { signal }),
  getLocalDatabases: (signal?: AbortSignal) =>
    request<import("./types").LocalDatabaseSummary[]>("/local-databases", { signal }),
  listTrash: (signal?: AbortSignal) => request<import("./types").TrashEntry[]>("/trash", { signal }),
  archiveRecord: (input: import("./types").TrashEntryInput) =>
    request<import("./types").TrashEntry>("/trash", { method: "POST", body: JSON.stringify(input) }),
  restoreTrashEntry: (entryID: string) =>
    request<void>(`/trash/${encodeURIComponent(entryID)}/restore`, { method: "POST" }),
  permanentlyDeleteTrashEntry: (entryID: string) =>
    request<void>(`/trash/${encodeURIComponent(entryID)}`, { method: "DELETE" }),
  createLocalDatabase: (payload: { databaseName: string; profile: string; confirmCreation: boolean }) =>
    request<LocalDatabaseCreationResult>("/local-databases", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getLiveSchema: (signal?: AbortSignal) => request<LiveSchema>("/live-database/schema", { signal }),
  getImportableSQLTables: (signal?: AbortSignal) => request<ImportableSQLTables>("/table-import/tables", { signal }),
  previewTableCSVImport: (payload: { table: string; csv: string; mapping: Record<string, string> }) =>
    request<TableCSVImportPreview>("/table-import/preview", { method: "POST", body: JSON.stringify(payload) }),
  commitTableCSVImport: (confirmationToken: string) =>
    request<TableCSVImportResult>("/table-import/commit", {
      method: "POST",
      body: JSON.stringify({ confirmationToken }),
    }),
  previewNewTableCSV: (payload: NewTableCSVRequest) =>
    request<NewTableCSVPreview>("/table-import/new-table/preview", { method: "POST", body: JSON.stringify(payload) }),
  commitNewTableCSV: (confirmationToken: string) =>
    request<NewTableCSVResult>("/table-import/new-table/commit", {
      method: "POST",
      body: JSON.stringify({ confirmationToken }),
    }),
  previewRepositoryMigrations: () =>
    request<import("./types").LiveRepositoryMigrationPreview>("/live-database/repository-migrations/preview", {
      method: "POST",
    }),
  executeRepositoryMigrations: (confirmationToken: string) =>
    request<import("./types").LiveRepositoryMigrationExecution>("/live-database/repository-migrations/execute", {
      method: "POST",
      body: JSON.stringify({ confirmationToken }),
    }),
  createDatabaseBackup: () => request<import("./types").DatabaseBackup>("/live-database/backups", { method: "POST" }),
  getSchemaBuilderGuidance: (signal?: AbortSignal) =>
    request<SchemaBuilderGuidance>("/schema-builder/metadata", { signal }),
  getSchemaPageTables: (signal?: AbortSignal) => request<SchemaPageTables>("/schema-builder/tables", { signal }),
  createSchemaPage: (tableName: string) =>
    request<SchemaPageTable>(`/schema-builder/tables/${encodeURIComponent(tableName)}/page`, { method: "POST" }),
  previewTableDrop: (tableName: string) =>
    request<TableDropPreview>(`/live-schema/tables/${encodeURIComponent(tableName)}/drop-preview`, { method: "POST" }),
  dropTable: (tableName: string, confirmationToken: string, typedTableName: string) =>
    request<TableDropResult>(`/live-schema/tables/${encodeURIComponent(tableName)}/drop`, {
      method: "POST",
      body: JSON.stringify({ confirmationToken, typedTableName }),
    }),
  getSchemaPageRecords: (tableName: string, offset = 0, signal?: AbortSignal) =>
    request<SchemaPageRecords>(
      `/schema-builder/tables/${encodeURIComponent(tableName)}/records?limit=100&offset=${Math.max(0, offset)}`,
      { signal },
    ),
  querySchemaPageRecords: (tableName: string, payload: SchemaPageQueryRequest, signal?: AbortSignal) =>
    request<SchemaPageQueryResult>(`/schema-builder/tables/${encodeURIComponent(tableName)}/query`, {
      method: "POST",
      body: JSON.stringify(payload),
      signal,
    }),
  getSchemaPageRecord: (tableName: string, recordID: string, signal?: AbortSignal) =>
    request<SchemaPageRecord>(
      `/schema-builder/tables/${encodeURIComponent(tableName)}/records/${encodeURIComponent(recordID)}`,
      { signal },
    ),
  getTablePropertyDefinitions: (tableName: string, signal?: AbortSignal) =>
    request<TablePropertyDefinition[]>(`/schema-builder/tables/${encodeURIComponent(tableName)}/properties`, {
      signal,
    }),
  getTableColumnDefinitions: (tableName: string, signal?: AbortSignal) =>
    request<TableColumnDefinition[]>(`/table-column-definitions/${encodeURIComponent(tableName)}`, { signal }),
  saveTableColumnDefinition: (tableName: string, columnName: string, input: TableColumnDefinitionInput) =>
    request<TableColumnDefinitionWrite>(
      `/table-column-definitions/${encodeURIComponent(tableName)}/${encodeURIComponent(columnName)}`,
      { method: "PUT", body: JSON.stringify(input) },
    ),
  deleteTableColumnDefinition: (tableName: string, columnName: string) =>
    request<void>(`/table-column-definitions/${encodeURIComponent(tableName)}/${encodeURIComponent(columnName)}`, {
      method: "DELETE",
    }),
  previewTableColumnDefinitionBackfill: (tableName: string, signal?: AbortSignal) =>
    request<TableColumnDefinitionBackfill>(
      `/table-column-definitions/${encodeURIComponent(tableName)}/backfill/preview`,
      { signal },
    ),
  applyTableColumnDefinitionBackfill: (tableName: string) =>
    request<TableColumnDefinitionBackfill>(
      `/table-column-definitions/${encodeURIComponent(tableName)}/backfill/apply`,
      { method: "POST" },
    ),
  saveTablePropertyDefinitions: (tableName: string, definitions: TablePropertyDefinitionInput[]) =>
    request<TablePropertyDefinition[]>(`/schema-builder/tables/${encodeURIComponent(tableName)}/properties`, {
      method: "PUT",
      body: JSON.stringify(definitions),
    }),
  getRelatedRecordOptions: (
    tableName: string,
    propertyID: string,
    search: string,
    recordID?: string,
    signal?: AbortSignal,
  ) => {
    const params = new URLSearchParams({ search, limit: "50" });
    if (recordID) params.set("recordID", recordID);
    return request<RelatedRecordOption[]>(
      `/schema-builder/tables/${encodeURIComponent(tableName)}/properties/${encodeURIComponent(propertyID)}/options?${params.toString()}`,
      { signal },
    );
  },
  getTablePropertyValues: (tableName: string, recordID: string, signal?: AbortSignal) =>
    request<TablePropertyValue[]>(
      `/schema-builder/tables/${encodeURIComponent(tableName)}/records/${encodeURIComponent(recordID)}/properties`,
      { signal },
    ),
  getTablePropertyValuesBatch: (tableName: string, recordIDs: string[], signal?: AbortSignal) =>
    request<Record<string, TablePropertyValue[]>>(
      `/schema-builder/tables/${encodeURIComponent(tableName)}/properties/values`,
      { method: "POST", body: JSON.stringify({ recordIDs }), signal },
    ),
  createSchemaPageRecord: (
    tableName: string,
    values: Record<string, string | number | boolean | string[] | null>,
    createMissingOptions = false,
  ) =>
    request<SchemaPageRecordCreation>(`/schema-builder/tables/${encodeURIComponent(tableName)}/records`, {
      method: "POST",
      body: JSON.stringify({ ...values, ...(createMissingOptions ? { createMissingOptions: true } : {}) }),
    }),
  patchSchemaPageRecord: (
    tableName: string,
    recordID: string,
    values: Record<string, string | number | boolean | string[] | null>,
    createMissingOptions = false,
  ) =>
    request<void>(`/schema-builder/tables/${encodeURIComponent(tableName)}/records/${encodeURIComponent(recordID)}`, {
      method: "PATCH",
      body: JSON.stringify({ ...values, ...(createMissingOptions ? { createMissingOptions: true } : {}) }),
    }),
  patchSchemaPageAttachment: (tableName: string, recordID: string, columnName: string, fileMetadataID: string | null) =>
    request<void>(
      `/schema-builder/tables/${encodeURIComponent(tableName)}/records/${encodeURIComponent(recordID)}/attachments/${encodeURIComponent(columnName)}`,
      { method: "PATCH", body: JSON.stringify({ fileMetadataID }) },
    ),
  previewUserTable: (definition: TableBuilderRequest) =>
    request<UserTablePreview>("/live-database/tables/preview", { method: "POST", body: JSON.stringify(definition) }),
  createUserTable: (confirmationToken: string) =>
    request<UserTableCreationResult>("/live-database/tables/execute", {
      method: "POST",
      body: JSON.stringify({ confirmationToken }),
    }),
  getSchemaMap: (signal?: AbortSignal) => request<SchemaMap>("/schema-map", { signal }),
  previewTableField: (input: TableFieldInput) =>
    request<TableFieldPreview>("/live-database/fields/preview", { method: "POST", body: JSON.stringify(input) }),
  createTableField: (confirmationToken: string) =>
    request<TableFieldCreation>("/live-database/fields/execute", {
      method: "POST",
      body: JSON.stringify({ confirmationToken }),
    }),
  previewHomeInventoryCSV: (csv: string) =>
    request<HomeInventoryCSVPreview>("/home-inventory/import/preview", {
      method: "POST",
      body: JSON.stringify({ csv }),
    }),
  importHomeInventoryCSV: (csv: string) =>
    request<HomeInventoryCSVImportResult>("/home-inventory/import", {
      method: "POST",
      body: JSON.stringify({ csv, confirmImport: true }),
    }),
};
