# Workspace schema (#665)

**What it is:** the workspace schema (revision 2) gives Gem Life spaces, pages, blocks and views on top of the existing tables. Every row belongs to one hub; another hub's rows answer 404.

## Tables

| Table | Holds |
|---|---|
| `Spaces` | Sidebar groups: name, icon, hue token, parent space, optional `DomainID`, sort order. |
| `Tables` | One row per data table: physical name, title, icon, space, default life area (`AreaID`), `IsBuiltIn`. |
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
| `/tables` | List (`?spaceID`), read, rename, re-icon, move to a space, set its life area (`areaID`). |
| `/pages` | List (by space, parent, record), CRUD with `If-Match`, `/:id/backlinks`, `PUT /:id/share`. |
| `/pages/:pageID/blocks`, `/blocks/:blockID` | Block CRUD with `If-Match` and `afterID`/`beforeID` placement. |
| `/views` | Views by ID: create, read, save, delete, `PUT /:id/default`, `GET`/`PUT /:id/sources`. |
| `/sidebar-pins` | List, pin, `PUT /order`, unpin. |

**Client tokens:** the `workspace:read` scope allows `GET` on these routes only, for read-only apps such as the avatar app.

**Sharing:** `PUT /pages/:id/share` with `Link` returns a `gfs_` token once and stores only its SHA-256. The public read route waits for hosting (#581).

## Life areas (#699)

**What it is:** a life area is one part of the owner's life inside a Domain. The order is **Domain → Area → Record**: each area belongs to exactly one Domain, a table's records belong to the table's area, and a transaction belongs to its budget category's area.

**Spaces and areas:** `Spaces` stay navigation (pages and favourites); `LifeAreas` hold meaning and group the tables in the sidebar (owner decision, 20 Dec 2026, chat, recorded in #699).

| Table or column | Holds |
|---|---|
| `LifeAreas` | `AreaID`, `HubID`, `DomainID` (required), `Name`, `Icon`, `HueToken`, `SortOrder`, `ArchivedAt`, timestamps. |
| `Tables.AreaID` | The table's default area, so its records belong to it without setting it row by row. Optional. |
| `BudgetCategories.AreaID` | The area a category's spending counts toward. Optional. |

**Database rules:**
- **Domain:** `DomainID` is required and references `Domains`; a Domain that has areas can't be deleted.
- **Names:** an active area's name is unique in its hub, ignoring case. An archived area frees its name.
- **Links:** both `AreaID` columns become empty if an area row is ever deleted. The app only archives.

**Routes:**

| Route | Does |
|---|---|
| `GET /life-areas` | Active areas in order; `?includeArchived=true` adds archived ones. |
| `GET`, `PATCH /life-areas/:areaID` | Read, rename, move to another Domain, change icon, hue or order. |
| `POST /life-areas` | Create; `domainID` and `name` are required. |
| `PUT /life-areas/order` | `{"areaIDs": [...]}` naming every active area once. |
| `POST /life-areas/:areaID/archive`, `/restore` | Archive keeps every link; restore puts the area last. There is no delete route. |
| `PATCH /tables/:tableID`, `PUT /expense-categories/:id` | `areaID`: leave it out to keep, `""` to clear, or an active area's ID. |
| `GET /transactions/:id/area` | `{"areaID", "source"}`: the category's area, else the Transactions table's, else none. |

**Rules:** every route is scoped to the signed-in hub; another hub's area answers 404, and an area can't use another hub's Domain. Client tokens can't reach `/life-areas`. `HueToken` is a lowercase name such as `garnet`; the Console maps it to a `--gem-area-*` colour.

**Example:** create "Career" in a Domain, then `PATCH /tables/<Employment's TableID>` with `{"areaID": "<Career's AreaID>"}`. Employment moves under Career in the sidebar; archiving Career moves it to "No area yet" and keeps its link.

**Migration:** `CreateLifeAreas` runs after `RegisterBuiltInWorkspaceTables`. It is additive and safe to run twice. No area is seeded; the owner adds areas in the app.

## Moving existing data

**Command:** `GemsForgeAPI workspace-move` copies `Domains` into `Spaces`, `ForgeKeeper` rows into `Pages` (description as a Text block), and gives each view a `ViewSource`. It never changes the old tables and is safe to run twice.

**Titles and icons:** a registered table that still has its default title and no icon takes the title and icon saved on its views, including views saved under its Console alias (#697). The dry run lists these tables; a table you renamed or gave an icon is never touched.

**Example:** DEV's `Transactions` table, registered as "Transactions" before #695, takes the title and icon saved on its `ExpenseTransaction` views.

**Gates:** it is a dry run by default. `--apply` needs `--confirm-database-filename <name>` and `--owner-approved <env>`; PROD also needs `GEMLIFE_PROD_MIGRATION_ENABLED=true`. It backs up first, prints the backup's SHA-256 and records the run in the migration audit.

**Example:**

```bash
GEMLIFE_ENVIRONMENT=dev GemsForgeAPI workspace-move
```
