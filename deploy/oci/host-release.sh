#!/usr/bin/env bash
# Runs on the server as root, sent there by deploy.sh (#802).
#
#   host-release.sh deploy <fit|prod> <release-name> <bundle.tar.gz> <sha256>
#   host-release.sh rollback <fit|prod>
#
# /opt/gemlife/current points at the running release and /opt/gemlife/previous at the one before it.
set -euo pipefail

# The whole script is one block, so bash reads it all before a command inside can touch its input.
{

root=/opt/gemlife
action="${1:-}"; expected="${2:-}"; release="${3:-}"; bundle="${4:-}"; checksum="${5:-}"
fail() { echo "$*" >&2; exit 1; }
[[ -z "$bundle" ]] || trap 'rm -f -- "$bundle"' EXIT

[[ $EUID -eq 0 ]] || fail "Run as root."
[[ -f /etc/gemlife/host-env ]] || fail "Refused: this server isn't set up. Run bootstrap-host.sh first."
host_env="$(cat /etc/gemlife/host-env)"
[[ "$host_env" == "$expected" ]] || fail "Refused: this server is '$host_env', not '$expected'."

healthy() {
  local _
  for _ in $(seq 1 30); do
    # The process must be ours too, so another program on the port can't answer for it.
    if [[ "$(curl -fs --max-time 3 http://127.0.0.1:8180/health || true)" == ok ]] && systemctl is-active --quiet gemlife-api; then return 0; fi
    sleep 1
  done
  return 1
}
# Replaces the link in one step, so `current` always points at a release.
point() { ln -sfn "$2" "$root/$1.new"; mv -T "$root/$1.new" "$root/$1"; }
target() { readlink -e "$root/$1" 2>/dev/null || true; }
start() { systemctl reset-failed gemlife-api 2>/dev/null || true; systemctl restart gemlife-api; }

if [[ "$action" == rollback ]]; then
  current="$(target current)"; previous="$(target previous)"
  [[ -n "$previous" ]] || fail "There is no previous release to go back to."
  point current "$previous"
  [[ -z "$current" ]] || point previous "$current"
  start
  healthy || fail "The previous release isn't healthy. See: sudo journalctl -u gemlife-api -n 100"
  echo "Rolled back to $(basename "$previous")."
  exit 0
fi

[[ "$action" == deploy ]] || fail "Unknown action '$action'."
[[ "$release" =~ ^[0-9a-f]{12}-[0-9]{8}T[0-9]{6}Z$ ]] || fail "Unexpected release name."
[[ -f /etc/gemlife/gemlife.env ]] || fail "Refused: /etc/gemlife/gemlife.env is missing."
grep -qx "GEMLIFE_ENVIRONMENT=$host_env" /etc/gemlife/gemlife.env || fail "Refused: gemlife.env must say GEMLIFE_ENVIRONMENT=$host_env."
! grep -qE '^[A-Z0-9_]+=<.*>$' /etc/gemlife/gemlife.env || fail "Refused: gemlife.env still has a <placeholder>."
echo "$checksum  $bundle" | sha256sum --check --quiet || fail "Refused: the bundle doesn't match its checksum."

old="$(target current)"
if systemctl is-failed --quiet gemlife-offsite; then
  echo "Warning: the last copy of the backups to R2 failed. See: sudo journalctl -u gemlife-offsite -n 50" >&2
fi
if [[ -n "$old" && -e "/var/lib/gemlife/GemLife_DB_$host_env.sqlite" ]]; then
  systemctl start gemlife-backup.service || fail "The backup failed, so nothing was changed. See: sudo journalctl -u gemlife-backup -n 50"
fi

new="$root/releases/$release"
mkdir "$new"
tar -C "$new" --no-same-owner -xzf "$bundle"
chown -R root:root "$new"
chmod -R u=rwX,go=rX "$new"
point current "$new"
start

if healthy; then
  # Recorded only now, so a failed deploy never changes where a rollback goes.
  [[ -z "$old" ]] || point previous "$old"
  systemctl enable --quiet --now gemlife-backup.timer
  keep=" $(target current) $(target previous) "
  find "$root/releases" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' | sort -rn | tail -n +6 | cut -d' ' -f2- | while IFS= read -r folder; do
    [[ "$keep" == *" $folder "* ]] || rm -rf -- "$folder"
  done
  echo "Release $release is running."
  exit 0
fi

echo "Release $release isn't healthy." >&2
journalctl -u gemlife-api -n 20 --no-pager -o cat >&2 || true
if [[ -n "$old" ]]; then
  point current "$old"
  start
  if healthy; then echo "Went back to $(basename "$old")." >&2; else echo "Going back to $(basename "$old") failed too." >&2; fi
else
  systemctl stop gemlife-api
  rm -f "$root/current"
  echo "There was no earlier release, so the API is stopped." >&2
fi
rm -rf -- "$new"
exit 1
}
