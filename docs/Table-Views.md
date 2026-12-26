# Table View metadata

The finalized Table View architecture is documented in
[`Table-View-Metadata-Architecture.md`](Table-View-Metadata-Architecture.md).

This page remains the concise entry point for the metadata feature. The
essential invariant is **One Table -> Multiple Views -> One Source of Truth**:
views store presentation and query metadata for an existing logical table;
they never copy, mutate, or delete that table's canonical records.

`TableViews` stores `ViewID`, `HubID`, `TableName`, `Name`, `ViewType`,
`IsDefault`, `SortOrder`, `ConfigurationVersion`, optional `WorkspaceState`,
`CreatedAt`, and `UpdatedAt`.
`ViewType` is one of `Table`, `List`, `Gallery`, `Grid`, `Board`, `Calendar`, or
`Timeline`. A Board groups by `GroupByField`; a Calendar and a Timeline place
records by `DateField`.

A view set up in the Console's View settings (#667) can read several tables. It
names its fields by shared keys, and `GET /views` marks it with
`readsSharedFields`. The older `/table-views/:tableName/:viewType` routes skip
these views, so a table screen's autosave never changes one. See
[Saved view rows](View-Query-Execution.md#saved-view-rows-667).

`ViewColumnConfigurations` stores presentation metadata per View and Column:
visibility, sibling order, and an optional pixel width. `(ViewID, ColumnName)`
is unique. `ColumnName` is a logical reference validated against the live
SQLite schema; it is not a physical foreign key.

`ViewQueryConfigurations` stores a server-validated query tree. Nodes are
`Group`, `Condition`, `Sort`, or `RecordGroup`. Filter Groups use `AND` or
`OR`; Sort nodes use `Ascending` or `Descending`. Query values have explicit
`ValueType` metadata and canonical encodings, so a number, Boolean, date, and
null are never ambiguous display strings.

The migration order is:

```text
TableViews
├── ViewColumnConfigurations
└── ViewQueryConfigurations
```

`WorkspaceState` stores the selected record and collection presentation state
for a view. Depending on the consuming workspace, this includes the active
Table/List/Gallery view, search, sort and direction, filter, grouping,
pagination, gallery sizing/media settings, and supported property display
settings, plus the editable collection title and description. The title and
description are shared across the Table, List, and Gallery workspace by
restoring the most recently updated saved view state. The dedicated
`PUT /table-views/:tableName/:viewType/workspace-state` route updates this
field without replacing saved columns or query settings. Selection restoration
waits for the corresponding records to load; stale selections are reconciled
before later workspace changes are saved. Inspector property order is also
saved per table and can be changed by dragging a row or focusing its grip and
pressing Up or Down.

For example, a saved Table view can retain the selected record and the
collection controls together:

```json
{
  "activeViewId": "gallery",
  "selectedRecordId": "HUE-42",
  "query": "blue",
  "sort": "colorName",
  "direction": "asc",
  "filter": "active",
  "groupBy": "colorFamily",
  "galleryCardSize": "medium"
}
```

The Console serializes this state as `workspaceState` and sends it to the
dedicated route. The JSON shape is client presentation state; it does not
change the underlying table schema or saved query tree.
The dedicated `PUT /table-views/:tableName/:viewType/columns` route updates
visible columns and order without replacing saved queries or workspace state.

Per-record visual presentation is stored separately in `RecordPresentations`,
keyed by `(HubID, TableName, RecordID)`. `GET /record-presentations/:tableName`
loads a Hub's saved covers and emojis, `PUT /record-presentations/:tableName/:recordID`
creates or replaces one JSON presentation, and `DELETE` clears it. The Console sends
`{"v":2,"cover":{"source":"gallery","presetId":"quiet-coast"},"emoji":"🌿"}`; either part
may be `null`, but not both, so send `DELETE` to clear the two together. A cover needs a
supported `source`, and an emoji is 1 to 8 characters. A cover saved on its own, without
`v`, is still accepted. Cover images
use the existing file upload and content routes; the saved cover retains its
`FileMetadataID`, while the Console fetches image bytes through authenticated
API transport. Uploaded cover metadata must belong to the authenticated Hub and
the same table/record owner. The Console caches view and presentation state with
TanStack Query; covers and workspace state are not stored in browser local
storage.

Markdown page bodies are stored separately in `RecordBodies` and are scoped
by Hub, table, and record. See [Record page bodies](Record-Bodies.md) for the
record's own page, the body API, supported Markdown, and attachment references.

The owning Hub cascades to its Table Views, and a View cascades to both child
configuration tables. A partial unique index permits at most one default View
for each `(HubID, TableName)` while allowing any number of non-default Views.

## Query tree grammar

Each View has one non-empty filter root. A Group may contain Conditions or
Groups from the same View, in `SortOrder`; a Condition and a Sort/RecordGroup
node cannot have children. Sort and record grouping are separate nodes rather
than Boolean filter expressions. Parent IDs are checked for same-View
ownership, missing parents, self-reference, and indirect cycles before query
translation.

Comparison operators are a closed server vocabulary. `IsNull` and `IsNotNull`
take no operand, ordinary comparisons take one, `Between` takes two, and `In`
takes one or more. The API validates operator compatibility with the live
SQLite column type and never executes arbitrary client SQL.

## Schema drift policy

`TableName` and `ColumnName` are exact logical identifiers. When a Table or
Column is removed or renamed, the saved metadata is preserved and reported as
stale/unavailable with an error naming the View and missing identifier. The API
does not guess a similar name, silently reinterpret the reference, or mutate
personal records. An intentional rename requires an explicit, reviewed schema
migration that updates the metadata and is covered by the normal backup,
confirmation, verification, and audit workflow.

Representative value encodings are:

```text
MonthlyAmount > 20       ValueType=Decimal, Value="20"
IsActive = true           ValueType=Boolean, Value="true"
DueDate < 2026-11-01     ValueType=Date, Value="2026-11-01"
Category IS NULL          ValueType=Null, Value=NULL
```

The migration files support isolated development/FIT databases only. They are
not registered as automatic startup migrations for the personal database.
