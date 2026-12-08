/**
 * Task 1109 AC3: the not-found page's view renders only its props. The REAL `NotFoundView` (the real listings page frame and the real canonical empty state, under the
 * project theme) shows the breadcrumb (the `breadcrumbAriaLabel` nav with one home link to `homeHref` labelled `homeLabel`, then the current crumb), the title, the
 * text and exactly one link outside the breadcrumb, labelled `actionLabel`, to `homeHref`; no other link, no button and no text other than the given strings.
 * The strings are made up here on purpose: the view takes strings, never a message key, a request parameter or a header.
 */
import React from 'react'
import { cleanup, render } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { theme } from '@/design-system/mantine/theme'
import { NotFoundView, type NotFoundViewProps } from '../NotFoundView'

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })))
})
afterEach(cleanup)

const props: NotFoundViewProps = {
  homeHref: '/xx-home',
  homeLabel: 'Crumb home label',
  currentLabel: 'Crumb current label',
  breadcrumbAriaLabel: 'Crumb navigation label',
  title: 'The title given',
  description: 'The text given',
  actionLabel: 'The action given',
}

describe('NotFoundView (Task 1109 AC3)', () => {
  it('renders the breadcrumb, the title, the text and one action home, and nothing else', () => {
    const { container } = render(<MantineProvider theme={theme}><NotFoundView {...props} /></MantineProvider>)

    // the breadcrumb: its label, the home link, then the current crumb
    const crumbs = container.querySelector(`nav[aria-label="${props.breadcrumbAriaLabel}"]`)
    expect(crumbs, 'the breadcrumb').not.toBeNull()
    expect(Array.from(crumbs!.querySelectorAll('a')).map((a) => [a.textContent, a.getAttribute('href')]), 'the breadcrumb links').toEqual([[props.homeLabel, props.homeHref]])
    expect(crumbs!.textContent, 'the current crumb').toContain(props.currentLabel)

    // the title and the text
    expect(container.textContent, 'the title').toContain(props.title)
    expect(container.textContent, 'the text').toContain(props.description)

    // exactly one link outside the breadcrumb, with the action's label, to the home page; no button
    const actions = Array.from(container.querySelectorAll('a')).filter((a) => !a.closest('nav'))
    expect(actions.map((a) => [a.textContent, a.getAttribute('href')]), 'one action home').toEqual([[props.actionLabel, props.homeHref]])
    expect(container.querySelectorAll('button').length, 'no button').toBe(0)

    // nothing else is written: after the given strings are removed only separators and spaces remain (the provider's style element is not text the page shows)
    const shown = container.cloneNode(true) as HTMLElement
    shown.querySelectorAll('style').forEach((style) => style.remove())
    let rest = shown.textContent ?? ''
    for (const text of [props.homeLabel, props.currentLabel, props.title, props.description, props.actionLabel]) rest = rest.replace(text, '')
    expect(rest.replace(/[\s/]/g, ''), 'no other text').toBe('')
  })
})
