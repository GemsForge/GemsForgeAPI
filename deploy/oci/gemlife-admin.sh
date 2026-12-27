#!/usr/bin/env bash
# Runs one Gem Life command on the server, as the service user and with the server's settings (#802).
#
#   sudo gemlife-admin <command> [arguments]
#   sudo gemlife-admin --allow-prod-migration bootstrap-legacy-database --confirm-database-filename GemLife_DB_prod.sqlite
#
# --allow-prod-migration permits a production migration for this one command only.
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run with sudo." >&2; exit 1; }

extra=()
if [[ "${1:-}" == --allow-prod-migration ]]; then
  extra=(--property=Environment=GEMLIFE_PROD_MIGRATION_ENABLED=true)
  shift
fi
[[ $# -gt 0 ]] || { sed -n '4,7s/^# \{0,1\}//p' "$0" >&2; exit 2; }

exec systemd-run --quiet --pipe --wait --collect --service-type=exec \
  --property=User=gemlife --property=Group=gemlife --property=UMask=0077 \
  --property=WorkingDirectory=/opt/gemlife/current \
  --property=EnvironmentFile=/etc/gemlife/gemlife.env \
  --property="UnsetEnvironment=R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY" "${extra[@]}" \
  /opt/gemlife/current/GemsForgeAPI "$@"
