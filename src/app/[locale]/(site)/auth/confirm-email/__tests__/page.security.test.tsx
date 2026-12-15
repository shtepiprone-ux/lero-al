/**
 * Security (owner, 2026-12-13): the e-mail change link (`/<locale>/auth/confirm-email?token=…`, built in
 * `src/modules/cabinet/actions/index.ts`) opens a page whose button spends the one-time token; opening the page spends
 * nothing, so a mail scanner that follows the link first (Microsoft Safe Links) cannot use it up (Supabase, "Email
 * prefetching": https://supabase.com/docs/guides/auth/auth-email-templates). The button's form posts to POST
 * /auth/confirm-email (review of 2026-12-14, F2: a native post of this page carries `Origin: null`, which a Server Action
 * refuses), whose own tests hold the spending and the refusal of another site.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MantineProvider } from '@mantine/core'
import { theme } from '@/design-system/mantine/theme'

const consumeEmailChangeToken = vi.fn()
vi.mock('@/modules/cabinet/actions', () => ({ consumeEmailChangeToken: (token: string) => consumeEmailChangeToken(token) }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children),
}))

import ConfirmEmailPage from '../page'

const open = (sp: Record<string, string>) => ConfirmEmailPage({ params: Promise.resolve({ locale: 'uk' }), searchParams: Promise.resolve(sp) }) as Promise<React.ReactElement>
const html = (el: React.ReactElement) => renderToStaticMarkup(<MantineProvider theme={theme}>{el}</MantineProvider>)

beforeEach(() => {
  consumeEmailChangeToken.mockReset()
})

describe('the e-mail change link', () => {
  it('opening the page with a token spends nothing and shows the button whose form posts the token and the locale to /auth/confirm-email', async () => {
    const out = html(await open({ token: 'tok-1' }))
    expect(consumeEmailChangeToken).not.toHaveBeenCalled()
    expect(out).toContain('link_confirm_title')
    const formTag = /<form[^>]*>/.exec(out)?.[0] ?? ''
    expect(formTag).toContain('method="post"')
    expect(formTag).toContain('action="/auth/confirm-email"')
    expect(out).toContain('name="token" value="tok-1"')
    expect(out).toContain('name="locale" value="uk"')
    expect(out).toMatch(/<button[^>]*type="submit"/)
  })

  it('the result pages: confirmed, each error, and no token at all', async () => {
    expect(html(await open({ confirmed: '1' }))).toContain('confirm_email_success_title')
    expect(html(await open({ error: 'expired' }))).toContain('confirm_email_error_expired')
    expect(html(await open({ error: 'consumed' }))).toContain('confirm_email_error_consumed')
    expect(html(await open({ error: '<script>' }))).toContain('confirm_email_error_invalid')
    expect(html(await open({}))).toContain('confirm_email_error_invalid')
    expect(consumeEmailChangeToken).not.toHaveBeenCalled()
  })
})
