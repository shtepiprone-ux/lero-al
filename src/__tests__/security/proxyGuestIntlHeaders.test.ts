// @vitest-environment node
/**
 * Task 1200 Revision 2 R2-4 (Review 1 F4): on `main` a cookieless `GET /sq` reaches step 4 of the proxy, where next-intl sets the `Link` header of the language alternates
 * (the HTTP form of hreflang) and, when `Accept-Language` names another language, the `NEXT_LOCALE` cookie. Step 3a rewrites a guest's `/<locale>` to `/<locale>/guest`
 * before step 4, so the rewrite must carry the same `Link` header and the same cookies that next-intl gives that request.
 * The REAL `next-intl/middleware` runs (no double, unlike `proxyGuestCache.test.ts`): the expectation is what `createIntlMiddleware(routing)` itself answers for an identical
 * request. Only the Supabase client is a double. Every value is synthetic.
 * Why the hook: Vitest loads `next-intl` natively (a package of `node_modules`), and its `middleware.js` imports `next/server` with no extension, which Node's ESM resolver
 * refuses ("Cannot find module '...\\next\\server'"; the reason the other proxy tests use a double). `registerHooks` maps that one specifier to `next/server.js`, for this
 * file only and undone after it; no file of the package and no configuration is changed.
 */
import * as nodeModule from 'node:module'
import { NextRequest } from 'next/server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { routing } from '@/i18n/routing'

vi.mock('@supabase/ssr', () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: null }, error: null }) } }),
}))

type Resolve = (specifier: string, context: unknown, nextResolve: (specifier: string, context: unknown) => unknown) => unknown
// `registerHooks` is in Node 22.15+; the installed `@types/node` does not declare it yet
const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: Resolve }) => { deregister: () => void } }

const ENV = { ...process.env }
let createIntlMiddleware: typeof import('next-intl/middleware').default
let hooks: { deregister: () => void }
beforeAll(async () => {
  hooks = registerHooks({ resolve: (specifier, context, nextResolve) => nextResolve(specifier === 'next/server' ? 'next/server.js' : specifier, context) })
  createIntlMiddleware = (await import('next-intl/middleware')).default
})
afterAll(() => hooks.deregister())
const req = (path: string, headers: Record<string, string> = {}) => new NextRequest(`https://lero.al${path}`, { headers })

beforeEach(() => {
  vi.resetModules()
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://x.supabase.co'
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon'
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false }) as unknown as Response))
  process.env.VERCEL_ENV = 'production'
  process.env.NEXT_PUBLIC_SITE_URL = 'https://lero.al'
})
afterEach(() => { process.env = { ...ENV }; vi.unstubAllGlobals() })

/** the cookies of a response as `name=value` pairs, in order */
const cookiesOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(';')[0])

describe('proxyGuestIntlHeaders — the guest rewrite keeps next-intl\'s response headers (Task 1200 R2-4)', () => {
  it.each([
    ['/sq', { 'accept-language': 'en' }],
    ['/en', { 'accept-language': 'it' }],
    ['/sq', {}],
  ])('a cookieless GET %s with %j: the rewrite carries the Link header and the cookies of next-intl', async (path, headers) => {
    const { proxy } = await import('@/proxy')
    const expected = createIntlMiddleware(routing)(req(path, headers))
    const res = await proxy(req(path, headers))
    expect(res.headers.get('x-middleware-rewrite'), 'the request is rewritten to the guest tree').toBe(`https://lero.al/${path.split('/')[1]}/guest`)
    // next-intl's own answer is the reference: a request on `main` got these from step 4
    const link = expected.headers.get('link')
    expect(link, 'next-intl sets a Link header for this request').toContain('hreflang')
    expect(res.headers.get('link')).toBe(link)
    const next = cookiesOf(expected).filter((c) => c.startsWith('NEXT_LOCALE='))
    expect(cookiesOf(res).filter((c) => c.startsWith('NEXT_LOCALE='))).toEqual(next)
  })

  it('the cookie case is not empty: Accept-Language en on /sq gives NEXT_LOCALE=sq (the reference holds a value to copy)', async () => {
    const { proxy } = await import('@/proxy')
    const expected = createIntlMiddleware(routing)(req('/sq', { 'accept-language': 'en' }))
    expect(cookiesOf(expected)).toContain('NEXT_LOCALE=sq')
    const res = await proxy(req('/sq', { 'accept-language': 'en' }))
    expect(cookiesOf(res)).toContain('NEXT_LOCALE=sq')
  })

  it('the language cookie of the session still reaches the rewrite beside them', async () => {
    const { proxy } = await import('@/proxy')
    expect(cookiesOf(createIntlMiddleware(routing)(req('/en', { 'accept-language': 'sq' })))).toContain('NEXT_LOCALE=en')
    const res = await proxy(req('/en', { 'accept-language': 'sq' }))
    expect(cookiesOf(res)).toEqual(expect.arrayContaining(['NEXT_LOCALE=en', 'lero_ui_locale=en']))
  })

  it('a request with a session cookie is not rewritten and keeps next-intl\'s own response (step 4)', async () => {
    const { proxy } = await import('@/proxy')
    const res = await proxy(req('/sq', { cookie: 'sb-x-auth-token=v', 'accept-language': 'en' }))
    expect(res.headers.get('x-middleware-rewrite')).toBeNull()
    expect(res.headers.get('link')).toBe(createIntlMiddleware(routing)(req('/sq', { 'accept-language': 'en' })).headers.get('link'))
    expect(res.headers.get('link')).toContain('hreflang')
  })
})
