/**
 * Task 1109: a missing page under a language.
 *  - AC1: the catch-all `[...rest]/page.tsx` sends every address no other route matches to `notFound()`; it exports nothing else and reads nothing (no database
 *    client, no language, no message).
 *  - AC2: `not-found.tsx` renders, with the request's language from `getLocale()`, that bundle's `not_found.title`, `not_found.text` and `not_found.home_action`, and
 *    links only to that language's home page; no `not_found` string of another bundle shows; the three keys are non-empty in the four bundles.
 * `next-intl/server` resolves keys from the real messages of `messages/<locale>.json`; the view is the real one under the project theme.
 */
import React from 'react'
import { cleanup, render } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { theme } from '@/design-system/mantine/theme'
import enMessages from '../../../../../messages/en.json'
import sqMessages from '../../../../../messages/sq.json'
import ukMessages from '../../../../../messages/uk.json'
import itMessages from '../../../../../messages/it.json'

type Bundle = Record<string, unknown>
const BUNDLES: Record<string, Bundle> = { sq: sqMessages as Bundle, en: enMessages as Bundle, uk: ukMessages as Bundle, it: itMessages as Bundle }
const KEYS = ['title', 'text', 'home_action'] as const

function lookup(bundle: Bundle, path: string): string {
  const value = path.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Bundle)[part] : undefined), bundle)
  if (typeof value !== 'string') throw new Error(`missing message ${path}`)
  return value
}

const state = vi.hoisted(() => ({ locale: 'en' }))

const mocks = vi.hoisted(() => ({
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND')
  }),
  createClient: vi.fn(),
  getLocale: vi.fn(async () => state.locale),
  getTranslations: vi.fn(),
}))

vi.mock('next/navigation', () => ({ notFound: mocks.notFound }))
vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
vi.mock('next-intl/server', () => ({ getLocale: mocks.getLocale, getTranslations: mocks.getTranslations }))

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })))
})

beforeEach(() => {
  vi.clearAllMocks()
  // getTranslations(namespace?) or getTranslations({ locale?, namespace? }): a `t(key)` over the real bundle of the given language, else the request's
  mocks.getTranslations.mockImplementation(async (arg?: string | { locale?: string; namespace?: string }) => {
    const options = typeof arg === 'string' ? { namespace: arg } : arg ?? {}
    const bundle = BUNDLES[options.locale ?? state.locale]
    return (key: string) => lookup(bundle, options.namespace ? `${options.namespace}.${key}` : key)
  })
})
afterEach(cleanup)

describe('[...rest] page (Task 1109 AC1)', () => {
  it('throws through notFound(), exports nothing else and reads nothing', async () => {
    const page = await import('../[...rest]/page')
    expect(Object.keys(page), 'no generateMetadata or other export').toEqual(['default'])
    const Rest = page.default as () => unknown
    let thrown: unknown
    try {
      await Rest()
    } catch (error) {
      thrown = error
    }
    expect((thrown as Error | undefined)?.message, 'the not-found signal').toBe('NEXT_NOT_FOUND')
    expect(mocks.notFound).toHaveBeenCalledTimes(1)
    expect(mocks.createClient, 'no database read').not.toHaveBeenCalled()
    expect(mocks.getLocale, 'no language read').not.toHaveBeenCalled()
    expect(mocks.getTranslations, 'no message read').not.toHaveBeenCalled()
  })
})

describe('not-found page (Task 1109 AC2)', () => {
  it('has the three not_found keys, non-empty, in the four bundles', () => {
    for (const [locale, bundle] of Object.entries(BUNDLES)) {
      for (const key of KEYS) expect(lookup(bundle, `not_found.${key}`).trim().length, `${locale} not_found.${key}`).toBeGreaterThan(0)
    }
  })

  for (const locale of Object.keys(BUNDLES)) {
    it(`speaks ${locale} and leads to /${locale}`, async () => {
      state.locale = locale
      const { default: NotFound } = await import('../not-found')
      const { container } = render(<MantineProvider theme={theme}>{await NotFound()}</MantineProvider>)
      const bundle = BUNDLES[locale]

      expect(mocks.getLocale, 'the language of the request').toHaveBeenCalled()
      for (const key of KEYS) expect(container.textContent, `${locale} not_found.${key}`).toContain(lookup(bundle, `not_found.${key}`))
      expect(container.querySelector(`nav[aria-label="${lookup(bundle, 'common.aria_breadcrumb')}"]`), `${locale} the breadcrumb`).not.toBeNull()

      // every link goes to the home page of the language: the breadcrumb's home and the one action
      const links = Array.from(container.querySelectorAll('a')).map((a) => [a.textContent, a.getAttribute('href')])
      expect(links, `${locale} the links`).toEqual([
        [lookup(bundle, 'nav.home'), `/${locale}`],
        [lookup(bundle, 'not_found.home_action'), `/${locale}`],
      ])

      // no not_found string of another bundle
      for (const [other, otherBundle] of Object.entries(BUNDLES)) {
        if (other === locale) continue
        for (const key of KEYS) expect(container.textContent, `${locale} shows ${other} not_found.${key}`).not.toContain(lookup(otherBundle, `not_found.${key}`))
      }
    })
  }
})
