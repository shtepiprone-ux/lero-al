// @vitest-environment node
/**
 * Task 988 R6-3 (F13): `/` that reaches the root page (the proxy did not send it to an account, session or next-intl language) goes to the site-wide default
 * language of the settings; the `admin-locale` cookie no longer decides it.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`NEXT_REDIRECT ${to}`) } }))
vi.mock('@/modules/admin/lib/settings', () => ({ getDefaultSiteLocale: async () => 'it' }))

import RootRedirectLayout from '../(root)/layout'
import RootPage from '../(root)/page'

type El = { type: unknown; props: { lang?: string; children?: unknown } }

describe('RootPage — the default language (Task 988)', () => {
  it('redirects to /<getDefaultSiteLocale()>', async () => {
    await expect(RootPage()).rejects.toThrow(/^NEXT_REDIRECT \/it$/)
  })
})

describe('RootRedirectLayout — the root layout of `/` (Task 1200 R5-1)', () => {
  it('renders <html lang="sq"> around one <body> that holds the children', () => {
    const child = 'child'
    const html = RootRedirectLayout({ children: child }) as unknown as El
    expect(html.type).toBe('html')
    expect(html.props.lang).toBe('sq')
    const body = html.props.children as El
    expect(body.type).toBe('body')
    expect(body.props.children).toBe(child)
  })
})
