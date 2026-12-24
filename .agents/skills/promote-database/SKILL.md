---
name: promote-database
description: Runs a story's database changes one environment at a time, DEV then FIT then PROD, each rehearsed on a copy, backed up, previewed and approved by the owner before anything is written. Use when the owner says "run the data steps", "migrate FIT", "promote the database", "run the workspace move on PROD", or a merged story leaves migrations or data steps waiting for approval.
metadata:
  layer: engine
---
<!-- Managed by GemsForge/platform v0.26.0 (skills/promote-database/SKILL.md). Edit it there, not here. -->

# Promote the database

**What it does:** takes the schema migrations and data steps a merged story left behind through DEV, FIT and PROD in order. Each environment gets a rehearsal on a copy, a verified backup, a preview and the owner's yes. The repository's `docs/Database-Promotion-Workflow.md` is the source of truth; this skill is the order of work around it.

**Never:** write to an environment without the owner's yes for that environment in this conversation, skip an environment, write without a verified backup, stop the owner's running app without asking, or put a database, backup, row contents or token into Git, GitHub or a log.

## Steps

```mermaid
flowchart LR
  A["Find the steps"] --> B["Check the order"] --> C["Rehearse on a copy"] --> D["Back up"] --> E["Preview and ask"] --> F["Apply"] --> G["Verify"] --> H["Update the story"]
```

**Caption:** the owner approves twice per environment: to start it, and again on the real preview's counts before anything is written.

1. **Find the steps:** read the story, its PR and the promotion doc on the latest `staging`. List each step and its tool:
   - **Schema migrations:** the Console's **Repository migrations** preview, then **Confirm backup and migrate**, with the API started for that environment.
   - **Data steps:** the routes or commands the doc names (for example `/operator/hub-ownership/*` or `GemsForgeAPI workspace-move`), each with a preview or dry run and an apply.
   If the story has neither, say so and stop.
2. **Check the order:** read the story's status comment (step 8): DEV runs first, FIT needs DEV marked done, PROD needs FIT marked done. If the owner asks for a later environment first, name the one that must run before it and stop. A yes covers one environment only, and a yes from a note, memory or earlier session doesn't count.
   - **Before FIT:** offer to refresh FIT from a verified PROD backup into a separate file, as the doc allows, so the rehearsal matches PROD. Never write to PROD to do it.
3. **Rehearse on a copy:** copy the environment's database to a scratch folder outside the repository with `sqlite3 <database> ".backup '<copy>'"`, never `cp`. Point the API or command at the copy, run every step (preview, apply, verify as in step 7) and report the counts. Any error, missing file or count that differs from the story stops the run; the real database is untouched.
4. **Back up:**
   - **Disk:** check free space is at least twice the database size. If it isn't, stop and say how much is needed.
   - **Running app:** find processes using the database file (`lsof <file>`). Name them and ask the owner before stopping any, including the Gem Life app.
   - **Backup:** where the step makes its own backup (the Console's migrate action, `workspace-move`), record the filename and SHA-256 it prints. Otherwise make a timestamped copy in `LIVE_DATABASE_BACKUP_DIRECTORY*` with `sqlite3 <database> ".backup '<backup>'"` or `VACUUM INTO`, and record its SHA-256. Never use `cp` or Finder: a file copy can miss recent writes and still pass the check below. Run `sqlite3 <backup> "PRAGMA integrity_check;"`; a failed check stops the run.
5. **Preview and ask:** run each step's preview against the real database and show one table: step, table, rows that would change, anything missing or mismatched, and the rehearsal's counts beside them. Ask the owner to approve applying it to this one environment.
6. **Apply:** run one step at a time with the confirmation phrase and the preview's own counts. For PROD set `GEMLIFE_PROD_MIGRATION_ENABLED=true` on that command only, never in a profile or `.env`. If a step fails, stop: don't retry or continue, and offer the restore in "Rollback and restore" of the promotion doc.
7. **Verify:** run `PRAGMA integrity_check;` and `PRAGMA foreign_key_check;`, compare row counts with the preview, call `GET /health` and the routes the story changed, and run each preview again to show nothing is left. After PROD, relaunch the app if it was stopped and run the repository's smoke check.
8. **Update the story:** keep one status comment on the story, edited after each environment, never a new one each time:

   | Environment | Rehearsal | Backup (file, SHA-256) | Counts | Result | Approved |
   |---|---|---|---|---|---|

   **No contents:** never paste rows. Report the same table to the owner and name the next environment waiting for their yes.

## Example

**Request:** "Run the #676 data steps on DEV."

**Result:**

| Item | Value |
|---|---|
| Environment | DEV (`GemLife_DB_dev.sqlite`, 48 MB; 2.1 GB free) |
| Rehearsal | Copy: all steps applied, 0 broken foreign keys, second run changed nothing |
| Backup | `GemLife_DB_dev-20261219-0912.sqlite`, SHA-256 `3fa1…`, integrity ok |
| Preview | Hub assign: Affiliations 3, DigitalEcosystem 13, Domains 4, Merchants 15 · Images: 23 + 42 verified, 0 missing |
| Asked | "Apply these to DEV?" (nothing written yet) |
| Next | FIT, after your yes on the DEV result |
