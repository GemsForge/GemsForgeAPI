#!/usr/bin/env bash
# Backs up the Gem Life database and the uploaded files (#802). Run by gemlife-backup.service.
#
# The API's own `backup` command writes a verified snapshot and prunes old ones. It covers the
# database only, so the uploaded files go into an archive next to it, named after the same moment.
# gemlife-offsite.service then sends encrypted copies off the server (#826).
# Any failed step ends with an error, and nothing older is removed after one.
set -euo pipefail
umask 077

database="${DATABASE_PATH_PROD:-${DATABASE_PATH_FIT:-}}"
files="${ASSET_DIRECTORY:?ASSET_DIRECTORY is not set}"
archives=/var/backups/gemlife/files
keep="${LIVE_DATABASE_BACKUP_KEEP:-14}"

# SQLite would create a missing database, and the backup of that empty file would look fine.
[[ -s "$database" ]] || { echo "There is no database to back up." >&2; exit 1; }

/opt/gemlife/current/GemsForgeAPI backup

archive="$archives/gemlife-files-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
tar -C "$files" -czf "$archive.partial" .
tar -tzf "$archive.partial" >/dev/null
mv "$archive.partial" "$archive"
echo "Files: $(basename "$archive")"

# Names hold a fixed-format time, so sorting by name sorts by age.
find "$archives" -maxdepth 1 -name 'gemlife-files-*.tar.gz' | sort -r | tail -n "+$((keep + 1))" | while IFS= read -r old; do
  rm -f -- "$old"
done
