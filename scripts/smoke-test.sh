#!/bin/sh
# Start both images with docker-compose.yml, as production does, and call them through the web app.
# Covers what the tests cannot: the Dockerfiles, the migrations on an empty database, the web app's
# rewrite to the API, and the backup at the next start.
#
# Usage: scripts/smoke-test.sh     builds the images first
set -eu
cd -- "$(dirname -- "$0")/.."

export COMPOSE_PROJECT_NAME=urlcompare-smoke
export API_PORT="${SMOKE_API_PORT:-13001}" WEB_PORT="${SMOKE_WEB_PORT:-13000}"
WEB="http://127.0.0.1:$WEB_PORT"

cleanup() {
  code=$?
  [ "$code" = 0 ] || docker compose logs --no-color --tail 100 >&2 || true
  docker compose down --volumes --remove-orphans >/dev/null 2>&1 || true
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

fail() {
  echo "smoke test failed: $1" >&2
  exit 1
}

# expect <description> <path> <text that the answer contains>
expect() {
  body=$(curl -sS -f --max-time 10 "$WEB$2") || fail "$1: request failed"
  case "$body" in
    *"$3"*) echo "$1 -> ok" ;;
    *) fail "$1: unexpected answer: $(printf '%s' "$body" | head -c 300)" ;;
  esac
}

backups() {
  docker compose exec -T api sh -c 'ls /app/db/backups 2>/dev/null' | grep -c '\.db$' || true
}

# --wait: until the health checks in docker-compose.yml pass
docker compose up --build --detach --wait --wait-timeout 120

expect "web page" / '<title>URL Compare'
expect "API through the web app" /api/health '"message":"Good!"'
expect "migrated database" /api/urlsets '"total":0'
[ "$(backups)" = 0 ] || fail "a new database needs no backup"

docker compose restart api
docker compose up --detach --wait --wait-timeout 60
expect "database after a restart" /api/urlsets '"total":0'
[ "$(backups)" = 1 ] || fail "the restart made no backup"
echo "backup at the next start -> ok"

echo "smoke test passed"
