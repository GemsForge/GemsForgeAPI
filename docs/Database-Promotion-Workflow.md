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
  `GEMLIFE_PROD_MIGRATION_ENABLED=true`. It also gives registered tables that
  still have their default title and no icon the title and icon saved on their
  views (#697), and lists them in the dry run. See [`Workspace.md`](Workspace.md).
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

**Order:** apply it with the other repository migrations (backup first, as above),
then rebuild and relaunch the app. A build with #699 reads `AreaID`, so it needs the
migration in that database before it serves `/tables` or `/expense-categories`.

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
