/**
 * Gives the importing test file a database of its own, so that files running in parallel do not see
 * each other's rows. Import it before anything that imports src/.
 */
import { globSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterAll } from 'vitest'

const directory = mkdtempSync(join(tmpdir(), 'urlcompare-test-'))
export const databaseFile = join(directory, 'test.db')

const database = new Database(databaseFile)
for (const migration of globSync('prisma/migrations/*/migration.sql').sort()) {
    database.exec(readFileSync(migration, 'utf8'))
}
database.close()
process.env.DATABASE_URL = `file:${databaseFile}`

afterAll(() => rmSync(directory, { recursive: true, force: true }))
