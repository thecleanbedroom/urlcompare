#!/bin/sh
# Install the locked dependencies and generate the Prisma client, with the npm registry as the only
# network access. The Renovate fixer allows nothing else, and CI has to run the same step.
set -eu

# better-sqlite3 is compiled when its prebuilt file on GitHub is out of reach. Without this, node-gyp
# then downloads Node's headers, which every Node installation already has.
npm_config_nodedir=$(node -p 'require("node:path").resolve(process.execPath, "../..")')
export npm_config_nodedir

# Prisma downloads its schema engine unless it is told where one is. Only migrations use it, and
# neither the client nor the tests need those. The API image installs the real one.
export PRISMA_SCHEMA_ENGINE_BINARY=/bin/true

npm ci
npm run db:generate --workspace=api-server
