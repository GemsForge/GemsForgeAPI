#!/usr/bin/env bash
# Rehearses the whole server on a throwaway CI machine with synthetic data (#802): setup, deploy,
# a broken release, rollback, backup and restore. It takes over the machine, so it runs only in CI.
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
fail() { echo "✗ $*" >&2; sudo journalctl -u gemlife-api -u gemlife-backup -n 40 --no-pager -o cat >&2 || true; exit 1; }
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
sessions() { sudo sqlite3 "$live" 'SELECT COUNT(*) FROM "AuthenticationSessions";'; }

sudo GEMLIFE_SKIP_UPGRADE=true "$here/bootstrap-host.sh" fit
refused "already 'fit'" sudo "$here/bootstrap-host.sh" prod
ok "Setup works once per environment"

refused "gemlife.env is missing" deploy "$bundle"
sudo cp /etc/gemlife/gemlife.env.example /etc/gemlife/gemlife.env
refused "still has a <placeholder>" deploy "$bundle"
sudo sed -i -e 's/<username>/rehearsal/' -e 's/<new-password>/synthetic-password/' -e 's/<account-id>/synthetic-account/' /etc/gemlife/gemlife.env
refused "not 'prod'" deploy "$bundle" prod
refused "doesn't match its checksum" deploy "$bundle" fit "$(printf '0%.0s' {1..64})"
ok "Unsafe deploys are refused"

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

echo "before" | sudo -u gemlife tee /var/lib/gemlife/files/note.txt >/dev/null
before="$(sessions)"
sudo systemctl start gemlife-backup
backup="$(sudo ls -1t /var/backups/gemlife/database | head -1)"
archive="$(sudo ls -1 /var/backups/gemlife/files | sort | tail -1)"
sign_in
echo "after" | sudo -u gemlife tee /var/lib/gemlife/files/note.txt >/dev/null
[[ "$(sessions)" == $((before + 1)) ]] || fail "The change after the backup wasn't saved."
sudo gemlife-restore --check "$backup"
[[ "$(sessions)" == $((before + 1)) ]] || fail "--check changed the live database."
sudo gemlife-restore "$backup" --files "$archive"
curl -fsS --retry 20 --retry-delay 1 --retry-connrefused "$api/health" >/dev/null
[[ "$(sessions)" == "$before" && "$(sudo cat /var/lib/gemlife/files/note.txt)" == before ]] || fail "The restore didn't bring the data back."
sign_in
ok "A restore brings back the rows and files"

sudo mv "$live" "$live.away"
kept="$(sudo ls /var/backups/gemlife/database | wc -l)"
if sudo systemctl start gemlife-backup 2>/dev/null; then fail "A backup without a database looked fine."; fi
[[ "$(sudo ls /var/backups/gemlife/database | wc -l)" == "$kept" ]] || fail "A failed backup removed an earlier one."
sudo systemctl is-failed --quiet gemlife-backup || fail "The failed backup doesn't show as failed."
ok "A failed backup shows as failed and keeps the earlier ones"
