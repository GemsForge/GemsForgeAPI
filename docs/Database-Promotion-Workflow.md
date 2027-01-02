# Gem Life database promotion and backup workflow

This procedure moves a schema or migration change from DEV through FIT to
PROD without treating a database copy as a substitute for verification.

## Deployment and migration trigger

This repository currently has no deployment workflow that deploys the API to
FIT or runs migrations when code is merged. The GitHub Actions workflow named
**Database validation** runs tests against temporary CI databases; it does not
connect to the local FIT database or apply migrations to it.

Merging migration code makes the migration available to the server, but does
not execute it. To apply it to FIT, start the API with the FIT environment and
FIT database and backup paths, then use the Console's **Repository migrations**
preview and explicit **Confirm backup and migrate** action. The server backs up
the database it is connected to before applying pending repository migrations.
Selecting FIT in Server Configs only changes the selected configuration; it
does not itself run a migration.

If deployments are automated later, the deployment workflow must explicitly
select FIT, verify the target database and backup configuration, and invoke the
migration step. Until then, use the operator-reviewed flow below.

## Environments

| Environment | Purpose | Writes allowed |
| --- | --- | --- |
| DEV | Design and local development | Normal development work |
| FIT | Rehearsal and functional validation | Test data and migration rehearsal |
| PROD | Live personal database | Only an approved migration |

FIT must never be refreshed by writing to PROD. Refresh FIT from a verified
PROD backup or from an approved fixture, using a separate destination file.

## Promotion checkpoints

### 1. Design in DEV

- Update the schema or migration in the repository.
- Run the API and migration tests against `GemLife_DB_dev.sqlite`.
- Preview the change and inspect affected tables, columns, indexes, and foreign
  keys.
- Confirm the migration has a stable identity and is safe to run more than
  once.

### 2. Rehearse in FIT

- Use `GEMLIFE_ENVIRONMENT=fit` and the FIT-specific database and backup paths.
- Refresh FIT only from an approved source copy.
- Run the migration preview, execute the migration, and verify the resulting
  schema and API behavior.
- Record the migration identity, source database or fixture, environment,
  operator, timestamp, and outcome.

No PROD approval is valid without a successful FIT rehearsal.

### 3. Approve PROD

- Review the FIT result and migration diff.
- Confirm the PROD environment is selected explicitly; never rely on a default.
- Confirm the backup directory is outside the repository and is writable.
- Obtain the required PROD approval before execution.
- Set `GEMLIFE_PROD_MIGRATION_ENABLED=true` only for the approved migration
  session, then remove or disable it afterward.

### 4. Back up before changing PROD

- Stop API processes that could write to the PROD file.
- Create a timestamped SQLite backup in the protected backup directory.
- Record the backup filename and checksum in the migration audit record or
  operator log. Do not place the database, backup, token, or database contents
  in GitHub artifacts or workflow logs.
- Keep the backup until post-migration verification is complete.

### 5. Preview and execute

- **First PROD migration (no sign-in tables yet):** the Console can't be
  reached, because every route needs a session stored in the database. Run the
  offline bootstrap with `GEMLIFE_PROD_MIGRATION_ENABLED=true` on that one
  command instead, as described in
  [`Legacy-Database-Bootstrap-301.md`](Legacy-Database-Bootstrap-301.md). It
  backs up first, prints the backup name and SHA-256, verifies the schema and
  writes the audit record. Then sign in and continue with **Verify** (#650).
- Start the API with `GEMLIFE_ENVIRONMENT=prod` and the PROD paths.
- Request a migration preview and review its confirmation token and expiry.
- Execute only the reviewed migration set.
- Record migration identity, source backup, environment, operator, and result.

- **Data moves (#665):** `GemsForgeAPI workspace-move` is a dry run by
  default. Review its row counts, then run it with `--apply`,
  `--confirm-database-filename` and `--owner-approved <env>` in DEV, then FIT,
  then PROD. It backs up first and prints the backup's SHA-256; PROD also needs
  `GEMLIFE_PROD_MIGRATION_ENABLED=true`. It also copies into the `Tables`
  registry the title and icon saved on a table's views when they are newer than
  its registry row, or when the row is untouched (#697, #710). A built-in table
  that was never edited and has no saved title takes its Console name, such as
  "Expense Tracker" for `Transactions` (#720, #738). The dry run lists each
  change with the old and new values. Run it with the #710
  Console release, so a title saved in between isn't lost. See
  [`Workspace.md`](Workspace.md).
- **Table registry (#665):** outside that gate, the `RegisterBuiltInWorkspaceTables`
  migration, an owner's `GET /tables` and `POST /views` add missing `Tables`
  rows (and a "Workspace" space) and fill the new `TableID` columns. They only
  write the new workspace tables and columns, so the bootstrap's backup covers them.

### 6. Verify

- Reopen the schema view and verify tables, columns, indexes, and foreign keys.
- Run the affected API routes and attachment or relationship checks.
- Confirm the migration audit records a successful result.
- Keep the pre-change backup until all checks pass.

## Data steps for the schema review fixes (#676)

**Decided:** these steps change real rows, so each runs in DEV first and needs the
owner's approval before FIT and again before PROD.

1. **Migrations:** apply the repository migrations (backup first, as above).
   `AddHubOwnershipToReferenceTables` adds an empty `HubID` to Affiliations,
   DigitalEcosystem, Domains and Merchants; `MakeLegacyImageBlobsOptional` makes the
   stored-image columns optional without removing any bytes.
2. **Hub ownership:** `GET /operator/hub-ownership/preview` shows the unowned rows per
   table. `POST /operator/hub-ownership/assign` with the confirmation phrase and those
   counts assigns them to the operator's hub. Run it right after the migrations in
   each environment: until then `/domains` and `/merchants` return no rows for anyone.
3. **Images to files:** `POST /file-metadata/migrate-legacy` with `confirm=true` writes
   any image still stored in the database to a file and links its `FileMetadata` row.
4. **Verify and retire:** `GET /file-metadata/legacy-images/preview` checks every file
   against the stored bytes and its checksum. Only when it reports `ready`,
   `POST /file-metadata/legacy-images/retire` with the confirmation phrase and the
   preview's `verifiedCount` per table backs up the database and removes the
   stored-image columns. Keep that backup until the images are checked in the app.

**Example:** a FIT preview lists `GemHueImages` with 23 rows, `verifiedCount` 23 and no
missing or mismatched IDs; the retire request sends
`{"confirmation": "retire-verified-legacy-image-columns", "expectedVerifiedCounts": {"GemHueImages": 23, "ServiceLogoAssets": 42}}`.

## Life areas (#699)

**What changes:** `CreateLifeAreas` adds the `LifeAreas` table and an empty, optional
`AreaID` to `Tables` and `BudgetCategories`. No existing row changes and no area is
seeded; the owner adds areas in the app.

**Order:** only a build that includes #699 knows `CreateLifeAreas`, so the migration
runs from that build. Start it on the environment's database, then right away open
**Repository migrations** and run **Confirm backup and migrate**.

**Applying the life areas migration**

```mermaid
%% title: Applying the life areas migration
%% caption: Run the migration from the life areas build right after it starts; the gap ends when it finishes.
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
flowchart TB
  A["<b>Build the release</b><br/>with life areas"]:::key --> B["<b>Start it</b><br/>on that environment's database"]
  B --> C["<b>Confirm backup and migrate</b><br/>Repository migrations"]
  C --> D["<b>Check the tables</b><br/>Collections and categories load"]
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
```

**Caption:** run the migration from the life areas build right after it starts; the gap ends when it finishes.

**Short gap:** between starting the build and confirming the migration, `/tables` and `/expense-categories` answer 500,
because the build reads an `AreaID` column the database doesn't have yet. The sidebar's
Collections and the budget categories stay empty until the migration finishes. Nothing is
written in that gap; it ends as soon as the migration is applied.

**Before you start:** an area needs a Domain in the same hub. Run the #676
hub-ownership step first, or `/domains` is empty and the Life areas page says so.

**Verify:**

```sql
SELECT COUNT(*) FROM "LifeAreas";                        -- 0 right after the migration
SELECT COUNT(*) FROM "Tables" WHERE "AreaID" IS NOT NULL; -- 0 right after the migration
PRAGMA foreign_key_check;                                 -- no rows
```

**Decided:** FIT and PROD each need a verified backup and the owner's approval, as for
every migration. Rollback is the pre-migration backup; the migration is not undone in place.

## Property types (#564)

**What changes:** `AddPropertyTypesToColumnDefinitions` rebuilds the check rules of
`TableColumnDefinitions` and adds the name, icon and date settings.
`BackfillTableColumnDefinitions` then adds one row for each column of each hub's
tables. No record, column name or saved view changes.

**Order:** only a build that includes #564 knows these migrations. Start it on the
environment's database, then open **Repository migrations** and run **Confirm backup and
migrate**, before any other use. Until that finishes, records still save and views still
load, but property types, names and icons can't be read or changed.

**Check first:** if a view shows a column as Multi-select, the migration gives it options,
and server-side sorting or grouping by it is then refused. List saved ones. The second
query covers views the Console saved:

```sql
SELECT DISTINCT v."TableName", q."NodeType", q."ColumnName"
FROM "ViewQueryConfigurations" q JOIN "TableViews" v ON v."ViewID" = q."ViewID"
WHERE q."NodeType" IN ('Sort', 'RecordGroup');

SELECT "TableName", json_extract("WorkspaceState", '$.groupBy') AS "GroupBy",
       json_extract("WorkspaceState", '$.sort') AS "Sort"
FROM "TableViews"
WHERE json_valid("WorkspaceState")
  AND (IFNULL("GroupBy", '') <> '' OR IFNULL("Sort", '') <> '');
```

**Example:** in a rehearsal on a copy of a 14-table database, the migration added 160
rows, and running it again changed nothing.

**Verify:**

```sql
SELECT "PropertyType", COUNT(*) FROM "TableColumnDefinitions" GROUP BY 1;
-- One Title at most in each table: no rows
SELECT "HubID", "TableName" FROM "TableColumnDefinitions"
WHERE "PropertyType" = 'Title' GROUP BY 1, 2 HAVING COUNT(*) > 1;
PRAGMA foreign_key_check; -- no rows
```

**Decided:** DEV, FIT and PROD each need a verified backup and the owner's approval.
**Rollback:** restore the pre-migration backup before running an older build, which
can't read the new types.

## Block kinds (#701)

**What changes:** `AddBasicEditorBlockKinds` rebuilds the `Blocks` check rule so it also
accepts `Quote`, `BulletedList`, `NumberedList` and `Code`. Blocks, their nesting, links
and indexes stay as they are.

**Order:** start a build that includes #701 on the environment's database, then open
**Repository migrations** and run **Confirm backup and migrate**. Until that finishes,
pages open and the older kinds save, but a page with a quote or a list shows **Not saved**.

**Example:** in a rehearsal on a copy of DEV, the migration ran with the #564 ones, the
integrity and foreign key checks were clean, and a second run changed nothing.

**Verify:**

```sql
SELECT "Kind", COUNT(*) FROM "Blocks" GROUP BY 1; -- same counts as before
SELECT "sql" LIKE '%''NumberedList''%' FROM sqlite_master WHERE "name" = 'Blocks'; -- 1
PRAGMA foreign_key_check; -- no rows
```

**Decided:** DEV, FIT and PROD each need a verified backup and the owner's approval.
**Rollback:** restore the pre-migration backup before running an older build, which
can't read the new kinds.

## Canvas pages (#704)

**What changes:** `AddCanvasPages` rebuilds two check rules: `Pages` also accepts the `Canvas` layout, and
`Blocks` also accepts `Note` and `Arrow`. Pages, blocks, links and indexes stay as they are. It checks both
rules first, and changes neither when one isn't what it expects.

**Order:** start a build that includes #704 on the environment's database, then open **Repository migrations**
and run **Confirm backup and migrate**. Until that finishes, every existing page works, and choosing **Canvas**
or adding a sticky note says that the database needs the update.

**Example:** in a rehearsal on a copy of DEV with two sample blocks added, every row was the same afterwards, the
integrity and foreign key checks were clean, and a second run changed nothing.

**Verify:**

```sql
SELECT "Layout", COUNT(*) FROM "Pages" GROUP BY 1; -- same counts as before
SELECT "Kind", COUNT(*) FROM "Blocks" GROUP BY 1; -- same counts as before
SELECT "sql" LIKE '%''Canvas''%' FROM sqlite_master WHERE "name" = 'Pages'; -- 1
SELECT "sql" LIKE '%''Arrow''%' FROM sqlite_master WHERE "name" = 'Blocks'; -- 1
PRAGMA foreign_key_check; -- no rows
```

**Decided:** DEV, FIT and PROD each need a verified backup and the owner's approval.
**Rollback:** restore the pre-migration backup before running an older build, which
can't read the new layout or kinds.

## Simple tables (#706)

**What changes:** `AddSimpleTables` rebuilds the `Blocks` check rule so it also accepts `SimpleTable`. Pages, blocks,
links and indexes stay as they are. It needs `AddCanvasPages` first, and changes nothing when the rule isn't what it
expects.

**Order:** start a build that includes #706 on the environment's database, then open **Repository migrations**
and run **Confirm backup and migrate**. Until that finishes, every existing page works, and saving a simple table
says that the database needs the update.

**Verify:**

```sql
SELECT "Kind", COUNT(*) FROM "Blocks" GROUP BY 1; -- same counts as before
SELECT "sql" LIKE '%''SimpleTable''%' FROM sqlite_master WHERE "name" = 'Blocks'; -- 1
PRAGMA foreign_key_check; -- no rows
```

**Decided:** DEV, FIT and PROD each need a verified backup and the owner's approval.
**Rollback:** restore the pre-migration backup before running an older build, which
can't read the new kind.

## Where files come from (#708)

**What changes:** `CreateFileSources` creates one empty table, `FileSources`, and its index. No existing row or
table changes. Every file reads as `none` until a place is saved for it.

**Order:** start a build that includes #708 on the environment's database, then open **Repository migrations**
and run **Confirm backup and migrate**. Until that finishes, files, uploads and imports work as before, and
saving a file's place says that the database needs its update.

**Verify:**

```sql
SELECT COUNT(*) FROM "FileSources"; -- 0 right after the migration
SELECT COUNT(*) FROM "FileMetadata"; -- same count as before
PRAGMA foreign_key_check; -- no rows
```

**Decided:** DEV, FIT and PROD each need a verified backup and the owner's approval.
**Rollback:** an older build ignores the table. To remove it, restore the pre-migration backup.

## Places (#709)

**What changes:** `CreatePlaces` creates two empty tables, `LifePlaces` and `FilePlaces`, with their indexes and one
delete trigger. No existing row or table changes. Your own table named
`Places`, if you have one, is left alone. The migration stops, changing nothing, only if you made a table named
`LifePlaces` or `FilePlaces` yourself.

**Order:** start a build that includes #709 on the environment's database, then open **Repository migrations**
and run **Confirm backup and migrate**. Until that finishes, **Places** says that the database needs its update.

**Verify:**

```sql
SELECT COUNT(*) FROM "LifePlaces"; -- 0 right after the migration
SELECT COUNT(*) FROM "HomeInventory"; -- same count as before
PRAGMA foreign_key_check; -- no rows
```

**Then, if you want:** match Home Inventory locations to places in the Console. That step takes its own backup.

**Decided:** DEV, FIT and PROD each need a verified backup and the owner's approval.
**Rollback:** an older build ignores both tables. To remove them, restore the pre-migration backup.

## Budget targets (#846)

**What changes:** `CreateBudgetTargets` creates one empty table, `BudgetTargets`. No existing row or table changes.
The migration stops, changing nothing, only if you made a table named `BudgetTargets` yourself.

**Order:** start a build that includes #846 on the environment's database, then open **Repository migrations**
and run **Confirm backup and migrate**. Until that finishes, **Budget** says that the database needs its update.

**Verify:**

```sql
SELECT COUNT(*) FROM "BudgetTargets"; -- 0 right after the migration
SELECT COUNT(*) FROM "Transactions"; -- same count as before
PRAGMA foreign_key_check; -- no rows
```

**Decided:** DEV, FIT and PROD each need a verified backup and the owner's approval.
**Rollback:** an older build ignores the table. To remove it, restore the pre-migration backup.

## Accounts and balances (#859)

**What changes:** `CreateFinancialAccounts` creates two empty tables, `FinancialAccounts` and `AccountBalances`.
No existing row or table changes. The migration stops, changing nothing, only if you made a table with one of
those names yourself. Your `Accounts` table, which holds sign-ins, is a different one and stays as it is.

**Order:** start a build that includes #859 on the environment's database, then open **Repository migrations**
and run **Confirm backup and migrate**. Until that finishes, **Accounts** says that the database needs its
update, and **Budget** works without an account choice.

**Verify:**

```sql
SELECT COUNT(*) FROM "FinancialAccounts"; -- 0 right after the migration
SELECT COUNT(*) FROM "Transactions"; -- same count as before
PRAGMA foreign_key_check; -- no rows
```

**Decided:** DEV, FIT and PROD each need a verified backup and the owner's approval.
**Rollback:** an older build ignores both tables. To remove them, restore the pre-migration backup.

## Chats (#862)

**What changes:** `CreateChat` creates two empty tables, `ChatConversations` and `ChatMessages`. No existing row
or table changes. The migration stops, changing nothing, only if you made a table with one of those names yourself.

**Order:** start a build that includes #862 on the environment's database, then open **Repository migrations**
and run **Confirm backup and migrate**. Until that finishes, **Chat** says that the database needs its update.

**Verify:**

```sql
SELECT COUNT(*) FROM "ChatConversations"; -- 0 right after the migration
SELECT COUNT(*) FROM "ChatMessages"; -- 0 right after the migration
PRAGMA foreign_key_check; -- no rows
```

**Decided:** DEV, FIT and PROD each need a verified backup and the owner's approval.
**Rollback:** an older build ignores both tables. To remove them, restore the pre-migration backup.

## Flexible record links (#700)

**What changes:** `CreateRecordLinks` creates `RecordLinks`, adds `ShowsOnTarget` and
`TargetSideName` to `TablePropertyDefinitions`, and puts one delete trigger on each
hub-owned table. No existing row changes.

**Order:** start a build that includes #700 on the environment's database, then open
**Repository migrations** and run **Confirm backup and migrate**. Until that finishes,
records work as before, no relations show, and adding one answers that the database needs
its migration.

**Verify:**

```sql
SELECT COUNT(*) FROM "RecordLinks"; -- 0 right after the migration
-- One trigger for each hub-owned table
SELECT "tbl_name" FROM sqlite_master
WHERE "type" = 'trigger' AND "name" LIKE 'trg_RecordLinks_%' ORDER BY 1;
PRAGMA foreign_key_check; -- no rows
```

**Example:** after linking a few records, `GemsForgeAPI record-link-check` prints "Every
record link points at a record."

**Decided:** DEV, FIT and PROD each need a verified backup and the owner's approval.
**Rollback:** restore the pre-migration backup before running an older build. Links added
since then are lost.

## Rollback and restore

If preview, execution, or verification fails:

1. Stop the API and prevent further writes.
2. Preserve the failed database and its logs for diagnosis.
3. Do not delete or overwrite the pre-change backup.
4. Restore the backup to a separate temporary file first and inspect it.
5. Replace the PROD database only during a controlled maintenance window after
   confirming the restored copy opens and passes the schema checks.
6. Record the restore operator, source backup, destination, reason, and result.
7. Correct the migration in DEV and repeat the DEV → FIT → PROD sequence.

## Dry-run checklist

The procedure is considered rehearsed when a non-PROD run demonstrates that:

- A backup is created before a schema change.
- The backup remains outside the repository and is not emitted in logs.
- A migration preview can be reviewed before execution.
- Schema and API verification can detect a failed change.
- A separate copy can be restored without modifying PROD.

## Bank imports (#850)

**What changes:** `CreateBankImports` creates two empty tables, `BankImports` and `BankImportEntries`. No existing
row or table changes. The migration stops, changing nothing, only if you made a table with one of those names yourself.

**Order:** start a build that includes #850 on the environment's database, then open **Repository migrations**
and run **Confirm backup and migrate**. Until that finishes, **Import a file** says that the database needs its
update. Accounts and Budget work as before.

**Verify:**

```sql
SELECT COUNT(*) FROM "BankImports"; -- 0 right after the migration
SELECT COUNT(*) FROM "Transactions"; -- same count as before
PRAGMA foreign_key_check; -- no rows
```

**Decided:** DEV, FIT and PROD each need a verified backup and the owner's approval.
**Rollback:** an older build ignores both tables. To remove them, restore the pre-migration backup.

## Linked banks (#851)

**What changes:** `CreateBankLinks` creates three empty tables, `BankLinks`, `BankLinkAccounts` and `BankLines`. No existing
row or table changes. The migration stops, changing nothing, only if you made a table with one of those names yourself.

**Order:** migrate `CreateBankImports` (#850) first or in the same run. Start a build that includes #851 on the
environment's database, then open **Repository migrations** and run **Confirm backup and migrate**. Until that
finishes, **Linked banks** says that the database needs its update.

**Verify:**

```sql
SELECT COUNT(*) FROM "BankLinks"; -- 0 right after the migration
SELECT COUNT(*) FROM "Transactions"; -- same count as before
PRAGMA foreign_key_check; -- no rows
```

**Decided:** DEV, FIT and PROD each need a verified backup and the owner's approval. Linking a real bank needs its own.
**Rollback:** unlink each bank first, so Plaid stops too. An older build ignores the tables. To remove them, restore
the pre-migration backup.
