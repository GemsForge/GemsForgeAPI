#!/usr/bin/env bash
# Sends encrypted copies of the server's backups to a private Cloudflare R2 bucket (#826).
# Run by gemlife-offsite.service, which starts after each successful backup.
#
# It sends every local backup the bucket doesn't have yet, newest first, so a run that failed is
# caught up by the next one. It encrypts to the owner's public key, so this server can't open a copy.
# It never deletes anything: the bucket's own rules decide how long a copy stays (docs/Hosting.md).
set -euo pipefail
umask 077

fail() { echo "$*" >&2; exit 1; }
backups=/var/backups/gemlife
env_name="${GEMLIFE_ENVIRONMENT:?GEMLIFE_ENVIRONMENT is not set}"

missing=""
for setting in R2_BUCKET R2_ENDPOINT R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY BACKUP_PUBLIC_KEY; do
  [[ -n "${!setting:-}" ]] || missing+=" $setting"
done
[[ -z "$missing" ]] || fail "No copy was sent off this server. Missing in /etc/gemlife/gemlife.env:$missing"
# Never print these values: someone may have pasted the wrong one.
[[ "$BACKUP_PUBLIC_KEY" != *AGE-SECRET-KEY* ]] || fail "Refused: BACKUP_PUBLIC_KEY holds a private key. Make a new key pair; this one has been on the server."
[[ "$BACKUP_PUBLIC_KEY" =~ ^age1[a-z0-9]{58}$ ]] || fail "Refused: BACKUP_PUBLIC_KEY isn't an age public key (age1...)."
[[ "$R2_ENDPOINT" =~ ^(https://|http://127\.0\.0\.1:) ]] || fail "Refused: R2_ENDPOINT must start with https://."

# rclone reads its settings from the environment, so no secret is in a command or a file.
export RCLONE_CONFIG=/dev/null RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare \
  RCLONE_CONFIG_R2_REGION=auto RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true \
  RCLONE_CONFIG_R2_ENDPOINT="$R2_ENDPOINT" RCLONE_CONFIG_R2_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" \
  RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
present="$(rclone lsf --recursive --files-only "r2:$R2_BUCKET")" || fail "The R2 bucket can't be read, so no copy was sent."

sent=0
send() { # <object name> <command that writes the plain data>
  local object="$1"; shift
  if grep -qxF -- "$object" <<<"$present"; then return; fi
  # Encrypted in full before the upload starts, so a failed step can't leave half a copy in the bucket.
  "$@" | age --encrypt --recipient "$BACKUP_PUBLIC_KEY" > "$work/copy.age"
  rclone copyto "$work/copy.age" "r2:$R2_BUCKET/$object"
  sent=$((sent + 1))
  echo "Sent: $object"
}

# Names hold a fixed-format time, so sorting by name sorts by age. A folder still being written ends in .partial.
databases="$(find "$backups/database" -mindepth 1 -maxdepth 1 -type d -name "gemlife-backup-$env_name-*" ! -name '*.partial' -printf '%f\n' | sort -r)"
archives="$(find "$backups/files" -maxdepth 1 -type f -name 'gemlife-files-*.tar.gz' -printf '%f\n' | sort -r)"
[[ -n "$databases" && -n "$archives" ]] || fail "There is no backup to send."

# The snapshot and its manifest are what a restore needs. The CSVs are only for reading, so they stay here.
for name in $databases; do
  send "$env_name/database/$name.tar.gz.age" tar -C "$backups/database" --exclude="$name/csv" -czf - "$name"
done
for name in $archives; do
  send "$env_name/files/$name.age" cat "$backups/files/$name"
done
echo "The bucket has every backup on this server ($sent sent now)."
