// @vitest-environment node
/**
 * Security (Task 923 R68 (b), R72 (e)): which requests `src/proxy.ts` (Next 16 name of the former middleware) refreshes the session on, and the default language it routes with.
 *  - SEC-X-SRV-SESSION-REFRESH-SCOPE: the session is refreshed on /admin and on the API routes, so a refused (banned or deleted) session ends there too (R45 (a)) and an
 *    expired one is renewed before a page or handler reads it; the routes that carry no session (the cron jobs and the Auth e-mail hook) are left out of the matcher;
 *    /api gets no locale routing (no prefix, no redirect); since Task 988 the admin lives under the language slug and is locale routed like every page.
 *  - R72 (e): the staff-chosen default language drives locale routing, is cached for five minutes, accepts only the four supported languages, and is read from
 *    `rpc/site_default_locale` with the publishable key on `apikey` only (Task 1189). (Before Task 952 an older copy of this logic sat in a `src/proxy.ts` that Next 15 never ran; Next 16 runs `src/proxy.ts` itself, and it is the only gate.)
 * The real middleware runs; the Supabase client, next-intl's middleware and the network are doubles. Every value is synthetic.
 */
import { NextRequest, NextResponse } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = { getUserCalls: 0 }
vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getUser: async () => { state.getUserCalls++; return { data: {} } } } }),
}))
const intl: { configs: Record<string, unknown>[] } = { configs: [] }
vi.mock('next-intl/middleware', () => ({
  default: (config: Record<string, unknown>) => {
    intl.configs.push(config)
    return (req: NextRequest) => {
      const r = NextResponse.next()
      r.headers.set('x-intl-default', String(config.defaultLocale))
      r.headers.set('x-intl-path', req.nextUrl.pathname)
      return r
    }
  },
}))
vi.mock('@/i18n/routing', () => ({ routing: { locales: ['sq', 'en', 'uk', 'it'], defaultLocale: 'sq' } }))

const ENV = { ...process.env }
const req = (path: string) => new NextRequest(`https://lero.al${path}`)
// Task 1189: `rpc/site_default_locale` answers the scalar itself (a JSON string, or null), not a row
const fetchOk = (value: unknown) => vi.fn(async () => ({ ok: true, json: async () => value }) as unknown as Response)

beforeEach(() => {
  state.getUserCalls = 0
  intl.configs = []
  vi.resetModules()
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://x.supabase.co'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-SECRET'
  // Task 984: the proxy serves only the origins of the configuration; these cases ask https://lero.al as production (O984-3)
  process.env.VERCEL_ENV = 'production'
  process.env.NEXT_PUBLIC_SITE_URL = 'https://lero.al'
})
afterEach(() => { process.env = { ...ENV }; vi.unstubAllGlobals(); vi.useRealTimers() })

const matcherMatches = async (path: string) => {
  const { config } = await import('@/proxy')
  return new RegExp(`^${config.matcher[0]}$`).test(path)
}

describe('middlewareScope', () => {
  it('[SEC-X-SRV-SESSION-REFRESH-SCOPE] admin and API requests refresh the session', async () => {
    vi.stubGlobal('fetch', fetchOk('en'))
    // the matcher: /admin and the session-carrying API routes are in, the cron jobs and the Auth hook are out
    for (const path of ['/admin', '/admin/users', '/admin/users/00000000-0000-4000-8000-0000000000aa', '/api/presence', '/api/auth/me', '/api/upload-avatar', '/api/listings']) {
      expect(await matcherMatches(path), `${path} is refreshed`).toBe(true)
    }
    for (const path of ['/api/cron/inactivity', '/api/cron/saved-searches', '/api/auth-email-hook', '/auth/callback', '/auth/confirm', '/_next/static/chunk.js', '/favicon.ico']) {
      expect(await matcherMatches(path), `${path} is left out`).toBe(false)
    }

    // the middleware: the session is refreshed on /api, and nothing is routed by locale there
    const { proxy } = await import('@/proxy')
    for (const path of ['/api/presence', '/api']) {
      state.getUserCalls = 0
      const res = await proxy(req(path))
      expect(state.getUserCalls, `${path} refreshes the session`).toBe(1)
      expect(res.headers.get('x-intl-path'), `${path} is not locale routed`).toBeNull()
      expect(res.headers.get('location'), `${path} is not redirected`).toBeNull()
    }
    expect(fetch).not.toHaveBeenCalled()                                  // not even the default-locale lookup runs for them

    // the control: a page of the site still gets the session refresh AND locale routing
    state.getUserCalls = 0
    const page = await proxy(req('/sq/listings'))
    expect(state.getUserCalls).toBe(1)
    expect(page.headers.get('x-intl-path')).toBe('/sq/listings')
    // Task 988: the admin under its language slug gets both too
    state.getUserCalls = 0
    const admin = await proxy(req('/uk/admin/users'))
    expect(state.getUserCalls).toBe(1)
    expect(admin.headers.get('x-intl-path')).toBe('/uk/admin/users')
  })

  it('[Task 964 AC1] robots.txt and each sitemap file are left out of the proxy, and nothing that only resembles them is', async () => {
    // the crawler documents: no session to refresh and no language prefix, so next-intl never redirects them to /sq/robots.txt (a 404)
    // (Revision 1, R1-3: an id of one to three digits; a route that serves request-time ids caches every path it answers, 404 included, so a fourth digit keeps the
    // proxy, which sends it to a 404 page, and the paths an anonymous visitor can add to the cache stay at 1 110)
    for (const path of ['/robots.txt', '/sitemap/0.xml', '/sitemap/12.xml', '/sitemap/999.xml']) {
      expect(await matcherMatches(path), `${path} is left out`).toBe(false)
    }
    // every other path keeps its session refresh and language routing
    for (const path of ['/robots.txt.bak', '/sitemapx', '/sitemap', '/sitemap.xml', '/sitemap/abc.xml', '/sitemap/0.xml/x', '/sitemap/1234.xml', '/sq/listings', '/admin']) {
      expect(await matcherMatches(path), `${path} is still matched`).toBe(true)
    }
  })

  it('[Task 1038 R3-1] the vendored Worker script and its licence are left out of the proxy, and nothing that only resembles them is', async () => {
    // the files directly under /vendor/ that end in .js or .txt read no session, and a language prefix sent them to /sq/vendor/..., a 404
    for (const path of ['/vendor/browser-image-compression-2.0.2.js', '/vendor/browser-image-compression-2.0.2.LICENSE.txt']) {
      expect(await matcherMatches(path), `${path} is left out`).toBe(false)
    }
    // every other path keeps its session refresh and language routing
    for (const path of ['/vendor', '/vendor/', '/vendor/a/b.js', '/vendorx/a.js', '/vendor/x.json', '/sq/vendor/browser-image-compression-2.0.2.js', '/sq/listings', '/admin']) {
      expect(await matcherMatches(path), `${path} is still matched`).toBe(true)
    }
  })

  it('the default language set by staff drives the locale routing, is cached for five minutes and is checked against the four languages', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-20T10:00:00Z'))
    const fetchSpy = fetchOk('en')
    vi.stubGlobal('fetch', fetchSpy)
    const { proxy } = await import('@/proxy')
    const res = await proxy(req('/'))
    expect(res.headers.get('x-intl-default')).toBe('en')
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    // Task 1189 AC1: the one function of the Supabase REST address, the publishable key on `apikey` only; the service key, which bypasses RLS, is never sent
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, { headers: Record<string, string> }]
    expect(url).toBe('https://x.supabase.co/rest/v1/rpc/site_default_locale')
    expect(init.headers).toEqual({ apikey: 'anon' })
    // cached: a second request inside five minutes does not ask again; after five minutes it does
    // Task 1200: `/sq` is a guest's home, rewritten at step 3a before the language lookup; `/sq/listings` still reaches step 4
    await proxy(req('/sq/listings'))
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    vi.setSystemTime(new Date('2026-10-20T10:05:01Z'))
    await proxy(req('/sq/listings'))
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  // Task 984 AC5: a host the site does not serve gets 421, with no Location, no cookie and no session refresh
  it('[SEC-984-PROXY-HOST-REFUSE] a host the configuration does not serve is refused before the session refresh', async () => {
    vi.stubGlobal('fetch', fetchOk('en'))
    const { proxy } = await import('@/proxy')
    const refuse = async (url: string, label: string) => {
      state.getUserCalls = 0
      const res = await proxy(new NextRequest(url, { headers: { cookie: 'lero_ui_locale=uk; sb-x-auth-token=t' } }))
      expect(res.status, label).toBe(421)
      expect(res.headers.get('location'), label).toBeNull()
      expect(res.headers.get('set-cookie'), label).toBeNull()
      expect(res.headers.get('x-intl-path'), label).toBeNull()
      expect(state.getUserCalls, label).toBe(0)
    }
    // production: another domain, the production *.vercel.app alias, www (Vercel's own redirect, never the app's) and plain http
    for (const host of ['https://evil.example', 'https://lero-al.vercel.app', 'https://www.lero.al', 'http://lero.al', 'http://localhost:3000']) {
      for (const path of ['/sq/listings', '/', '/api/presence', '/sq/admin']) await refuse(`${host}${path}`, `production ${host}${path}`)
    }
    // a preview: every host but the deployment's own
    process.env.VERCEL_ENV = 'preview'
    process.env.VERCEL_URL = 'lero-al-abc123-team.vercel.app'
    for (const host of ['https://lero.al', 'https://lero-al.vercel.app', 'https://lero-al-other-team.vercel.app', 'https://evil.example']) {
      await refuse(`${host}/sq/listings`, `preview ${host}`)
    }
    // an unknown or contradictory configuration serves nothing
    for (const env of [{ VERCEL_ENV: 'staging' }, { VERCEL_ENV: 'production', VERCEL_TARGET_ENV: 'preview' }, { VERCEL_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'https://staging.lero.al' }]) {
      process.env = { ...ENV, NEXT_PUBLIC_SUPABASE_URL: 'https://x.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon', ...env }
      await refuse('https://lero.al/sq/listings', JSON.stringify(env))
    }
    expect(fetch).not.toHaveBeenCalled()
  })

  // Task 984 AC6: a served host keeps its origin in the locale redirect; a preview's own hosts work as on main
  it('[SEC-984-PROXY-HOST-ALLOW] a served host gets its pages and its locale redirect on its own origin', async () => {
    vi.stubGlobal('fetch', fetchOk('sq'))
    const { proxy } = await import('@/proxy')
    const guest = (url: string, locale?: string) => new NextRequest(url, locale ? { headers: { cookie: `lero_ui_locale=${locale}` } } : undefined)

    // production: the page, the language-cookie redirect on https://lero.al, and next-intl's routing of a bare path
    expect((await proxy(guest('https://lero.al/sq/listings'))).headers.get('x-intl-path')).toBe('/sq/listings')
    expect((await proxy(guest('https://lero.al/sq/listings/x?a=1', 'uk'))).headers.get('location')).toBe('https://lero.al/uk/listings/x?a=1')
    expect((await proxy(guest('https://lero.al/', 'it'))).headers.get('location')).toBe('https://lero.al/it')

    // a preview: each of the deployment's own hosts gets pages, the language-cookie redirect and next-intl on that host
    process.env.VERCEL_ENV = 'preview'
    process.env.VERCEL_URL = 'lero-al-abc123-team.vercel.app'
    process.env.VERCEL_BRANCH_URL = 'lero-al-git-task-984-team.vercel.app'
    for (const host of ['https://lero-al-abc123-team.vercel.app', 'https://lero-al-git-task-984-team.vercel.app']) {
      state.getUserCalls = 0
      const page = await proxy(guest(`${host}/en/listings`))
      expect(page.status, host).toBe(200)
      expect(page.headers.get('x-intl-path'), host).toBe('/en/listings')
      expect(state.getUserCalls, host).toBe(1)
      expect((await proxy(guest(`${host}/sq/listings/x?a=1`, 'uk'))).headers.get('location'), host).toBe(`${host}/uk/listings/x?a=1`)
      expect((await proxy(guest(`${host}/`))).headers.get('x-intl-path'), `${host}: next-intl routes the bare path`).toBe('/')
    }

    // the CI build (a production build with a loopback site URL): its served origin keeps its own form in the redirect. Next.js's NextURL writes every loopback
    // hostname as `localhost` (next/dist/server/web/next-url.js), so the proxy compares a served loopback origin in that form and redirects on the served one
    process.env = { ...ENV, NEXT_PUBLIC_SUPABASE_URL: 'https://x.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon', NODE_ENV: 'production', NEXT_PUBLIC_SITE_URL: 'http://127.0.0.1:3000' }
    expect((await proxy(guest('http://127.0.0.1:3000/sq/x?a=1', 'en'))).headers.get('location')).toBe('http://127.0.0.1:3000/en/x?a=1')
    expect((await proxy(guest('http://127.0.0.1:3000/sq/listings'))).headers.get('x-intl-path')).toBe('/sq/listings')
    expect((await proxy(guest('http://127.0.0.1:3001/sq/listings'))).status, 'another port is not served').toBe(421)

    // development: a loopback origin of the list keeps its own origin
    process.env = { ...ENV, NEXT_PUBLIC_SUPABASE_URL: 'https://x.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon', VERCEL_ENV: 'development' }
    expect((await proxy(guest('http://localhost:3000/sq/x', 'en'))).headers.get('location')).toBe('http://localhost:3000/en/x')
    expect((await proxy(guest('http://localhost:3001/sq/x', 'en'))).status, 'another port is not served').toBe(421)
  })

  it('a value that is not one of the four languages, a failed lookup and a timeout keep Albanian', async () => {
    for (const answer of [fetchOk('xx'), vi.fn(async () => { throw new Error('timeout') }), vi.fn(async () => ({ ok: false }) as unknown as Response)]) {
      vi.resetModules()
      vi.stubGlobal('fetch', answer)
      const { proxy } = await import('@/proxy')
      const res = await proxy(req('/'))
      expect(res.headers.get('x-intl-default')).toBe('sq')
    }
  })
})
