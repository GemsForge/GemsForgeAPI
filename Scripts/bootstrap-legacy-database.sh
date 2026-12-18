#!/usr/bin/env bash

# Load ignored local settings and run the offline database bootstrap.
# PROD also needs GEMLIFE_PROD_MIGRATION_ENABLED=true for the approved session (#650).
set -Eeuo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$repository_root/.env" ]]; then
  while IFS='=' read -r key value; do
    key="${key#export }"
    [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    [[ -n "${!key+x}" ]] && continue
    if [[ "$key" == GEMLIFE_PROD_MIGRATION_ENABLED ]]; then
      echo "Remove GEMLIFE_PROD_MIGRATION_ENABLED from .env; set it only on the approved PROD command." >&2
      exit 2
    fi
    value="${value%$'\r'}"
    if [[ "$value" == \"* && "$value" == *\" ]]; then
      value="${value:1:${#value}-2}"
    elif [[ "$value" == \'* && "$value" == *\' ]]; then
      value="${value:1:${#value}-2}"
    fi
    export "$key=$value"
  done < "$repository_root/.env"
fi

if [[ $# -ne 1 ]]; then
  echo "Usage: Scripts/bootstrap-legacy-database.sh <exact-database-filename>" >&2
  exit 2
fi

cd "$repository_root"
exec swift run GemsForgeAPI bootstrap-legacy-database \
  --confirm-database-filename "$1"
