// Copies the SQLite database to backups/ beside it, before a new release migrates it.
//
// Kept: the newest 3 copies, plus the first copy made by the running release. That one holds the
// database as the previous release left it, so a crash loop after an update cannot rotate it out.
//
// Restore: stop the app, replace the database with a copy, and delete the -wal and -shm files beside it.
//
// Env:
//   DATABASE_URL  file: URL, as the server gets it
//   RELEASE       default: checksum of the installed packages, the server and the migrations
import { createHash } from 'node:crypto'
import { existsSync, globSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import Database from 'better-sqlite3'

const KEEP_NEWEST = 3
const RELEASE_FILES = ['../../node_modules/.package-lock.json', 'dist/server.mjs', 'prisma/migrations/*/migration.sql']

function databasePath(url) {
    if (!url?.startsWith('file:')) throw new Error('DATABASE_URL must be a file: URL')
    return resolve(url.slice('file:'.length))
}

function releaseId() {
    const hash = createHash('sha256')
    for (const file of RELEASE_FILES.flatMap((pattern) => globSync(pattern)).sort()) hash.update(readFileSync(file))
    return hash.digest('hex').slice(0, 12)
}

/** @param {string[]} names oldest first */
function outdated(names, release) {
    const firstOfRelease = names.find((name) => name.endsWith(`-${release}.db`))
    return names.slice(0, -KEEP_NEWEST).filter((name) => name !== firstOfRelease)
}

const source = databasePath(process.env.DATABASE_URL)
if (!existsSync(source)) {
    console.log(`no database at ${source}, nothing to back up`)
    process.exit(0)
}

const release = process.env.RELEASE ?? releaseId()
const directory = join(dirname(source), 'backups')
mkdirSync(directory, { recursive: true })
// Leftovers of a copy that was interrupted
for (const name of globSync('*.partial*', { cwd: directory })) rmSync(join(directory, name))

// Names start with a UTC timestamp, so sorting by name is sorting by age
const target = join(directory, `${new Date().toISOString().replace(/[-:.]/g, '')}-${release}.db`)
// SQLite's own backup: the previous container may still be writing during a deploy
const database = new Database(source, { readonly: true, fileMustExist: true, timeout: 5000 })
await database.backup(`${target}.partial`)
database.close()
renameSync(`${target}.partial`, target)
console.log(`database backed up to ${target}`)

for (const name of outdated(readdirSync(directory).filter((name) => name.endsWith('.db')).sort(), release)) {
    rmSync(join(directory, name))
}
