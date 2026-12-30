import { describe, expect, it, vi } from 'vitest'
import { HttpUrlCompareService } from '../src/http-client'

const BASE = 'http://api.test'

function client(body: unknown = {}, status = 200, apiKey?: string) {
    const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) =>
        new Response(status === 204 ? null : JSON.stringify(body), { status }))
    const service = new HttpUrlCompareService(BASE, apiKey, fetchImpl)
    const sent = () => fetchImpl.mock.calls.map(([url, init]) => [
        init!.method, String(url).slice(BASE.length), init!.body ? JSON.parse(String(init!.body)) : undefined,
    ])
    return { service, fetchImpl, sent }
}

describe('REST client', () => {
    it('sends each call to its route', async () => {
        const { service, sent } = client({ jobId: 'j', status: 'pending', totalUrls: 1 })
        const discovery = { sourceDomain: 'https://a.com', sources: ['sitemap' as const] }
        const comparison = { sourceUrls: ['https://a.com/'], newDomain: 'https://b.com' }
        expect(await service.discoverUrls(discovery)).toEqual({ jobId: 'j', status: 'pending' })
        await service.listUrlSets()
        await service.listDiscoveredUrls('a b', { limit: 1, offset: 2 })
        await service.updateUrlSet('s', { addManualUrls: ['https://a.com/x'] })
        expect(await service.startComparison(comparison)).toEqual({ jobId: 'j', totalUrls: 1 })
        await service.checkUrl({ sourceUrl: 'https://a.com/', newDomain: 'https://b.com' })
        await service.cancelJob('j', 'comparison')
        await service.cancelJob('j', 'discovery')
        expect(sent()).toEqual([
            ['POST', '/api/discovery', discovery],
            ['GET', '/api/urlsets?limit=50&offset=0', undefined],
            ['GET', '/api/urlsets/a%20b?limit=1&offset=2', undefined],
            ['PATCH', '/api/urlsets/s', { addManualUrls: ['https://a.com/x'] }],
            ['POST', '/api/comparison', comparison],
            ['POST', '/api/verify', { sourceUrl: 'https://a.com/', newDomain: 'https://b.com' }],
            ['DELETE', '/api/comparison?jobId=j', undefined],
            ['DELETE', '/api/discovery/j', undefined],
        ])
    })

    it('reads job status and report', async () => {
        const { service, sent } = client({
            job: { id: 'j', status: 'completed', completedUrls: 1, totalUrls: 1 },
            results: [{ id: 'r', redirectChain: '["x"]' }],
        })
        expect(await service.getJobStatus('j')).toMatchObject({ kind: 'comparison', progress: { completed: 1, total: 1 } })
        expect(await service.getComparisonReport('j')).toMatchObject({ totalResults: 1, results: [{ redirectChain: ['x'] }] })
        expect(await service.getJobStatus('j', 'discovery')).toMatchObject({ kind: 'discovery' })
        expect(sent().map(c => c[1])).toEqual(['/api/comparison?jobId=j', '/api/comparison?jobId=j', '/api/discovery/j'])
    })

    it('lists both kinds of job, newest first', async () => {
        const fetchImpl = vi.fn(async (url: unknown) => new Response(JSON.stringify(String(url).endsWith('/api/jobs')
            ? [{ id: 'c', createdAt: '2026-01-01T00:00:00Z' }]
            : { jobs: [{ id: 'd', createdAt: '2026-02-01T00:00:00Z' }] })))
        const service = new HttpUrlCompareService(BASE, undefined, fetchImpl)
        expect((await service.listJobs()).jobs.map(j => j.id)).toEqual(['d', 'c'])
    })

    it('sends the API key only if it has one', async () => {
        for (const [key, header] of [['k', 'Bearer k'], [undefined, undefined]]) {
            const { service, fetchImpl } = client({}, 200, key)
            await service.listUrlSets()
            expect((fetchImpl.mock.calls[0][1]!.headers as Record<string, string>).Authorization).toBe(header)
        }
    })

    it('turns an error answer into the error contract', async () => {
        const { service } = client({ error: 'gsc_not_connected', message: 'no', hint: 'connect' }, 400)
        await expect(service.listUrlSets()).rejects.toMatchObject({ code: 'gsc_not_connected', message: 'no', hint: 'connect' })
        const missing = client({ error: 'not_found' }, 404).service
        await expect(missing.getJobStatus('j')).rejects.toMatchObject({ code: 'not_found' })
    })
})
