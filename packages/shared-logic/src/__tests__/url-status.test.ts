import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkUrlStatus } from '../url-checker'

const OLD = 'https://old.example.com/page?q=1'
const NEW = 'https://new.example.com'

function answer(...responses: Array<Response | Error>) {
    const fetchStub = vi.fn(async (_url: string, _init: RequestInit) => {
        const next = responses.shift()!
        if (next instanceof Error) throw next
        return next
    })
    vi.stubGlobal('fetch', fetchStub)
    return fetchStub
}
const status = (code: number, location?: string) =>
    new Response(null, { status: code, headers: location ? { location } : {} })

afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
})

describe('checkUrlStatus', () => {
    it.each([[200, 'OK'], [404, 'Missing'], [500, 'Error']])('maps %i to %s', async (code, result) => {
        const fetchStub = answer(status(code))
        expect(await checkUrlStatus(OLD, `${NEW}/`)).toMatchObject({ statusCode: code, result, newUrl: `${NEW}/page?q=1` })
        expect(fetchStub.mock.calls[0][0]).toBe(`${NEW}/page?q=1`)
    })

    it('records a redirect chain with a relative Location', async () => {
        answer(status(301, '/one'), status(302, 'https://new.example.com/two'), status(200))
        expect(await checkUrlStatus(OLD, NEW)).toMatchObject({
            result: 'Redirected', statusCode: 200,
            redirectChain: [`${NEW}/one`, `${NEW}/two`], finalUrl: `${NEW}/two`,
        })
    })

    it('stops at the first answer when redirects are not followed', async () => {
        const fetchStub = answer(status(301, '/one'))
        expect(await checkUrlStatus(OLD, NEW, { followRedirects: false }))
            .toMatchObject({ statusCode: 301, redirectChain: [] })
        expect(fetchStub).toHaveBeenCalledTimes(1)
    })

    it('does not fetch a private domain', async () => {
        const fetchStub = answer()
        const result = await checkUrlStatus(OLD, 'http://10.0.0.1')
        expect(result.result).toBe('Error')
        expect(result.error).toContain('blocked')
        expect(fetchStub).not.toHaveBeenCalled()
    })

    it('retries after a network error', async () => {
        vi.useFakeTimers()
        answer(new Error('reset'), status(200))
        const pending = checkUrlStatus(OLD, NEW)
        await vi.advanceTimersByTimeAsync(1000)
        expect(await pending).toMatchObject({ result: 'OK', retryCount: 1 })
    })

    it('sends the override token only when asked to', async () => {
        const fetchStub = answer(status(200), status(200))
        await checkUrlStatus(OLD, NEW, { useOverrideToken: true, edgeOverrideToken: 't' })
        await checkUrlStatus(OLD, NEW, { edgeOverrideToken: 't' })
        expect(fetchStub.mock.calls.map(c => c[1].headers)).toEqual([{ 'X-EdgeRedirect-Override': 't' }, {}])
    })
})
