# Multi-select properties

Schema Builder stores Select, MultiSelect, and Status semantics as Hub-scoped
metadata in `TableColumnDefinitions`. The live SQLite column remains the source
of record data and must have TEXT affinity; defining a property never changes
the physical table schema.

## Stored values

Multi-select values use a canonical semicolon-delimited string in the existing
TEXT column. The codec trims whitespace, normalizes Unicode to NFC, removes
empty and duplicate tags, and joins values with `;`. Option names cannot
contain semicolons because semicolons separate tags. API writes accept either
the legacy delimited string or an array of strings. Arrays are preferred for
new clients. Unknown values fail unless the authenticated write explicitly
sets `createMissingOptions: true`; option creation and record writes occur in
the same database transaction.

Changing an option's value requires an explicit `{ from, to }` rename mapping.
The API updates complete tag tokens for records owned by the Hub and reports
how many rows changed. Substrings are never rewritten. Deleting definition
metadata does not delete or rewrite stored values.

## Query behavior

The Console matches a filter against one complete normalized tag. `Home` does
not match `Homework`. Saved query metadata accepts the MultiSelect operators
Equals, NotEquals, Contains, In, IsNull, and IsNotNull, with operands that name
configured options exactly. Other operators and unknown option values fail
validation. Server-side SQL execution is not part of this contract yet; any
future executor must use bound parameters and the same whole-tag semantics.
For SQLite, the token match pattern is
`(';' || "Column" || ';') LIKE '%;' || ? || ';%'`, with the option supplied
as a bound value. Escape LIKE metacharacters (`%`, `_`, and `\\`) in the bound
option so the match remains literal.

## Property types

**Stored types (#564):** `TableColumnDefinitions` holds a type for every column, not
only the option types: Title, Text, URL, Email, Phone, Number, Checkbox, Date,
Select, MultiSelect, Status, Files, CreatedTime, LastEditedTime, Relation and Rollup.

| Field in `PUT /table-column-definitions/:tableName/:columnName` | Meaning |
|---|---|
| `propertyType`, `options` | The type, and its options for Select, MultiSelect and Status. |
| `displayFormat` | `Currency` or `Percent`, for Number. |
| `displayName`, `icon` | Shown in every view. Leave out to keep; send `""` to clear. |
| `dateFormat`, `includesTime` | `iso`, `local` or `relative`, for dates and times. |

**Rules:** a type the column's storage can't hold is refused, for example Select on an
integer column. A Select, MultiSelect or Status column with no options accepts any
value, and a MultiSelect one is sorted, grouped and filtered as text. Created and last
edited times are set by the API, and the Console shows them read-only. They are refused on
an ID, a linked column, or one that holds text that isn't a date, because they'd replace it. A table has at
most one Title. Relation and Rollup are set by saving the relation or lookup.

**Example:** `PUT /table-column-definitions/Trips/Contact` with
`{"propertyType": "Phone", "options": [], "displayName": "Phone"}` shows a call link
named "Phone". The column is still `Contact` in filters, sorts and the database.

## Legacy workspace settings

Earlier Console versions stored primitive types and option arrays inside
Table View workspace JSON. The new API reads and writes durable definitions
separately. Existing workspace JSON is retained for compatibility and is not
silently converted or used to overwrite saved definitions.

**Migration (#564):** `BackfillTableColumnDefinitions` runs the backfill below for every
table of every hub. A type or icon picked in a view is used, the newest view first.
With several hubs, a hub gets rows for a custom table only if it uses that table.

**Values that can't be options:** the backfill leaves out a value over 100 characters, or
one that differs from another only by case, and reports the column. A record that holds
such a value can still be saved with it. Columns for account numbers or secrets get no
options, so those values aren't copied.

**Example:** `Foo, Inc.` and `foo, inc.` become one option, and both records stay valid.
In the Console's option list, an option with a comma is quoted: `"Foo, Inc.", Bar`.

An authenticated operator can review a table's legacy metadata with
`GET /table-column-definitions/:tableName/backfill/preview`. The response lists
pending definitions and conflicts. `POST /table-column-definitions/:tableName/backfill/apply`
adds only missing Hub-scoped definitions and can be repeated safely. Existing
definitions are preserved. The backfill reads current Hub-owned text values to
include observed tags, but it does not rewrite record values.
