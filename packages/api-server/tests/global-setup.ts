import { globSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import Database from 'better-sqlite3'
import type { TestProject } from 'vitest/node'

/** Gives the tests a new database with every migration applied. Prisma's schema engine is not needed for it. */
export default function setup(project: TestProject) {
    const url = project.config.env.DATABASE_URL
    if (!url) throw new Error('vitest.config.ts must set DATABASE_URL')
    const file = resolve(url.replace(/^file:/, ''))
    mkdirSync(dirname(file), { recursive: true })
    for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(file + suffix, { force: true })

    const database = new Database(file)
    for (const migration of globSync('prisma/migrations/*/migration.sql').sort()) {
        database.exec(readFileSync(migration, 'utf8'))
    }
    database.close()
}
