# Live database backups

**What this is:** the two kinds of backup Gem Life makes, how to run them, and what is in them.

| Backup | When it runs | What it writes |
|---|---|---|
| **Migration backup** | Before every confirmed migration or schema change | One SQLite snapshot in the backup folder |
| **Full backup** (#579) | When you run `Scripts/gemlife backup`, press **Back up now** on the Console's **Live Database** screen, or let the nightly job run | A dated folder with a checked SQLite snapshot, one CSV per table and a manifest |

**Source is safe:** both use SQLite's `VACUUM INTO`, which only reads the database. Neither replaces, moves or changes it, and neither API response shows a path on your Mac.

## Run a full backup

```bash
Scripts/gemlife backup --environment prod
```

- **Database:** `--environment` picks `dev`, `fit` or `prod`. Without it, the command uses `GEMLIFE_ENVIRONMENT`, which defaults to `dev`.
- **Settings:** the command reads the database settings from the repository's `.env`; a value you export wins.
- **Binary:** it uses the release build when there is one, else `swift run`. Rebuild after a release (`node Scripts/build-gem-life.mjs`), because an older build has no `backup` command.
- **Exit code:** 0 only when every step worked. If the off-Mac copy or the clean-up fails, the local backup is kept, the reason is printed and the exit code is 1.
- **One at a time:** a lock on the backup folder stops the command, the button and the nightly job from overlapping. The second one stops with "A backup is already running."
- **Console:** the button runs the same code through `POST /live-database/backups`, for the signed-in operator only. It answers 409 while a backup runs.

**How a full backup runs**

```mermaid
%%{init: {"theme":"base","themeVariables":{"fontFamily":"Comfortaa, Verdana, sans-serif","fontSize":"15px","background":"#ffffff","textColor":"#1f2a22","primaryColor":"#f4f4f2","primaryTextColor":"#1f2a22","primaryBorderColor":"#365e3c","secondaryColor":"#ffffff","secondaryTextColor":"#1f2a22","secondaryBorderColor":"#5f6b66","tertiaryColor":"#ffffff","tertiaryTextColor":"#1f2a22","tertiaryBorderColor":"#5f6b66","lineColor":"#365e3c","clusterBkg":"#ffffff","clusterBorder":"#5f6b66","titleColor":"#1f2a22","edgeLabelBackground":"#ffffff","nodeTextColor":"#1f2a22","cScale0":"#365e3c","cScaleLabel0":"#ffffff","cScale1":"#e3ede4","cScaleLabel1":"#1f2a22","cScale2":"#f4f4f2","cScaleLabel2":"#1f2a22","cScale3":"#e3ede4","cScaleLabel3":"#1f2a22","cScale4":"#f4f4f2","cScaleLabel4":"#1f2a22","cScale5":"#e3ede4","cScaleLabel5":"#1f2a22","cScale6":"#f4f4f2","cScaleLabel6":"#1f2a22","cScale7":"#e3ede4","cScaleLabel7":"#1f2a22","cScale8":"#f4f4f2","cScaleLabel8":"#1f2a22","cScale9":"#e3ede4","cScaleLabel9":"#1f2a22","cScale10":"#f4f4f2","cScaleLabel10":"#1f2a22","cScale11":"#e3ede4","cScaleLabel11":"#1f2a22","cScalePeer0":"#365e3c","cScalePeer1":"#365e3c","cScalePeer2":"#365e3c","cScalePeer3":"#365e3c","cScalePeer4":"#365e3c","cScalePeer5":"#365e3c","cScalePeer6":"#365e3c","cScalePeer7":"#365e3c","cScalePeer8":"#365e3c","cScalePeer9":"#365e3c","cScalePeer10":"#365e3c","cScalePeer11":"#365e3c","cScaleInv0":"#365e3c","cScaleInv1":"#365e3c","cScaleInv2":"#365e3c","cScaleInv3":"#365e3c","cScaleInv4":"#365e3c","cScaleInv5":"#365e3c","cScaleInv6":"#365e3c","cScaleInv7":"#365e3c","cScaleInv8":"#365e3c","cScaleInv9":"#365e3c","cScaleInv10":"#365e3c","cScaleInv11":"#365e3c"},"flowchart":{"curve":"linear","padding":14,"nodeSpacing":36,"rankSpacing":44,"htmlLabels":true,"wrappingWidth":300,"useMaxWidth":false},"themeCSS":".cluster-label, .cluster-label span, .titleText, .section text, b, strong { font-family: Georgia, 'Times New Roman', serif; } .cluster-label span { font-weight: 700; } .edgeLabel { color: #5f6b66; } .eventWrapper { filter: none; }","timeline":{"useMaxWidth":false,"padding":8}}}%%
%% title: How a full backup runs
%% caption: Nothing is kept as a backup, copied or removed until the snapshot has passed its checks.
flowchart TB
  A["<b>Start</b><br/>command, button or nightly job"]:::key --> B["<b>Snapshot</b><br/>VACUUM INTO, read-only"]
  B --> C{"Intact and same<br/>row counts?"}
  C -- no --> X["<b>Stop</b><br/>nothing kept or removed"]
  C -- yes --> D["<b>Write one CSV per table</b><br/>read from the snapshot"]
  D --> E["<b>Name the dated folder</b><br/>backup is now verified"]:::done
  E --> F["<b>Copy off the Mac</b><br/>if a folder is set"]
  F --> G["<b>Remove the oldest</b><br/>keep the set count"]
  classDef key fill:#365e3c,stroke:#365e3c,color:#ffffff,font-weight:bold
  classDef done fill:#e3ede4,stroke:#365e3c,color:#1f2a22
```

**Caption:** nothing is kept as a backup, copied or removed until the snapshot has passed its checks.

## What is in the folder

```text
gemlife-backup-prod-20261222T080000Z-1a2b3c4d/
  manifest.json                    tables, row counts, sizes and the snapshot's SHA-256
  GemLife_DB_prod-backup-….sqlite  the full snapshot
  csv/Addresses.csv                one file per table, header row first
```

**CSV format:**

- **Opens in:** Excel and Google Sheets (UTF-8, comma-separated, quoted where needed).
- **Dates:** times stored as numbers become `2026-12-22 08:00:00`, in UTC. Numbers for dates between November 1966 and March 1973 stay as numbers, because they can't be told apart from a year or a count.
- **Empty cells:** a cell is blank for both an empty value and no value.
- **Images:** a stored picture shows only its size, such as `[2048 bytes]`. The snapshot holds the picture.
- **Formulas:** text that a spreadsheet would run as a formula starts with an apostrophe.

## Secrets and sensitive values

| Where | What happens |
|---|---|
| **CSVs: tokens, token hashes, passwords, secrets, API keys, PINs** | Replaced with `[withheld]` |
| **CSVs: account, card and routing numbers, SSN, IBAN** | Only the last digits show, such as `••••2222` |
| **CSVs: JSON values, such as trashed records** | The same rules, applied inside the JSON |
| **CSVs: where files' originals are** | `Location` and `MovedTo` in `FileSources` read `[withheld]`, unless `LIVE_DATABASE_BACKUP_INCLUDE_FILE_SOURCES` is `true` |
| **Saved view filters** | A filter on a hidden column gets that column's rule |
| **Logs and terminal output** | Counts, file names and folder paths; no stored values |
| **The API response** | Counts and names; no paths and no stored values |
| **The SQLite snapshot** | **Everything the database holds, unmasked and not encrypted** |

- **Limit:** the rules work from column and field names. A password typed into a notes field is exported as written.
- **File access:** folders are readable only by your Mac user (`0700`, files `0600`). An off-Mac folder follows that service's own sharing settings, so keep it private.

## Off-Mac copy

**Decided (owner, 22 Dec 2026, [#579](https://github.com/GemsForge/GemsForgeAPI/issues/579)):** the copy goes to a Google Drive folder. The backup copies the snapshot and manifest, not the CSVs, into a folder that Google Drive for desktop syncs, then compares SHA-256 values.

- **Turn it on:** create the folder, then set `LIVE_DATABASE_BACKUP_OFFSITE_DIRECTORY_PROD` to its full path in `.env`. Empty means no copy.
- **Never created for you:** if the folder is missing, for example because Drive isn't running, the backup says so instead of writing somewhere that doesn't sync.
- **Not checked:** the backup confirms the file in the synced folder, not Drive's upload to the cloud. Check Drive's own status for that.

## How many are kept

`LIVE_DATABASE_BACKUP_KEEP` sets how many full backups to keep for each environment, in each place (default 14, at least 1).

- **Only its own folders:** clean-up removes a folder only when its name, manifest and exact file contents match a finished full backup for the same environment. Migration backups and anything you add or change are left alone.
- **Never the newest:** the backup just made, and any newer one, is always kept, and nothing is removed when a backup fails.
- **Left over:** a crash can leave a folder ending in `.partial`. It is never counted or removed automatically; delete it yourself.

## Nightly job

**Preview, which changes nothing:** prints the launchd job.

```bash
Scripts/gemlife nightly-job --environment prod --time 03:00
```

**Install:** add `--install`, from the main checkout after a release build. It saves the job to `~/Library/LaunchAgents` and loads it; the output shows how to run it once and how to remove it.

- **Settings:** the job stores no database path. It reads `.env` at each run, so `DATABASE_PATH_PROD` and `LIVE_DATABASE_BACKUP_DIRECTORY_PROD` must be set there.
- **Asleep at 03:00:** launchd runs the job when the Mac wakes. A Mac that is off skips that night.
- **Permission:** macOS may ask to let the job use the synced folder. Run it once by hand after installing.
- **Log:** `~/Library/Logs/GemLife/backup-prod.log`.

## Configuration

| Setting | Meaning |
|---|---|
| `LIVE_DATABASE_BACKUP_DIRECTORY`, `…_FIT`, `…_PROD` | Local backup folder. Create it first, outside the repository |
| `LIVE_DATABASE_BACKUP_OFFSITE_DIRECTORY`, `…_FIT`, `…_PROD` | Synced folder for the off-Mac copy; optional |
| `LIVE_DATABASE_BACKUP_KEEP` | How many full backups to keep; default 14 |
| `LIVE_DATABASE_BACKUP_INCLUDE_FILE_SOURCES` | `true` shows files' paths and links in the CSVs; default `false`. The `.sqlite` file always holds them, because it is what a restore needs |

**Restore:** follow "Rollback and restore" in [the database promotion workflow](Database-Promotion-Workflow.md), using the `.sqlite` file from the folder. CSVs are for reading, not restoring.
