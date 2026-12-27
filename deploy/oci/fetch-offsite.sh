#!/usr/bin/env bash
# Brings an encrypted backup copy back from Cloudflare R2 and opens it, on the owner's Mac (#826).
#
#   deploy/oci/fetch-offsite.sh list fit|prod
#   deploy/oci/fetch-offsite.sh get fit|prod <private-key-file> <folder> <backup> [<archive>]
#
# It needs `age` and `rclone`. It asks for the R2 settings, or reads R2_BUCKET, R2_ENDPOINT,
# R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY if they're set, and saves none of them.
# What it writes to <folder> is your real data, unencrypted. Never run it on the server: the private
# key must not go there.
set -euo pipefail
umask 077

usage() { sed -n '4,5s/^# \{0,1\}//p' "$0" >&2; exit 2; }
fail() { echo "$*" >&2; exit 1; }
action="${1:-}"; env_name="${2:-}"
[[ "$env_name" == fit || "$env_name" == prod ]] || usage
case "$action" in
  list) [[ $# -eq 2 ]] || usage ;;
  get)
    [[ $# -eq 5 || $# -eq 6 ]] || usage
    key="$3"; folder="$4"; backup="$5"; archive="${6:-}"
    [[ -f "$key" ]] || fail "There is no private key file at $key."
    [[ "$backup" =~ ^gemlife-backup-$env_name-[A-Za-z0-9-]+$ ]] || fail "That isn't a $env_name backup name. Use the list command."
    [[ -z "$archive" || "$archive" =~ ^gemlife-files-[0-9TZ]+\.tar\.gz$ ]] || fail "That isn't a file archive name. Use the list command."
    [[ ! -e "$folder/database/$backup" ]] || fail "$folder/database/$backup is already there."
    [[ -z "$archive" || ! -e "$folder/files/$archive" ]] || fail "$folder/files/$archive is already there."
    ;;
  *) usage ;;
esac
for tool in age rclone; do command -v "$tool" >/dev/null || fail "Install $tool first: brew install age rclone"; done

for setting in R2_BUCKET R2_ENDPOINT R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY; do
  if [[ -z "${!setting:-}" ]]; then
    [[ -t 0 ]] || fail "$setting is not set."
    if [[ "$setting" == R2_SECRET_ACCESS_KEY ]]; then read -rsp "$setting: " value; echo; else read -rp "$setting: " value; fi
    printf -v "$setting" '%s' "$value"
  fi
done
export RCLONE_CONFIG=/dev/null RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare \
  RCLONE_CONFIG_R2_REGION=auto RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true \
  RCLONE_CONFIG_R2_ENDPOINT="$R2_ENDPOINT" RCLONE_CONFIG_R2_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" \
  RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"

if [[ "$action" == list ]]; then
  names="$(rclone lsf --recursive --files-only "r2:$R2_BUCKET")"
  sed -n -e "s|^$env_name/database/\(.*\)\.tar\.gz\.age$|\1|p" -e "s|^$env_name/files/\(.*\)\.age$|\1|p" <<<"$names" | sort
  exit 0
fi

mkdir -p "$folder/database" "$folder/files"
# Next to its final place, so finishing is only a rename and a failed run leaves nothing that looks complete.
work="$(mktemp -d "$folder/.fetching.XXXXXX")"
trap 'rm -rf "$work"' EXIT

rclone copyto "r2:$R2_BUCKET/$env_name/database/$backup.tar.gz.age" "$work/database.age"
age --decrypt --identity "$key" --output "$work/database.tar.gz" "$work/database.age"
tar -C "$work" -xzf "$work/database.tar.gz"
python3 -I - "$work/$backup" <<'PY'
import hashlib, json, sys
from pathlib import Path

folder = Path(sys.argv[1])
manifest = json.loads((folder / "manifest.json").read_text())
expected = next(f["sha256"] for f in manifest["files"] if f["path"] == manifest["snapshotFileName"])
digest = hashlib.sha256()
with open(folder / Path(manifest["snapshotFileName"]).name, "rb") as snapshot:
    while block := snapshot.read(1 << 20):
        digest.update(block)
if digest.hexdigest() != expected:
    sys.exit("Refused: the snapshot doesn't match its checksum.")
PY
if [[ -n "$archive" ]]; then
  rclone copyto "r2:$R2_BUCKET/$env_name/files/$archive.age" "$work/files.age"
  age --decrypt --identity "$key" --output "$work/files.tar.gz" "$work/files.age"
  tar -tzf "$work/files.tar.gz" >/dev/null
  mv "$work/files.tar.gz" "$folder/files/$archive"
fi
mv "$work/$backup" "$folder/database/$backup"
echo "Opened and checked: $folder/database/$backup"
[[ -z "$archive" ]] || echo "File archive: $folder/files/$archive"
