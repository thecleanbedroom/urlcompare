import { describe, expect, it, vi } from 'vitest'
import type { UrlCompareService } from 'shared-types'
import { handleToolCall } from '../src/handlers'

async function call(name: string, args: Record<string, unknown>, method: string, result: unknown = { done: true }) {
    const fn = vi.fn(async (..._args: unknown[]) => result)
    const service = { [method]: fn } as unknown as UrlCompareService
    const answer = await handleToolCall(service, name, args)
    return { fn, data: JSON.parse((answer.content[0] as { text: string }).text), isError: answer.isError }
}

describe('tool calls', () => {
    it.each([
        ['list_discovered_urls', { urlSetId: 's', limit: '2' }, 'listDiscoveredUrls', ['s', { limit: 2, offset: undefined }]],
        ['update_url_set', { urlSetId: 's', addManualUrls: ['u'] }, 'updateUrlSet', ['s', { included: undefined, addManualUrls: ['u'] }]],
        ['get_job_status', { jobId: 'j', kind: 'other' }, 'getJobStatus', ['j', undefined]],
        ['get_comparison_report', { jobId: 'j', offset: 1 }, 'getComparisonReport', ['j', { limit: undefined, offset: 1 }]],
        ['list_jobs', { kind: 'discovery' }, 'listJobs', ['discovery']],
    ])('%s reaches the service', async (name, args, method, expected) => {
        const { fn, data, isError } = await call(name, args, method)
        expect(fn.mock.calls[0]).toEqual(expected)
        expect(data).toEqual({ done: true })
        expect(isError).toBeFalsy()
    })

    it('reports an unknown tool', async () => {
        const { data, isError } = await call('nothing', {}, 'listJobs')
        expect(isError).toBe(true)
        expect(data.error.code).toBe('not_found')
    })
})
