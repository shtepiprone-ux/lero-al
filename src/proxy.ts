import createIntlMiddleware from 'next-intl/middleware'
import { routing } from '@/i18n/routing'
import { NextResponse, type NextRequest } from 'next/server'
import { refreshSession } from '@/lib/auth/middleware'
import { safeNextPath } from '@/lib/auth/safeRedirect'
import { servedAppOrigins } from '@/lib/auth/trustedOrigin'
import { isSupabaseSessionCookie } from '@/lib/auth/sessionCookie'
import { carriesScriptReportOnly, newScriptNonce, scriptReportOnlyPolicy } from '@/lib/security/headers'
import { UI_LOCALE_COOKIE, uiLocaleCookieOptions } from '@/i18n/uiLocale'
import { isCacheableListingSlug } from '@/modules/listings/lib/generateSlug'
import { RECENTLY_VIEWED_COOKIE } from '@/modules/listings/lib/recentlyViewedConstants'

const SUPPORTED = ['sq', 'en', 'uk', 'it'] as const
type Locale = typeof SUPPORTED[number]
const isLocale = (value: string | undefined): value is Locale => (SUPPORTED as readonly string[]).includes(value ?? '')

// Request gate of the site. Next 16 renamed the `middleware` convention to `proxy` (Task 952): this file is `src/proxy.ts`, the only gate, and it exports `proxy` and `config`.
// Default locale (Task 923 R72 (e); until Task 952 an older copy sat in a `src/proxy.ts` that Next 15 never ran, so a staff change of the site's default
// language never reached the `/` redirect). Module-level cache — survives across requests in the same server instance.
// TTL: 5 minutes. Default locale changes take effect within 5 minutes.
let _cachedLocale: Locale = 'sq'
let _cachedMiddleware = createIntlMiddleware(routing)
let _cacheExpiry = 0

async function getI18nMiddleware(): Promise<ReturnType<typeof createIntlMiddleware>> {
  if (Date.now() < _cacheExpiry) return _cachedMiddleware

  try {
    // Task 1189: the publishable key on `apikey` only, never the service key (it bypasses RLS) on a per-page path; the one value comes from
    // public.site_default_locale(), which anon may execute, as a JSON string (or null)
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    if (url && key) {
      const res = await fetch(
        `${url}/rest/v1/rpc/site_default_locale`,
        {
          headers: { apikey: key },
          cache: 'no-store',
          signal: AbortSignal.timeout(2000),
        }
      )
      if (res.ok) {
        const raw: unknown = await res.json()
        const locale: Locale = typeof raw === 'string' && isLocale(raw) ? raw : 'sq'
        if (locale !== _cachedLocale) {
          _cachedLocale = locale
          _cachedMiddleware = createIntlMiddleware({ ...routing, defaultLocale: locale })
        }
      }
    }
  } catch {
    // Network error or timeout — keep existing middleware, extend cache to avoid hammering DB
  }

  _cacheExpiry = Date.now() + 300_000 // refresh every 5 minutes
  return _cachedMiddleware
}

/** the API has no [locale] segment: it gets the session refresh and nothing else (Task 923 R68 (b)); since Task 988 the admin lives under the slug like every page */
function carriesNoLocale(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/')
}

/**
 * Task 1201: the address in the cached guest tree (`src/app/[locale]/guest`) a request is rewritten to, or `null` when it stays on the site's own tree. Only a GET or HEAD (the caller checks)
 * of the home (`/<locale>`, `/<locale>/`) or of one listing (`/<locale>/listings/<slug>`, one segment) that carries no Supabase session cookie. A listing is rewritten only when its slug is
 * the form `generateSlug` writes with a creation time between 2025-01-01 and now (a made-up address would cost one render and one ISR write, T4; the check is first and cheap, never a read
 * of the database) and the request carries none of the three things the cached page cannot hold: the `rv_listings` cookie (the recently viewed list), `Save-Data: on` (the page then drops
 * the Speculation Rules script); the session is the third. Only names and one header value are read; the target is the matched locale, `/guest/listings/` and the checked slug.
 */
function guestTreePath(locale: Locale, pathname: string, request: NextRequest): string | null {
  let target: string
  if (pathname === `/${locale}` || pathname === `/${locale}/`) {
    target = `/${locale}/guest`
  } else {
    const prefix = `/${locale}/listings/`
    if (!pathname.startsWith(prefix)) return null
    const slug = pathname.slice(prefix.length)
    if (slug.includes('/') || !isCacheableListingSlug(slug, Date.now())) return null
    if (request.cookies.has(RECENTLY_VIEWED_COOKIE) || request.headers.get('Save-Data') === 'on') return null
    target = `/${locale}/guest/listings/${slug}`
  }
  return request.cookies.getAll().some((c) => isSupabaseSessionCookie(c.name)) ? null : target
}

const REPORT_ONLY_HEADER = 'Content-Security-Policy-Report-Only'

/** an origin as Next.js's NextURL writes it: every loopback hostname (127.x.x.x, [::1]) becomes `localhost` (next/dist/server/web/next-url.js) */
function asNextUrlOrigin(origin: string): string {
  const u = new URL(origin)
  if (u.hostname === '127.0.0.1' || u.hostname === '[::1]') u.hostname = 'localhost'
  return u.origin
}

export async function proxy(request: NextRequest) {
  // Task 984: only an origin of the configuration is served; any other host gets 421 before the session refresh, with no Location and no cookie. `served` is the
  // configured origin the request came to, and the locale redirect below is built on it, never on the request's host.
  const served = servedAppOrigins().find((origin) => asNextUrlOrigin(origin) === request.nextUrl.origin)
  if (!served) return new NextResponse(null, { status: 421 })

  // 0. The report-only SCRIPT policy of the dynamic routes (Task 923 R70 (f)): one nonce per request. The REQUEST carries the policy, so Next.js finds the nonce in it and
  //    puts it on its own scripts; every response built below (the session refresh, next-intl's rewrite) copies the request headers; the browser gets it on the response.
  const reportOnly = carriesScriptReportOnly(request.nextUrl.pathname) ? scriptReportOnlyPolicy(newScriptNonce()) : null
  if (reportOnly) request.headers.set(REPORT_ONLY_HEADER, reportOnly)
  const withPolicy = (res: NextResponse): NextResponse => {
    if (reportOnly) res.headers.set(REPORT_ONLY_HEADER, reportOnly)
    return res
  }

  // 1. Auth session refresh: on every request this proxy sees, the API included; with it, the signed-in person's account language (Task 988)
  const { response: sessionResponse, accountLocale } = await refreshSession(request)
  const withSession = (res: NextResponse): NextResponse => {
    for (const { name, value, ...options } of sessionResponse.cookies.getAll()) {
      res.cookies.set(name, value, options)
    }
    return res
  }

  // 2. No locale routing on /api (no locale prefix, no redirect)
  if (carriesNoLocale(request.nextUrl.pathname)) return withPolicy(sessionResponse)

  // 3. Task 988 (owner decisions O988-1, O988-2, O988-5): the interface language. A signed-in person always gets the account language; a guest the language of this
  //    browser session (`lero_ui_locale`). A GET or HEAD page request in another language, or with none, answers 307 to the same path and query in that language;
  //    the same language passes. Only the four exact codes steer it, the target is this request's own path, and a shared cache never keeps the per-person answer.
  //    Every other method passes (a Server Action's POST is never redirected). A request without cookies is never sent away from the language of its address.
  const { pathname } = request.nextUrl
  const first = pathname.split('/')[1]
  const pathLocale = isLocale(first) ? first : null
  const isPage = request.method === 'GET' || request.method === 'HEAD'
  const sessionCookie = request.cookies.get(UI_LOCALE_COOKIE)?.value
  const sessionLocale = isLocale(sessionCookie) ? sessionCookie : null
  const chosen = accountLocale ?? sessionLocale
  // the session language this response writes: the account language when the cookie differs from it; for a guest, the language of the first page of the session
  const writeSession = !isPage ? null : accountLocale ? (sessionCookie === accountLocale ? null : accountLocale) : (sessionLocale ? null : pathLocale)
  const withSessionLocale = (res: NextResponse): NextResponse => {
    if (writeSession) res.cookies.set(UI_LOCALE_COOKIE, writeSession, uiLocaleCookieOptions())
    return res
  }

  if (isPage && chosen && pathLocale !== chosen) {
    const rest = pathLocale ? pathname.slice(pathLocale.length + 1) : pathname
    const target = new URL(safeNextPath(`/${chosen}${rest === '/' ? '' : rest}${request.nextUrl.search}`, served, '/'), served)
    const redirect = NextResponse.redirect(target, 307)
    redirect.headers.set('Cache-Control', 'private, no-store')
    return withPolicy(withSessionLocale(withSession(redirect)))
  }

  // 3a. Task 1200: the cached guest page. `/<locale>/guest` is the internal path of the ISR tree a guest's home is served from (`src/app/[locale]/guest`): asked for
  //     directly it is a 404 (a second address would be a second cache entry outside this rule). A GET or HEAD of exactly `/<locale>` or `/<locale>/` that carries no
  //     Supabase session cookie (the rule of the Redis cache, `isSupabaseSessionCookie`; only names are read) is rewritten to it, the query kept; the rewrite target is
  //     the matched code of the fixed list plus `/guest`, never input. A request with a session, a POST and every other path pass on to the site's own tree.
  //     Task 1201: a guest's listing page, `/<locale>/listings/<slug>`, is rewritten to `/<locale>/guest/listings/<slug>` the same way, but only for a slug of the form `generateSlug`
  //     writes with a creation time between 2025-01-01 and now (`isCacheableListingSlug`), and not for a request with four exclusions that the cached page cannot hold: a session cookie,
  //     the `rv_listings` cookie (the recently viewed list), `Save-Data: on` (no Speculation Rules script), or a slug of another form; those get the site's own page, as on `main`.
  //     Revision 2 (R2-4): the rewrite carries what next-intl's own response (step 4) gives that request on `main`: the `Link` header of the language alternates and its cookies
  //     (`NEXT_LOCALE`, when `Accept-Language` names another language); the rest of that response (its rewrite, its request headers) is not used.
  if (pathLocale && (pathname === `/${pathLocale}/guest` || pathname.startsWith(`/${pathLocale}/guest/`))) return withPolicy(new NextResponse(null, { status: 404 }))
  const guestPath = isPage && pathLocale ? guestTreePath(pathLocale, pathname, request) : null
  if (guestPath) {
    // built, not cloned: a clone of `/sq/` keeps its trailing slash, and the cached page has one address, `/<locale>/guest` or `/<locale>/guest/listings/<slug>`
    const target = new URL(`${guestPath}${request.nextUrl.search}`, request.nextUrl.origin)
    const intl = (await getI18nMiddleware())(request) as NextResponse
    const rewrite = NextResponse.rewrite(target, { request })
    const link = intl.headers.get('Link')
    if (link) rewrite.headers.set('Link', link)
    for (const cookie of intl.cookies.getAll()) rewrite.cookies.set(cookie)
    return withPolicy(withSessionLocale(withSession(rewrite)))
  }

  // 4. next-intl locale routing with the staff-chosen default locale
  const handleI18n = await getI18nMiddleware()
  const response = handleI18n(request) as NextResponse

  // Carry any Supabase-refreshed cookies into the final response.
  return withPolicy(withSessionLocale(withSession(response)))
}

export const config = {
  // Routes that receive the session refresh (and, outside /api, locale routing).
  // Excluded intentionally:
  //   api/cron/*          — cron jobs authenticate with the CRON_SECRET and carry no session
  //   api/auth-email-hook — the Supabase Auth hook authenticates with its webhook signature and carries no session
  //   auth/*              — Supabase OAuth callback and confirmation live outside the [locale] tree and handle the session themselves
  //   robots.txt, sitemap/<id>.xml — the public crawler documents (Task 964): they read no session, and a language prefix sent them to /sq/robots.txt, a 404.
  //                         Exactly these paths: `/robots.txt.bak`, `/sitemap`, `/sitemap.xml` and `/sitemap/abc.xml` keep the session refresh and locale routing.
  //                         The id is one to three digits (Revision 1, R1-3): the sitemap route serves request-time ids and caches every path it answers, 404 included, so
  //                         three digits bound the paths an anonymous visitor can add to the cache to 1 110 (1 000 files, 5 000 000 listings); `/sitemap/1234.xml` keeps the
  //                         proxy, which sends it to a 404 page.
  //   vendor/<file>.js, vendor/<file>.txt — the vendored Worker script of the photo compression and its licence (Task 1038): they read no session, and a language prefix sent them
  //                         to /sq/vendor/..., a 404, so the Worker's script load failed and every photo was compressed on the main thread. Only files directly under /vendor/
  //                         with these two endings: `/vendor`, `/vendor/`, `/vendor/a/b.js`, `/vendorx/a.js` and `/vendor/x.json` keep the session refresh and locale routing.
  // Every other /api route and the admin are INCLUDED so that an expired or refused session is renewed or ended there too (R45 (a)); locale routing stays off on /api.
  matcher: [
    '/((?!api/cron|api/auth-email-hook|auth|_next/static|_next/image|favicon.ico|robots\\.txt$|sitemap/\\d{1,3}\\.xml$|vendor/[^/]+\\.(?:js|txt)$|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
}
