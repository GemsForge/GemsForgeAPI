# Record page bodies

`RecordBodies` stores optional Markdown content alongside, rather than inside,
the canonical record. Each row is scoped by `(HubID, TableName, RecordID)` and
has an integer revision. Empty bodies read as revision `0`; a successful save
increments the revision. The table name and record ID are logical references,
so these rows do not impose a foreign key on user tables.

## A record's own page (#702)

**What it is:** a record's text is Markdown until its first edit. That edit makes the
record's own page, and from then on the text is blocks, like any page.

| Step | What is stored |
|---|---|
| **Opened, not edited** | Only the Markdown body. The Console shows it as blocks and saves nothing. |
| **First edit** | One request makes the page and all its blocks, the edit included. |
| **Later edits** | Blocks only. The Markdown body stays exactly as it was before the first edit. |

- **Tables, code and HTML:** these stay as text with every character, because the editor
  has no block for them yet (#705, #706).
- **Not shown as blocks:** a link's title, and a numbered list's first number when it isn't 1.
  The kept Markdown still has them.
- **Images:** uploaded images become Image blocks. An image from another site becomes a link.
- **Name:** the page takes the record's name, and follows it the next time the record is
  opened after a rename.
- **Address:** `/p/:pageID` of a record's page opens the record.
- **Notion import:** a row's contents are saved as the record's page (#707). A record that already
  has Markdown or a page of its own keeps it, and the import report says so.
- **Trash:** while a record is in Trash its page is left out of `/pages` and backlinks.
  Restoring it brings the page back; deleting it for good, or dropping its table, removes it.

**Example:** the Education record "Northview School" holds `- Bring the transcript`. Opening
it shows a bulleted block and writes nothing. Changing it to "Bring both transcripts" makes the
page; `RecordBodies` still holds `- Bring the transcript`.

## API

- `GET /record-bodies/:tableName/:recordID` returns `{recordID, markdown,
  revision, updatedAt, pageID}`. A record with no saved body returns an empty Markdown
  string and revision `0`. `pageID` is null until the first edit.
- `POST /record-bodies/:tableName/:recordID/page` accepts `{title, baseRevision,
  blocks}` and returns `201` with `{page, blocks}`. It saves all of it or none. It answers
  `409` when the record already has a page or its Markdown changed since `baseRevision`.
- `PUT /record-bodies/:tableName/:recordID` accepts `{markdown,
  baseRevision}`. Markdown is limited to 1 MB of UTF-8 and line endings are
  normalized to LF. A stale `baseRevision` returns `409` with the current body
  so the client can resolve the conflict. Once the record has a page it always returns
  `409`, so the original Markdown can't change. The Console no longer calls this route.
- `GET /record-bodies/:tableName` returns Hub-scoped, plain-text excerpts of at
  most 200 characters for records with bodies, taken from the blocks once there is a page.

All routes validate that the referenced record exists in the authenticated
Hub. Saves are conditional on the revision read inside their transaction.

## Supported Markdown

`Console/packages/engine/src/features/workspace/markdownBlocks.ts` reads CommonMark blocks and inline text
plus GitHub task lists and strikethrough. HTML is shown as the text it is and never run. Links
may use `http`, `https` or `mailto`; any other link is shown as text with its address. Uploaded
images use only the app's `/file-metadata/:id/content` route.

The page editor saves as you type, and asks which version to keep when the text changed
somewhere else. File metadata referenced by a saved image cannot be deleted until nothing
uses it: neither a block on any page nor the kept Markdown.

Trash accepts records from Addresses, Education, Employment, Transactions,
Services, Gem Hues, Home Inventory and any table the owner created. Schema pages
report this as `supportsTrash`, and the Console hides **Move record to Trash**
where it is false. Permanently deleting a record that others still reference
returns 409 and removes nothing.

Trash snapshots include body Markdown and revision. Restore reinstates that
content and advances the revision; permanent deletion removes the body in the
same transaction. Table-sidecar cleanup is exposed by
`RecordSidecarCleanupService.deleteTableSidecars(tableName:hubID:on:)` for a
reviewed table-drop workflow. It removes only the selected Hub/table's record
bodies, record pages, presentations, and (when present) column definitions. The reviewed
[table drop](Table-Drop-Workflow.md) calls it, and its preview counts the record pages.

These migrations are additive and intended for isolated development/FIT
databases. They are not an automatic migration path for personal databases.

## Verification

The API route, migration, trash, attachment-reference, and sidecar-cleanup
tests live in `Tests/GemsForgeAPITests` (`RecordPageRouteTests.swift` for record pages).
The Console's are in `Console/packages/engine/src/features/workspace/`: `markdownBlocks.test.ts`,
`gemLifeEditor.test.ts`, and in `Console/src/features/workspace/`: `WireframeRecordBody.test.tsx`.
