// @vitest-environment node
/**
 * Security (owner, 2026-12-13; review of 2026-12-14, F2): the button of the e-mail change page (`/<locale>/auth/confirm-email?token=…`) posts its form here, and only
 * that spends the one-time token. The page sends no Referer (`Referrer-Policy: no-referrer`, src/lib/security/headers.ts), so a browser's native form post carries
 * `Origin: null` (Fetch Standard, "Origin header"), which Next.js refuses for a Server Action; this route takes it by Sec-Fetch-Site, the primary signal, with the
 * Origin header as its fallback, and refuses another site (OWASP CSRF Prevention Cheat Sheet, "Fetch Metadata headers").
 */
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const consumeEmailChangeToken = vi.fn()
vi.mock('@/modules/cabinet/actions', () => ({ consumeEmailChangeToken: (token: string) => consumeEmailChangeToken(token) }))

import { POST } from '../route'

const ORIGIN = 'https://lero.al'
const BROWSER = { origin: 'null', 'sec-fetch-site': 'same-origin' }
const formOf = (fields: Record<string, string>, headers: Record<string, string> = BROWSER) =>
  new NextRequest(`${ORIGIN}/auth/confirm-email`, { method: 'POST', body: new URLSearchParams(fields), headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers } })

beforeEach(() => {
  consumeEmailChangeToken.mockReset()
  vi.unstubAllEnvs()
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', ORIGIN)
})

describe('POST /auth/confirm-email', () => {
  it('the form as a browser sends it (Origin null, Sec-Fetch-Site same-origin) spends the token once and shows the result with 303', async () => {
    consumeEmailChangeToken.mockResolvedValue({ success: true })
    const res = await POST(formOf({ token: 'tok-1', locale: 'uk' }))
    expect(res.status).toBe(303)
    expect(res.headers.get('location')).toBe(`${ORIGIN}/uk/auth/confirm-email?confirmed=1`)
    expect(consumeEmailChangeToken).toHaveBeenCalledTimes(1)
    expect(consumeEmailChangeToken).toHaveBeenCalledWith('tok-1')
  })

  it('a browser without Sec-Fetch-Site is taken by this Origin (the fallback)', async () => {
    consumeEmailChangeToken.mockResolvedValue({ success: true })
    const res = await POST(formOf({ token: 'tok-1', locale: 'en' }, { origin: ORIGIN }))
    expect(res.headers.get('location')).toBe(`${ORIGIN}/en/auth/confirm-email?confirmed=1`)
  })

  it.each(['expired', 'consumed', 'invalid'])('a %s token leads to its error', async (errorCode) => {
    consumeEmailChangeToken.mockResolvedValue({ success: false, errorCode })
    const res = await POST(formOf({ token: 'tok-1', locale: 'it' }))
    expect(res.headers.get('location')).toBe(`${ORIGIN}/it/auth/confirm-email?error=${errorCode}`)
  })

  it('a form with no token spends nothing and leads to the invalid link', async () => {
    const res = await POST(formOf({ locale: 'sq' }))
    expect(consumeEmailChangeToken).not.toHaveBeenCalled()
    expect(res.headers.get('location')).toBe(`${ORIGIN}/sq/auth/confirm-email?error=invalid`)
  })

  it('a locale that is not one of the site stays on the site, in sq', async () => {
    consumeEmailChangeToken.mockResolvedValue({ success: true })
    for (const locale of ['//evil.example', 'evil.example', 'xx', '']) {
      const res = await POST(formOf({ token: 'tok-1', locale }))
      expect(res.headers.get('location'), locale).toBe(`${ORIGIN}/sq/auth/confirm-email?confirmed=1`)
    }
  })

  it.each([
    ['another site', { origin: 'https://evil.example' }],
    ['no Origin and no Sec-Fetch-Site', {}],
    ['the null origin alone', { origin: 'null' }],
    ['another site that the browser names in Sec-Fetch-Site', { origin: 'null', 'sec-fetch-site': 'cross-site' }],
    ['a sibling subdomain (same-site)', { origin: 'null', 'sec-fetch-site': 'same-site' }],
  ])('a post from %s is refused with 403 and spends nothing', async (_label, headers) => {
    const res = await POST(formOf({ token: 'tok-1', locale: 'uk' }, headers))
    expect(res.status).toBe(403)
    expect(res.headers.get('location')).toBeNull()
    expect(consumeEmailChangeToken).not.toHaveBeenCalled()
  })

  it('no canonical origin (a preview) fails closed with 500 and spends nothing', async () => {
    vi.unstubAllEnvs()
    vi.stubEnv('VERCEL_ENV', 'preview')
    const res = await POST(formOf({ token: 'tok-1', locale: 'uk' }))
    expect(res.status).toBe(500)
    expect(consumeEmailChangeToken).not.toHaveBeenCalled()
  })
})
