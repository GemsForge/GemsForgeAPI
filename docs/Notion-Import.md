# Notion import foundation

Issue #545 tracks a one-time, one-way move from Notion into GemLife. The import
API is server-side and operator-only because its preview can expose private
workspace metadata.

## Read-only preview

Set `NOTION_API_KEY` in the API process environment. Do not put the token in the
repository, a shared Xcode scheme, request payloads, or logs. The integration
must have access to the pages and data sources being reviewed. The preview is
available at:

```text
GET /notion-import/preview
```

In the Console, open **Home → Import data** and select **Load Notion preview**.
The page displays database and page names, proposed GemLife targets, row counts,
property mappings, and items requiring review. Opening the page does not start
an import. The API token remains in the server environment.
Use **Download review report (CSV)** to inspect every flagged database target
and property without scrolling through the preview. The report contains resource
names, IDs, row counts, proposed targets, and property mappings, but no row
values. It is created in the browser from the current preview and is not
uploaded elsewhere.

The route uses the authenticated session and requires the configured operator
account. It searches both pages and data sources, follows Notion pagination,
queries data-source rows, and returns each visible resource, its proposed
GemLife target, property storage types, row count, and properties that need
review. Pages whose parent is a Notion data source are counted in that data
source's rows, not again as standalone pages. When search returns such a row but
not its parent data source (for example, the source is not shared with the
integration), the preview lists an `Unavailable data source (<id>)` entry with
the affected row count and flags it for review; those rows are not imported and
are excluded from the total row count. This is read-only: it does not
write to Notion or GemLife.

The preview marks unknown page targets and unsupported property types for review.
Every unmapped Notion data source is allocated a new GemLife table and displayed
as `New table: <TableName>`; this is the default destination, not a review flag
by itself. Names avoid tables already present in the live schema and other names
allocated in the same import by adding numeric suffixes (`Domains2`, `Domains3`,
and so on). Generated table names fold diacritics, keep ASCII letters and digits,
prefix a leading digit with `Table` (for example, `2026` becomes `Table2026`),
and use `Untitled` when no usable characters remain. Imported property names use
the same ASCII cleanup, prefix a leading digit with `Field` (for example,
`10. What helps...` becomes `Field10WhatHelps`), use `Field` for empty names,
and receive numeric suffixes for case-insensitive collisions. The Hub-scoped
`NotionImportReferences` mapping stores the chosen table name against the
data-source ID with record ID `__table__`, so repeat imports reuse that name.
IDs in `excludedNotionIDs` are omitted from allocation,
table creation, and row import. Formula values are represented as plain text and flagged. Page contents are read in the
preview too, and anything without a place in Gem Life is listed there; see
[Pages and blocks](#pages-and-blocks-707).

## Reviewed import

The preview returns a short-lived, single-use confirmation token bound to the
authenticated Hub and a fingerprint of the captured Notion workspace. Review
every target and unmapped property before submitting:

```text
POST /notion-import/commit
```

The JSON body must contain the `confirmationToken` from the preview,
`confirmImport: true`, and may contain `excludedNotionIDs` for resources that
should be skipped. The server refreshes the snapshot and rejects the request if
the workspace changed or the token expired. Before writing, it validates all
new table names and columns, then creates and verifies one SQLite backup for the
import. New tables use the validated table-builder schema contract and DDL path
under that backup; no additional full database backup is made per table. The
idempotency map is Hub-scoped and uses each
Notion page ID to update the same GemLife record on a repeat run.

**Property types (#564):** each imported column gets a stored type that matches its
Notion property. New tables have `Title`, `CreatedAt` and `UpdatedAt`, and each Notion
date becomes two columns that hold its range, for example `TripStart` and `TripEnd`. A table
imported before #564 keeps its single date column on a repeat run.


`NotionImportReferences` is available through the reviewed live-migration flow
as `notion-import-references`. Apply it with the live database migration
preview/execute routes before importing. File copying requires
`ASSET_DIRECTORY`; files hosted by Notion are copied into GemLife storage and
registered in `FileMetadata`, with a link to their Notion page as the original (#708). External attachments and unsupported mappings
are reported. Single-target
relations and select options are installed where their targets resolve. A
`show_original` Notion rollup can become a GemLife lookup; aggregate rollup
functions and relations with multiple linked records need separate review and
are not equivalent to GemLife's single-record lookups.

The commit response lists created or updated rows, skips, failures, unmapped
properties, and the verified backup name and size. This is a one-way import;
the backup is the recovery point. Do not submit the commit request against
personal data until the owner has reviewed the actual preview and approved its
target mapping.

## Pages and blocks (#707)

**Result:** a Notion page becomes a Gem Life page made of blocks, and a database row's contents become
that row's own page. Nothing goes into `ForgeKeeper` any more.

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
%% title: How a Notion page is imported
%% caption: The preview reads everything and writes nothing. The import runs only after your yes and one backup.
flowchart TD
  A[<b>Read Notion</b><br/>pages, rows and blocks] --> B[<b>Preview</b><br/>targets and skipped blocks]:::key
  B --> C{Confirmed?}
  C -- no --> D[Nothing is written]:::muted
  C -- yes --> E[<b>Check and back up</b><br/>same workspace, one backup]
  E --> F[<b>Write</b><br/>pages, tables, rows, blocks]:::done
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
  classDef done fill:#e3ede4,stroke:#365e3c,color:#1f2a22
  classDef todo fill:#fdf3c4,stroke:#5f6b66,color:#1f2a22,stroke-dasharray:5 3
  classDef muted fill:#ffffff,stroke:#5f6b66,color:#5f6b66
```

**Caption:** the preview reads everything and writes nothing. The import runs only after your yes and one backup.

### Where things go

| In Notion | In Gem Life |
|---|---|
| **Page at the top level** | A page in the Space of the default `Notion` Domain |
| **Page that names a life domain** | A Domain, and a page in that Domain's Space |
| **Page inside a page** | A page under the same parent, also when a toggle or column holds it |
| **Contents of a database row** | The record's own page |
| **Database** | A table in the life area of the Domain above it, registered in `Tables` |

**Example:** the made-up page "Trail notes" is inside "Interests" and holds "Packing" in a toggle. The import
makes the page "Interests", "Trail notes" under it, and "Packing" under "Trail notes".

### What each block becomes

- **One to one:** headings, text, bulleted and numbered lists, quotes, to-dos, toggles, callouts, dividers, columns, code, simple tables, and images and files that Notion hosts.
- **In a line:** bold, italic, underline, strikethrough, inline code, links, page mentions, and named text and highlight colours.
- **Linked database:** a View block, when its table is imported.
- **Dashed lists:** Notion doesn't say which lists have dashes, so every one arrives with bullets.
- **Toggle headings:** become toggles and lose their heading level. A fourth-level heading becomes a third-level one.
- **Blocks indented under text:** follow it instead, because only lists, quotes, to-dos, toggles and callouts hold blocks.
- **More than four columns:** the later columns' blocks go into the fourth, and the preview says so.
- **Skipped:** embeds, videos, images on another website, page icons and covers, blocks too large to save, and anything Gem Life doesn't know. All but icons and covers are listed in the preview with their page and count.

### Repeat imports

- **Unchanged in Notion:** the block is left alone, so your Gem Life edits stay.
- **Changed in Notion:** the block takes Notion's words again. A toggle keeps its open or closed state.
- **New in Notion:** the block is added after the one it follows there.
- **Moved to another page in Notion:** the block is added there. The earlier copy stays where it was, and the report says so. If the block moves back, that copy is used again.
- **Page renamed in Notion:** the page takes the new title. A title you changed in Gem Life stays until Notion's own title changes.
- **Deleted in Notion:** the Gem Life block stays.
- **Deleted in Gem Life:** a page, block, Domain or Space isn't brought back, and the report names the pages and Domains and counts the blocks.
- **Your own text:** a page or record that already had text before its first import keeps it, and the report says so.

**Example:** you fix a typo in a list item in Gem Life, and change a different paragraph in Notion. The next import
updates the paragraph and leaves the list item alone.

**Older imports:** if a `ForgeKeeper` page still holds text, that page is reported as failed with
"Run the workspace move, then import again."

**Time:** the preview reads every page's contents, at about three requests a second. A large workspace takes minutes.

## Scoped import: projects, goals, services and board (#578)

**What it does:** imports four named Notion data sources and nothing else. It never searches
the workspace, so the token only needs access to those four. Both routes are operator-only.

```text
POST /notion-import/gemsforge/preview
POST /notion-import/gemsforge/commit
```

**Preview body:** the four data source IDs come from the request, never from this repository.
`goalProjects` and `excludedNotionIDs` are optional.

```json
{
  "projectsDataSourceID": "<id>",
  "goalsDataSourceID": "<id>",
  "servicesDataSourceID": "<id>",
  "boardDataSourceID": "<id>",
  "goalProjects": { "<goal page id>": "<project page id>", "<another goal page id>": "business" },
  "excludedNotionIDs": []
}
```

**Every goal needs a project:** a goal uses its entry in `goalProjects`, then its Notion link,
then the project already saved in Gem Life. `business` means the GemsForge Business project,
which the import creates in Gem Life. While any goal has no project, the preview lists it under
`blockers`, and the commit writes nothing.

**Read the preview first:** it also lists row counts and targets, each goal with its project,
services that may already exist under another name, rows whose page contents are not imported,
and skipped properties.

**Commit body:** `{ "confirmationToken": "<from the preview>", "confirmImport": true }`. The server
reads Notion again, refuses the import if anything changed, and makes one verified backup before
it writes. The answer adds `goalsWithoutProject` and `foreignKeyViolations`; both must be `0`.

**What it creates:**

- **Tables:** `Projects`, `Goals` and one named after the project board, in a GemsForge Domain. Service rows go into the existing `Services` table.
- **Goal to project link:** `Goals.Project` is a foreign key. The database refuses a project that doesn't exist, and refuses to delete a project that still has goals.
- **GitHub milestone:** a goal's milestone link also fills `GitHubRepository` and `MilestoneNumber`.

**Repeat imports:** rows are matched by Notion page ID, so nothing is duplicated. A field Notion
doesn't supply keeps its Gem Life value, and a record deleted in Gem Life is reported as skipped,
not created again.

**Not imported:** page contents and relations other than goal to project.

Account-like fields in every table keep only the last four digits when a value contains digits.
