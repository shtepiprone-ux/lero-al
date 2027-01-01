/**
 * Task 1119 AC7 (Revision 2; OWASP Session Management, "Cookies"): in production the session cookies are named `__Host-sb-<project>-auth-token` and carry `Secure`,
 * `Path=/` and no `Domain`; a cookie under the old name is never read and is removed.
 *  - [SEC-1119-WRITERS] the four writers of the session (server, browser, request proxy, `/auth/confirm`) run with the installed `@supabase/ssr`; only Supabase's
 *    answers are stubbed;
 *  - [SEC-1119-OLD-DENY] `refreshSession` drops a session cookie without `__Host-` unread and removes it from the browser;
 *  - [SEC-1119-RULE] the one rule of the cookie's name and attributes.
 * Every value below is synthetic.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isSupabaseSessionCookie, sessionCookieOptions } from '@/lib/auth/sessionCookie'

const jar = vi.hoisted(() => ({ written: [] as { name: string; value: string; options: Record<string, unknown> }[] }))
vi.mock('next/headers', () => ({
  cookies: async () => ({
    getAll: () => [],
    set: (name: string, value: string, options: Record<string, unknown>) => { jar.written.push({ name, value, options }) },
  }),
}))

const URL_OF_PROJECT = 'https://synthref.supabase.co'
const NAME = '__Host-sb-synthref-auth-token'
const USER = { id: '00000000-0000-4000-8000-000000000001', aud: 'authenticated', role: 'authenticated', email: 'synthetic@example.test', app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' }

const session = (expiresIn: number) => ({
  access_token: 'synthetic.access.token',
  token_type: 'bearer',
  expires_in: expiresIn,
  expires_at: Math.floor(Date.now() / 1000) + expiresIn,
  refresh_token: 'synthetic-refresh-token',
  user: USER,
})
/** a session as `@supabase/ssr` stores it in a cookie */
const stored = (expiresIn: number) => `base64-${Buffer.from(JSON.stringify(session(expiresIn)), 'utf8').toString('base64url')}`

const requests: string[] = []
/** Supabase's answers, and nothing else */
function stubSupabase() {
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const url = String(input)
    requests.push(url)
    const answer = url.includes('/auth/v1/verify') || url.includes('/auth/v1/token') ? session(3600) : url.includes('/auth/v1/user') ? USER : []
    return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } })
  }))
}

interface Written { name: string; value: string; attributes: string[] }
/** one `Set-Cookie` or `document.cookie` line */
function parseLine(line: string): Written {
  const [pair, ...attributes] = line.split('; ')
  const at = pair.indexOf('=')
  return { name: pair.slice(0, at), value: pair.slice(at + 1), attributes }
}
const fromOptions = ({ name, value, options }: { name: string; value: string; options: Record<string, unknown> }): Written => ({
  name,
  value,
  attributes: [...(options.secure ? ['Secure'] : []), ...(options.path ? [`Path=${String(options.path)}`] : []), ...(options.domain ? [`Domain=${String(options.domain)}`] : [])],
})

/** the session cookies a writer set (not a removal, not the code verifier): at least one, each as AC7 states it */
function expectHostSessionCookies(written: Written[]) {
  const sessions = written.filter((c) => c.value !== '' && c.name.includes('auth-token') && !c.name.endsWith('-code-verifier'))
  expect(sessions.length, 'at least one session cookie is written').toBeGreaterThan(0)
  for (const cookie of sessions) {
    expect(cookie.name === NAME || cookie.name.startsWith(`${NAME}.`), cookie.name).toBe(true)
    expect(cookie.attributes, cookie.name).toContain('Secure')
    expect(cookie.attributes, cookie.name).toContain('Path=/')
    expect(cookie.attributes.filter((a) => a.toLowerCase().startsWith('domain=')), cookie.name).toEqual([])
  }
}

beforeEach(() => {
  // In jsdom a client opens a channel named as the cookie, so one test's sign-in makes an earlier test's client write its cookie
  // again, at a moment nobody waits for. A server has no `window` and opens none.
  vi.stubGlobal('BroadcastChannel', undefined)
  jar.written.length = 0
  requests.length = 0
  vi.resetModules()
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', URL_OF_PROJECT)
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'synthetic-anon-key')
  stubSupabase()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('[SEC-1119-RULE] the name and the attributes', () => {
  it('in production: the `__Host-` name of the project and `Secure`', () => {
    expect(sessionCookieOptions(URL_OF_PROJECT, true)).toEqual({ name: NAME, secure: true })
  })

  it('outside production, where the development server answers over plain HTTP: not `Secure`, the library\'s own name', () => {
    expect(sessionCookieOptions(URL_OF_PROJECT, false)).toEqual({ secure: false })
    expect(sessionCookieOptions(URL_OF_PROJECT)).toEqual({ secure: false })
  })

  it('reads NODE_ENV when not told', () => {
    vi.stubEnv('NODE_ENV', 'production')
    expect(sessionCookieOptions(URL_OF_PROJECT)).toEqual({ name: NAME, secure: true })
  })

  it.each([[NAME], [`${NAME}.0`], [`${NAME}.12`], ['sb-x-auth-token']])('accepts %s', (name) => {
    expect(isSupabaseSessionCookie(name)).toBe(true)
  })

  it.each([['__Secure-sb-x-auth-token'], ['__Host-sb-x-auth-token-code-verifier'], ['__Host-__Host-sb-x-auth-token'], ['x__Host-sb-x-auth-token']])('refuses %s', (name) => {
    expect(isSupabaseSessionCookie(name)).toBe(false)
  })
})

describe('[SEC-1119-WRITERS] every writer of the session, in production', () => {
  beforeEach(() => { vi.stubEnv('NODE_ENV', 'production') })

  it('a sign-in reaches no earlier client: two server clients write one session cookie each, and none later', async () => {
    const { createClient } = await import('@/lib/supabase/server')
    for (let i = 0; i < 2; i += 1) {
      const supabase = await createClient()
      const { error } = await supabase.auth.verifyOtp({ token_hash: 'synthetic-hash', type: 'magiclink' })
      expect(error).toBeNull()
    }
    // the second write of an earlier client waits for nobody: give it the time to happen
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(jar.written.filter((c) => c.value !== '' && c.name.includes('auth-token') && !c.name.endsWith('-code-verifier'))).toHaveLength(2)
  })

  it('the server client (`src/lib/supabase/server.ts`)', async () => {
    const { createClient } = await import('@/lib/supabase/server')
    const supabase = await createClient()
    const { error } = await supabase.auth.verifyOtp({ token_hash: 'synthetic-hash', type: 'magiclink' })
    expect(error).toBeNull()
    expectHostSessionCookies(jar.written.map(fromOptions))
  })

  it('the browser client (`src/lib/supabase/client.ts`)', async () => {
    const lines: string[] = []
    Object.defineProperty(document, 'cookie', { configurable: true, get: () => '', set: (line: string) => { lines.push(line) } })
    try {
      const { createClient } = await import('@/lib/supabase/client')
      const supabase = createClient()
      const { error } = await supabase.auth.verifyOtp({ token_hash: 'synthetic-hash', type: 'magiclink' })
      expect(error).toBeNull()
      await supabase.auth.stopAutoRefresh()
      expectHostSessionCookies(lines.map(parseLine))
    } finally {
      delete (document as unknown as { cookie?: string }).cookie
    }
  })

  it('the request proxy (`refreshSession`): the refreshed session', async () => {
    const { refreshSession } = await import('@/lib/auth/middleware')
    // an expired session under the new name: the SDK refreshes it, and the writer under test sets the cookies
    const { response } = await refreshSession(new NextRequest('https://lero.al/sq', { headers: { cookie: `${NAME}=${stored(-60)}` } }))
    expect(requests.some((u) => u.includes('/auth/v1/token'))).toBe(true)
    expectHostSessionCookies(response.headers.getSetCookie().map(parseLine))
  })

  it('the confirmation route (`POST /auth/confirm`)', async () => {
    vi.stubEnv('VERCEL_ENV', 'production')
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://lero.al')
    const { POST } = await import('@/app/auth/confirm/route')
    const response = await POST(new NextRequest('https://lero.al/auth/confirm', {
      method: 'POST',
      body: new URLSearchParams({ token_hash: 'synthetic-hash', type: 'magiclink', next: '/sq' }),
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://lero.al' },
    }))
    expect(response.headers.get('location')).toBe('https://lero.al/sq')
    expectHostSessionCookies(response.headers.getSetCookie().map(parseLine))
  })
})

// A Server Action that sets a cookie makes Next.js render the page again, and for a guest that page comes from the site's own tree, not the cached one they see: the header is mounted anew and
// the sign-in sheet closes before it can show the answer. The links of the e-mails carry a `token_hash`, so the code verifier the library would keep in a cookie is read by nobody.
describe('sign-up and the password reset write no cookie', () => {
  const asked = (path: string) => requests.filter((u) => u.includes(path)).length

  it('the control: the server client itself keeps the code verifier in a cookie', async () => {
    const { createClient } = await import('@/lib/supabase/server')
    await (await createClient()).auth.resetPasswordForEmail('synthetic@example.test')
    expect(jar.written.some((c) => c.name.endsWith('-code-verifier'))).toBe(true)
  })

  it('signUpWithCaptcha', async () => {
    const { signUpWithCaptcha } = await import('@/modules/auth/actions/captcha')
    const result = await signUpWithCaptcha({ email: 'synthetic@example.test', password: 'synthetic-value', captchaToken: 'synthetic', emailRedirectTo: 'http://localhost:3000/auth/callback' })
    expect(result).toEqual({ ok: true })
    expect(asked('/auth/v1/signup')).toBe(1)
    expect(jar.written).toEqual([])
  })

  it('requestPasswordResetWithCaptcha', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { requestPasswordResetWithCaptcha } = await import('@/modules/auth/actions/captcha')
    const result = await requestPasswordResetWithCaptcha({ email: 'synthetic@example.test', captchaToken: 'synthetic', redirectTo: 'http://localhost:3000/auth/callback' })
    expect(result).toEqual({ ok: true })
    expect(asked('/auth/v1/recover')).toBe(1)
    expect(jar.written).toEqual([])
  })
})

describe('[SEC-1119-OLD-DENY] a session cookie without `__Host-`', () => {
  const OLD = 'sb-synthref-auth-token'
  const request = () => new NextRequest('https://lero.al/sq', { headers: { cookie: `${OLD}=${stored(3600)}; ${OLD}.1=part; lero_ui_locale=sq; other=1` } })

  it('in production it asks Supabase nothing, reaches the page without it, keeps the other cookies and is removed from the browser', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    const { refreshSession } = await import('@/lib/auth/middleware')
    const incoming = request()
    const { response, accountLocale } = await refreshSession(incoming)
    expect(requests).toEqual([])
    expect(accountLocale).toBeNull()
    expect(incoming.cookies.getAll().map((c) => c.name)).toEqual(['lero_ui_locale', 'other'])
    // what `NextResponse.next({ request })` hands on to the page
    expect(response.headers.get('x-middleware-request-cookie')).toBe('lero_ui_locale=sq; other=1')
    expect(response.headers.getSetCookie()).toEqual([`${OLD}=; Path=/; Max-Age=0`, `${OLD}.1=; Path=/; Max-Age=0`])
  })

  it('outside production it is the session cookie: read and kept', async () => {
    const { refreshSession } = await import('@/lib/auth/middleware')
    const incoming = request()
    const { response } = await refreshSession(incoming)
    expect(requests.some((u) => u.includes('/auth/v1/user'))).toBe(true)
    expect(incoming.cookies.get(OLD)).toBeDefined()
    expect(response.headers.getSetCookie()).toEqual([])
  })
})
