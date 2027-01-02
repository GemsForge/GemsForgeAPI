#!/usr/bin/env bash
# Rehearses the whole server on a throwaway CI machine with synthetic data (#802): setup, deploy,
# a broken release, rollback, backup, the encrypted copy off the server, and restore. It takes over the machine, so it runs only in CI.
#
#   deploy/oci/rehearse.sh <gemlife-server.tar.gz>
# shellcheck disable=SC2024  # The redirected scripts are readable without sudo.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true ]] || { echo "This takes over the machine it runs on. CI only." >&2; exit 1; }

bundle="$(readlink -f "$1")"
here="$(cd "$(dirname "$0")" && pwd)"
live=/var/lib/gemlife/GemLife_DB_fit.sqlite
api=http://127.0.0.1:8180
ok() { echo "✓ $*"; }
fail() { echo "✗ $*" >&2; sudo journalctl -u gemlife-api -u gemlife-backup -u gemlife-offsite -n 60 --no-pager -o cat >&2 || true; exit 1; }
refused() { # <expected text> <command...>
  local expected="$1" output; shift
  if output="$("$@" 2>&1)"; then fail "This should have been refused: $*"; fi
  grep -qF -- "$expected" <<<"$output" || fail "Refused for another reason: $output"
}
second=0
deploy() { # <bundle> [environment] [checksum]
  local copy release
  second=$((second + 1))
  release="$(printf '%012x-20260101T%06dZ' "$second" "$second")"
  copy="$(mktemp)"; cp "$1" "$copy"
  sudo bash -s -- deploy "${2:-fit}" "$release" "$copy" "${3:-$(sha256sum "$copy" | cut -d' ' -f1)}" < "$here/host-release.sh"
}
running() { basename "$(readlink -e /opt/gemlife/current)"; }
sign_in() {
  curl -fsS "$api/auth/local" -H 'Content-Type: application/json' \
    -d '{"username":"rehearsal","password":"synthetic-password"}' -o /dev/null
}
eventually() { # <what> <command...>  Waits up to two minutes, because the copy starts after the backup ends.
  local what="$1" _; shift
  for _ in $(seq 1 120); do if "$@"; then return 0; fi; sleep 1; done
  fail "This didn't happen: $what."
}
copy_failed() { sudo systemctl is-failed --quiet gemlife-offsite; }
copy_done() { [[ "$(systemctl show -p ActiveState --value gemlife-offsite)" == inactive ]] && [[ -f "$bucket/fit/files/$archive.age" ]]; }
copy_log() { sudo journalctl --sync; sudo journalctl -u gemlife-offsite -n 8 --no-pager -o cat; }
setting() { sudo sed -i "s|^$1=.*|$1=$2|" /etc/gemlife/gemlife.env; } # <name> <value>
local_backups() { sudo ls /var/backups/gemlife/database /var/backups/gemlife/files; }
sessions() { sudo sqlite3 "$live" 'SELECT COUNT(*) FROM "AuthenticationSessions";'; }

sudo GEMLIFE_SKIP_UPGRADE=true "$here/bootstrap-host.sh" fit
refused "already 'fit'" sudo "$here/bootstrap-host.sh" prod
ok "Setup works once per environment"

refused "gemlife.env is missing" deploy "$bundle"
sudo cp /etc/gemlife/gemlife.env.example /etc/gemlife/gemlife.env
refused "still has a <placeholder>" deploy "$bundle"
sudo sed -i -e 's/<username>/rehearsal/' -e 's/<new-password>/synthetic-password/' -e 's/<account-id>/synthetic-account/' /etc/gemlife/gemlife.env
# A stand-in for Cloudflare R2, which stays off for now. The key pair and the token are thrown away.
r2="$(mktemp -d)"; bucket="$r2/data/gemlife-backups"; mkdir -p "$bucket"
r2_secret=synthetic-r2-secret
age-keygen -o "$r2/owner.key" 2>/dev/null
age-keygen -o "$r2/other.key" 2>/dev/null
refused "still has a <placeholder>" deploy "$bundle"
setting R2_BUCKET gemlife-backups
setting R2_ENDPOINT http://127.0.0.1:9900
setting R2_ACCESS_KEY_ID synthetic-r2-id
printf '%s\n' "$r2_secret" | sudo python3 -I -c '
import sys
path, secret = "/etc/gemlife/gemlife.env", sys.stdin.readline().strip()
text = open(path).read().replace("<secret-access-key>", secret)
open(path, "w").write(text)'
setting BACKUP_PUBLIC_KEY "$(age-keygen -y "$r2/owner.key")"
refused "not 'prod'" deploy "$bundle" prod
refused "doesn't match its checksum" deploy "$bundle" fit "$(printf '0%.0s' {1..64})"
ok "Unsafe deploys are refused"

# Notes every command line on this machine from here on, to look for secrets in at the end.
while [[ ! -e "$r2/stop" ]]; do ps -eww -o args=; sleep 0.05; done | awk '!seen[$0]++' > "$r2/commands" &
watcher=$!
trap 'touch "$r2/stop"' EXIT

deploy "$bundle"; first="$(running)"
sudo -u gemlife sqlite3 "$live" 'VACUUM;'
sudo gemlife-admin bootstrap-legacy-database --confirm-database-filename GemLife_DB_fit.sqlite | grep -F 'Status: updated-and-verified'
sign_in
[[ "$(curl -fsS -o /dev/null -w '%{http_code}' "$api/app/")" == 200 ]] || fail "The Console doesn't load."
[[ "$(curl -s -o /dev/null -w '%{http_code}' "$api/file-metadata")" == 401 ]] || fail "An unsigned request wasn't refused."
ok "The first release runs, signs in and serves the Console"

[[ "$(sudo ss -Hltn 'sport = :8180' | awk '{print $4}')" == 127.0.0.1:8180 ]] || fail "The API listens beyond this machine."
[[ "$(ps -o user= -p "$(systemctl show -p MainPID --value gemlife-api)")" == gemlife ]] || fail "The API runs as another user."
if sudo -u gemlife cat /etc/gemlife/gemlife.env >/dev/null 2>&1; then fail "The service user can read the settings file."; fi
if sudo -u gemlife touch /opt/gemlife/current/x 2>/dev/null; then fail "The service user can change its own code."; fi
api_settings="$(sudo cat "/proc/$(systemctl show -p MainPID --value gemlife-api)/environ" | tr '\0' '\n')"
if grep -q '^R2_.*KEY' <<<"$api_settings"; then fail "The API has the R2 token."; fi
ok "The API is private and can't change itself"

deploy "$bundle"; good="$(running)"
[[ "$good" != "$first" ]] || fail "The second release isn't running."
[[ -n "$(sudo find /var/backups/gemlife/database -name manifest.json)" ]] || fail "The deploy made no backup."

broken="$(mktemp -d)"
tar -C "$broken" -xzf "$bundle"
printf '#!/bin/sh\necho "synthetic failure"\nexit 1\n' > "$broken/GemsForgeAPI"
tar -C "$broken" -czf "$broken.tar.gz" .
refused "Went back to $good" deploy "$broken.tar.gz"
[[ "$(running)" == "$good" && "$(curl -fsS "$api/health")" == ok ]] || fail "The good release isn't back."
ok "A broken release undoes itself"

sudo bash -s -- rollback fit < "$here/host-release.sh"
[[ "$(running)" == "$first" ]] || fail "The rollback went to the wrong release."
ok "Rollback goes to the release before"

eventually "the copy fails while R2 can't be reached" copy_failed
[[ "$(systemctl show -p Result --value gemlife-backup)" == success ]] || fail "The failed copy failed the backup too."
ok "With R2 down, deploys and rollback work and the copy shows as failed"

# rclone's own S3 server, pinned. It checks the request signatures, as R2 does.
rclone_zip=rclone-v1.76.1-linux-amd64
curl -fsSL --retry 3 "https://downloads.rclone.org/v1.76.1/$rclone_zip.zip" -o "$r2/rclone.zip"
echo "76e009a1d5d9325eeec3f9e0f6140c48f7b06a8cc66cec4d8ce8f1024ffa6c31  $r2/rclone.zip" | sha256sum --check --quiet
unzip -q "$r2/rclone.zip" -d "$r2"
RCLONE_AUTH_KEY="\"synthetic-r2-id,$r2_secret\"" "$r2/$rclone_zip/rclone" serve s3 --addr 127.0.0.1:9900 "$r2/data" >"$r2/server.log" 2>&1 &
stand_in=$!
trap 'touch "$r2/stop"; kill "$stand_in" 2>/dev/null || true' EXIT
for _ in $(seq 1 30); do
  if ! kill -0 "$stand_in" 2>/dev/null; then
    cat "$r2/server.log" >&2
    fail "The stand-in for R2 exited."
  fi
  if curl -s -o /dev/null http://127.0.0.1:9900/; then break; fi
  sleep 1
done
curl -s -o /dev/null http://127.0.0.1:9900/ || fail "The stand-in for R2 didn't start."

echo "before" | sudo -u gemlife tee /var/lib/gemlife/files/note.txt >/dev/null
before="$(sessions)"
sudo systemctl start gemlife-backup
backup="$(sudo find /var/backups/gemlife/database -mindepth 1 -maxdepth 1 -type d -name 'gemlife-backup-fit-*' ! -name '*.partial' -printf '%f\n' | sort | tail -1)"
archive="$(sudo find /var/backups/gemlife/files -maxdepth 1 -type f -name 'gemlife-files-*.tar.gz' -printf '%f\n' | sort | tail -1)"
sign_in
echo "after" | sudo -u gemlife tee /var/lib/gemlife/files/note.txt >/dev/null
[[ "$(sessions)" == $((before + 1)) ]] || fail "The change after the backup wasn't saved."
eventually "the bucket gets the copy" copy_done
local_backups > "$r2/kept"
while IFS= read -r name; do
  [[ -f "$bucket/fit/database/$name.tar.gz.age" ]] || fail "The bucket misses $name."
done < <(sudo find /var/backups/gemlife/database -mindepth 1 -maxdepth 1 -type d -name 'gemlife-backup-fit-*' ! -name '*.partial' -printf '%f\n')
while IFS= read -r name; do
  [[ -f "$bucket/fit/files/$name.age" ]] || fail "The bucket misses $name."
done < <(sudo find /var/backups/gemlife/files -maxdepth 1 -type f -name 'gemlife-files-*.tar.gz' -printf '%f\n')
while IFS= read -r copy; do
  [[ "$(head -c 21 "$copy")" == age-encryption.org/v1 ]] || fail "$copy isn't encrypted."
done < <(find "$bucket" -type f)
sudo systemctl start gemlife-offsite
grep -qF '(0 sent now)' <<<"$(copy_log)" || fail "A second run sent the same copies again."
ok "The next copy sends everything the bucket missed, encrypted, and only once"

sudo gemlife-restore --check "$backup"
[[ "$(sessions)" == $((before + 1)) ]] || fail "--check changed the live database."
# As if the server's own backups were lost: only what comes back from the bucket is restored.
export R2_BUCKET=gemlife-backups R2_ENDPOINT=http://127.0.0.1:9900 R2_ACCESS_KEY_ID=synthetic-r2-id R2_SECRET_ACCESS_KEY="$r2_secret"
listed="$("$here/fetch-offsite.sh" list fit)"
[[ "$listed" == *"$backup"* && "$listed" == *"$archive"* ]] || fail "The list misses the new backup."
refused "no identity matched" "$here/fetch-offsite.sh" get fit "$r2/other.key" "$r2/wrong" "$backup" "$archive"
[[ -z "$(find "$r2/wrong" -type f)" ]] || fail "The wrong key left files behind."
"$here/fetch-offsite.sh" get fit "$r2/owner.key" "$r2/fetched" "$backup" "$archive"
unset R2_BUCKET R2_ENDPOINT R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY
sudo rm -r "/var/backups/gemlife/database/$backup" "/var/backups/gemlife/files/$archive"
sudo cp -r "$r2/fetched/database/$backup" /var/backups/gemlife/database/
sudo cp "$r2/fetched/files/$archive" /var/backups/gemlife/files/
sudo chown -R gemlife:gemlife /var/backups/gemlife
sudo gemlife-restore "$backup" --files "$archive"
curl -fsS --retry 20 --retry-delay 1 --retry-connrefused "$api/health" >/dev/null
[[ "$(sessions)" == "$before" && "$(sudo cat /var/lib/gemlife/files/note.txt)" == before ]] || fail "The restore didn't bring the data back."
sign_in
ok "A copy from the bucket brings back the rows and files"

private="$(grep '^AGE-SECRET-KEY' "$r2/other.key")"
public="$(age-keygen -y "$r2/owner.key")"
setting BACKUP_PUBLIC_KEY ""
if sudo systemctl start gemlife-offsite 2>/dev/null; then fail "A copy without a key looked fine."; fi
grep -qF 'gemlife.env: BACKUP_PUBLIC_KEY' <<<"$(copy_log)" || fail "The missing setting isn't named."
sudo systemctl start gemlife-backup || fail "A backup needs the R2 settings."
touch "$r2/stop"; wait "$watcher"
printf '%s\n' "BACKUP_PUBLIC_KEY=$private" | sudo tee -a /etc/gemlife/gemlife.env >/dev/null
if sudo systemctl start gemlife-offsite 2>/dev/null; then fail "A private key on the server looked fine."; fi
grep -qF 'holds a private key' <<<"$(copy_log)" || fail "The private key was refused for another reason."
sudo sed -i '/^BACKUP_PUBLIC_KEY=AGE/d' /etc/gemlife/gemlife.env
setting BACKUP_PUBLIC_KEY "$public"
[[ "$(comm -23 <(sort "$r2/kept") <(local_backups | sort))" == "" ]] || fail "A failed copy removed a local backup."
ok "A copy that isn't set up right fails, says why, and removes nothing"

sudo journalctl --no-pager -o cat > "$r2/journal"
for secret in "$r2_secret" AGE-SECRET-KEY-; do
  if grep -qF -- "$secret" "$r2/journal" "$r2/commands"; then fail "A secret is in the log or in a command."; fi
done
grep -qF 'rclone lsf' "$r2/commands" || fail "The command check saw nothing of the copy."
ok "No secret is in a log or a command"

sudo mv "$live" "$live.away"
kept="$(sudo ls /var/backups/gemlife/database | wc -l)"
if sudo systemctl start gemlife-backup 2>/dev/null; then fail "A backup without a database looked fine."; fi
[[ "$(sudo ls /var/backups/gemlife/database | wc -l)" == "$kept" ]] || fail "A failed backup removed an earlier one."
sudo systemctl is-failed --quiet gemlife-backup || fail "The failed backup doesn't show as failed."
ok "A failed backup shows as failed and keeps the earlier ones"
