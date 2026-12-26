#!/usr/bin/env bash
# Checks or restores a Gem Life backup on the server (#802).
#
#   sudo gemlife-restore --check <backup-folder-name>
#   sudo gemlife-restore <backup-folder-name> [--files <archive-name>]
#
# --check restores into a scratch folder and compares every table's row count with the backup's list.
# Without it, the backup replaces the live database after the same check. The API stops for that time.
# Nothing is deleted: the database and files it replaces move to /var/lib/gemlife/replaced-<time>.
set -euo pipefail
umask 077

fail() { echo "$*" >&2; exit 1; }
[[ $EUID -eq 0 ]] || fail "Run with sudo."
check_only=false; files=""
if [[ "${1:-}" == --check ]]; then check_only=true; shift; fi
name="${1:-}"; [[ $# -eq 0 ]] || shift
if [[ "${1:-}" == --files ]]; then files="${2:-}"; [[ -n "$files" ]] || fail "Name the archive after --files."; shift 2; fi
[[ $# -eq 0 && "$name" =~ ^[A-Za-z0-9-]+$ ]] || { sed -n '4,5s/^# \{0,1\}//p' "$0" >&2; exit 2; }

env_name="$(cat /etc/gemlife/host-env)"
folder="/var/backups/gemlife/database/$name"
live="/var/lib/gemlife/GemLife_DB_$env_name.sqlite"
[[ -f "$folder/manifest.json" ]] || fail "There is no backup named $name."

scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
python3 -I - "$folder" "$env_name" "$scratch/restored.sqlite" <<'PY'
import hashlib, json, shutil, sqlite3, sys
from pathlib import Path

folder, environment, target = Path(sys.argv[1]), sys.argv[2], sys.argv[3]
manifest = json.loads((folder / "manifest.json").read_text())
if manifest["environment"] != environment:
    sys.exit(f"Refused: this backup is from {manifest['environment']}, and this server is {environment}.")
snapshot = folder / Path(manifest["snapshotFileName"]).name
expected = next(f["sha256"] for f in manifest["files"] if f["path"] == manifest["snapshotFileName"])
shutil.copyfile(snapshot, target)
with open(target, "rb") as copy:
    if hashlib.file_digest(copy, "sha256").hexdigest() != expected:
        sys.exit("Refused: the snapshot doesn't match its checksum.")
database = sqlite3.connect(target)
if database.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
    sys.exit("Refused: the snapshot is damaged.")
rows = 0
for table in manifest["tables"]:
    quoted = '"' + table["name"].replace('"', '""') + '"'
    count = database.execute(f"SELECT COUNT(*) FROM {quoted}").fetchone()[0]
    if count != table["rowCount"]:
        sys.exit(f"Refused: {table['name']} has {count} rows, and the backup lists {table['rowCount']}.")
    rows += count
database.close()
print(f"Checked: {len(manifest['tables'])} tables and {rows} rows match the backup's list.")
PY
if [[ -n "$files" ]]; then
  [[ "$files" =~ ^gemlife-files-[0-9TZ]+\.tar\.gz$ && -f "/var/backups/gemlife/files/$files" ]] || fail "There is no file archive named $files."
  mkdir "$scratch/files"
  tar -C "$scratch/files" --no-same-owner -xzf "/var/backups/gemlife/files/$files"
fi
if $check_only; then exit 0; fi

aside="/var/lib/gemlife/replaced-$(date -u +%Y%m%dT%H%M%SZ)"
install -d -o gemlife -g gemlife -m 0700 "$aside"
# Prepare next to the live files first, so the swap itself is only renames.
install -o gemlife -g gemlife -m 0600 "$scratch/restored.sqlite" "$live.restoring"
if [[ -n "$files" ]]; then
  cp -a "$scratch/files" /var/lib/gemlife/files.restoring
  chown -R gemlife:gemlife /var/lib/gemlife/files.restoring
fi

systemctl stop gemlife-api
# The journal files belong to the old database and would damage the restored one.
for file in "$live" "$live-wal" "$live-shm" "$live-journal"; do
  if [[ -e "$file" ]]; then mv "$file" "$aside/"; fi
done
mv "$live.restoring" "$live"
if [[ -n "$files" ]]; then
  mv /var/lib/gemlife/files "$aside/files"
  mv /var/lib/gemlife/files.restoring /var/lib/gemlife/files
fi
systemctl start gemlife-api
echo "Restored $name. What it replaced is in $aside; delete that once you're sure."
