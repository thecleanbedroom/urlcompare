import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it, vi } from 'vitest'

const original = process.cwd()
const directory = mkdtempSync(join(tmpdir(), 'urlcompare-env-'))

afterAll(() => {
    process.chdir(original)
    rmSync(directory, { recursive: true, force: true })
    vi.unstubAllEnvs()
})

it('reads .env, and the environment wins over it', async () => {
    writeFileSync(join(directory, '.env'), 'WEB_URL="https://web.example.com" # comment\nAPI_KEY=\'from file\'\nHOST=0.0.0.0\n')
    vi.stubEnv('WEB_URL', undefined)
    vi.stubEnv('API_KEY', undefined)
    vi.stubEnv('HOST', '10.1.2.3')
    process.chdir(directory)
    const { config } = await import('../src/config')
    expect(config.webUrl).toBe('https://web.example.com')
    expect(config.apiKey).toBe('from file')
    expect(config.host).toBe('10.1.2.3')
})
