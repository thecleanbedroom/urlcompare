import { describe, expect, it, vi } from 'vitest'
import { fetchGscPageUrls } from '../gsc'
import { listGscSites, resolveGscSite } from '../gsc-sites'

const rows = (...urls: string[]) => new Response(JSON.stringify({ rows: urls.map(u => ({ keys: [u] })) }))

describe('Search Console', () => {
    it('pages through the results', async () => {
        const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) => rows())
            .mockResolvedValueOnce(rows('a', 'b')).mockResolvedValueOnce(rows('c'))
        const result = await fetchGscPageUrls({
            accessToken: 't', siteUrl: 'sc-domain:example.com', rowLimit: 2, fetchImpl,
        })
        expect(result).toEqual({ urls: ['a', 'b', 'c'], rowsFetched: 3, truncated: false })
        expect(String(fetchImpl.mock.calls[0][0])).toContain('/sites/sc-domain%3Aexample.com/searchAnalytics/query')
        expect(fetchImpl.mock.calls.map(c => JSON.parse(String(c[1]!.body)).startRow)).toEqual([0, 2])
    })

    it('says when the results are cut off', async () => {
        const result = await fetchGscPageUrls({
            accessToken: 't', siteUrl: 's', rowLimit: 2, maxRows: 2, fetchImpl: async () => rows('a', 'b'),
        })
        expect(result).toMatchObject({ urls: ['a', 'b'], truncated: true })
    })

    it('reports an HTTP error', async () => {
        const fetchImpl = async () => new Response('denied', { status: 403 })
        await expect(fetchGscPageUrls({ accessToken: 't', siteUrl: 's', fetchImpl })).rejects.toThrow('HTTP 403')
        await expect(listGscSites('t', fetchImpl)).rejects.toThrow('HTTP 403')
    })

    it('lists the properties with the access token', async () => {
        const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) =>
            new Response(JSON.stringify({ siteEntry: [{ siteUrl: 'https://example.com/' }] })))
        expect(await listGscSites('t', fetchImpl)).toEqual(['https://example.com/'])
        expect(fetchImpl.mock.calls[0][1]!.headers).toEqual({ Authorization: 'Bearer t' })
    })

    it('picks the property that covers a domain', () => {
        const prefix = 'https://www.example.com/'
        expect(resolveGscSite('https://www.example.com', [prefix, 'sc-domain:www.example.com']))
            .toBe('sc-domain:www.example.com')
        expect(resolveGscSite('https://www.example.com', [prefix, 'sc-domain:example.com'])).toBe('sc-domain:example.com')
        expect(resolveGscSite('https://www.example.com', [prefix])).toBe(prefix)
        expect(resolveGscSite('https://www.example.com', ['https://other.org/'])).toBeNull()
    })
})
