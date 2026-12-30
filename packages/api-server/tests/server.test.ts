import './helpers/own-database'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { send } from './helpers/http'

vi.hoisted(() => { process.env.ALLOWED_ORIGINS = 'https://web.example.com' })

afterEach(() => vi.restoreAllMocks())

const mcp = async (method: string, params: unknown = {}) => {
    const res = await send('POST', '/mcp', { jsonrpc: '2.0', id: 1, method, params }, {
        Accept: 'application/json, text/event-stream',
    })
    expect(res.status).toBe(200)
    return res.json() as Promise<any>
}

describe('CORS', () => {
    it('echoes a listed origin only', async () => {
        const listed = await send('GET', '/health', undefined, { Origin: 'https://web.example.com' })
        expect(listed.headers.get('access-control-allow-origin')).toBe('https://web.example.com')
        const other = await send('GET', '/health', undefined, { Origin: 'https://evil.example.com' })
        expect(other.headers.get('access-control-allow-origin')).toBeNull()
    })

    it('allows the Authorization header in a preflight', async () => {
        const res = await send('OPTIONS', '/api/jobs', undefined, {
            Origin: 'https://web.example.com', 'Access-Control-Request-Method': 'GET',
        })
        expect(res.headers.get('access-control-allow-headers')).toContain('Authorization')
    })
})

describe('errors', () => {
    it('answers an unknown path with a JSON 404', async () => {
        const res = await send('GET', '/nowhere')
        expect(res.status).toBe(404)
        expect(await res.json()).toEqual({ error: 'Not found' })
    })

    it('answers a malformed JSON body with a JSON 500', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        const res = await send('POST', '/api/comparison', '{not json')
        expect(res.status).toBe(500)
        expect(await res.json()).toEqual({ error: 'Internal server error' })
    })

    it('hides the message of an error no route caught', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
        // A setting that cannot be read makes the API key guard throw, outside every route's try.
        const { config } = await import('../src/config')
        Object.defineProperty(config, 'apiKey', { configurable: true, get: () => { throw new Error('secret detail') } })
        try {
            const res = await send('GET', '/api/jobs')
            expect(res.status).toBe(500)
            expect(await res.json()).toEqual({ error: 'Internal server error' })
        } finally {
            Object.defineProperty(config, 'apiKey', { configurable: true, writable: true, value: undefined })
        }
    })
})

describe('documentation', () => {
    it('serves the reference page and the specification', async () => {
        const docs = await send('GET', '/api/docs')
        expect(docs.status).toBe(200)
        expect(docs.headers.get('content-type')).toContain('text/html')
        expect(await docs.text()).toContain('urlCompare API Documentation')
        const spec = await (await send('GET', '/api/openapi.json')).json() as any
        expect(spec.openapi).toBeTypeOf('string')
        expect(spec.paths).toBeTypeOf('object')
    })
})

describe('MCP endpoint', () => {
    it('lists and calls tools', async () => {
        const list = await mcp('tools/list')
        expect(list.result.tools.map((t: any) => t.name)).toContain('list_jobs')
        const call = await mcp('tools/call', { name: 'list_jobs', arguments: {} })
        expect(JSON.parse(call.result.content[0].text)).toEqual({ jobs: [] })
    })

    it('lists and reads resources', async () => {
        const list = await mcp('resources/list')
        expect(list.result.resources.map((r: any) => r.uri)).toContain('urlcompare://urlsets')
        const read = await mcp('resources/read', { uri: 'urlcompare://urlsets' })
        expect(JSON.parse(read.result.contents[0].text)).toMatchObject({ total: 0 })
        const unknown = await mcp('resources/read', { uri: 'urlcompare://nothing' })
        expect(unknown.error).toBeDefined()
    })
})
