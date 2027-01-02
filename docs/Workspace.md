# Workspace schema (#665)

**What it is:** the workspace schema (revision 2) gives Gem Life spaces, pages, blocks and views on top of the existing tables. Every row belongs to one hub; another hub's rows answer 404.

## Tables

| Table | Holds |
|---|---|
| `Spaces` | Sidebar groups: name, icon, hue token, parent space, optional `DomainID`, sort order. |
| `Tables` | One row per data table: physical name, title, icon, space, default life area (`AreaID`), `IsBuiltIn`. |
| `Pages` | `Document`, `Dashboard` or `Canvas` pages; a record page sets `RecordTableID` + `RecordID`; `ShareMode` is `Private` or `Link` with a hashed share token. |
| `Blocks` | 19 block kinds, `Content` and `Props` JSON, fractional `SortKey`, `Version`, optional `ViewID` or `NotebookID`. |
| `BlockLinks` | Page mentions and page links, rebuilt on each block write; they answer backlinks. |
| `ViewSources` | A view's tables, each with an alias and a `FieldMap` JSON. |
| `SidebarPins` | Favourites: a space, page or view, in order. |

**Changed tables:** `TableViews` allows `Board`, `Calendar` and `Timeline` and gains `GroupByField` and `DateField`. `ViewQueryConfigurations` gains `FieldKey` and `SourceID`; `ViewColumnConfigurations` gains `FieldKey`. `TableColumnDefinitions` gains `TableID`, `DisplayFormat` (`Currency`, `Percent`, `URL`, `Email`, `Phone`) and the `Plain` property type. `TablePropertyDefinitions` and `RecordBodies` gain `TableID`.

**Property types (#564):** `Plain` is replaced by the full type list in [Multi-Select properties](Multi-Select-Properties.md#property-types). `DisplayFormat` is now only `Currency` or `Percent`; URL, Email and Phone are types of their own.

**Example:** a currency field on `Transactions.Total` is a `TableColumnDefinitions` row with `PropertyType = 'Number'` and `DisplayFormat = 'Currency'`; the stored number is unchanged.

## Writing on a page (#701)

**What it is:** `/p/:pageId` in the Console edits the page's blocks with `@gemsforge/editor`, a package with no Gem Life code in it. How it works, its shortcuts and its adapter: [the package README](https://github.com/GemsForge/ui/blob/master/packages/editor/README.md).

**New kinds:** `Quote`, `BulletedList`, `NumberedList` and `Code`. The editor writes all four (`Code` since #705).

| Kind | `Content` | `Props` |
|---|---|---|
| Text, Quote, NumberedList | `text`, and `rich` when formatted | none |
| Heading | same | `level`: 1, 2 or 3 |
| BulletedList | same | `marker`: `bullet` or `dash` |
| Todo | same | `checked` |
| Toggle | same | `open` |
| Callout | same | `icon` |
| Image | the caption, as above | `fileId`, `name` |
| File | `text`: the file's name | `fileId`, `name`, `size` |
| Divider | empty | none |
| Columns (#703) | empty | on a row: none; on a column inside it: `width`, of 12 |
| Note (#704) | `text`, and `rich` when formatted | `color`: `mint`, `gold`, `blue`, `green`, `purple`, `orange`, `red` or `gray` |
| Arrow (#704) | `text`: its label | `from`, `to`: the IDs of the two blocks it joins |

- **Words:** `text` always holds the plain words, with a line break as `\n`. `rich` is the same words with their formatting. If something else changes only `text`, the editor uses `text`.
- **Columns:** a row is a `Columns` block whose children are its columns, also `Columns` blocks. Each column's children are what is in it.
- **Size on a dashboard:** any block at the top level of the page may hold `grid` in `Props`: `width` (3 to 12 columns) and `height` (at least 1 to 20 rows). No migration was needed.
- **Place on a canvas (#704):** any block at the top level of the page may hold `canvas` in `Props`: `x`, `y`, `width` and, when it was set, `height`, in pixels at 100%. A block without it is shown under the one before it, so opening a page as a canvas saves nothing.
- **Arrows:** they come last on the page. The editor deletes an arrow with the block it joins; the API doesn't check `from` and `to`, and an arrow to a missing block isn't drawn.
- **Lists:** each item is one block; a nested item's parent is the item above it.
- **Kinds the editor can't write yet** (`View`, `Metric`, `Notebook`, `PageLink`): shown as a labelled box. Saving never changes them.

**Example:** `{"kind": "BulletedList", "content": {"text": "Sow beans"}, "props": {"marker": "dash"}}`

**Colours (#705):** words save a `textColor` or `highlight` mark in `content.rich`, and a whole block saves `props.textColor` and `props.highlight`. Each is one of eight names, never a colour value.

**Code (#705):** a `Code` block saves its code in `content.text`, and `props.language` and `props.lineNumbers`. The colours of the code are never saved.

**Example:** `{"kind": "Code", "content": {"text": "let beds = 4"}, "props": {"language": "swift", "lineNumbers": true}}`

**Simple tables (#706):** a `SimpleTable` block holds a small table inside the page. It isn't one of the workspace's `Tables`. `content.rows` is a list of rows, each a list of cells with `text` and, when formatted, `rich`; `content.text` is the same words with a tab between cells. `props.headerRow` and `props.headerColumn` say which cells are headers. A page mentioned in a cell counts as a link, as in any block.

**Example:** `{"kind": "SimpleTable", "content": {"text": "Seed\tDays", "rows": [[{"text": "Seed"}, {"text": "Days"}]]}, "props": {"headerRow": true, "headerColumn": false}}`

**Example:** `{"kind": "Note", "content": {"text": "Lay the base"}, "props": {"color": "gold", "canvas": {"x": 460, "y": 170, "width": 220}}}`

**Before the migration:** saving a `Canvas` layout, a `Note`, an `Arrow` or a `SimpleTable` answers 503 and names the **Repository migrations** step. Everything else works as before. See Database promotion for [canvas pages](Database-Promotion-Workflow.md#canvas-pages-704) and [simple tables](Database-Promotion-Workflow.md#simple-tables-706).

**Saving:** changes save about a second after typing stops, one block at a time, each with the block's version. If a block changed somewhere else, saving stops and the page asks: **Use saved** or **Keep mine**.

## Migrations

**Order:** `CreateWorkspaceSchema`, `AddViewRevisionTwoFields`, `AddWorkspaceTableReferences`, `RegisterBuiltInWorkspaceTables`, after `CreateNotebooks`. All are additive: new tables, new nullable columns, and two CHECK constraints widened by a table rebuild that keeps rows, indexes and foreign keys.

**Block kinds (#701):** `AddBasicEditorBlockKinds` widens the `Blocks.Kind` check the same way. See [Database promotion](Database-Promotion-Workflow.md#block-kinds-701).

**Table registry:** `RegisterBuiltInWorkspaceTables` and `GET /tables` (owner sessions) run `WorkspaceTableRegistry.sync`, which registers built-in and builder-created tables and backfills `TableID`. Titles and icons come from the newest saved view's `WorkspaceState`.

## Routes

| Route | Does |
|---|---|
| `/spaces` | List, read, create, update (no parent loops), delete. |
| `/tables` | List (`?spaceID`), read, rename, re-icon, move to a space, set its life area (`areaID`). |
| `/pages` | List (by space, parent, record), CRUD with `If-Match`; `POST` may send the page's first `blocks`, saved with it or not at all (#868), `/:id/backlinks`, `PUT /:id/share`. |
| `/pages/:pageID/blocks`, `/blocks/:blockID` | Block CRUD with `If-Match` and `afterID`/`beforeID` placement. |
| `POST /pages/:pageID/blocks/append` | Adds `{blocks: [{id, parentID?, kind, content?, props?}]}` after what is on the page, all or nothing, at most 5,000 (#868). `id` only names a block inside the request. |
| `/tables/:tableID/fields` | The fields a table offers to views (#667). |
| `/views` | Views by ID: create, read, save, delete, `PUT /:id/default`, `GET`/`PUT /:id/sources`. |
| `/views/:viewID/rows`, `/views/:viewID/summary` | A view's records from every table it reads, and one number for a widget. See [Saved view rows](View-Query-Execution.md#saved-view-rows-667). |
| `/sidebar-pins` | List, pin, `PUT /order`, unpin. |

**Connected pages (#702):** four block kinds point outside their page, and a page's text can mention other pages.

| Block | Points at | Stored in |
|---|---|---|
| `View` | A saved table, board or any other view, shown with its records | `viewID` |
| `Metric` | A dashboard card's view (#674) | `viewID` |
| `PageLink` | Another page | `props.pageId` |
| `Notebook` | A [project notebook](Notebooks.md), shown with its decision counts | `notebookID` |

- **Mentions:** typing `@` in a page's text stores `{"type": "mention", "pageId", "label"}` in the block's `content.rich`. The Console shows the page's current name; `label` is only used when the page is gone.
- **Backlinks:** `GET /pages/:id/backlinks` lists every page that mentions the page or links to it. A page whose record is in Trash is left out.
- **Record pages:** see [A record's own page](Record-Bodies.md#a-records-own-page-702).
- **Migration:** none. The first workspace schema already allowed all four kinds.

**Example:** "Moving plan" mentions "Packing list" in a sentence and shows the board "Trips by status". Packing list then shows "Linked from: Moving plan".

**Client tokens:** the `workspace:read` scope allows `GET` on these routes only, for read-only apps such as the avatar app. Since #667 that includes record values, through `/views/:viewID/rows`, `/summary` and `/tables/:tableID/fields`: one engine answers the Console and other apps (owner decision, 18 Dec 2026, recorded in #667).

**Keys for AI tools (#868):** `pages:read` opens only spaces, pages and blocks, without records, views or the pages that belong to records. `pages:add` may make a page or add blocks at the end of one, and nothing else. The [`gemlife` server](../Tools/workspace-mcp/README.md) uses both.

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

## Flexible relations (#700)

**What it is:** a relation the owner adds between any two tables in the app, with **+ Relation**. It adds no column to either table; each link is a row. It is separate from the older relations that read a foreign key column.

| Table or column | Holds |
|---|---|
| `TablePropertyDefinitions` | One `Relation` row with no source column: name, both tables, order. |
| `ShowsOnTarget`, `TargetSideName` | Whether the other table shows it too, and under which name. An empty name means the source table's title. |
| `RecordLinks` | One row per linked pair: relation, source and target table and record, order. |

**Routes** (owner sessions only; another hub's relation answers 404):

| Route | Does |
|---|---|
| `GET /relations?tableID=` | The relations a table shows, from both sides. |
| `POST /relations/preview`, `POST /relations` | Check without saving, then create. |
| `PATCH /relations/:id` | Rename, or change how the other table shows it. |
| `GET /relations/:id/removal`, `DELETE /relations/:id?expectedLinkCount=` | Count the links, then remove the relation and its links. A changed count answers 409. |
| `GET /relations/records?tableID=&recordID=` | One record's relations and linked records. |
| `GET /relations/:id/options` | Records that can be linked, with search. |
| `POST /relations/:id/links`, `DELETE /relations/:id/links/:linkID` | Link and unlink. |
| `PUT /relations/:id/links/order` | Reorder a source record's links. The Console has no control for this yet. |

**Rules:**
- **Names:** a relation's name can't match a column or another relation on the table that shows it.
- **Order:** the source side keeps its own order; the other side sorts by title.
- **Trash:** a record in Trash hides its links and restoring brings them back. Deleting it for good removes them.
- **Before the migration:** lists are empty and changes answer 503.

**Example:** on Courses, add "Led to" pointing at Jobs, shown there as "Learned from". Link the course "Northview School" to the job "Fern & Co". Opening Fern & Co shows Northview School under "Learned from".

**Why no foreign key on record IDs:** see [Database relationship integrity](Database-Relationship-Integrity.md#flexible-record-links-700). **Running the migration:** see [Database promotion](Database-Promotion-Workflow.md#flexible-record-links-700).

## Schema map (#673)

**What it is:** `GET /schema-map` returns the signed-in hub's tables, their fields and their links in one answer. The Console's Databases map draws it. It only reads, and it needs no migration.

| Link kind | Means |
|---|---|
| `Relation` | A Relation property, whether it reads a column or keeps its links in rows (#700). |
| `Database` | A column holding another table's record IDs, with no Relation property on it. |
| `File` | A column holding a file's ID. It has no target table. |

**Rules:**
- **Tables:** only tables in the hub's registry that still exist. System tables, and links to them, are left out, except those with `managedBy`.
- **Tables with `managedBy`:** `BudgetTargets` (#853) is shown beside `BudgetCategories`, view only, because only the Budget page changes it. It isn't registered, so the sidebar, record pages, CSV import and Trash never see it.
- **One line per column:** a column with a Relation property is listed as that relation only.
- **Known links without a foreign key:** a transaction's category and subcategory count as `Database` links, as they do in views across tables (#667).
- **Fields:** every column except `HubID`, plus flexible relations and lookups, which have no column.
- **Access:** client tokens can't read it.

**Example:** `Quotes.ContractorID` references `Contractors`, so it is a `Database` link. Once it gets a Relation property named *Contractor*, the same column is listed once, as a `Relation`.

## Moving existing data

**Command:** `GemsForgeAPI workspace-move` copies `Domains` into `Spaces`, `ForgeKeeper` rows into `Pages` (description as a Text block), and gives each view a `ViewSource`. It never changes the old tables and is safe to run twice.

**One home for titles and icons (#710):** the `Tables` registry is the only home of a table's title and icon. The Console reads them from `GET /tables` and saves them with `PATCH /tables/:id`; it no longer reads or changes `title` or `tableIcon` in a view's `WorkspaceState`. A view saved before #710 keeps those keys: the Console carries them forward unchanged, with when they were saved (`titleSavedAt`, `tableIconSavedAt`), so the move below and a rollback still have them. New rows start with the Console's name for built-in tables ("Expense Tracker" for `Transactions`, "Service Catalog" for `Services`).

**Titles and icons in the move:** for each registered table, the move copies the title and icon saved on its views, including views saved under its Console alias, when they were saved (the carried `titleSavedAt`/`tableIconSavedAt`, else the view's save time) after the registry row last changed, or when the row still has its default title and no icon (#697, #710). A title or icon set in the registry later is never replaced by an older view, so it is safe to run twice. The dry run lists each change with the old and new title and icon.

**Built-in names in the move (#720):** `Transactions` and `Services` rows registered before #710 still have their generated titles. When such a row was never edited and none of its views saved a title, the move gives it the Console's name. A row you renamed or gave an icon is left alone, even when the name you chose is "Transactions" or "Services" (#738). The registry doesn't record which field changed, so a row whose Space or area you changed also keeps its title; rename it yourself if you want the Console's name. A title saved on a view wins over the built-in name. Any other table with no saved title keeps its registry title.

**Example:** on a hub registered before #710 with no saved titles, the dry run prints `Transactions: title "Transactions" → "Expense Tracker"` and `Services: title "Services" → "Service Catalog"`. After `--apply`, a second run lists neither.

**Server saves keep old save times (#716):** before any server save of a view moves its `UpdatedAt` (`PUT /views/:id`, `PUT /views/:id/default`, `PUT /table-views/:table/:type` and its `workspace-state` route, and `TableViewService`), the server records when an old `title` or `tableIcon` was saved (`titleSavedAt`/`tableIconSavedAt`, from the view's last save time). A new `workspaceState` that leaves those keys out keeps them; one that sends a different title or icon is a new save, stored as sent.

**Example:** a view of `Addresses` saved "Homes" on 1 Dec, the table was renamed "Where I live" with `PATCH /tables/:id` on 20 Dec, and the view was made the default on 21 Dec. The view now holds `titleSavedAt` of 1 Dec, so the dry run lists no change for `Addresses`.

**Example:** `Addresses` registered as "Places", then renamed to "Homes" in the Console before #710: the dry run prints `Addresses: title "Places" → "Homes", icon none → House`, and `--apply` copies it.

**Gates:** it is a dry run by default. `--apply` needs `--confirm-database-filename <name>` and `--owner-approved <env>`; PROD also needs `GEMLIFE_PROD_MIGRATION_ENABLED=true`. It backs up first, prints the backup's SHA-256 and records the run in the migration audit.

**Example:**

```bash
GEMLIFE_ENVIRONMENT=dev GemsForgeAPI workspace-move
```
