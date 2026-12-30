import { vi } from 'vitest'
import { app } from '../../src/server'

export function send(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    return app.request(path, {
        method,
        headers: { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    })
}

export async function json<T = any>(path: string): Promise<T> {
    return (await app.request(path)).json() as Promise<T>
}

/** Replaces the network. Unknown addresses answer 404. */
export function stubNetwork(routes: Record<string, () => Response>) {
    const fetchStub = vi.fn(async (input: string | URL | Request, _init?: RequestInit) =>
        routes[String(input)]?.() ?? new Response('nothing', { status: 404 }))
    vi.stubGlobal('fetch', fetchStub)
    return fetchStub
}

export const page = (html: string) => () => new Response(html, { headers: { 'content-type': 'text/html' } })

/** A network that answers no request until the test releases it. */
export function holdNetwork() {
    const release: Array<(res: Response) => void> = []
    const fetchStub = vi.fn((_input: string | URL | Request, _init?: RequestInit) =>
        new Promise<Response>(resolve => release.push(resolve)))
    vi.stubGlobal('fetch', fetchStub)
    return { fetchStub, release }
}
