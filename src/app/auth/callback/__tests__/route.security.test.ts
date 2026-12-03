// @vitest-environment node
/**
 * Security (Task 923 Revision 7, finding S5): GET /auth/callback must never redirect off the site, whatever `next` holds.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let exchangeError: unknown = null
const exchanged: string[] = []
let profiles = 0
vi.mock('@/lib/auth/server', () => ({
  exchangeCodeForSession: vi.fn(async (code: string) => { exchanged.push(code); return { error: exchangeError } }),
  ensureUserProfile: vi.fn(async () => { profiles++ }),
}))

import { GET } from '../route'

const ORIGIN = 'https://lero.al'
const BS = String.fromCharCode(92)
const get = (qs: string) => GET(new NextRequest(`${ORIGIN}/auth/callback?${qs}`))
const location = (r: Response) => new URL(r.headers.get('location') ?? '', ORIGIN)

beforeEach(() => {
  exchangeError = null; exchanged.length = 0; profiles = 0
  // Task 984: the redirects take the canonical origin of the configuration; these cases run as production (O984-3)
  vi.stubEnv('VERCEL_ENV', 'production')
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://lero.al')
})
afterEach(() => { vi.unstubAllEnvs() })

describe('after a good code', () => {
  it('goes to the requested path of this site and makes sure the profile exists', async () => {
    const res = await get('code=abc&next=/en/cabinet')
    expect(location(res).href).toBe(`${ORIGIN}/en/cabinet`)
    expect(exchanged).toEqual(['abc'])
    expect(profiles).toBe(1)
  })

  it('goes to the home page when there is no next', async () => {
    expect(location(await get('code=abc')).href).toBe(`${ORIGIN}/`)
  })

  it.each([
    ['@evil.example'],
    ['.evil.example'],
    ['//evil.example'],
    [`/${BS}evil.example`],
    ['https://evil.example'],
    ['javascript:alert(1)'],
    ['/%09/evil.example'.replaceAll('%09', '\t')],
  ])('never leaves the site for next=%j', async (next) => {
    const res = await get(`code=abc&next=${encodeURIComponent(next)}`)
    expect(location(res).origin).toBe(ORIGIN)
    expect(location(res).host).toBe('lero.al')
  })
})

describe('after a bad or missing code', () => {
  it('goes to the login page of the locale in next, with the error flag', async () => {
    exchangeError = { message: 'bad' }
    const res = await get('code=abc&next=/uk/cabinet')
    expect(location(res).pathname).toBe('/uk/auth/login')
    expect(location(res).searchParams.get('error')).toBe('auth_callback_failed')
    expect(profiles).toBe(0)
  })

  it('without a code it does not call the exchange and goes to the default locale login', async () => {
    const res = await get('next=/it/x')
    expect(exchanged).toEqual([])
    expect(location(res).pathname).toBe('/it/auth/login')
  })

  it.each([['@evil.example'], ['//evil.example/sq/'], ['https://evil.example/en/']])('an attack in next (%s) still ends on the site login page', async (next) => {
    const res = await get(`next=${encodeURIComponent(next)}`)
    expect(location(res).host).toBe('lero.al')
  })
})

// Task 984 AC4: the origin of every redirect is the canonical origin of the configuration, never the request's host
describe('the origin of the redirect', () => {
  const foreign = (qs: string) => [
    new NextRequest(`https://evil.example/auth/callback?${qs}`),
    new NextRequest(`http://localhost:3000/auth/callback?${qs}`, { headers: { 'x-forwarded-host': 'evil.example', 'x-forwarded-proto': 'https' } }),
    new NextRequest(`https://lero-al.vercel.app/auth/callback?${qs}`, { headers: { host: 'evil.example' } }),
  ]
  const raw = (r: Response) => r.headers.get('location') ?? ''

  it('[SEC-984-CALLBACK-HOST-DENY] a code that exchanges, one that fails and none redirect on https://lero.al whatever host the request names', async () => {
    for (const request of foreign('code=abc&next=/en/cabinet')) {
      exchangeError = null
      expect(raw(await GET(request)), request.url).toBe('https://lero.al/en/cabinet')
    }
    for (const request of foreign('code=abc&next=/uk/cabinet')) {
      exchangeError = { message: 'bad' }
      expect(raw(await GET(request)), request.url).toBe('https://lero.al/uk/auth/login?error=auth_callback_failed')
    }
    for (const request of foreign('next=/it/x')) {
      expect(raw(await GET(request)), request.url).toBe('https://lero.al/it/auth/login?error=auth_callback_failed')
    }
    // `next` is still judged against the canonical origin: an absolute address on the request's host is refused
    exchangeError = null
    const [onEvil] = foreign(`code=abc&next=${encodeURIComponent('https://evil.example/en/cabinet')}`)
    expect(raw(await GET(onEvil))).toBe('https://lero.al/')
  })

  it.each([
    ['a preview (no sign-in, O984-2)', { VERCEL_ENV: 'preview', VERCEL_URL: 'lero-al-abc123-team.vercel.app' }],
    ['production with another site URL', { VERCEL_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'https://staging.lero.al' }],
    ['a production target that differs', { VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'preview' }],
    ['an unknown VERCEL_ENV', { VERCEL_ENV: 'staging' }],
  ])('[SEC-984-CALLBACK-NONE] %s: 500 with no Location and no cookie, and no code is exchanged', async (_label, env) => {
    vi.unstubAllEnvs()
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
    for (const qs of ['code=abc&next=/en/cabinet', 'next=/en/x']) {
      const res = await GET(new NextRequest(`https://lero.al/auth/callback?${qs}`))
      expect(res.status).toBe(500)
      expect(res.headers.get('location')).toBeNull()
      expect(res.headers.get('set-cookie')).toBeNull()
    }
    expect(exchanged).toEqual([])
    expect(profiles).toBe(0)
  })

  it('[SEC-984-CALLBACK-NONE] a production build without a loopback site URL (no VERCEL_ENV) answers 500', async () => {
    vi.unstubAllEnvs()
    vi.stubEnv('VERCEL_ENV', undefined)
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://lero.al')
    const res = await GET(new NextRequest('https://lero.al/auth/callback?code=abc'))
    expect(res.status).toBe(500)
    expect(res.headers.get('location')).toBeNull()
    expect(exchanged).toEqual([])
  })
})
