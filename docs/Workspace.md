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

**Titles and icons:** a registered table that still has its default title and no icon takes the title and icon saved on its views, including views saved under its Console alias (#697). The dry run lists these tables; a table you renamed or gave an icon is never touched.

**Example:** DEV's `Transactions` table, registered as "Transactions" before #695, takes the title and icon saved on its `ExpenseTransaction` views.

**Gates:** it is a dry run by default. `--apply` needs `--confirm-database-filename <name>` and `--owner-approved <env>`; PROD also needs `GEMLIFE_PROD_MIGRATION_ENABLED=true`. It backs up first, prints the backup's SHA-256 and records the run in the migration audit.

**Example:**

```bash
GEMLIFE_ENVIRONMENT=dev GemsForgeAPI workspace-move
```
