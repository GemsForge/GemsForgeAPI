# Architecture

GemsForgeAPI is a private Swift/Vapor API for the Gem Life personal operating
system. Its first persistence layer is SQLite accessed through Fluent.

## Request and data flow

```text
React testing console, packaged host, fallback browser guidance page, or other HTTP client
    ↓
Sources/ApplicationEntryPoint.swift
    ↓
Routes (request validation and HTTP responses)
    ↓
Services (database operations)
    ↓
Models (Swift representation of records)
    ↓
Fluent migrations and SQLite database
```

The layers have deliberately separate responsibilities:

- **Entry point** starts and shuts down the Vapor application.
- **Configuration** registers the database and migrations.
- **Routes** translate HTTP requests into validated application operations and
  return HTTP responses.
- **Services** contain reusable database operations.
- **Models** describe the shape of records in Swift and map them to tables.
- **Migrations** create or change the database schema in a repeatable order.
- **Tests** verify behavior without requiring a running production server.

The React Console is a separate presentation client, not a second API layer.
Its typed API client and TanStack Query data modules own browser transport,
query keys, caching, and invalidation. Feature views compose local form and
workflow state from shared UI primitives. The Console does not bypass the API
to access SQLite, local files, or credentials.

Schema Builder semantic column types and option lists are Hub-scoped metadata
in `TableColumnDefinitions`. They describe existing TEXT columns without
changing the live table schema. See [`Multi-Select-Properties.md`](Multi-Select-Properties.md)
for storage, write validation, and query behavior.

Server-side Schema Builder query validation, execution, limits, and response
semantics are documented in [`View-Query-Execution.md`](View-Query-Execution.md).

The optional `GemLifeHost` native wrapper starts the local API and serves the
packaged Console. It communicates with the web UI through the established
bridge; native capabilities and lifecycle remain outside React feature code.
`GemLifeWidgets/` holds its desktop widgets, which draw the cards the host saves
for them and never call the API.

## Project structure

```text
GemsForgeAPI/
├── Package.swift
├── Package.resolved
├── README.md
├── Console/
│   ├── package.json
│   ├── src/
│   │   ├── api.ts
│   │   ├── types.ts
│   │   ├── components/ui/
│   │   ├── features/
│   │   ├── features/workspace/
│   │   ├── table-kit/
│   │   ├── data/
│   │   └── routes/
│   ├── ARCHITECTURE.md
│   ├── UI_STANDARDS.md
│   └── README.md
├── Public/
│   ├── index.html
│   ├── app.js
│   └── styles.css
├── GemLifeHost/
│   ├── Package.swift
│   ├── Sources/
│   └── README.md
├── Sources/
│   ├── main.swift
│   ├── DatabaseConfiguration.swift
│   ├── Migrations/
│   │   ├── CreateAddresses.swift
│   │   ├── CreateDomains.swift
│   │   ├── CreateEducation.swift
│   │   ├── CreateEmployment.swift
│   │   ├── CreateExpenseTransactions.swift
│   │   ├── CreateBudgetCategories.swift
│   │   ├── CreateBudgetSubcategories.swift
│   │   ├── CreateEmojiLabelDefinitions.swift
│   │   ├── CreateFileMetadata.swift
│   │   ├── CreateServiceAccounts.swift
│   │   ├── CreateServiceLogoAssets.swift
│   │   ├── CreateForgeKeeper.swift
│   │   ├── CreateGemHues.swift
│   │   └── CreateGemHueImages.swift
│   ├── Models/
│   │   ├── DTOs/
│   │   │   ├── AddressDTOs.swift
│   │   │   └── ForgeKeeperPatchRequest.swift
│   │   └── Table/
│   │       ├── Address.swift
│   │       ├── Domain.swift
│   │       ├── Education.swift
│   │       ├── Employment.swift
│   │       ├── ExpenseTransaction.swift
│   │       ├── ExpenseCategory.swift
│   │       ├── ExpenseSubcategory.swift
│   │       ├── EmojiLabelDefinition.swift
│   │       ├── FileMetadata.swift
│   │       ├── ServiceAccount.swift
│   │       ├── ServiceLogoAsset.swift
│   │       ├── ForgeKeeper.swift
│   │       ├── GemHue.swift
│   │       └── GemHueImage.swift
│   ├── Routes/
│   │   ├── AddressRoutes.swift
│   │   ├── DomainRoutes.swift
│   │   ├── EducationRoutes.swift
│   │   ├── EmploymentRoutes.swift
│   │   ├── ExpenseTransactionRoutes.swift
│   │   ├── ExpenseCategoryRoutes.swift
│   │   ├── ExpenseSubcategoryRoutes.swift
│   │   ├── EmojiLabelDefinitionRoutes.swift
│   │   ├── FileMetadataRoutes.swift
│   │   ├── ServiceAccountRoutes.swift
│   │   ├── ForgeKeeperRoutes.swift
│   │   └── GemHueRoutes.swift
│   └── Services/
│       ├── AddressService.swift
│       ├── DomainService.swift
│       ├── EducationService.swift
│       ├── EmploymentService.swift
│       ├── ExpenseTransactionService.swift
│       ├── ExpenseCategoryService.swift
│       ├── ExpenseSubcategoryService.swift
│       ├── EmojiLabelDefinitionService.swift
│       ├── FileMetadataService.swift
│       ├── ServiceAccountService.swift
│       ├── ForgeKeeperService.swift
│       └── GemHueService.swift
├── Tools/
│   ├── action-mcp/
│   ├── workspace-mcp/
│   └── notebook-mcp/
│       ├── server.mjs
│       ├── lib/
│       ├── test/
│       └── README.md
├── Tests/
│   └── GemsForgeAPITests/
│       ├── HealthTests.swift
│       ├── LocalDatabaseRouteTests.swift
│       ├── DomainRouteTests.swift
│       ├── ExpenseTransactionRouteTests.swift
│       ├── ExpenseCategoryRouteTests.swift
│       ├── ExpenseSubcategoryRouteTests.swift
│       ├── EmojiLabelDefinitionRouteTests.swift
│       ├── FileMetadataRouteTests.swift
│       ├── ServiceAccountRouteTests.swift
│       └── BackfillServiceAccountLogoFileMetadataTests.swift
└── docs/
    ├── Architecture.md
    ├── Database-Migrations.md
    ├── Expense-Categories.md
    ├── File-Metadata.md
    ├── Local-Development.md
    ├── Service-Logos.md
    └── Services.md
```

The repository also contains operational and governance references, including
[`Deployment-Security.md`](Deployment-Security.md),
[`Workflow-Operations.md`](Workflow-Operations.md),
[`Live-Schema-Management.md`](Live-Schema-Management.md), and
[`Testing-Console.md`](Testing-Console.md). These documents define deployment,
database-change, and verification boundaries rather than application layers.

## Entry file

`Sources/ApplicationEntryPoint.swift` is the Vapor executable entry point. It:

1. Creates a Vapor `Application`.
2. Configures the SQLite database selected by `DATABASE_PATH`.
3. Registers authentication middleware and operational routes.
4. Registers the health endpoint and domain routes.
5. Starts the server with `app.execute()`.
6. Shuts down the application cleanly with `app.asyncShutdown()`.

`Sources/GemLife/main.swift` is a separate launcher executable. It invokes
`Scripts/run-gem-life.sh` to coordinate the local API, Vite Console, and native
`GemLifeHost` window; it is not the Vapor request entry point.

The entry file is intentionally small. Feature-specific configuration,
database access, and route definitions live in their own files so they can be
understood and tested independently.

## Dependency registry

`Package.swift` is the Swift Package Manager manifest. It is the dependency
registry for the project:

- **Vapor** provides the HTTP server and application lifecycle.
- **Fluent** provides the model, query, migration, and database abstractions.
- **FluentSQLiteDriver** connects Fluent to SQLite.
- **XCTVapor** and **VaporTesting** support endpoint tests.

`Package.resolved` records the exact versions resolved for the project. Source
code should import only the library it directly uses.

## Database flow

`Sources/DatabaseConfiguration.swift` registers the existing Gem Life SQLite
file selected by `DATABASE_PATH`. The application does not automatically create
or migrate these tables at startup because they already exist outside the API
project. The migrations in the repository mirror the schema for isolated tests.

The test target uses isolated in-memory SQLite databases and registers test
migrations that mirror the existing schema. Those test migrations are not
executed against the Gem Life database.

The existing table relationship is:

```text
domains
    └── forgekeeper
            └── parent/child pages
```

`ForgeKeeper.DomainID` references `Domains.DomainID`, so the Domains table is
the parent table. The API model maps to the existing names, including
`DomainID`, `Description`, `DateCreated`, and `DateUpdated`.

The database path is supplied through the required `DATABASE_PATH` environment
variable. The real local value is kept in Xcode's Scheme settings rather than
in source code.

The API remains private and owner-only. Local session authentication protects
Console routes, while the Vapor service maps the authenticated owner to the
configured Gem Life account. Authentication does not make public hosting safe:
deployment security, network privacy, and the reviewed ownership migration must
remain complete before exposing the service beyond the trusted local network.

The four root domain identifiers are `POS`, `FOUNDATION`, `LIFE`, and
`KNOWLEDGE`. These identifiers are stable values and should not be casually
renamed because other records can refer to them. See
[`ForgeKeeper.md`](ForgeKeeper.md) for the complete endpoint and schema map.

Education's table does not contain a `DomainID` relationship. Its records belong
to a Domain through the life area (#699) set on its `Tables` registry row, so the
API does not add a Domain column to Education rows.

Employment works the same way: its records take the area of its `Tables` row,
and through that area a Domain. The API does not add a Domain column to
Employment rows. Its employer
contact fields are sensitive and should remain behind local or authenticated
access.

Employment feature files are organized with the other table-backed features:

- `Sources/Models/Table/Employment.swift` maps the existing table.
- `Sources/Services/EmploymentService.swift` owns persistence operations.
- `Sources/Routes/EmploymentRoutes.swift` exposes the HTTP contract.
- `Sources/Migrations/CreateEmployment.swift` supports isolated tests only.
- `Tests/GemsForgeAPITests/EmploymentRouteTests.swift` verifies the route
  behavior with an in-memory database.

Expense Transactions are Life-area financial records in the existing
`Transactions` table. The current table stores category and subcategory IDs,
but it does not yet contain a Service Account or image relationship. Those
relationships remain separate focused changes so the API preserves the
database schema instead of inventing links.

Expense Transaction feature files are organized with the other table-backed
features:

- `Sources/Models/Table/ExpenseTransaction.swift` maps the existing table.
- `Sources/Services/ExpenseTransactionService.swift` owns persistence
  operations.
- `Sources/Routes/ExpenseTransactionRoutes.swift` exposes the HTTP contract.
- `Sources/Migrations/CreateExpenseTransactions.swift` supports isolated tests
  only.
- `Tests/GemsForgeAPITests/ExpenseTransactionRouteTests.swift` verifies CRUD
  behavior with an in-memory database.

Expense Categories are reusable reference data in the existing
`BudgetCategories` table. The API preserves the table and stable integer IDs,
keeps emoji presentation separate, and lets the database protect categories
referenced by transactions.

Expense Category feature files are organized with the other table-backed
features:

- `Sources/Models/Table/ExpenseCategory.swift` maps the existing table.
- `Sources/Services/ExpenseCategoryService.swift` owns category persistence.
- `Sources/Routes/ExpenseCategoryRoutes.swift` exposes the HTTP contract.
- `Sources/Migrations/CreateBudgetCategories.swift` supports isolated tests.
- `Tests/GemsForgeAPITests/ExpenseCategoryRouteTests.swift` verifies CRUD and
  validation behavior.

See [`Expense-Categories.md`](Expense-Categories.md) for the field map,
relationships, and deletion boundary.

Expense Subcategories are hierarchical reference data in the existing
`BudgetSubcategories` table. Each record requires a valid parent category, and
names are unique within that parent. The API preserves the database's
composite relationship to categories and keeps emoji presentation separate.

Expense Subcategory feature files are organized with the other table-backed
features:

- `Sources/Models/Table/ExpenseSubcategory.swift` maps the existing table.
- `Sources/Services/ExpenseSubcategoryService.swift` owns persistence.
- `Sources/Routes/ExpenseSubcategoryRoutes.swift` exposes the HTTP contract.
- `Sources/Migrations/CreateBudgetSubcategories.swift` supports isolated tests.
- `Tests/GemsForgeAPITests/ExpenseSubcategoryRouteTests.swift` verifies CRUD,
  filtering, parent validation, and hierarchy rules.

See [`Expense-Subcategories.md`](Expense-Subcategories.md) for the field map,
relationship rules, and migration boundary.

Emoji Label Definitions are reusable presentation metadata in the isolated
`EmojiLabelDefinitions` registry. Existing category and subcategory identity
does not depend on emoji values, and the current real database has no emoji
columns to remove.

Emoji Label feature files are organized with the other table-backed features:

- `Sources/Models/Table/EmojiLabelDefinition.swift` maps the registry.
- `Sources/Services/EmojiLabelDefinitionService.swift` owns persistence.
- `Sources/Routes/EmojiLabelDefinitionRoutes.swift` exposes the HTTP contract.
- `Sources/Migrations/CreateEmojiLabelDefinitions.swift` supports isolated
  tests only.
- `Tests/GemsForgeAPITests/EmojiLabelDefinitionRouteTests.swift` verifies
  filtering, CRUD, uniqueness, and validation.

See [`Emoji-Labels.md`](Emoji-Labels.md) for the field map and presentation
boundary.

Project notebooks keep a project's slots and lists (tools, suggestions, audit,
inventory, refresh) as hub-owned rows that any tool can read and update in place.
Scripts and agents use named client tokens (`gfc_…`) whose scopes reach only
`/notebooks/*`; owner sessions are unchanged.

- `Sources/Models/Notebook/Notebook.swift` maps notebooks, slots and items.
- `Sources/Models/Authentication/ClientToken.swift` maps client tokens.
- `Sources/Services/NotebookService.swift` holds keys, status words and dates.
- `Sources/Services/NotebookImporter.swift` previews and applies bulk imports.
- `Sources/Services/ClientTokenService.swift` issues and checks client tokens.
- `Sources/Routes/NotebookRoutes.swift` and `ClientTokenRoutes.swift` expose the
  HTTP contract.
- `Tests/GemsForgeAPITests/NotebookRouteTests.swift` and
  `ClientTokenRouteTests.swift` verify upserts, scopes and hub isolation.

- `Tools/notebook-mcp/` is the local stdio MCP server (`gemsforge-notebooks`) that
  gives Claude Code, Codex and notebook pages in the Claude desktop app the notebook
  routes as tools, with a client token from Keychain (#660).
- `Tools/action-mcp/` is the local stdio MCP server (`gemsforge-actions`) that runs approved
  actions on the owner's Mac, such as starting this API, after a dialog on the Mac (#834). See
  [`Tools/action-mcp/README.md`](../Tools/action-mcp/README.md).
- `Tools/workspace-mcp/` is the local stdio MCP server (`gemlife`) that lets Claude and Codex
  find, read and add pages with a key that can't change or delete any (#868). It shares
  `Tools/notebook-mcp/lib/`. See [`Tools/workspace-mcp/README.md`](../Tools/workspace-mcp/README.md).

See [`Notebooks.md`](Notebooks.md) for endpoints, sign-in and the import, and
[`Tools/notebook-mcp/README.md`](../Tools/notebook-mcp/README.md) for the bridge's setup.

The Owner Dashboard routes (#797) list projects, goals and GemsForge services and save goals.
`Sources/Routes/DashboardRoutes.swift` holds the HTTP contract and `Sources/Services/DashboardService.swift`
the fields it may send. See [`Owner-Dashboard-API.md`](Owner-Dashboard-API.md).

The workspace schema (#665) adds spaces, pages, blocks, view sources and
sidebar pins, registers every data table in `Tables`, and serves them to owner
sessions and to client tokens with the `workspace:read` scope.

- `Sources/Models/Workspace/WorkspaceModels.swift` maps the workspace tables.
- `Sources/Migrations/CreateWorkspaceSchema.swift`, `AddViewRevisionTwoFields.swift`
  and `AddWorkspaceTableReferences.swift` add them without changing existing rows.
- `Sources/Services/WorkspaceTableRegistry.swift` registers tables; `SortKey.swift`
  orders blocks; `WorkspaceMoveService.swift` copies old data across.
- `Sources/Routes/WorkspaceRoutes.swift`, `PageRoutes.swift`, `BlockRoutes.swift`
  and `ViewRoutes.swift` expose the HTTP contract.
- `Sources/Migrations/AddBasicEditorBlockKinds.swift` adds the page editor's block
  kinds (#701). The editor is the shared package `@gemsforge/editor`.
- `Sources/Migrations/AddCanvasPages.swift` adds the `Canvas` layout and the `Note` and
  `Arrow` kinds (#704).
- `Sources/Migrations/AddSimpleTables.swift` adds the `SimpleTable` kind (#706).
- `Tests/GemsForgeAPITests/WorkspaceSchemaTests.swift` and
  `WorkspaceRouteTests.swift` verify the schema, the move and hub isolation.

Saved views across one or many tables (#667) answer from one engine:

- `Sources/Services/CrossTableViewFields.swift` lists the fields a table offers and
  merges them across a view's sources.
- `Sources/Services/CrossTableViewQuery.swift` builds and runs the bound query, with
  groups, dates, paging and summaries.
- `Sources/Routes/ViewRowRoutes.swift` exposes `/views/:viewID/rows`, `/summary` and
  `/tables/:tableID/fields`.
- `Tests/GemsForgeAPITests/CrossTableViewTests.swift` verifies them.

See [`Workspace.md`](Workspace.md) for tables, routes and the `workspace-move`
command, and [`View-Query-Execution.md`](View-Query-Execution.md#saved-view-rows-667)
for the rows route.

Life areas (#699) sit between Domains and records: Domain → Area → Record. Each
area belongs to one Domain, each registered table has an optional default area,
and each budget category can point to one.

- `Sources/Models/Workspace/LifeArea.swift` maps `LifeAreas`.
- `Sources/Migrations/CreateLifeAreas.swift` creates it and adds `AreaID` to
  `Tables` and `BudgetCategories`, without changing existing rows.
- `Sources/Routes/LifeAreaRoutes.swift` exposes `/life-areas` and the
  transaction area lookup; `LifeAreaResolver` works out a record's area.
- `Tests/GemsForgeAPITests/LifeAreaRouteTests.swift` verifies the database rules,
  hub isolation, archive and restore, and the category fallback.

Flexible relations (#700) link any two records without adding a column. A relation is a
`TablePropertyDefinitions` row with no source column; each link is a `RecordLinks` row.

- `Sources/Models/Workspace/FlexibleRelation.swift` and `RecordLinkModels.swift` map them,
  and `Sources/Migrations/CreateRecordLinks.swift` adds them.
- `Sources/Services/RecordLinkService.swift` owns the rules and reads both sides.
- `Sources/Services/RecordLinkTriggers.swift` keeps a delete trigger on each hub-owned table,
  because record IDs can't be foreign keys here (see
  [`Database-Relationship-Integrity.md`](Database-Relationship-Integrity.md)).
- `Sources/Routes/RelationRoutes.swift` exposes `/relations`.
- `Tests/GemsForgeAPITests/RelationRouteTests.swift` verifies both sides, Trash, deletes by
  any path, hub isolation and table drops.

The Databases map (#673) reads the hub's tables, fields and links in one answer and adds
fields to tables the owner created. It stores nothing of its own.

- `Sources/Services/SchemaMapService.swift` builds `GET /schema-map` (see
  [`Workspace.md`](Workspace.md#schema-map-673)).
- `Sources/Services/UserTableFieldService.swift` previews and adds a field (see
  [`Live-Schema-Management.md`](Live-Schema-Management.md)).
- `Tests/GemsForgeAPITests/SchemaMapTests.swift` verifies link kinds, hub isolation, backups
  and that a failed change leaves no column behind.

Property types (#564) are stored once per hub, table and column in
`TableColumnDefinitions`, with the display name, icon, number format and date
format. Every view reads them; a column without a definition still falls back to
inference in the Console. Renaming changes only the display name.

- `Sources/Services/ColumnTypeInference.swift` works out a column's type from its
  name and storage, and says which types a storage can hold.
- `Sources/Services/TableColumnDefinitionBackfillService.swift` fills in missing
  definitions; `Sources/Migrations/AddPropertyTypesToColumnDefinitions.swift` runs
  it for every table.
- `Sources/Services/PropertyDefinitionLinks.swift` keeps relation and lookup rows
  in step with `TablePropertyDefinitions`, which still decides how they resolve.
- `Console/packages/engine/src/features/workspace/propertyDefinitions.ts` applies a definition to
  a property. `property-type-inference.json` beside it holds the cases that the
  Swift and Console tests both check.

FileMetadata is the local-file bridge for future image, document, and other
asset workflows. It stores portable file descriptions in SQLite rather than
large binary file contents. The current feature deliberately stops at metadata:
the upload workflow that writes files to disk will be designed separately.

FileMetadata feature files are organized with the other table-backed features:

- `Sources/Models/Table/FileMetadata.swift` maps the metadata table.
- `Sources/Services/FileMetadataService.swift` owns metadata persistence only.
- `Sources/Routes/FileMetadataRoutes.swift` exposes metadata CRUD and safety
  validation.
- `Sources/Migrations/CreateFileMetadata.swift` supports isolated tests only.
- `Sources/Models/Table/FileSource.swift`, `Services/FileSourceService.swift`,
  `Services/MacFileLocator.swift`, `Routes/FileSourceRoutes.swift` and
  `Migrations/CreateFileSources.swift` record where a file's original lives and check it (#708).
- `Sources/Models/Workspace/Place.swift`, `Services/PlaceService.swift`,
  `Services/InventoryLocationService.swift`, `Services/FilePlaceService.swift`,
  `Routes/PlaceRoutes.swift` and `Migrations/CreatePlaces.swift` hold places, what is in them and
  where a file's paper original is kept (#709). See [`Places.md`](Places.md).
- `BudgetTargets`: a budget category's kind and monthly amount (#846). See [`Budget.md`](Budget.md).
- `FinancialAccounts` and `AccountBalances`: where money is kept or owed, and each balance with its date (#859). See [`Financial-Accounts.md`](Financial-Accounts.md).
- `BankImports` and `BankImportEntries`: each bank file brought into an account, and each of its lines with the transaction it became or matched (#850). See [`Bank-Imports.md`](Bank-Imports.md).
- `BankLinks`, `BankLinkAccounts` and `BankLines`: each bank login linked through Plaid, its accounts, and what the bank listed (#851). `BankUpdateSchedule` updates them daily; their keys are in the macOS Keychain. See [`Linked-Banks.md`](Linked-Banks.md).
- `ChatConversations` and `ChatMessages`: chats with Claude, and what each answer looked at (#862) or changed (#864). See [`Chat.md`](Chat.md).
- `Tests/GemsForgeAPITests/FileMetadataRouteTests.swift` verifies the route
  contract and path/ownership validation.

See [`File-Metadata.md`](File-Metadata.md) for the field map, endpoint
contract, and file-operation boundary.

Service Accounts map the existing `Services` table under the clearer API
concept used for recurring services and obligations. They are distinct from
individual expense transactions. The API preserves the table's historical
name and existing identifiers while exposing `/service-accounts` routes.

The Service Account migration is test-only; the production API does not create
or alter the real `Services` table at startup. See
[`Service-Accounts.md`](Service-Accounts.md) for the field map and relationship
boundary.

Service logos are FileMetadata attachments referenced directly by
`Services.LogoFileMetadataID`. A data migration copies existing associations
from the legacy `ServiceLogoAssets` catalog. The legacy table remains available
to the migration/bootstrap path; see
[`Service-Logos.md`](Service-Logos.md) for its retirement boundary.

Gem Hues are Foundation reference data rather than a domain child. Their table
and image model, service, and routes live alongside the other table-backed
features. Education, Employment, and Addresses are classified as Life-area
data, but their existing tables do not contain a `DomainID`; the API preserves
that schema instead of inventing a relationship. Address references are
expanded into response DTOs when they resolve.

### Schema rules from the schema review (#676)

- **Hub ownership:** every user table has a `HubID`. `AddHubOwnershipToReferenceTables`
  adds it to Affiliations, DigitalEcosystem, Domains and Merchants (a table the database
  doesn't have is skipped). Existing rows stay unowned until the operator runs the
  hub-ownership preview and assign routes (`/operator/hub-ownership/preview`, then
  `/operator/hub-ownership/assign`). `/domains` and `/merchants` read and write only the
  signed-in hub's rows; another hub gets `404`.
- **Stored images:** Gem Hue images and service logos are files referenced through
  `FileMetadata`. `MakeLegacyImageBlobsOptional` makes the old `GemHueImages.Image` and
  `ServiceLogoAssets.Logo` columns optional, and the models no longer map them. The operator
  retires them with `GET /file-metadata/legacy-images/preview` and
  `POST /file-metadata/legacy-images/retire`: every file is checked against the stored bytes
  and its `FileMetadata` checksum, and the database is backed up before the columns go.
- **Timestamps:** new tables use `CreatedAt` and `UpdatedAt`, Fluent `.datetime` columns
  set by `@Timestamp`. Older tables keep `DateCreated` and `DateUpdated` text columns, read
  with the `.legacyCompatible` format; they are mapped to `createdAt` and `updatedAt` in the
  API and not renamed in place. A rebuilt older table keeps its own columns.
- **Masking:** `Services.AccountNumber` is shown as `••••` plus its last four characters in
  `/service-accounts` responses and in the record views. Only
  `GET /service-accounts/:id?reveal=accountNumber` returns it in full. A masked value sent
  back in a write keeps the stored number (`SensitiveFieldMask`).

## Testing boundary

Route tests create an application configured with an in-memory SQLite database,
run the migrations, and exercise the HTTP endpoints. This keeps tests isolated
from the local development database while still verifying the full route →
service → model → database path.

The test target is explicitly limited to `Tests/GemsForgeAPITests` in
`Package.swift`. This prevents application files from being accidentally
included in the test target.
