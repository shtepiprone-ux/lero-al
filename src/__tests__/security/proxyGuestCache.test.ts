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
const req = (path: string, cookies: Record<string, string> = {}, method = 'GET') => {
  const cookie = Object.entries(cookies).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ')
  return new NextRequest(`https://lero.al${path}`, { method, ...(cookie ? { headers: { cookie } } : {}) })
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
  it.each([['sb-x-auth-token'], ['sb-x-auth-token.0'], ['sb-abc-auth-token.12']])('with %s a GET of /sq and /sq/ is not rewritten', async (name) => {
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
