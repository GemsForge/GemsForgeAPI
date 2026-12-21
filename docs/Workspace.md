# Workspace schema (#665)

**What it is:** the workspace schema (revision 2) gives Gem Life spaces, pages, blocks and views on top of the existing tables. Every row belongs to one hub; another hub's rows answer 404.

## Tables

| Table | Holds |
|---|---|
| `Spaces` | Sidebar groups: name, icon, hue token, parent space, optional `DomainID`, sort order. |
| `Tables` | One row per data table: physical name, title, icon, space, `IsBuiltIn`. |
| `Pages` | `Document` or `Dashboard` pages; a record page sets `RecordTableID` + `RecordID`; `ShareMode` is `Private` or `Link` with a hashed share token. |
| `Blocks` | 13 block kinds, `Content` and `Props` JSON, fractional `SortKey`, `Version`, optional `ViewID` or `NotebookID`. |
| `BlockLinks` | Page mentions and page links, rebuilt on each block write; they answer backlinks. |
| `ViewSources` | A view's tables, each with an alias and a `FieldMap` JSON. |
| `SidebarPins` | Favourites: a space, page or view, in order. |

**Changed tables:** `TableViews` allows `Board`, `Calendar` and `Timeline` and gains `GroupByField` and `DateField`. `ViewQueryConfigurations` gains `FieldKey` and `SourceID`; `ViewColumnConfigurations` gains `FieldKey`. `TableColumnDefinitions` gains `TableID`, `DisplayFormat` (`Currency`, `Percent`, `URL`, `Email`, `Phone`) and the `Plain` property type. `TablePropertyDefinitions` and `RecordBodies` gain `TableID`.

**Example:** a `Currency` field on `ExpenseTransaction.Amount` is a `TableColumnDefinitions` row with `PropertyType = 'Plain'` and `DisplayFormat = 'Currency'`; the stored number is unchanged.

## Migrations

**Order:** `CreateWorkspaceSchema`, `AddViewRevisionTwoFields`, `AddWorkspaceTableReferences`, `RegisterBuiltInWorkspaceTables`, after `CreateNotebooks`. All are additive: new tables, new nullable columns, and two CHECK constraints widened by a table rebuild that keeps rows, indexes and foreign keys.

**Table registry:** `RegisterBuiltInWorkspaceTables` and `GET /tables` (owner sessions) run `WorkspaceTableRegistry.sync`, which registers built-in and builder-created tables and backfills `TableID`. Titles and icons come from the newest saved view's `WorkspaceState`.

## Routes

| Route | Does |
|---|---|
| `/spaces` | List, read, create, update (no parent loops), delete. |
| `/tables` | List (`?spaceID`), read, rename, re-icon, move to a space. |
| `/pages` | List (by space, parent, record), CRUD with `If-Match`, `/:id/backlinks`, `PUT /:id/share`. |
| `/pages/:pageID/blocks`, `/blocks/:blockID` | Block CRUD with `If-Match` and `afterID`/`beforeID` placement. |
| `/views` | Views by ID: create, read, save, delete, `PUT /:id/default`, `GET`/`PUT /:id/sources`. |
| `/sidebar-pins` | List, pin, `PUT /order`, unpin. |

**Client tokens:** the `workspace:read` scope allows `GET` on these routes only, for read-only apps such as the avatar app.

**Sharing:** `PUT /pages/:id/share` with `Link` returns a `gfs_` token once and stores only its SHA-256. The public read route waits for hosting (#581).

## Moving existing data

**Command:** `GemsForgeAPI workspace-move` copies `Domains` into `Spaces`, `ForgeKeeper` rows into `Pages` (description as a Text block), and gives each view a `ViewSource`. It never changes the old tables and is safe to run twice.

**One home for titles and icons (#710):** the `Tables` registry is the only home of a table's title and icon. The Console reads them from `GET /tables` and saves them with `PATCH /tables/:id`; it no longer reads or changes `title` or `tableIcon` in a view's `WorkspaceState`. A view saved before #710 keeps those keys: the Console carries them forward unchanged, with when they were saved (`titleSavedAt`, `tableIconSavedAt`), so the move below and a rollback still have them. New rows start with the Console's name for built-in tables ("Expense Tracker" for `Transactions`, "Service Catalog" for `Services`).

**Titles and icons in the move:** for each registered table, the move copies the title and icon saved on its views, including views saved under its Console alias, when they were saved (the carried `titleSavedAt`/`tableIconSavedAt`, else the view's save time) after the registry row last changed, or when the row still has its default title and no icon (#697, #710). A title or icon set in the registry later is never replaced by an older view, so it is safe to run twice. A table with no saved title keeps its registry title. The dry run lists each change with the old and new title and icon.

**Server saves keep old save times (#716):** before any server save of a view moves its `UpdatedAt` (`PUT /views/:id`, `PUT /views/:id/default`, `PUT /table-views/:table/:type` and its `workspace-state` route, and `TableViewService`), the server records when an old `title` or `tableIcon` was saved (`titleSavedAt`/`tableIconSavedAt`, from the view's last save time). A new `workspaceState` that leaves those keys out keeps them; one that sends a different title or icon is a new save, stored as sent.

**Example:** a view of `Addresses` saved "Homes" on 1 Dec, the table was renamed "Where I live" with `PATCH /tables/:id` on 20 Dec, and the view was made the default on 21 Dec. The view now holds `titleSavedAt` of 1 Dec, so the dry run lists no change for `Addresses`.

**Example:** `Addresses` registered as "Places", then renamed to "Homes" in the Console before #710: the dry run prints `Addresses: title "Places" → "Homes", icon none → House`, and `--apply` copies it.

**Gates:** it is a dry run by default. `--apply` needs `--confirm-database-filename <name>` and `--owner-approved <env>`; PROD also needs `GEMLIFE_PROD_MIGRATION_ENABLED=true`. It backs up first, prints the backup's SHA-256 and records the run in the migration audit.

**Example:**

```bash
GEMLIFE_ENVIRONMENT=dev GemsForgeAPI workspace-move
```
