import { gzipSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { collectSitemapUrls, discoverSitemaps } from '../sitemap'

const SITE = 'https://example.com'
const urlset = (...paths: string[]) => `<urlset>${paths.map(p => `<url><loc>${SITE}${p}</loc></url>`).join('')}</urlset>`
const index = (...paths: string[]) =>
    `<sitemapindex>${paths.map(p => `<sitemap><loc>${SITE}${p}</loc></sitemap>`).join('')}</sitemapindex>`

function files(contents: Record<string, string | Uint8Array<ArrayBuffer>>) {
    return vi.fn(async (url: string | URL | Request) => {
        const body = contents[String(url).slice(SITE.length)]
        return body === undefined ? new Response('', { status: 404 }) : new Response(body)
    })
}

describe('sitemaps', () => {
    it('reads the Sitemap lines of robots.txt, else uses the default', async () => {
        const listed = files({ '/robots.txt': `User-agent: *\nSitemap: ${SITE}/one.xml\nsitemap: ${SITE}/two.xml\n` })
        expect(await discoverSitemaps(`${SITE}/path`, listed)).toEqual([`${SITE}/one.xml`, `${SITE}/two.xml`])
        expect(await discoverSitemaps(SITE, files({ '/robots.txt': 'User-agent: *' }))).toEqual([`${SITE}/sitemap.xml`])
        expect(await discoverSitemaps(SITE, files({}))).toEqual([`${SITE}/sitemap.xml`])
    })

    it('follows an index, unzips and removes duplicates', async () => {
        const fetchImpl = files({
            '/index.xml': index('/a.xml', '/b.xml.gz'),
            '/a.xml': urlset('/1', '/2'),
            '/b.xml.gz': new Uint8Array(gzipSync(urlset('/2', '/3'))),
        })
        const result = await collectSitemapUrls([`${SITE}/index.xml`], { fetchImpl })
        expect(result).toEqual({ urls: [`${SITE}/1`, `${SITE}/2`, `${SITE}/3`], sitemapsVisited: 3, warnings: [] })
    })

    it('applies the caps', async () => {
        const fetchImpl = files({ '/index.xml': index('/a.xml', '/b.xml'), '/a.xml': urlset('/1', '/2'), '/b.xml': urlset('/3') })
        const result = await collectSitemapUrls([`${SITE}/index.xml`], {
            fetchImpl, maxChildSitemaps: 1, maxUrlsPerSitemap: 1,
        })
        expect(result.urls).toEqual([`${SITE}/1`])
        expect(result.warnings).toHaveLength(2)
        const shallow = await collectSitemapUrls([`${SITE}/index.xml`], { fetchImpl, maxIndexDepth: 0 })
        expect(shallow.urls).toEqual([])
    })

    it('warns about a failed fetch and never fetches a private address', async () => {
        const fetchImpl = files({})
        const failed = await collectSitemapUrls([`${SITE}/missing.xml`], { fetchImpl })
        expect(failed.warnings[0]).toContain('HTTP 404')
        fetchImpl.mockClear()
        const blocked = await collectSitemapUrls(['http://127.0.0.1/sitemap.xml'], { fetchImpl })
        expect(blocked.warnings[0]).toContain('blocked')
        expect(fetchImpl).not.toHaveBeenCalled()
    })
})
