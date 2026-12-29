#!/bin/sh
# Start of the API container. Without a backup nothing is migrated: the container stops here instead.
set -eu
cd -- "$(dirname -- "$0")/.."

node scripts/backup-db.mjs
npx prisma migrate deploy
exec node dist/server.mjs
