#!/usr/bin/env bash

# Start the Vapor API, React Console and native Gem Life host together.
set -Eeuo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

exported_environment="${GEMLIFE_ENVIRONMENT:-}"

# Load values from the ignored local .env without replacing explicit exports.
if [[ -f "$repository_root/.env" ]]; then
  while IFS='=' read -r key value; do
    key="${key#export }"
    [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    [[ -n "${!key+x}" ]] && continue
    value="${value%$'\r'}"
    if [[ "$value" == \"*\" && "$value" == *\" ]]; then
      value="${value:1:${#value}-2}"
    elif [[ "$value" == \'*\' && "$value" == *\' ]]; then
      value="${value:1:${#value}-2}"
    fi
    export "$key=$value"
  done < "$repository_root/.env"
fi

# Development always runs on the dev database; production is for everyday use (owner decision, 1 Jan 2027).
# A database named in .env is for packaged runs. One named on the command line was asked for, so it stops the run.
if [[ "${GEM_LIFE_PRODUCTION:-0}" == "1" ]]; then
  default_api_port=8180
else
  default_api_port=8181
  asked_for="$(printf '%s' "$exported_environment" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')"
  if [[ "$asked_for" == "fit" || "$asked_for" == "prod" ]]; then
    echo "Development runs use the dev database, not ${asked_for}. Add GEM_LIFE_PRODUCTION=1 to open the packaged app on ${asked_for}." >&2
    exit 1
  fi
  if [[ -z "$exported_environment" ]]; then export GEMLIFE_ENVIRONMENT=dev; fi
fi

# The API reads the path of the selected environment, so that is the one required here (#737).
database_environment="$(printf '%s' "${GEMLIFE_ENVIRONMENT:-dev}" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')"
case "$database_environment" in
  dev) database_path_key="DATABASE_PATH" ;;
  fit) database_path_key="DATABASE_PATH_FIT" ;;
  prod) database_path_key="DATABASE_PATH_PROD" ;;
  *)
    echo "GEMLIFE_ENVIRONMENT must be dev, fit or prod; received '${GEMLIFE_ENVIRONMENT:-}'." >&2
    exit 1
    ;;
esac
if [[ -z "${!database_path_key:-}" ]]; then
  echo "${database_path_key} is required for the ${database_environment} database. Export it before starting Gem Life." >&2
  exit 1
fi

api_host="127.0.0.1"
if [[ -n "${API_HOST+x}" ]]; then api_host="$API_HOST"; fi
requested_api_port="${API_PORT:-$default_api_port}"
api_port=""
api_port_file="$repository_root/.build/gemlife-api-port"
temp_root="${TMPDIR:-/tmp}"
port_lock_dir="${temp_root%/}/gemlife-api-port-allocation.lock"
port_lock_owned=0
api_pid=""
console_pid=""
host_pid=""

acquire_port_lock() {
  local attempt
  for attempt in {1..600}; do
    if mkdir "$port_lock_dir" 2>/dev/null; then
      port_lock_owned=1
      printf '%s\n' "$$" > "$port_lock_dir/pid"
      return 0
    fi
    if [[ -f "$port_lock_dir/pid" ]]; then
      local lock_pid
      lock_pid="$(<"$port_lock_dir/pid")"
      if [[ "$lock_pid" =~ ^[1-9][0-9]*$ ]] && ! kill -0 "$lock_pid" 2>/dev/null; then
        rm -f "$port_lock_dir/pid"
        rmdir "$port_lock_dir" 2>/dev/null || true
      fi
    fi
    sleep 0.1
  done
  echo "Timed out waiting for another local Gem Life API to claim its port." >&2
  return 1
}

release_port_lock() {
  if [[ "$port_lock_owned" == "1" ]]; then
    if [[ -f "$port_lock_dir/pid" && "$(<"$port_lock_dir/pid")" == "$$" ]]; then
      rm -f "$port_lock_dir/pid"
    fi
    rmdir "$port_lock_dir" 2>/dev/null || true
    port_lock_owned=0
  fi
}

# Asks a process to stop, and forces it after 10 seconds so a stuck one can't hang the shutdown (#737).
# The tests shorten the limit with GEM_LIFE_STOP_TIMEOUT_SECONDS.
stop_timeout_seconds="${GEM_LIFE_STOP_TIMEOUT_SECONDS:-10}"
[[ "$stop_timeout_seconds" =~ ^[1-9][0-9]*$ ]] || stop_timeout_seconds=10

stop_process() {
  local pid="$1"
  local checks=$((stop_timeout_seconds * 10))

  kill "$pid" 2>/dev/null || return 0
  while kill -0 "$pid" 2>/dev/null; do
    if [[ "$checks" -le 0 ]]; then
      say "Process $pid did not stop within ${stop_timeout_seconds}s; forcing it."
      kill -KILL "$pid" 2>/dev/null || true
      break
    fi
    checks=$((checks - 1))
    sleep 0.1
  done
  wait "$pid" 2>/dev/null || true
}

stop_process_tree() {
  local pid="$1"
  local child
  local children

  [[ "$pid" =~ ^[1-9][0-9]*$ ]] || return 0
  children="$(pgrep -P "$pid" 2>/dev/null || true)"
  for child in $children; do
    stop_process_tree "$child"
  done

  stop_process "$pid"
}

stop_port_listener() {
  local port="$1"
  local listener_pid
  [[ "$port" =~ ^[1-9][0-9]*$ ]] || return 0
  listener_pid="$(lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)"
  for listener_pid in $listener_pid; do
    if [[ "$listener_pid" =~ ^[1-9][0-9]*$ ]]; then
      # A listener found by port may belong to another process. Never force it to stop.
      kill "$listener_pid" 2>/dev/null || true
    fi
  done
}

# Prints a status line. Once the terminal or pipe is gone (a closed tab, or a reader stopped by the same Ctrl-C), the
# write fails; the rest of the output then goes to /dev/null so cleanup still runs to the end (#724).
say() { printf "%s\n" "$*" 2>/dev/null || exec >/dev/null 2>&1; }

# Stops everything this script started. Takes the exit status to use, or keeps the last command's.
cleanup() {
  local exit_code=$?
  if [[ "$#" -gt 0 ]]; then exit_code="$1"; fi
  # A failed step must not end the cleanup early, and further stop signals (or a closed pipe) can't cut it short.
  set +e
  trap '' INT TERM HUP PIPE
  trap - EXIT

  if [[ -n "$host_pid" ]]; then
    say "Stopping GemLifeHost (pid $host_pid)…"
    stop_process_tree "$host_pid"
  fi

  if [[ -n "$console_pid" ]]; then
    say "Stopping Gem Life Console (pid $console_pid)…"
    stop_process_tree "$console_pid"
  fi

  if [[ -n "$api_pid" ]]; then
    say "Stopping GemsForgeAPI (pid $api_pid)…"
    stop_process_tree "$api_pid"
  fi

  # A signal can arrive after a process starts and before its pid is saved: stop any that is still running (#737).
  local leftover_pid
  for leftover_pid in $(jobs -rp); do
    say "Stopping leftover process (pid $leftover_pid)…"
    stop_process_tree "$leftover_pid"
  done

  if [[ -n "$api_port" ]]; then
    stop_port_listener "$api_port"
  fi

  if [[ -n "$api_port" && -f "$api_port_file" && "$(<"$api_port_file")" == "$api_port" ]]; then
    rm -f "$api_port_file"
  fi
  release_port_lock

  exit "$exit_code"
}

trap cleanup EXIT
# Exit as a shell would after each signal: 128 plus its number.
trap 'cleanup 130' INT
trap 'cleanup 143' TERM
trap 'cleanup 129' HUP

acquire_port_lock
api_port="$(node "$repository_root/Scripts/select-api-port.mjs" "$api_host" "$requested_api_port")"
if [[ "${GEM_LIFE_PRODUCTION:-0}" != "1" ]]; then
  # Only Vite reads this file, so a packaged run never points a development Console at everyday data.
  mkdir -p "$(dirname "$api_port_file")"
  printf '%s\n' "$api_port" > "$api_port_file"
fi
echo "Starting GemsForgeAPI on http://${api_host}:${api_port} with the ${database_environment} database…"
cd "$repository_root"
if [[ "${GEM_LIFE_PRODUCTION:-0}" == "1" ]]; then
  binary_directory="$(swift build -c release --show-bin-path)"
  export GEM_LIFE_ASSETS_DIRECTORY="${binary_directory}/GemsForgeAPI_GemLifeHost.bundle/Contents/Resources/Console"
  if [[ ! -f "${GEM_LIFE_ASSETS_DIRECTORY}/index.html" ]]; then
    export GEM_LIFE_ASSETS_DIRECTORY="${binary_directory}/GemsForgeAPI_GemLifeHost.bundle/Console"
  fi
  # The host runs from its app bundle, which its desktop widgets belong to (#772). It may be a link to ~/Applications.
  host_binary="$(cd -P "${repository_root}/.build/app/Gem Life.app/Contents/MacOS" 2>/dev/null && pwd)/GemLifeHost" || true
  export GEM_LIFE_CONSOLE_URL="http://127.0.0.1:${api_port}/app/"
  if [[ ! -f "${GEM_LIFE_ASSETS_DIRECTORY}/index.html" || ! -x "${binary_directory}/GemsForgeAPI" || ! -x "${host_binary}" ]]; then
    echo "Production build missing. Run node Scripts/build-gem-life.mjs first." >&2
    exit 1
  fi
  "${binary_directory}/GemsForgeAPI" serve --hostname "127.0.0.1" --port "${api_port}" &
else
  swift run GemsForgeAPI serve --hostname "${api_host}" --port "${api_port}" &
fi
api_pid=$!

api_ready=0
# Swift may need substantially longer than the health-check interval on a
# clean or invalidated build. Keep the selected port reserved while it builds.
for attempt in {1..600}; do
  if ! kill -0 "$api_pid" 2>/dev/null; then break; fi
  if curl --silent --output /dev/null --max-time 1 "http://127.0.0.1:${api_port}/health"; then api_ready=1; break; fi
  sleep 0.1
done
if [[ "$api_ready" != "1" ]]; then
  echo "The local API did not start listening on port ${api_port}. Check the API output above." >&2
  exit 1
fi
release_port_lock

if [[ "${GEM_LIFE_PRODUCTION:-0}" != "1" ]]; then
  console_directory="$repository_root/Console"
  vite_executable="$console_directory/node_modules/.bin/vite"
  console_url="http://127.0.0.1:4173/"

  if ! curl --silent --fail --max-time 1 "$console_url" | grep -q '<title>Gem Life Testing Console</title>'; then
    if [[ ! -x "$vite_executable" ]]; then
      echo "Console dependencies are missing. Run 'cd Console && npm ci', then retry." >&2
      exit 1
    fi
    echo "Starting Gem Life Console on ${console_url}…"
    (
      cd "$console_directory"
      exec ./node_modules/.bin/vite --strictPort
    ) &
    console_pid=$!
  else
    echo "Using the already-running Gem Life Console at ${console_url}."
  fi

  console_ready=0
  for attempt in {1..100}; do
    if [[ -n "$console_pid" ]] && ! kill -0 "$console_pid" 2>/dev/null; then break; fi
    if curl --silent --fail --max-time 1 "$console_url" | grep -q '<title>Gem Life Testing Console</title>'; then
      console_ready=1
      break
    fi
    sleep 0.1
  done
  if [[ "$console_ready" != "1" ]]; then
    echo "The Gem Life Console did not become ready at ${console_url}. Check whether another app is using port 4173." >&2
    exit 1
  fi
fi

echo "Starting GemLifeHost…"
# The host runs in the background and the script waits on it: bash runs a trap only once a foreground command ends,
# but a wait returns as soon as a trapped signal arrives, so Ctrl-C stops everything at once (#724).
if [[ "${GEM_LIFE_PRODUCTION:-0}" == "1" ]]; then
  echo "Stop the API and host with Ctrl-C."
  "${host_binary}" &
else
  echo "Stop the API, Console and host with Ctrl-C."
  swift run GemLifeHost &
fi
host_pid=$!

host_status=0
wait "$host_pid" || host_status=$?
host_pid=""
exit "$host_status"
