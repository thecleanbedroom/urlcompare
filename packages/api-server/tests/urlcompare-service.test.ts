import './helpers/own-database'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { createUrlCompareService } from '../src/services/urlcompare-service'
import { holdNetwork, stubNetwork } from './helpers/http'

const OLD = 'https://old.example.com'
const NEW = 'https://new.example.com'
const service = createUrlCompareService()

afterAll(() => vi.unstubAllGlobals())

const completed = (jobId: string) => vi.waitFor(async () => {
    const status = await service.getJobStatus(jobId)
    expect(status.status).toBe('completed')
    return status
}, { timeout: 5000 })

describe('the service behind MCP', () => {
    it('discovers, edits, compares and reports', async () => {
        stubNetwork({
            [`${OLD}/sitemap.xml`]: () => new Response(`<urlset><url><loc>${OLD}/a</loc></url></urlset>`),
            [`${NEW}/a`]: () => new Response('ok'),
        })
        const discovery = await service.discoverUrls({ sourceDomain: OLD, sources: ['sitemap'] })
        const found = await completed(discovery.jobId)
        expect(found).toMatchObject({ kind: 'discovery', urlCount: 1 })
        const urlSetId = found.urlSetId!

        expect(await service.listUrlSets()).toMatchObject({ total: 1 })
        expect(await service.updateUrlSet(urlSetId, { addManualUrls: [`${OLD}/gone`] }))
            .toMatchObject({ total: 2 })
        expect(await service.listDiscoveredUrls(urlSetId, { limit: 1, offset: 1 }))
            .toMatchObject({ total: 2, urls: [{ url: `${OLD}/gone`, sources: ['manual'] }] })

        const { jobId, totalUrls } = await service.startComparison({ urlSetId, newDomain: NEW })
        expect(totalUrls).toBe(2)
        expect(await completed(jobId)).toMatchObject({ kind: 'comparison', progress: { completed: 2, total: 2 } })
        const report = await service.getComparisonReport(jobId, { limit: 1 })
        expect(report.totalResults).toBe(2)
        expect(report.results).toHaveLength(1)
        expect(report.summary).toMatchObject({ ok: 1, missing: 1 })

        const { jobs } = await service.listJobs()
        expect(jobs.map(j => j.kind).sort()).toEqual(['comparison', 'discovery'])
        expect((await service.listJobs('discovery')).jobs).toHaveLength(1)
        expect(await service.checkUrl({ sourceUrl: `${OLD}/a`, newDomain: NEW })).toMatchObject({ result: 'OK' })
    })

    it('cancels running jobs', async () => {
        const { fetchStub } = holdNetwork()
        const comparison = await service.startComparison({ sourceUrls: [`${OLD}/a`], newDomain: NEW })
        await vi.waitFor(() => expect(fetchStub).toHaveBeenCalledTimes(1))
        expect(await service.cancelJob(comparison.jobId, 'comparison'))
            .toEqual({ jobId: comparison.jobId, status: 'cancelled' })
        expect(fetchStub.mock.calls[0][1]!.signal!.aborted).toBe(true)
        expect(await service.getJobStatus(comparison.jobId)).toMatchObject({ status: 'cancelled' })

        const discovery = await service.discoverUrls({ sourceDomain: OLD, sources: ['crawl'] })
        await vi.waitFor(() => expect(fetchStub).toHaveBeenCalledTimes(2))
        expect(await service.cancelJob(discovery.jobId, 'discovery'))
            .toEqual({ jobId: discovery.jobId, status: 'cancelled' })
        expect(await service.getJobStatus(discovery.jobId)).toMatchObject({ status: 'cancelled' })
    })

    it('reports unknown ids and conflicting input', async () => {
        const notFound = { code: 'not_found' }
        await expect(service.getJobStatus('nope')).rejects.toMatchObject(notFound)
        await expect(service.getJobStatus('nope', 'comparison')).rejects.toMatchObject(notFound)
        await expect(service.getComparisonReport('nope')).rejects.toMatchObject(notFound)
        await expect(service.listDiscoveredUrls('nope')).rejects.toMatchObject(notFound)
        await expect(service.updateUrlSet('nope', {})).rejects.toMatchObject(notFound)
        await expect(service.startComparison({ urlSetId: 'nope', newDomain: NEW })).rejects.toMatchObject(notFound)
        await expect(service.cancelJob('nope', 'comparison')).rejects.toMatchObject(notFound)
        await expect(service.cancelJob('nope', 'discovery')).rejects.toMatchObject(notFound)
        await expect(service.discoverUrls({ sourceDomain: OLD, sources: ['gsc'] }))
            .rejects.toMatchObject({ code: 'gsc_not_connected' })
    })
})
