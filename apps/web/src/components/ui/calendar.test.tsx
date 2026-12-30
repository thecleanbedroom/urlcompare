import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Calendar } from './calendar'

describe('Calendar', () => {
    const html = renderToStaticMarkup(createElement(Calendar, {
        mode: 'single',
        month: new Date(2026, 0, 1),
        selected: new Date(2026, 0, 15),
        showOutsideDays: false,
    }))

    it('shows the month with its navigation', () => {
        expect(html).toContain('data-slot="calendar"')
        expect(html).toContain('January 2026')
        expect(html).toContain('aria-label="Go to the Previous Month"')
        expect(html).toContain('aria-label="Go to the Next Month"')
    })

    it('has a button for each day and marks the selected one', () => {
        expect(html.match(/<button[^>]*data-day="/g)).toHaveLength(31)
        expect(html.match(/data-selected-single="true"/g)).toHaveLength(1)
    })
})
