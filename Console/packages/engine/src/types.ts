export interface Domain {
  id: string;
  title: string;
  description: string;
  updatedAt?: string | null;
}

export type DomainCreate = Pick<Domain, "title" | "description"> & { id?: string };
export type AddressCreate = Pick<
  Address,
  | "addressType"
  | "addressLine1"
  | "addressLine2"
  | "city"
  | "state"
  | "postalCode"
  | "country"
  | "startDate"
  | "endDate"
  | "addressStatus"
  | "notes"
> & { id?: string };
export type EducationCreate = Pick<
  Education,
  | "id"
  | "educationType"
  | "institutionName"
  | "program"
  | "fieldOfStudy"
  | "credential"
  | "credentialID"
  | "startDate"
  | "endDate"
  | "awardedDate"
  | "status"
  | "website"
  | "notes"
> & { locationAddressID?: string | null };
export type EmploymentCreate = Pick<
  Employment,
  | "id"
  | "employerName"
  | "employerType"
  | "industry"
  | "website"
  | "positionTitle"
  | "employmentType"
  | "startDate"
  | "endDate"
  | "employmentStatus"
  | "employerContact"
  | "employerContactNumber"
  | "employerContactEmail"
  | "notes"
> & { workAddressID?: string | null };
export interface ServiceAccountCreate {
  service: string;
  type?: string | null;
  expenseGroup?: string | null;
  monthlyAmount?: number | null;
  interestRate?: number | null;
  apr?: number | null;
  due?: string | null;
  occurrence?: string | null;
  status?: string | null;
  since?: string | null;
  website?: string | null;
  notes?: string | null;
  paymentMethod?: string | null;
  accountNumber?: string | null;
  associatedAddress?: string | null;
  serviceKey?: string | null;
  id?: number;
}
export type TransactionCreate = Pick<
  ExpenseTransaction,
  | "id"
  | "receiptID"
  | "item"
  | "firstReceiptItem"
  | "categoryID"
  | "subcategoryID"
  | "merchantCode"
  | "transactionDate"
  | "quantity"
  | "regularPrice"
  | "paidPrice"
  | "total"
  | "discount"
  | "notes"
>;

export interface Address {
  id: string;
  addressType: string;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string;
  startDate: string | null;
  endDate: string | null;
  addressStatus: string;
  notes?: string | null;
  imageFileMetadataID?: string | null;
  updatedAt?: string | null;
}

export interface ForgeKeeperPage {
  id: number;
  parentID: number | null;
  domainID: string;
  title: string;
  description: string;
  updatedAt?: string | null;
}

export interface GemHue {
  id: string;
  colorName: string;
  colorFamily: string | null;
  hexCode: string;
  mood: string | null;
  palette: string | null;
  description: string | null;
  createdDate: string | null;
  notes: string | null;
}

export type GemHueCreate = Omit<GemHue, "id"> & { id: string };
export interface GemHueImportPreview {
  validRows: GemHueCreate[];
  invalidRows: { rowNumber: number; errors: string[] }[];
  readyToImport: boolean;
  warnings: string[];
}
export interface HubOwnershipPreview {
  hubID: string;
  unownedCounts: Record<string, number>;
}
export interface HubOwnershipAssignment {
  hubID: string;
  assignedCounts: Record<string, number>;
}

export interface Education {
  id: string;
  educationType: string;
  institutionName: string;
  program: string | null;
  fieldOfStudy: string | null;
  credential: string | null;
  credentialID: string | null;
  startDate: string | null;
  endDate: string | null;
  awardedDate: string | null;
  status: string;
  locationAddressID?: string | null;
  address: Address | null;
  documentFileMetadataID?: string | null;
  website: string | null;
  notes: string | null;
  updatedAt?: string | null;
}

export interface Employment {
  id: string;
  employerName: string;
  employerType: string;
  industry: string | null;
  website: string | null;
  positionTitle: string;
  employmentType: string;
  startDate: string | null;
  endDate: string | null;
  employmentStatus: string;
  workAddressID?: string | null;
  address: Address | null;
  employerContact: string | null;
  employerContactNumber: string | null;
  employerContactEmail: string | null;
  notes: string | null;
  updatedAt?: string | null;
}

export interface ExpenseTransaction {
  id: string;
  receiptID: string | null;
  item: string;
  firstReceiptItem: boolean;
  categoryID: number;
  subcategoryID: number | null;
  merchantCode: string | null;
  transactionDate: string | null;
  quantity: number;
  regularPrice: number | null;
  paidPrice: number | null;
  total: number | null;
  discount: number | null;
  notes: string | null;
  image?: string | null;
  updatedAt?: string | null;
}

export interface ExpenseCategory {
  id: number;
  name: string;
  /** The life area this category's spending counts toward (#699). */
  areaID?: string | null;
}

/** How a budget category counts (#846). A transfer is neither spending nor income. */
export type BudgetKind = "Expense" | "Income" | "Transfer";

export interface BudgetCategory {
  categoryID: number;
  name: string;
  kind: BudgetKind;
  monthlyAmount: number;
  /** What its transactions add up to in the month. */
  logged: number;
}

export interface BudgetEntry {
  transactionID: string;
  /** `YYYY-MM-DD`. */
  date: string;
  item: string;
  categoryID: number;
  amount: number;
  /** The service it belongs to (#848), when it has one that isn't in Trash. */
  serviceID?: number | null;
  /** The account it was paid from (#859). */
  accountID?: number | null;
}

/** An account a transaction can be paid from (#859). */
export interface BudgetAccount {
  accountID: number;
  name: string;
  institution?: string | null;
  isClosed: boolean;
}

/** A service a transaction can belong to (#848). */
export interface BudgetService {
  serviceID: number;
  name: string;
  type?: string | null;
}

export interface Budget {
  /** `YYYY-MM`. */
  month: string;
  spending: { planned: number; logged: number };
  income: { planned: number; logged: number };
  categories: BudgetCategory[];
  /** Every transaction the month counts, latest first. */
  transactions: BudgetEntry[];
  /** The month and the five before it, oldest first. A category with nothing logged in a month is left out of it. */
  history: {
    month: string;
    spending: number;
    income: number;
    categories: Pick<BudgetCategory, "categoryID" | "logged">[];
  }[];
  /** Transactions in no month's totals, because they have no usable date or no amount. */
  uncounted: number;
  /** The services a transaction can belong to, by name. */
  services: BudgetService[];
  /** The accounts a transaction can be paid from, by name. Empty before the database has accounts. */
  accounts: BudgetAccount[];
}

export interface BudgetTransactionCreate {
  date: string;
  item: string;
  categoryID: number;
  amount: number;
  notes?: string;
  serviceID?: number;
  accountID?: number;
}

/** What an account is (#859). Cash and investments count for net worth; cards and loans count against it. */
export type FinancialAccountKind = "Cash" | "Investment" | "Card" | "Loan";

export interface FinancialAccountWrite {
  name: string;
  institution: string | null;
  kind: FinancialAccountKind;
  /** `YYYY-MM-DD`, or null while the account is open. */
  closedOn: string | null;
}

export interface FinancialAccount extends Omit<FinancialAccountWrite, "institution" | "closedOn"> {
  accountID: number;
  institution?: string | null;
  closedOn?: string | null;
  /** What is in the account, or owed on a card or loan, at the end of the month asked for. None before its first balance. */
  balance?: number | null;
  /** The day that balance was true, `YYYY-MM-DD`. */
  balanceDate?: string | null;
}

export interface AccountBalance {
  balanceID: number;
  date: string;
  amount: number;
}

/** What the open accounts added up to at the end of one month. */
export interface NetWorth {
  /** `YYYY-MM`. */
  month: string;
  cash: number;
  invested: number;
  cards: number;
  loans: number;
  netWorth: number;
}

export interface FinanceOverview {
  total: NetWorth;
  /** Every account, closed ones too, by name. */
  accounts: FinancialAccount[];
  /** The month and the five before it, oldest first. */
  history: NetWorth[];
}

/** Which column of a bank's CSV file holds what, by position from zero (#850). */
export interface BankFileLayout {
  date?: number | null;
  description?: number | null;
  amount?: number | null;
  moneyOut?: number | null;
  moneyIn?: number | null;
  /** A column that says debit or credit beside an amount without a sign. */
  direction?: number | null;
  balance?: number | null;
  /** Money out is written above zero, as some card companies do. */
  flipsSigns: boolean;
}

/** A bank's file to read into an account (#850). */
export interface BankFile {
  accountID: number;
  fileName: string;
  text: string;
  layout?: BankFileLayout;
  /** Which account in the file, when it holds more than one. */
  statement?: number;
}

/** One line of a bank's file, compared with what is already here. */
export interface BankLine {
  line: number;
  date: string;
  description: string;
  /** Below zero is money out of the account. */
  amount: number;
  status: "New" | "Imported" | "Possible";
  match?: {
    transactionID: string;
    item: string;
    date: string;
    amount: number;
    category?: string | null;
    /** The account it is in, when that is another one: the other side of a transfer. */
    otherAccount?: string | null;
  } | null;
  /** The same for lines that read alike. */
  group: string;
  categoryID?: number | null;
  serviceID?: number | null;
  looksLikeTransfer: boolean;
}

/** What a file would bring in. Nothing is saved yet. */
export interface BankFilePreview {
  format: string;
  columns: { index: number; name: string; sample: string }[];
  layout?: BankFileLayout | null;
  statements: { index: number; name: string; lines: number }[];
  /** What to choose before the lines can be read. */
  problem?: string | null;
  lines: BankLine[];
  /** Lines that were left out, and why. */
  unread: string[];
  balance?: { date: string; amount: number } | null;
  key: string;
}

export interface BankLineDecision {
  line: number;
  action: "Add" | "Same" | "Skip";
  categoryID?: number;
}

export interface BankImportCreate {
  file: BankFile;
  /** The preview's key. The import is refused when the entries changed since. */
  key: string;
  decisions: BankLineDecision[];
  /** The balance to save on the file's date. */
  balance?: number;
}

/** A file that was imported, which can be undone. */
export interface BankImport {
  importID: number;
  accountID: number;
  account: string;
  fileName: string;
  importedOn: string;
  added: number;
  matched: number;
  from: string;
  to: string;
  balanceDate?: string | null;
}

/** One account at a bank linked through Plaid (#851). */
export interface BankLinkAccount {
  bankLinkAccountID: number;
  name: string;
  kind: FinancialAccount["kind"];
  /** The Gem Life account it fills, once it is matched. */
  accountID?: number | null;
  /** Entries that wait for the owner, and ones the bank hasn't settled. */
  waiting: number;
  pending: number;
}

export interface BankLink {
  bankLinkID: number;
  institution: string;
  environment: "Sandbox" | "Production";
  updatedAt?: string | null;
  problem?: string | null;
  needsApproval: boolean;
  approvalEndsOn?: string | null;
  accounts: BankLinkAccount[];
}

export interface BankLinks {
  /** Plaid's made-up banks, or real ones. */
  environment: "Sandbox" | "Production";
  /** What to do before a bank can be linked. */
  missing?: string | null;
  loginsUsed: number;
  loginLimit: number;
  /** A page at Plaid was opened and its result hasn't been collected. */
  hasOpenPage: boolean;
  banks: BankLink[];
}

/** One part of the owner's life inside a Domain (#699): Domain → Area → Record. */
export interface LifeArea {
  areaID: string;
  domainID: string;
  name: string;
  icon: string | null;
  hueToken: string | null;
  sortOrder: number;
  archivedAt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

/** `domainID` and `name` are required to create. Send `""` to clear `icon` or `hueToken`. */
export interface LifeAreaWrite {
  domainID?: string;
  name?: string;
  icon?: string;
  hueToken?: string;
}

/** Which end of a relation a table is on: `source` is the table it was added to (#700). */
export type RelationSide = "source" | "target";

/** A flexible relation as one table sees it (#700). */
export interface TableRelation {
  relationID: string;
  side: RelationSide;
  /** The name on this side. */
  name: string;
  tableID: string;
  otherTableID: string;
  otherTableName: string;
  otherTableTitle: string;
  otherTableIcon: string | null;
  showsOnTarget: boolean;
  /** The saved name on the target table; null uses the source table's title. */
  targetSideName: string | null;
  /** Every link, including those hidden because a record is in Trash. */
  linkCount: number;
}

export interface RelationCreate {
  sourceTableID: string;
  targetTableID: string;
  name: string;
  showsOnTarget?: boolean;
  targetSideName?: string;
}

/** Send `""` to clear `targetSideName`. */
export type RelationPatch = Partial<Pick<RelationCreate, "name" | "showsOnTarget" | "targetSideName">>;

export interface RelationPreview {
  name: string;
  sourceTableID: string;
  sourceTableTitle: string;
  targetTableID: string;
  targetTableTitle: string;
  showsOnTarget: boolean;
  /** What the relation would be called on the target table; null when it won't show there. */
  targetSideName: string | null;
  status: string;
}

export interface SchemaMapField {
  /** The column, or the definition's ID for a flexible relation or a lookup, which have no column. */
  key: string;
  name: string;
  columnName?: string | null;
  type: TableColumnPropertyType;
  dataType?: string | null;
  isKey: boolean;
  isRequired: boolean;
}

export interface SchemaMapTable {
  tableID: string;
  physicalName: string;
  title: string;
  icon?: string | null;
  spaceID?: string | null;
  areaID?: string | null;
  isBuiltIn: boolean;
  /** Only tables the owner created take new fields. */
  canAddFields: boolean;
  /** The page that looks after this table, such as Budget. The map only shows it. */
  managedBy?: string | null;
  fields: SchemaMapField[];
}

/** A Relation shows in views; a Database link is only a column of IDs; a File link holds a file's ID and has no target table. */
export interface SchemaMapLink {
  id: string;
  kind: "Relation" | "Database" | "File";
  name: string;
  sourceTableID: string;
  targetTableID?: string | null;
  columnName?: string | null;
}

/** The hub's tables, fields and links (`GET /schema-map`, #673). */
export interface SchemaMap {
  tables: SchemaMapTable[];
  links: SchemaMapLink[];
}

export interface TableFieldInput {
  tableID: string;
  name: string;
  propertyType: TableColumnPropertyType;
}

export interface TableFieldPreview extends TableFieldInput {
  tableTitle: string;
  columnName: string;
  dataType: string;
  warnings: string[];
  confirmationToken: string;
  expiresAt: string;
  status: string;
}

export interface TableFieldCreation {
  tableID: string;
  columnName: string;
  backupFileName: string;
  backupSizeBytes: number;
  status: string;
}

export interface RelationRemoval {
  relationID: string;
  name: string;
  linkCount: number;
}

export interface RecordLink {
  linkID: string;
  recordID: string;
  /** Null when the record has no title. */
  title: string | null;
  /** Where the record sits, when it is a place: Home › Office › Cabinet A (#709). */
  path?: string | null;
}

export interface RecordRelation {
  relation: TableRelation;
  links: RecordLink[];
}

export interface RelationOption {
  recordID: string;
  title: string | null;
  isLinked: boolean;
  /** Where the record sits, when it is a place (#709). */
  path?: string | null;
}

export type PlaceKind = "home" | "floor" | "room" | "furniture" | "container" | "other";

/** One step of a place's path, outermost first. */
export interface PlaceStep {
  placeID: string;
  name: string;
}

/** Somewhere things are kept, nested to any depth (#709). */
export interface Place {
  placeID: string;
  name: string;
  kind: PlaceKind;
  parentPlaceID?: string | null;
  path: PlaceStep[];
  photoFileID?: string | null;
  floorPlanFileID?: string | null;
  /** Where it sits on its parent's floor plan, as fractions from the top left. */
  pin?: { x: number; y: number } | null;
  /** The avatar room and the object in it that open this place. */
  sceneID?: string | null;
  sceneObjectID?: string | null;
  sortOrder: number;
  notes?: string | null;
}

/** `name` is required to create. Send `""` to clear a text field or an ID, and `clearPin` to clear the pin. */
export interface PlaceWrite {
  name?: string;
  kind?: PlaceKind;
  parentPlaceID?: string;
  photoFileID?: string;
  floorPlanFileID?: string;
  pin?: { x: number; y: number };
  clearPin?: boolean;
  sceneID?: string;
  sceneObjectID?: string;
  notes?: string;
}

/** A record linked to a place, and which place that is. */
export interface PlaceItem {
  linkID: string;
  relationID: string;
  tableID: string;
  tableName: string;
  tableTitle: string;
  tableIcon?: string | null;
  recordID: string;
  title?: string | null;
  placeID: string;
  path: PlaceStep[];
}

export interface PlaceFile {
  fileID: string;
  fileName?: string | null;
  fileKind: string;
  mimeType: string;
  placeID: string;
  path: PlaceStep[];
}

/** Everything in a place and in the places inside it. */
export interface PlaceContents {
  items: PlaceItem[];
  files: PlaceFile[];
}

export interface PlaceRemoval {
  placeID: string;
  name: string;
  childCount: number;
  linkCount: number;
}

/** The place a file's paper original is kept. */
export interface FilePlace {
  placeID?: string | null;
  path: PlaceStep[];
}

/** Home Inventory items without a place, by the location typed on them. */
export interface InventoryLocations {
  groups: { location: string; items: { recordID: string; title: string }[]; suggestedPlaceID?: string | null }[];
  canBackUp: boolean;
}

export interface InventoryLocationMatch {
  location: string;
  placeID: string;
  recordIDs: string[];
}

/** Links `recordID`, which is on `side` of the relation, to each of `linkedRecordIDs`. */
export interface RecordLinkAdd {
  side: RelationSide;
  recordID: string;
  linkedRecordIDs: string[];
}

export interface Merchant {
  id: string;
  name: string;
}
export interface ExpenseSubcategory {
  id: number;
  categoryID: number;
  name: string;
}

export interface ServiceAccount {
  id: number;
  service: string;
  type: string | null;
  expenseGroup: string | null;
  monthlyAmount: number | null;
  interestRate: number | null;
  apr: number | null;
  due: string | null;
  occurrence: string | null;
  status: string | null;
  since: string | null;
  website: string | null;
  notes: string | null;
  notionPage: string | null;
  paymentMethod: string | null;
  accountNumber: string | null;
  emailUpdated: boolean | null;
  associatedAddress: string | null;
  serviceKey: string | null;
  logoFileMetadataID: string | null;
  updatedAt?: string | null;
}
export interface FileMetadata {
  id: string;
  relativePath: string;
  fileName: string | null;
  fileKind: string;
  mimeType: string;
  byteSize: number | null;
  ownerType: string | null;
  ownerID: string | null;
}

/** Where a file's original lives (#708). Private: only the file's `source` route returns it. */
export interface FileSource {
  kind: "mac" | "drive" | "web" | "none";
  location?: string | null;
  /** The place in words, such as Mac, Documents, Taxes, W-2.pdf. */
  breadcrumb: string[];
  lastSeenAt?: string | null;
  checkResult?: "found" | "moved" | "missing" | null;
  checkedAt?: string | null;
  /** Where a moved file is now. */
  movedTo?: string | null;
  movedToBreadcrumb?: string[] | null;
}

export interface ForgeKeeperPatch {
  title?: string;
  description?: string;
}

export interface LocalDatabaseProfile {
  id: string;
  name: string;
  migrations: string[];
}

export interface LocalDatabaseCapabilities {
  enabled: boolean;
  ready: boolean;
  profiles: LocalDatabaseProfile[];
  safetyRules: string[];
}

export interface LocalDatabaseCreationResult {
  databaseName: string;
  profile: string;
  migrationCount: number;
  status: string;
}

export interface LocalDatabaseSummary {
  databaseName: string;
  fileSizeBytes: number;
}

export interface TrashEntry {
  entryID: string;
  tableName: string;
  recordID: string;
  title: string;
  snapshot: string;
  trashedAt: string | null;
}

export interface TrashEntryInput {
  tableName: string;
  recordID: string;
  title: string;
  snapshot: string;
}

export interface LiveSchemaColumn {
  name: string;
  dataType: string;
  nullable: boolean;
  primaryKey: boolean;
  defaultValue: string | null;
}

export interface LiveSchemaForeignKey {
  column: string;
  referencedTable: string;
  referencedColumn: string;
  onUpdate: string;
  onDelete: string;
}

export interface LiveSchemaIndex {
  name: string;
  unique: boolean;
  columns: string[];
}

export interface LiveSchemaTable {
  name: string;
  columns: LiveSchemaColumn[];
  foreignKeys: LiveSchemaForeignKey[];
  indexes: LiveSchemaIndex[];
}

export interface LiveSchema {
  databaseName: string;
  tableCount: number;
  tables: LiveSchemaTable[];
}

export interface SchemaPageTable {
  name: string;
  columns: LiveSchemaColumn[];
  supportsServerQuery?: boolean;
  /** Whether this table's records can be moved to Trash. */
  supportsTrash?: boolean;
}

export interface SchemaPageTables {
  tables: SchemaPageTable[];
  availableTables: SchemaPageTable[];
}

export interface SchemaPageRecords {
  table: SchemaPageTable;
  rows: Record<string, string | null>[];
  totalCount: number;
  limit: number;
  offset: number;
}
export interface SchemaPageQueryNode {
  id: string;
  parentQueryID: string | null;
  nodeType: "Group" | "Condition" | "Sort" | "RecordGroup";
  columnName: string | null;
  comparisonOperator: string | null;
  valueType: string | null;
  value: string | null;
  booleanOperator: "AND" | "OR" | null;
  direction: "Ascending" | "Descending" | null;
  sortOrder: number;
}
export interface SchemaPageQueryRequest {
  viewID?: string;
  nodes?: SchemaPageQueryNode[];
  search?: string;
  limit?: number;
  offset?: number;
}
export interface SchemaPageQueryResult {
  records: Array<{ row: Record<string, string | null>; groupKey: string | null }>;
  total: number;
  limit: number;
  offset: number;
}
export interface SchemaPageRecord {
  table: SchemaPageTable;
  row: Record<string, string | null>;
}

export interface TableDropMetadataCounts {
  tableViews: number;
  viewColumnConfigurations: number;
  viewQueryConfigurations: number;
  tablePropertyDefinitions: number;
  tableColumnDefinitions: number;
  recordPresentations: number;
  recordBodies: number;
  /** Records' own pages, deleted with the table (#702). */
  recordPages: number;
  trashEntries: number;
  notionImportReferences: number;
  attachmentReferences: number;
  /** Flexible relations that other tables point at this one (#700). */
  incomingRelations: number;
  /** Links between records in any flexible relation this table is part of (#700). */
  recordLinks: number;
}

export interface TableDropPreview {
  tableName: string;
  rowCount: number;
  totalDatabaseRowCount: number;
  metadata: TableDropMetadataCounts;
  filesThatWouldBecomeUnreferenced: Array<{ fileMetadataID: string; relativePath: string }>;
  blockingReferences: Array<{ kind: string; table: string; hubID: string | null; name: string; reason: string }>;
  warnings: string[];
  confirmationToken: string;
  expiresAt: string;
  status: string;
}

export interface TableDropResult {
  tableName: string;
  rowCount: number;
  backupFileName: string;
  backupSizeBytes: number;
  metadata: TableDropMetadataCounts;
  status: string;
}

export interface SchemaPageRecordCreation {
  table: string;
  recordID: string;
}

/** The stored type of a property (#564). The API's `TableColumnPropertyType` is the source. */
export type TableColumnPropertyType =
  | "Title"
  | "Text"
  | "URL"
  | "Email"
  | "Phone"
  | "Number"
  | "Checkbox"
  | "Date"
  | "Select"
  | "MultiSelect"
  | "Status"
  | "Files"
  | "CreatedTime"
  | "LastEditedTime"
  | "Relation"
  | "Rollup";
export type TableColumnDisplayFormat = "Currency" | "Percent";
export type TableColumnDateFormat = "iso" | "local" | "relative";
export type TableColumnColor = "mint" | "gold" | "blue" | "green" | "purple" | "orange" | "red" | "gray";
export interface TableColumnOption {
  value: string;
  color: TableColumnColor | null;
}
export interface TableColumnDefinition {
  id: string;
  tableName: string;
  columnName: string;
  propertyType: TableColumnPropertyType;
  options: TableColumnOption[];
  displayFormat?: TableColumnDisplayFormat | null;
  /** The name shown in every view. The physical column keeps its own name. */
  displayName?: string | null;
  icon?: string | null;
  dateFormat?: TableColumnDateFormat | null;
  includesTime?: boolean | null;
  propertyDefinitionID?: string | null;
}
/** The name, icon and date fields keep their stored value when left out; an empty name or icon clears it. */
export interface TableColumnDefinitionInput {
  propertyType: TableColumnPropertyType;
  options: TableColumnOption[];
  displayFormat?: TableColumnDisplayFormat;
  displayName?: string;
  icon?: string;
  dateFormat?: TableColumnDateFormat;
  includesTime?: boolean;
  renames?: { from: string; to: string }[];
}
export interface TableColumnDefinitionWrite {
  definition: TableColumnDefinition;
  rowsChanged: number;
}
export interface TableColumnDefinitionBackfill {
  items: Array<{
    columnName: string;
    propertyType: TableColumnPropertyType;
    options: TableColumnOption[];
    status: string;
  }>;
  conflicts: string[];
}

export type TablePropertyKind = "Relation" | "Lookup";
export interface TablePropertyDefinition {
  id: string;
  tableName: string;
  name: string;
  kind: TablePropertyKind;
  sourceColumnName: string | null;
  targetTableName: string | null;
  targetKeyColumnName: string | null;
  targetDisplayColumnName: string | null;
  relationDefinitionID: string | null;
  targetColumnName: string | null;
  filterByDefinitionID: string | null;
  targetFilterColumnName: string | null;
  sortOrder: number;
}
export type TablePropertyDefinitionInput = Omit<TablePropertyDefinition, "id" | "tableName" | "sortOrder"> & {
  id?: string;
  tableName?: string;
  sortOrder?: number;
};
export interface RelatedRecordOption {
  id: string;
  name: string;
}
export interface TablePropertyValue {
  definitionID: string;
  recordID: string | null;
  displayValue: string | null;
  value: string | null;
}

export type ImportableSQLColumn = LiveSchemaColumn;
export interface ImportableSQLTable {
  name: string;
  columns: ImportableSQLColumn[];
}
export interface ImportableSQLTables {
  tables: ImportableSQLTable[];
}
export interface TableCSVImportPreview {
  table: string;
  columns: ImportableSQLColumn[];
  headers: string[];
  rows: { rowNumber: number; values: Record<string, string>; errors: string[] }[];
  confirmationToken: string | null;
  expiresAt: string | null;
  readyToImport: boolean;
}
export interface TableCSVImportResult {
  table: string;
  importedCount: number;
  status: string;
}
/** What the owner changed about one proposed column (#707). Anything left out keeps its proposal. */
export interface NewTableCSVColumnChoice {
  header: string;
  isIncluded?: boolean;
  name?: string;
  type?: TableColumnPropertyType;
  numberFormat?: TableColumnDisplayFormat;
}
export interface NewTableCSVRequest {
  csv: string;
  title?: string;
  fileName?: string;
  areaID?: string;
  columns?: NewTableCSVColumnChoice[];
}
export interface NewTableCSVColumn {
  header: string;
  isIncluded: boolean;
  name: string;
  columnName: string;
  type: TableColumnPropertyType;
  numberFormat?: TableColumnDisplayFormat;
  options: string[];
  samples: string[];
}
export interface NewTableCSVPreview {
  title: string;
  tableName: string;
  areaName: string;
  columns: NewTableCSVColumn[];
  rowCount: number;
  rowErrors: { rowNumber: number; errors: string[] }[];
  warnings: string[];
  confirmationToken?: string;
  expiresAt?: string;
  readyToImport: boolean;
}
export interface NewTableCSVResult {
  table: string;
  title: string;
  importedCount: number;
  backupFileName: string;
  backupSizeBytes: number;
  status: string;
}

export interface LiveRepositoryMigrationPreview {
  migrationNames: string[];
  confirmationToken: string;
  expiresAt: string;
  status: string;
}

export interface LiveRepositoryMigrationExecution {
  migrationNames: string[];
  backupFileName: string;
  backupSizeBytes: number;
  status: string;
}

/** A finished full backup (#579): folder names and counts, never a local path. */
export interface DatabaseBackup {
  folderName: string;
  environment: string;
  createdAt: string;
  snapshotFileName: string;
  snapshotSizeBytes: number;
  snapshotSHA256: string;
  tableCount: number;
  rowCount: number;
  prunedCount: number;
  offsiteStatus: "copied" | "not-configured" | "failed";
  warnings: string[];
}

export interface TableBuilderColumn {
  name: string;
  dataType: "ANY" | "BLOB" | "INTEGER" | "NUMERIC" | "REAL" | "TEXT";
  nullable: boolean;
  defaultValue: string | null;
  primaryKey: boolean;
  unique: boolean;
}

export interface TableBuilderRequest {
  tableName: string;
  columns: TableBuilderColumn[];
}

export interface SchemaBuilderTypeGuidance {
  value: TableBuilderColumn["dataType"];
  label: string;
  description: string;
}

export interface SchemaBuilderRuleGuidance {
  key: string;
  title: string;
  description: string;
  severity: "error" | "warning" | "info";
}

export interface SchemaBuilderGuidance {
  version: string;
  supportedTypes: SchemaBuilderTypeGuidance[];
  rules: SchemaBuilderRuleGuidance[];
}

export interface UserTablePreview {
  definition: TableBuilderRequest;
  warnings: string[];
  confirmationToken: string;
  expiresAt: string;
  status: string;
}

export interface UserTableCreationResult {
  table: string;
  backupFileName: string;
  backupSizeBytes: number;
  status: string;
}

export interface HomeInventoryCSVRowPreview {
  rowNumber: number;
  values: Record<string, string>;
  errors: string[];
}

export interface HomeInventoryCSVPreview {
  headers: string[];
  validRows: HomeInventoryCSVRowPreview[];
  invalidRows: HomeInventoryCSVRowPreview[];
  readyToImport: boolean;
  warnings: string[];
}

export interface HomeInventoryCSVImportResult {
  importedCount: number;
  identifiers: string[];
  status: string;
}

/** An app connected to the agent, and whether Gem Life lets the agent use it: look by itself, and change with a yes. */
export interface ChatApp {
  name: string;
  canLook: boolean;
}

/** An assistant the Chat page can talk to. It is signed in on the Mac, never in Gem Life. */
export interface ChatAgent {
  id: string;
  name: string;
  state: "ready" | "missing" | "signedOut";
  /** Left out until it has answered once since Gem Life started. */
  apps?: ChatApp[];
}

export interface ChatConversation {
  conversationID: string;
  title: string;
  agent: string;
  createdAt: string;
  updatedAt: string;
}

/** One of the owner's skills on the Mac (#864). */
export interface ChatSkill {
  name: string;
  description: string;
}

/** Something the agent wants to do in an app. Nothing happens until the owner allows it (#864). */
export interface ChatChange {
  id: string;
  app: string;
  /** What it does, such as "Create event". */
  action: string;
  summary: string;
  /** Everything that goes to the app. */
  details: { label: string; value: string }[];
  /** True when it asks to read records, and nothing would change. */
  isLookup?: boolean;
}

/** Something an answer was based on, or a change it made. */
export interface ChatSource {
  app: string;
  title?: string;
  /** A web address, or `/p/…` for a page of Gem Life itself. */
  url?: string;
  /** True when the agent read the item itself, false when it only appeared in a search or a list. */
  opened: boolean;
  /** Set when this is a change the agent asked to make. "unknown" was allowed, but ended before the app replied. */
  change?: "done" | "refused" | "failed" | "unknown";
}

/** A picture or PDF attached to a question (#894). */
export interface ChatFile {
  fileID: string;
  name: string;
  /** Such as `image/png` or `application/pdf`. */
  type: string;
  size: number;
}

export interface ChatMessage {
  messageID: number;
  author: "owner" | "agent";
  /** Markdown in an answer. */
  body: string;
  files: ChatFile[];
  sources: ChatSource[];
  outcome: "complete" | "stopped" | "failed";
  /** Why an answer failed. */
  problem?: string;
  createdAt: string;
}

export interface ChatConversationDetail {
  conversation: ChatConversation;
  messages: ChatMessage[];
  isAnswering: boolean;
  /** A change that waits for the owner's answer. */
  waiting?: ChatChange;
}

/** One line of an answer's stream. */
export type ChatStreamEvent =
  | { type: "started"; conversation: ChatConversation }
  | { type: "apps"; apps: ChatApp[] }
  | { type: "looking"; app: string }
  | { type: "source"; source: ChatSource }
  | { type: "words"; text: string }
  /** Forget the words so far: they were said on the way to a lookup. */
  | { type: "startedOver" }
  | { type: "asking"; change: ChatChange }
  | { type: "answered"; change: ChatChange }
  | { type: "saved"; message?: ChatMessage };
