import { databaseFile } from './helpers/own-database'
import Database from 'better-sqlite3'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork, json, page, send, stubNetwork } from './helpers/http'

const OLD = 'https://old.example.com'
const NEW = 'https://new.example.com'
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/

afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    const database = new Database(databaseFile)
    for (const table of ['UrlResult', 'ComparisonJob', 'DiscoveredUrl', 'UrlSet', 'DiscoveryJob']) {
        database.exec(`DELETE FROM "${table}"`)
    }
    database.close()
})

function sql<T = any>(statement: string): T[] {
    const database = new Database(databaseFile)
    try {
        return database.prepare(statement).all() as T[]
    } finally {
        database.close()
    }
}

const sitemap = (...paths: string[]) => () =>
    new Response(`<urlset>${paths.map(p => `<url><loc>${OLD}${p}</loc></url>`).join('')}</urlset>`)

async function finished(path: string, read: (body: any) => string = body => body.status) {
    let body: any
    await vi.waitFor(async () => {
        body = await json(path)
        expect(['completed', 'failed']).toContain(read(body))
    }, { timeout: 5000 })
    return body
}

async function discover(extra: Record<string, unknown> = {}) {
    const res = await send('POST', '/api/discovery', {
        sourceDomain: OLD, sources: ['sitemap'], delayMs: 0, ...extra,
    })
    expect(res.status).toBe(200)
    const { jobId } = await res.json() as any
    return finished(`/api/discovery/${jobId}`)
}

async function compare(body: Record<string, unknown>) {
    const res = await send('POST', '/api/comparison', { newDomain: NEW, ...body })
    expect(res.status).toBe(200)
    const { jobId, totalUrls } = await res.json() as any
    const data = await finished(`/api/comparison?jobId=${jobId}`, b => b.job.status)
    return { jobId: jobId as string, totalUrls: totalUrls as number, ...data }
}

const newSite = () => stubNetwork({
    [`${NEW}/a`]: () => new Response('ok'),
    [`${NEW}/b`]: () => new Response(null, { status: 301, headers: { location: '/a' } }),
})

describe('discovery', () => {
    it('stores the URLs of a sitemap, then lists and deletes the job with its URL set', async () => {
        stubNetwork({ [`${OLD}/sitemap.xml`]: sitemap('/b', '/a') })
        const job = await discover({ name: 'First' })
        expect(job).toMatchObject({ status: 'completed', name: 'First', urlCount: 2, lastError: null })
        expect(job.createdAt).toMatch(ISO)
        expect(job.completedAt).toMatch(ISO)

        const set = await json(`/api/urlsets/${job.urlSetId}`)
        expect(set.total).toBe(2)
        expect(set.urls.map((u: any) => [u.url, u.sources, u.included])).toEqual([
            [`${OLD}/a`, ['sitemap'], true],
            [`${OLD}/b`, ['sitemap'], true],
        ])
        expect(await json('/api/discovery')).toMatchObject({ total: 1, jobs: [{ id: job.id, urlCount: 2 }] })
        expect(await json('/api/urlsets')).toMatchObject({ total: 1, urlSets: [{ sourceDomain: OLD, urlCount: 2 }] })

        const res = await send('DELETE', `/api/discovery/${job.id}`)
        expect(res.status).toBe(204)
        expect(await res.text()).toBe('')
        expect(sql('SELECT id FROM "UrlSet"')).toEqual([])
        expect(sql('SELECT id FROM "DiscoveredUrl"')).toEqual([])
    })

    it('records why a source failed', async () => {
        stubNetwork({})
        const job = await discover()
        expect(job.status).toBe('completed')
        expect(job.urlCount).toBe(0)
        expect(job.lastError).toContain('Failed to fetch sitemap')
    })

    it('follows links when crawling', async () => {
        stubNetwork({
            [`${OLD}/`]: page('<a href="/next">next</a>'),
            [`${OLD}/next`]: page('<a href="/">home</a>'),
        })
        const job = await discover({ sources: ['crawl'] })
        expect(job).toMatchObject({ status: 'completed', pagesVisited: 2, urlCount: 2 })
    })

    it('cancels a running crawl, which then requests no further page', async () => {
        const { fetchStub, release } = holdNetwork()
        const started = await (await send('POST', '/api/discovery', {
            sourceDomain: OLD, sources: ['crawl'], delayMs: 0,
        })).json() as any
        await vi.waitFor(() => expect(fetchStub).toHaveBeenCalledTimes(1))

        const res = await send('DELETE', `/api/discovery/${started.jobId}`)
        expect(await res.json()).toMatchObject({ jobId: started.jobId, status: 'cancelled' })
        release[0](page('<a href="/next">next</a>')())
        // The visited page is counted right before the crawler would request the next one.
        await vi.waitFor(async () => expect((await json(`/api/discovery/${started.jobId}`)).pagesVisited).toBe(1))
        expect(fetchStub).toHaveBeenCalledTimes(1)
        expect(await json(`/api/discovery/${started.jobId}`)).toMatchObject({ status: 'cancelled' })
    })
})

describe('URL sets and comparisons', () => {
    async function urlSet() {
        stubNetwork({ [`${OLD}/sitemap.xml`]: sitemap('/a', '/b', '/c') })
        const job = await discover()
        const set = await json(`/api/urlsets/${job.urlSetId}`)
        return { id: job.urlSetId as string, urls: set.urls as any[] }
    }

    it('excludes, adds and merges URLs', async () => {
        const { id, urls } = await urlSet()
        const res = await send('PATCH', `/api/urlsets/${id}`, {
            included: [{ urlId: urls[2].id, included: false }],
            addManualUrls: [`${OLD}/a`, `${OLD}/d`],
        })
        expect(res.status).toBe(200)
        const set = await res.json() as any
        expect(set.total).toBe(4)
        const rows = Object.fromEntries(set.urls.map((u: any) => [u.url.slice(OLD.length), u]))
        expect(rows['/c'].included).toBe(false)
        expect(rows['/a'].sources).toEqual(['sitemap', 'manual'])
        expect(rows['/d'].sources).toEqual(['manual'])

        expect((await send('PATCH', `/api/urlsets/${id}`, { included: 'all' })).status).toBe(400)
        expect((await send('PATCH', '/api/urlsets/nope', {})).status).toBe(404)
    })

    it('compares only the included URLs and stores the results', async () => {
        const { id, urls } = await urlSet()
        await send('PATCH', `/api/urlsets/${id}`, { included: [{ urlId: urls[0].id, included: false }] })
        newSite()
        const done = await compare({ urlSetId: id, name: 'Move' })
        expect(done.totalUrls).toBe(2)
        expect(done.job).toMatchObject({ status: 'completed', completedUrls: 2, urlSetId: id, name: 'Move' })
        const results = Object.fromEntries(done.results.map((r: any) => [r.sourceUrl.slice(OLD.length), r]))
        expect(results['/b']).toMatchObject({ result: 'Redirected', statusCode: 200, finalUrl: `${NEW}/a` })
        expect(results['/c']).toMatchObject({ result: 'Missing', statusCode: 404 })
        expect(done.summary).toMatchObject({ totalUrls: 2, redirected: 1, missing: 1 })

        const list = await json('/api/comparison')
        expect(list.jobs).toHaveLength(1)
        expect(list.jobs[0].summary).toMatchObject({ totalUrls: 2 })
        const jobs = await json('/api/jobs')
        expect(jobs[0]).toMatchObject({ id: done.jobId, _count: { urlResults: 2 } })
        expect(jobs[0].urlResults).toHaveLength(1)
    })

    it('cancels a running comparison and aborts its request', async () => {
        const { fetchStub } = holdNetwork()
        const started = await (await send('POST', '/api/comparison', {
            sourceUrls: [`${OLD}/a`], newDomain: NEW,
        })).json() as any
        await vi.waitFor(() => expect(fetchStub).toHaveBeenCalledTimes(1))
        const signal = fetchStub.mock.calls[0][1]!.signal!
        expect(signal.aborted).toBe(false)

        const res = await send('DELETE', `/api/comparison?jobId=${started.jobId}`)
        expect(await res.json()).toMatchObject({ status: 'cancelled' })
        expect(signal.aborted).toBe(true)
        expect(sql('SELECT status FROM "ComparisonJob"')).toEqual([{ status: 'cancelled' }])
    })

    it('rejects a URL set without included URLs', async () => {
        const { id, urls } = await urlSet()
        await send('PATCH', `/api/urlsets/${id}`, { included: urls.map(u => ({ urlId: u.id, included: false })) })
        const res = await send('POST', '/api/comparison', { urlSetId: id, newDomain: NEW })
        expect(res.status).toBe(400)
    })

    it('deletes a job together with its results', async () => {
        newSite()
        const { jobId } = await compare({ sourceUrls: [`${OLD}/a`, `${OLD}/c`] })
        const res = await send('DELETE', `/api/jobs/${jobId}`)
        expect(res.status).toBe(204)
        expect(sql('SELECT id FROM "ComparisonJob"')).toEqual([])
        expect(sql('SELECT id FROM "UrlResult"')).toEqual([])
        expect((await send('DELETE', `/api/jobs/${jobId}`)).status).toBe(404)
    })

    it('exports a job as JSON, CSV and HTML', async () => {
        newSite()
        const { jobId } = await compare({ sourceUrls: [`${OLD}/a`], name: 'Export me' })
        for (const [format, type, content] of [
            ['json', 'application/json', `${NEW}/a`],
            ['csv', 'text/csv', `${OLD}/a`],
            ['html', 'text/html', 'Export me'],
        ]) {
            const res = await send('GET', `/api/export?jobId=${jobId}&format=${format}`)
            expect(res.status).toBe(200)
            expect(res.headers.get('content-type')).toContain(type)
            expect(res.headers.get('content-disposition'))
                .toBe(`attachment; filename="url-comparison-${jobId}.${format}"`)
            expect(await res.text()).toContain(content)
        }
        expect((await send('GET', `/api/export?jobId=${jobId}&format=pdf`)).status).toBe(400)
    })

    it('verifies a URL, and updates the stored result when asked to', async () => {
        newSite()
        const { results } = await compare({ sourceUrls: [`${OLD}/c`] })
        const before = sql('SELECT * FROM "UrlResult"')

        const stateless = await send('POST', '/api/verify', { sourceUrl: `${OLD}/a`, newDomain: NEW })
        expect(await stateless.json()).toMatchObject({ result: 'OK', statusCode: 200 })
        expect(sql('SELECT * FROM "UrlResult"')).toEqual(before)

        stubNetwork({ [`${NEW}/c`]: () => new Response('now there') })
        const res = await send('POST', '/api/verify', { resultId: results[0].id, sourceUrl: `${OLD}/c`, newDomain: NEW })
        expect(await res.json()).toMatchObject({ id: results[0].id, result: 'OK', statusCode: 200, redirectChain: [] })
        expect(sql('SELECT result, statusCode FROM "UrlResult"')).toEqual([{ result: 'OK', statusCode: 200 }])

        const unknown = await send('POST', '/api/verify', { resultId: 'nope', sourceUrl: `${OLD}/c`, newDomain: NEW })
        expect(unknown.status).toBe(404)
    })

    it('reads dates that an earlier release stored', async () => {
        const database = new Database(databaseFile)
        database.exec(`INSERT INTO "ComparisonJob" (id, sourceUrls, newDomain, config, createdAt, updatedAt)
            VALUES ('old', '[]', '${NEW}', '{}', '2026-01-02T03:04:05.000+00:00', '2026-01-02T03:04:05.000+00:00')`)
        database.close()
        const data = await json('/api/comparison?jobId=old')
        expect(data.job.createdAt).toBe('2026-01-02T03:04:05.000Z')
    })
})
