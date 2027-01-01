// @vitest-environment node
/**
 * Task 1200 AC6 (T2, T3): the proxy picks the cached guest tree by the absence of a session.
 *  - [SEC-1200-REWRITE-ALLOW] a GET or HEAD of `/<locale>` or `/<locale>/` that carries no Supabase session cookie is rewritten to `/<locale>/guest`, the query kept; the
 *    refreshed session cookies and the language cookie still reach the rewritten response.
 *  - [SEC-1200-SESSION-DENY] with `sb-<project>-auth-token` or one of its `.<n>` parts the request is not rewritten (it gets the signed-in tree); a POST, and a path other
 *    than the language's own, are not rewritten either.
 *  - [SEC-1200-DIRECT-DENY] `/<locale>/guest` and everything below it answers 404, with or without a cookie, for every method.
 * The real proxy runs; next-intl's middleware and the Supabase client are the doubles of `proxyLocale.test.ts`. Every value is synthetic.
 */
import { NextRequest, NextResponse } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { generateSlug } from '@/modules/listings/lib/generateSlug'

vi.mock('next-intl/middleware', async () => {
  const { join } = await import('node:path')
  const dist = join(process.cwd(), 'node_modules', 'next-intl', 'dist', 'esm', 'development')
  const { receiveRoutingConfig } = (await import(/* @vite-ignore */ join(dist, 'routing', 'config.js'))) as { receiveRoutingConfig: (c: unknown) => { locales: string[]; defaultLocale: string } }
  const { default: syncCookie } = (await import(/* @vite-ignore */ join(dist, 'middleware', 'syncCookie.js'))) as { default: (req: NextRequest, res: NextResponse, locale: string, routing: unknown) => void }
  return {
    default: (input: unknown) => {
      const routing = receiveRoutingConfig(input)
      return (req: NextRequest) => {
        const { pathname, search } = req.nextUrl
        const first = pathname.split('/')[1]
        const locale = routing.locales.includes(first) ? first : routing.defaultLocale
        const res = routing.locales.includes(first)
          ? NextResponse.next()
          : NextResponse.redirect(new URL(`/${locale}${pathname === '/' ? '' : pathname}${search}`, req.url))
        syncCookie(req, res, locale, routing)
        // next-intl's response carries a `Link` header of the language alternates (proven with the real middleware in `proxyGuestIntlHeaders.test.ts`); the double sets one that names the path
        res.headers.set('Link', `<https://lero.al${pathname}>; rel="alternate"; hreflang="${locale}"`)
        return res
      }
    },
  }
})

/** `refresh`: the name of the cookie the session refresh writes (it writes none when `null`) */
const state = vi.hoisted(() => ({ refresh: null as string | null }))
vi.mock('@supabase/ssr', () => ({
  createServerClient: (_url: string, _key: string, opts: { cookies: { setAll: (c: { name: string; value: string; options: Record<string, unknown> }[]) => void } }) => ({
    auth: {
      getUser: async () => {
        if (state.refresh) opts.cookies.setAll([{ name: state.refresh, value: 'renewed', options: { path: '/', httpOnly: true } }])
        return { data: { user: null }, error: null }
      },
    },
    from: () => { throw new Error('a guest has no account row to read') },
  }),
}))

const ENV = { ...process.env }
const req = (path: string, cookies: Record<string, string> = {}, method = 'GET', headers: Record<string, string> = {}) => {
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ')
  const all = { ...(cookie ? { cookie } : {}), ...headers }
  return new NextRequest(`https://lero.al${path}`, { method, ...(Object.keys(all).length ? { headers: all } : {}) })
}
/** where the response rewrites the request to, as path and query, or `null` when it does not rewrite */
const rewrittenTo = (res: Response): string | null => {
  const to = res.headers.get('x-middleware-rewrite')
  if (!to) return null
  const url = new URL(to)
  return url.pathname + url.search
}

beforeEach(() => {
  state.refresh = null
  vi.resetModules()
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://x.supabase.co'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false }) as unknown as Response))
  process.env.VERCEL_ENV = 'production'
  process.env.NEXT_PUBLIC_SITE_URL = 'https://lero.al'
})
afterEach(() => { process.env = { ...ENV }; vi.unstubAllGlobals() })

describe('proxyGuestCache — [SEC-1200-REWRITE-ALLOW] a request with no session gets the cached guest tree', () => {
  it.each([
    ['GET', '/sq', '/sq/guest'],
    ['GET', '/sq/', '/sq/guest'],
    ['HEAD', '/sq', '/sq/guest'],
    ['HEAD', '/sq/', '/sq/guest'],
    ['GET', '/en', '/en/guest'],
    ['GET', '/uk/', '/uk/guest'],
    ['GET', '/it', '/it/guest'],
    ['GET', '/sq?a=1&b=2', '/sq/guest?a=1&b=2'],
    ['GET', '/sq/?a=1', '/sq/guest?a=1'],
  ])('%s %s → %s', async (method, path, to) => {
    const { proxy } = await import('@/proxy')
    const res = await proxy(req(path, {}, method))
    expect(res.status).toBe(200)
    expect(rewrittenTo(res)).toBe(to)
  })

  it('a cookie that is not a Supabase session (the language cookie, a foreign one) does not stop the rewrite', async () => {
    const { proxy } = await import('@/proxy')
    const res = await proxy(req('/sq', { lero_ui_locale: 'sq', other: 'x', 'xsb-x-auth-token': 'y', 'sb-x-auth-token.a': 'z' }))
    expect(rewrittenTo(res)).toBe('/sq/guest')
  })

  it('the language cookie of the first page and the cookies the refresh wrote (not a session cookie) still reach the rewritten response', async () => {
    const { proxy } = await import('@/proxy')
    state.refresh = 'other-renewed'
    const res = await proxy(req('/en'))
    expect(rewrittenTo(res)).toBe('/en/guest')
    const cookies = res.headers.getSetCookie()
    expect(cookies.some((c) => c.startsWith('lero_ui_locale=en')), 'the session language').toBe(true)
    expect(cookies.some((c) => c.startsWith('other-renewed=renewed')), 'the refreshed cookie').toBe(true)
  })

  it('a refresh that wrote a session cookie makes the request a session: no rewrite, and the cookie reaches the response', async () => {
    const { proxy } = await import('@/proxy')
    state.refresh = 'sb-test-auth-token'
    const res = await proxy(req('/en'))
    expect(rewrittenTo(res)).toBeNull()
    expect(res.headers.getSetCookie().some((c) => c.startsWith('sb-test-auth-token=renewed'))).toBe(true)
  })
})

describe('proxyGuestCache — [SEC-1200-SESSION-DENY] a session, a POST or another path is never rewritten', () => {
  // Task 1119 AC7: the name of production carries the `__Host-` prefix
  it.each([['sb-x-auth-token'], ['sb-x-auth-token.0'], ['sb-abc-auth-token.12'], ['__Host-sb-x-auth-token.0']])('with %s a GET of /sq and /sq/ is not rewritten', async (name) => {
    const { proxy } = await import('@/proxy')
    for (const path of ['/sq', '/sq/']) {
      const res = await proxy(req(path, { [name]: 'v' }))
      expect(rewrittenTo(res), `${name} on ${path}`).toBeNull()
    }
  })

  it('a session cookie among other cookies is found', async () => {
    const { proxy } = await import('@/proxy')
    const res = await proxy(req('/sq', { lero_ui_locale: 'sq', 'sb-x-auth-token.1': 'v' }))
    expect(rewrittenTo(res)).toBeNull()
  })

  it.each([['/sq'], ['/sq/listings'], ['/sq/x']])('a POST of %s is not rewritten', async (path) => {
    const { proxy } = await import('@/proxy')
    expect(rewrittenTo(await proxy(req(path, {}, 'POST')))).toBeNull()
  })

  it.each([['/sq/listings'], ['/sq/x'], ['/sq/listings/guest'], ['/sq/guestx'], ['/sq/cabinet']])('a cookieless GET of %s is not rewritten', async (path) => {
    const { proxy } = await import('@/proxy')
    expect(rewrittenTo(await proxy(req(path)))).toBeNull()
  })
})

describe('proxyGuestCache — [SEC-1200-DIRECT-DENY] the internal path is never served', () => {
  // the language cookie is the path's own language: another one is sent to its language first (the redirect of `proxyLocale.test.ts`), which then answers 404 too
  const cookiesFor = (path: string): [string, Record<string, string>][] => [['no cookie', {}], ['a session cookie', { 'sb-x-auth-token': 'v' }], ['the language cookie', { lero_ui_locale: path.split('/')[1] }]]

  it.each([['/sq/guest'], ['/sq/guest/'], ['/sq/guest/a'], ['/en/guest'], ['/sq/guest?a=1']])('GET %s answers 404 with and without a cookie', async (path) => {
    const { proxy } = await import('@/proxy')
    for (const [label, cookies] of cookiesFor(path.split('?')[0])) {
      const res = await proxy(req(path, cookies))
      expect(res.status, `${path} with ${label}`).toBe(404)
      expect(rewrittenTo(res), `${path} with ${label}`).toBeNull()
    }
  })

  it('HEAD and POST of the internal path answer 404 too', async () => {
    const { proxy } = await import('@/proxy')
    expect((await proxy(req('/sq/guest', {}, 'HEAD'))).status).toBe(404)
    expect((await proxy(req('/sq/guest/a', {}, 'POST'))).status).toBe(404)
  })
})

// ── Task 1201 AC3 (T2, T3, T4): the listing page of a guest ──────────────────────────────────────────────────────────────────────────────────────────────────────
// A cookieless GET or HEAD of `/<locale>/listings/<slug>` is rewritten to `/<locale>/guest/listings/<slug>` only when the slug has the form `generateSlug` writes with a creation time
// between 2025-01-01 and now, and the request carries no session cookie, no `rv_listings` cookie and no `Save-Data: on`. The slugs here are made by the REAL `generateSlug`.
const SLUG = generateSlug('Vilë në Durrës')
const stamp = (ms: number) => ms.toString(36)
const SLUG_2025 = `listing-${stamp(Date.UTC(2025, 5, 1))}`

describe('proxyGuestCache — [SEC-1201-REWRITE-ALLOW] a guest gets the cached listing page', () => {
  it.each([
    ['GET', `/sq/listings/${SLUG}`, `/sq/guest/listings/${SLUG}`],
    ['HEAD', `/sq/listings/${SLUG}`, `/sq/guest/listings/${SLUG}`],
    ['GET', `/uk/listings/${SLUG_2025}`, `/uk/guest/listings/${SLUG_2025}`],
    ['HEAD', `/uk/listings/${SLUG_2025}`, `/uk/guest/listings/${SLUG_2025}`],
    ['GET', `/en/listings/${SLUG}`, `/en/guest/listings/${SLUG}`],
    ['GET', `/it/listings/${SLUG}`, `/it/guest/listings/${SLUG}`],
    ['GET', `/sq/listings/${SLUG}?utm_source=a&b=2`, `/sq/guest/listings/${SLUG}?utm_source=a&b=2`],
  ])('%s %s → %s', async (method, path, to) => {
    const { proxy } = await import('@/proxy')
    const res = await proxy(req(path, {}, method))
    expect(res.status).toBe(200)
    expect(rewrittenTo(res)).toBe(to)
  })

  it('the rewrite carries the Link header of next-intl, the language cookie of the session and the cookies the refresh wrote', async () => {
    const { proxy } = await import('@/proxy')
    state.refresh = 'other-renewed'
    const res = await proxy(req(`/en/listings/${SLUG}`))
    expect(rewrittenTo(res)).toBe(`/en/guest/listings/${SLUG}`)
    expect(res.headers.get('Link')).toBe(`<https://lero.al/en/listings/${SLUG}>; rel="alternate"; hreflang="en"`)
    const cookies = res.headers.getSetCookie()
    expect(cookies.some((c) => c.startsWith('lero_ui_locale=en')), 'the session language').toBe(true)
    expect(cookies.some((c) => c.startsWith('other-renewed=renewed')), 'the refreshed cookie').toBe(true)
  })

  it('a cookie that is not a session, not `rv_listings`, and a `Save-Data` value other than `on` do not stop the rewrite (main drops the script for `on` only)', async () => {
    const { proxy } = await import('@/proxy')
    const res = await proxy(req(`/sq/listings/${SLUG}`, { lero_ui_locale: 'sq', other: 'x', 'xsb-x-auth-token': 'y', rv_listings_x: '[]', 'xrv_listings': '[]' }, 'GET', { 'save-data': 'off' }))
    expect(rewrittenTo(res)).toBe(`/sq/guest/listings/${SLUG}`)
  })
})

describe('proxyGuestCache — [SEC-1201-REWRITE-DENY] a session, a personal cookie, a header, a method or a made-up slug is never rewritten', () => {
  const stays = async (path: string, cookies: Record<string, string> = {}, method = 'GET', headers: Record<string, string> = {}) => {
    const { proxy } = await import('@/proxy')
    return rewrittenTo(await proxy(req(path, cookies, method, headers)))
  }

  it.each([['sb-x-auth-token'], ['sb-x-auth-token.0'], ['sb-abc-auth-token.12']])('with %s the request keeps the site\'s tree (T2)', async (name) => {
    expect(await stays(`/sq/listings/${SLUG}`, { [name]: 'v' })).toBeNull()
  })

  it('with `rv_listings` (any value, even an empty list) the request keeps the site\'s tree (T2)', async () => {
    expect(await stays(`/sq/listings/${SLUG}`, { rv_listings: '[]' })).toBeNull()
    expect(await stays(`/sq/listings/${SLUG}`, { rv_listings: '["a"]', lero_ui_locale: 'sq' })).toBeNull()
  })

  it('with `Save-Data: on` the request keeps the site\'s tree (T2)', async () => {
    expect(await stays(`/sq/listings/${SLUG}`, {}, 'GET', { 'save-data': 'on' })).toBeNull()
    expect(await stays(`/sq/listings/${SLUG}`, {}, 'HEAD', { 'Save-Data': 'on' })).toBeNull()
  })

  it('a POST is not rewritten', async () => {
    expect(await stays(`/sq/listings/${SLUG}`, {}, 'POST')).toBeNull()
  })

  it.each([
    ['create', '/sq/listings/create'],
    ['edit', `/sq/listings/${SLUG}/edit`],
    ['guest', '/sq/listings/guest'],
    ['an upper-case letter', `/sq/listings/Listing-${stamp(Date.UTC(2025, 5, 1))}`],
    ['an upper-case suffix', `/sq/listings/listing-${stamp(Date.UTC(2025, 5, 1)).toUpperCase()}`],
    ['a doubled hyphen', `/sq/listings/a--b-${stamp(Date.UTC(2025, 5, 1))}`],
    ['a leading hyphen', `/sq/listings/-a-${stamp(Date.UTC(2025, 5, 1))}`],
    ['a trailing hyphen', `/sq/listings/a-${stamp(Date.UTC(2025, 5, 1))}-`],
    ['a suffix of 7 characters', `/sq/listings/listing-${stamp(Date.UTC(2025, 5, 1)).slice(1)}`],
    ['a suffix of 9 characters', `/sq/listings/listing-${stamp(Date.UTC(2025, 5, 1))}0`],
    ['a time before 2025-01-01', `/sq/listings/listing-${stamp(Date.UTC(2024, 11, 31))}`],
    ['a time after now', `/sq/listings/listing-${stamp(Date.now() + 86_400_000)}`],
    ['a base of 81 characters', `/sq/listings/${'a'.repeat(81)}-${stamp(Date.UTC(2025, 5, 1))}`],
    ['an underscore (a synthetic test listing)', `/sq/listings/zz_synth_x-${stamp(Date.UTC(2025, 5, 1))}`],
    ['an encoded slash', `/sq/listings/a%2Fb-${stamp(Date.UTC(2025, 5, 1))}`],
    ['a trailing slash', `/sq/listings/${SLUG}/`],
    ['a deeper path', `/sq/listings/${SLUG}/x`],
    ['the empty slug', '/sq/listings/'],
    ['no slug', '/sq/listings'],
    ['an unknown language', `/xx/listings/${SLUG}`],
    ['no language', `/listings/${SLUG}`],
  ])('a cookieless GET with %s is not rewritten (T4)', async (_label, path) => {
    expect(await stays(path)).toBeNull()
  })

  it('a made-up slug is refused whatever its length: a huge one by its length first', async () => {
    expect(await stays(`/sq/listings/${'a-'.repeat(2000)}${stamp(Date.UTC(2025, 5, 1))}`)).toBeNull()
  })

  it('the home rewrite of Task 1200 is the same: /sq still goes to /sq/guest, and /sq/listings/guest stays out', async () => {
    expect(await stays('/sq')).toBe('/sq/guest')
    expect(await stays('/sq/listings/guest')).toBeNull()
  })
})

describe('proxyGuestCache — [SEC-1201-DIRECT-DENY] the listing path of the internal tree answers 404 (T3)', () => {
  it.each([['GET'], ['HEAD'], ['POST']])('%s /sq/guest/listings/<slug> answers 404 with and without a cookie', async (method) => {
    const { proxy } = await import('@/proxy')
    const withCookies: Record<string, string>[] = [{}, { 'sb-x-auth-token': 'v' }, { lero_ui_locale: 'sq' }, { rv_listings: '[]' }]
    for (const cookies of withCookies) {
      const res = await proxy(req(`/sq/guest/listings/${SLUG}`, cookies, method))
      expect(res.status, `${method} with ${JSON.stringify(cookies)}`).toBe(404)
      expect(rewrittenTo(res)).toBeNull()
    }
  })
})
