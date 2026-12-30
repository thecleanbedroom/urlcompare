import './helpers/own-database'
import { afterEach, describe, expect, it } from 'vitest'
import { config } from '../src/config'
import { send } from './helpers/http'

const original = config.apiKey
afterEach(() => { config.apiKey = original })

describe('API key', () => {
    it.each(['/api/jobs', '/api/openapi.json', '/api/discovery/x', '/mcp'])('guards %s', async (path) => {
        config.apiKey = 'secret'
        for (const headers of [{}, { Authorization: 'Bearer wrong' }] as Record<string, string>[]) {
            const res = await send('GET', path, undefined, headers)
            expect(res.status).toBe(401)
            expect(await res.json()).toEqual({ error: 'Unauthorized' })
        }
    })

    it('lets the right key through', async () => {
        config.apiKey = 'secret'
        const res = await send('GET', '/api/jobs', undefined, { Authorization: 'Bearer secret' })
        expect(res.status).toBe(200)
    })

    it('does not guard health checks or a CORS preflight', async () => {
        config.apiKey = 'secret'
        expect((await send('GET', '/health')).status).toBe(200)
        expect((await send('GET', '/api/health')).status).toBe(200)
        const preflight = await send('OPTIONS', '/api/jobs', undefined, {
            Origin: 'https://web.example.com', 'Access-Control-Request-Method': 'GET',
        })
        expect(preflight.status).toBe(204)
    })

    it('is off when no key is configured', async () => {
        config.apiKey = undefined
        expect((await send('GET', '/api/jobs')).status).toBe(200)
    })
})
