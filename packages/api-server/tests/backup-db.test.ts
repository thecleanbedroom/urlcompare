import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

describe('backup-db.mjs', () => {
    let directory: string
    let file: string
    let backups: string

    const backup = (release: string, url = `file:${file}`) =>
        execFileSync(process.execPath, ['scripts/backup-db.mjs'], {
            env: { ...process.env, DATABASE_URL: url, RELEASE: release },
            encoding: 'utf8',
            stdio: 'pipe',
        })
    const releases = () => readdirSync(backups).sort().map((name) => name.replace(/^.*-(.*)\.db$/, '$1'))

    beforeEach(() => {
        directory = mkdtempSync(join(tmpdir(), 'backup-db-'))
        file = join(directory, 'app.db')
        backups = join(directory, 'backups')
    })
    afterEach(() => rmSync(directory, { recursive: true, force: true }))

    const createDatabase = () => {
        const database = new Database(file)
        database.pragma('journal_mode = WAL')
        database.exec("CREATE TABLE note (text TEXT); INSERT INTO note VALUES ('kept')")
        return database
    }

    it('copies a database that is in use, with what is still in its -wal file', () => {
        const database = createDatabase()
        backup('one')
        database.close()

        const copy = new Database(join(backups, readdirSync(backups)[0]), { readonly: true })
        expect(copy.prepare('SELECT text FROM note').all()).toEqual([{ text: 'kept' }])
        copy.close()
    })

    it('keeps the newest three and the first of the running release', () => {
        createDatabase().close()
        for (const release of ['old', 'old', 'new', 'new', 'new', 'new', 'new']) backup(release)

        const names = readdirSync(backups).sort()
        expect(releases()).toEqual(['new', 'new', 'new', 'new'])
        backup('new')
        expect(readdirSync(backups).sort()[0]).toBe(names[0])
    })

    it('does nothing without a database', () => {
        expect(backup('one')).toContain('nothing to back up')
        expect(existsSync(backups)).toBe(false)
    })

    it('fails when the database cannot be read, so that nothing is migrated', () => {
        writeFileSync(file, 'not a database, but long enough to be read as the header of one'.repeat(20))
        expect(() => backup('one')).toThrow()
        expect(() => backup('one', 'postgres://example')).toThrow()
    })
})
