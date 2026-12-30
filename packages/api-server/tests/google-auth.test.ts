import { databaseFile } from './helpers/own-database'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getGoogleAccessToken, GscNotConnectedError } from '../src/services/google-auth-service'
import { json, send, stubNetwork } from './helpers/http'

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const tokens = (body: Record<string, unknown>) => () => new Response(JSON.stringify(body))

function sql(statement: string): any[] {
    const database = new Database(databaseFile)
    try {
        const prepared = database.prepare(statement)
        return prepared.reader ? prepared.all() : (prepared.run(), [])
    } finally {
        database.close()
    }
}

beforeEach(() => {
    vi.stubEnv('GOOGLE_CLIENT_ID', 'client-id')
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'client-secret')
})

afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    sql('DELETE FROM "OAuthCredential"')
})

const callback = (query: string, cookie?: string) =>
    send('GET', `/api/auth/google/callback?${query}`, undefined, cookie ? { Cookie: cookie } : {})

async function connect(expiresIn: number) {
    stubNetwork({ [TOKEN_URL]: tokens({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: expiresIn }) })
    return callback('code=abc&state=s1', 'gsc_oauth_state=s1')
}

describe('Google sign-in', () => {
    it('is refused when not configured', async () => {
        vi.stubEnv('GOOGLE_CLIENT_ID', '')
        const res = await send('GET', '/api/auth/google/start')
        expect(res.status).toBe(501)
        expect(await res.json()).toMatchObject({ error: 'gsc_not_configured' })
    })

    it('redirects to Google with the state it keeps in a cookie', async () => {
        const res = await send('GET', '/api/auth/google/start')
        expect(res.status).toBe(302)
        const target = new URL(res.headers.get('location')!)
        expect(target.origin + target.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
        expect(target.searchParams.get('client_id')).toBe('client-id')
        const cookie = res.headers.get('set-cookie')!
        expect(cookie).toContain(`gsc_oauth_state=${target.searchParams.get('state')};`)
        for (const attribute of ['HttpOnly', 'SameSite=Lax', 'Max-Age=600', 'Path=/']) {
            expect(cookie).toContain(attribute)
        }
    })

    it('rejects a wrong or missing state without asking Google', async () => {
        const fetchStub = stubNetwork({})
        for (const res of [
            await callback('code=abc&state=other', 'gsc_oauth_state=s1'),
            await callback('code=abc&state=s1'),
        ]) {
            expect(res.status).toBe(302)
            expect(res.headers.get('location')).toBe('http://localhost:3000/crawl?gsc=error')
        }
        expect(fetchStub).not.toHaveBeenCalled()
    })

    it('stores the tokens, reports the connection and disconnects', async () => {
        const res = await connect(3600)
        expect(res.headers.get('location')).toBe('http://localhost:3000/crawl?gsc=connected')
        expect(res.headers.get('set-cookie')).toMatch(/gsc_oauth_state=;.*Max-Age=0/)
        expect(sql('SELECT provider, accessToken, refreshToken FROM "OAuthCredential"'))
            .toEqual([{ provider: 'google', accessToken: 'access-1', refreshToken: 'refresh-1' }])
        const status = await json('/api/auth/google/status')
        expect(status.connected).toBe(true)
        expect(Date.parse(status.expiresAt)).toBeGreaterThan(Date.now())

        // A second sign-in replaces the stored account.
        await connect(3600)
        expect(sql('SELECT id FROM "OAuthCredential"')).toHaveLength(1)

        const out = await send('DELETE', '/api/auth/google/disconnect')
        expect(await out.json()).toEqual({ connected: false })
        expect(sql('SELECT id FROM "OAuthCredential"')).toEqual([])
    })

    it('reports a refused code exchange', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        stubNetwork({ [TOKEN_URL]: () => new Response('no', { status: 400 }) })
        const res = await callback('code=abc&state=s1', 'gsc_oauth_state=s1')
        expect(res.headers.get('location')).toBe('http://localhost:3000/crawl?gsc=error')
        expect(sql('SELECT id FROM "OAuthCredential"')).toEqual([])
    })
})

describe('access token', () => {
    it('is reused while it is valid', async () => {
        await connect(3600)
        const fetchStub = stubNetwork({})
        expect(await getGoogleAccessToken()).toBe('access-1')
        expect(fetchStub).not.toHaveBeenCalled()
    })

    it('is refreshed and stored when expired', async () => {
        await connect(0)
        stubNetwork({ [TOKEN_URL]: tokens({ access_token: 'access-2', expires_in: 3600 }) })
        expect(await getGoogleAccessToken()).toBe('access-2')
        expect(sql('SELECT accessToken, refreshToken FROM "OAuthCredential"'))
            .toEqual([{ accessToken: 'access-2', refreshToken: 'refresh-1' }])
    })

    it('drops the account when the refresh is refused', async () => {
        await connect(0)
        stubNetwork({ [TOKEN_URL]: () => new Response('revoked', { status: 400 }) })
        await expect(getGoogleAccessToken()).rejects.toThrow(GscNotConnectedError)
        expect(sql('SELECT id FROM "OAuthCredential"')).toEqual([])
    })
})
