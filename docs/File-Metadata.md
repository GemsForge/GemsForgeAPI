# FileMetadata

`FileMetadata` is the local-file bridge between files stored on the device and
structured records stored in SQLite. It keeps the database small and portable
by storing a relative path and descriptive metadata instead of embedding the
file's binary contents.

## What the model represents

One `FileMetadata` record describes one local file. It does not upload, move,
read, or delete the file. Those filesystem operations belong to a later,
authenticated upload workflow.

The `RelativePath` is resolved by the host application against its configured
local asset directory. Absolute machine-specific paths do not belong in this
table or in its API payloads. Where the original lives is kept apart, in
`FileSources` (below).

## Mapping to the `FileMetadata` table

| Swift property | Database column | Purpose |
| --- | --- | --- |
| `id` | `FileMetadataID` | Stable identifier for the metadata record. |
| `relativePath` | `RelativePath` | Portable path from the configured asset root to the file. |
| `fileName` | `FileName` | Optional display or original filename. |
| `fileKind` | `FileKind` | Controlled classification such as `image`, `document`, or `audio`. |
| `mimeType` | `MimeType` | Content type such as `image/png`. |
| `byteSize` | `ByteSize` | Optional file size in bytes. |
| `checksum` | `Checksum` | Optional integrity or duplicate-detection value. |
| `ownerType` | `OwnerType` | Optional owning record type, such as `ExpenseTransaction`. |
| `ownerID` | `OwnerID` | Optional identifier of the owning record. |

`OwnerType` and `OwnerID` are an ownership pair: the API requires both or
neither. The model intentionally does not impose a single foreign-key target,
because files may later belong to transactions, education records, addresses,
service accounts, or other features.

## API contract

The routes are registered under `/file-metadata`:

- `GET /file-metadata` returns metadata records without loading file contents.
- `POST /file-metadata` creates a metadata record.
- `GET /file-metadata/:id` returns one metadata record.
- `PUT /file-metadata/:id` replaces one metadata record.
- `DELETE /file-metadata/:id` removes metadata only; it does not delete the
  referenced file from disk.

The routes reject absolute paths, paths containing `..`, empty paths, invalid
MIME types, negative byte sizes, and incomplete ownership pairs.

## Where the paper original is kept (#709)

**What it is:** `FilePlaces` links a file to one of your places. `GET`, `PUT` (`{"placeID": "…"}`) and `DELETE
/file-metadata/:id/place` read, set and forget it. See [`Places.md`](Places.md).

## Where the original lives (#708)

**What it is:** `FileSources` holds at most one row for each file: where the original lives, on the Mac, in
Google Drive or on the web. A file without a row reads as `none`, so files from before #708 need no change.

| Column | Purpose |
| --- | --- |
| `FileMetadataID` | The file. Deleting the file's record deletes this row |
| `HubID` | The Hub that owns the file |
| `Kind` | `mac`, `drive` or `web` |
| `Location` | The full path or the link |
| `LastSeenAt` | When the original was last known to be there |
| `CheckResult`, `CheckedAt`, `MovedTo` | What the last check found: `found`, `moved` (and to where) or `missing` |
| `Bookmark` | What macOS needs to follow a moved file. It never leaves the API |

**Routes:** all are under `/file-metadata/:id/source`, and another Hub's file answers 404.

| Route | What it does |
| --- | --- |
| `GET` | Returns the kind, the location, a breadcrumb and the last check |
| `PUT` | Saves `{"location": "…"}`. The API works out the kind from the text |
| `DELETE` | Forgets the original. The file and its record stay |
| `POST …/check` | Operator only. Looks for the Mac file at its saved path |
| `POST …/reveal` | Operator only. Checks, then shows the file in the Finder if it is there |

**Example:** `PUT` with `~/Documents/Taxes/2025/W-2.pdf` saves kind `mac` and answers with the breadcrumb
Mac, Documents, Taxes, 2025, W-2.pdf.

**Who fills it in:**

- **Mac app:** an image picked with the app's own picker sends its path with the upload. The API takes it only
  from the operator. The picker for page files and a browser give no path, so those files read `none`.
- **Notion import:** the Notion page the file came from, as a `web` link. Notion's own file address is signed
  and expires, so it is never saved. A place the owner chose is kept on a repeat import.
- **By hand:** **Add its place** on the file, or **Where the original is…** under **Block actions**.

**What a check does:** it looks at one saved path. It lists no folder, opens no file and changes nothing. A
file that was found once can be followed when it moves on the same disk. A file in the Trash is missing. When
a drive isn't connected, or macOS refuses, the answer is "couldn't check" and what was known stays.

**Privacy:** the path or link is only in these routes' answers. It is in no other file answer, no log and no
error message. Backup CSVs show `[withheld]` unless the owner asks for it: see
[Live database backups](Live-Database-Backups.md).

## Service boundary

`FileMetadataService` owns database persistence for metadata records. It
provides list, find, save, and delete operations. It deliberately has no
filesystem permissions or file-management responsibilities. That separation
keeps the first schema/API step safe and allows the later upload feature to
define path validation, collision handling, replacement, and cleanup as a
separate design.

## Migration and verification boundary

`CreateFileMetadata` exists for isolated tests. It is not registered as a
production migration against the personal SQLite database. A read-only
inspection of `/Users/gemsforge/DBeaver/GemLife_DB_rebuild.sqlite` found no
existing `FileMetadata` table, and this issue does not modify that database.

The route tests create the table in an in-memory SQLite database and verify
the CRUD contract plus the path and ownership safety rules.
