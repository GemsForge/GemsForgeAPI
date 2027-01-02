#!/usr/bin/env bash
# Deploys Gem Life to its server, or rolls it back, from the owner's Mac (#802).
#
#   deploy/oci/deploy.sh <ssh-host> --env fit|prod [--commit <sha>]
#   deploy/oci/deploy.sh <ssh-host> --env fit|prod --rollback
#
# <ssh-host> is a name from ~/.ssh/config; no address belongs in this repository.
# It ships the bundle that CI built and tested for the commit: the newest on `staging` for fit, and
# on `master` for prod. It needs `gh`, signed in. See docs/Hosting.md.
set -euo pipefail

usage() { sed -n '4,5s/^# \{0,1\}//p' "$0" >&2; exit 2; }
fail() { echo "$*" >&2; exit 1; }
host="${1:-}"; [[ -n "$host" && "$host" != -* ]] || usage
shift
env_name=""; commit=""; rollback=false
while (($#)); do
  case "$1" in
    --env) env_name="${2:-}"; shift 2 || usage ;;
    --commit) commit="${2:-}"; shift 2 || usage ;;
    --rollback) rollback=true; shift ;;
    *) usage ;;
  esac
done
[[ "$env_name" == fit || "$env_name" == prod ]] || usage
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if $rollback; then
  exec ssh "$host" "sudo bash -s -- rollback $env_name" < "$here/host-release.sh"
fi

branch=staging; [[ "$env_name" == fit ]] || branch=master
git -C "$here" fetch --quiet origin "$branch"
commit="$(git -C "$here" rev-parse --verify --quiet "${commit:-origin/$branch}^{commit}")" || fail "There is no such commit here."
git -C "$here" merge-base --is-ancestor "$commit" "origin/$branch" || fail "Refused: ${commit:0:12} isn't on $branch."

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cd "$here"
run="$(gh run list --workflow server-bundle.yml --commit "$commit" --branch "$branch" --event push --status success --limit 1 --json databaseId --jq '.[0].databaseId // empty')"
[[ -n "$run" ]] || fail "CI has no finished bundle for ${commit:0:12} on $branch. Check the 'Server bundle' workflow."
gh run download "$run" --name gemlife-server-linux-x86_64 --dir "$work"
[[ "$(tar -xzOf "$work/gemlife-server.tar.gz" ./COMMIT)" == "$commit" ]] || fail "The bundle is for another commit."

checksum="$(shasum -a 256 "$work/gemlife-server.tar.gz" | cut -d' ' -f1)"
release="${commit:0:12}-$(date -u +%Y%m%dT%H%M%SZ)"
remote="/tmp/gemlife-$release.tar.gz"
echo "Deploying ${commit:0:12} from $branch to $host ($env_name)."
scp -q "$work/gemlife-server.tar.gz" "$host:$remote"
# shellcheck disable=SC2029  # These values are ours and are meant to be filled in here.
ssh "$host" "sudo bash -s -- deploy $env_name $release $remote $checksum" < "$here/host-release.sh"
