# View Query Execution

The Schema Builder Console can execute a validated table query in SQLite with
`POST /schema-builder/tables/:tableName/query`. The endpoint requires an
authenticated Hub and only exposes tables eligible for the shared schema-page
workflow. Saved views are addressed with `viewID`; ad-hoc requests provide
`nodes`. These fields are mutually exclusive.

```json
{
  "nodes": [
    { "id": "root", "parentQueryID": null, "nodeType": "Group", "columnName": null,
      "comparisonOperator": null, "valueType": null, "value": null,
      "booleanOperator": "AND", "direction": null, "sortOrder": 0 }
  ],
  "search": "travel",
  "limit": 50,
  "offset": 0
}
```

The response includes `records` (each with a string-valued `row` and optional
`groupKey`), `total`, `limit`, and `offset`. The default limit is 50; limits
must be 1–200. Offsets must be non-negative. The count and page run in one read
transaction.

Filter groups support AND/OR and may be empty, in which case they match all
rows. The validated query tree allows at most four group levels and 50
conditions. Supported predicates include typed comparisons, escaped
Contains/StartsWith/EndsWith, inclusive Between, In with at most 100 values,
text IsNull semantics that include empty strings, and whole-option MultiSelect
matching. Unsupported Relation/Lookup references and invalid schema references
return 422. Search and filter values are bound parameters; identifiers are
accepted only after exact live-schema validation.

Every query is Hub scoped and excludes rows present in `TrashEntries`. Sort
columns are evaluated in persisted SortOrder with nulls last, followed by the
primary key as a stable tie-breaker. A RecordGroup node adds the leading group
sort and populates `groupKey` in the response.

For larger custom tables, index `HubID` first. Add a composite index beginning
with `HubID` and followed by frequently filtered columns, or by the common sort
columns and primary key. Search uses escaped substring `LIKE` predicates and
does not gain the same benefit from an ordinary B-tree index. Choose indexes
from observed query patterns; the server does not create them automatically.

The Console retains its existing client-side query path if the server query
request fails. Server query support is enabled only for eligible schema-page
tables; dedicated collections continue using their existing behavior.

## Saved view rows (#667)

**What it is:** `GET /views/:viewID/rows` answers a saved view from one table or
several. Every layout in the Console, and any app with the `workspace:read`
scope, reads this one route.

| Parameter | Does |
|---|---|
| `limit`, `offset` | One page: 1 to 200 records (default 50), offset up to 100,000. |
| `search` | Text to find in any of the view's fields, up to 200 characters. |
| `perGroup` | A board's first cards: up to 50 records from each group. |
| `group` | One group's records. `group=` with no value reads records without one. |
| `from`, `to` | Days (`YYYY-MM-DD`), both included, read against the view's date field. |

**Example:** `GET /views/<viewID>/rows?from=2026-12-01&to=2026-12-31` returns a
calendar's December, with each record's `tableName`, `recordID`, `title`,
`fields` and `date`.

**Shared fields:** each source has a `FieldMap` from a field's name to its own
column. A table without a column for a field shows it empty.

**Example:** `{"When": "DueDate"}` on Projects and `{"When": "LeaveOn"}` on Trips
let one calendar place both.

- **One table, no map:** every column is a field under its own name, so a view of
  one table needs no setup.
- **Columns are checked:** a mapped column must exist in its table when the view is
  saved and again when it is read. Values are always bound parameters.
- **A field that is gone:** the view still answers and `notices` says what it left
  out. A board without its group field, or a calendar without its date field,
  returns 422.
- **Stable pages:** records that sort the same are ordered by source, then by
  primary key, so none repeats or goes missing between pages.
- **Groups:** follow the order of the field's options, then other values by name,
  then records without one. At most 50 are returned.
- **Limits:** 20 sources, 50 conditions, 4 group levels and 10 sorts.
- **Not supported:** joins between sources, formulas and rollups.

**One number:** `GET /views/:viewID/summary?function=count|sum|used` feeds
dashboards. `field` names what to add up. `used` compares it with a total:
`totalField` adds up another field, and `equals` counts the records that hold a value.

**Example:** `?function=used&field=Status&equals=Done` answers "9 of 28 done".

**Date values on text columns:** a text column that holds dates now takes `Date`
values in comparisons and ranges, in this route and in the query route above.
Before #667 it was refused.
