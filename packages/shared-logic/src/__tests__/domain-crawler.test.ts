import { afterEach, describe, expect, it, vi } from 'vitest'
import { DomainCrawler } from '../crawler'

const SITE = 'https://example.com'
const link = (...hrefs: string[]) => hrefs.map(h => `<a href="${h}">x</a>`).join('')

function site(pages: Record<string, string>) {
    const fetchStub = vi.fn(async (url: string) => url in pages
        ? new Response(pages[url], { headers: { 'content-type': 'text/html' } })
        : new Response('', { status: 404 }))
    vi.stubGlobal('fetch', fetchStub)
    return fetchStub
}

const crawl = (options: Record<string, unknown> = {}, start = SITE) =>
    new DomainCrawler(start, { maxPages: 100, maxDepth: 10, delayMs: 0, ...options }).crawl()

const PAGES = {
    [`${SITE}/`]: link('/a', '/b', 'https://other.example.org/x', 'mailto:a@example.com'),
    [`${SITE}/a`]: link('/a/deep'),
    [`${SITE}/b`]: '',
    [`${SITE}/a/deep`]: '',
}

afterEach(() => vi.unstubAllGlobals())

describe('DomainCrawler', () => {
    it('follows links of the same host only', async () => {
        site(PAGES)
        const result = await crawl()
        expect(result.discoveredUrls).toEqual([`${SITE}/`, `${SITE}/a`, `${SITE}/b`, `${SITE}/a/deep`])
        expect(result).toMatchObject({ visitedCount: 4, errorCount: 0 })
    })

    it('respects the page and depth limits', async () => {
        const fetchStub = site(PAGES)
        expect((await crawl({ maxPages: 2 })).visitedCount).toBe(2)
        expect(fetchStub).toHaveBeenCalledTimes(2)
        expect((await crawl({ maxDepth: 1 })).visitedCount).toBe(3)
    })

    it('respects include and exclude patterns', async () => {
        site(PAGES)
        expect((await crawl({ excludePatterns: ['*/b'] })).discoveredUrls).not.toContain(`${SITE}/b`)
        expect((await crawl({ includePatterns: ['*/a*'] })).discoveredUrls)
            .toEqual([`${SITE}/`, `${SITE}/a`, `${SITE}/a/deep`])
    })

    it('counts HTTP errors and pages that are not HTML', async () => {
        vi.stubGlobal('fetch', vi.fn(async (url: string) => url === `${SITE}/`
            ? new Response(link('/gone', '/file'), { headers: { 'content-type': 'text/html' } })
            : url.endsWith('/file')
                ? new Response('{}', { headers: { 'content-type': 'application/json' } })
                : new Response('', { status: 404 })))
        const result = await crawl()
        expect(result.errorCount).toBe(2)
        expect(result.errors.map(e => e.url)).toEqual([`${SITE}/gone`, `${SITE}/file`])
    })

    it('does not fetch a private address', async () => {
        const fetchStub = site({})
        const result = await crawl({}, 'http://192.168.1.1')
        expect(result.errorCount).toBe(1)
        expect(fetchStub).not.toHaveBeenCalled()
    })

    it('stops when aborted', async () => {
        const fetchStub = site(PAGES)
        const controller = new AbortController()
        controller.abort()
        await crawl({ signal: controller.signal })
        expect(fetchStub).not.toHaveBeenCalled()
    })
})
