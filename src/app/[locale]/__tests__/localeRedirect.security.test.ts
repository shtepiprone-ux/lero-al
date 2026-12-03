// @vitest-environment node
/**
 * Task 1098 (owner decision O1087-13 item 2): a page checks its `[locale]` segment before it redirects with it.
 *
 * Six server pages build a redirect from the segment: the login page (signed in), the cabinet, the agent statistics page, the favorites page, the create page and the
 * edit page (signed out). `src/app/[locale]/layout.tsx` also checks the segment, but App Router may render it in parallel with the page, so each page answers
 * `notFound()` itself, before any redirect, for a segment outside the configured locales (the pattern of `src/app/[locale]/admin/layout.tsx`).
 *  - [SEC-1098-LOCALE-DENY]: `//evil.example`, `/\evil.example`, `xx` and `SQ` reach `notFound()` and never `redirect()`;
 *  - [SEC-1098-LOCALE-ALLOW]: `sq`, `en`, `uk` and `it` redirect exactly as before;
 *  - [SEC-1098-ONE-LIST]: `APP_LOCALES` (what `isAppLocale` reads) equals `routing.locales` (what the router serves).
 * The real pages run; the identity, the data reads, the translations and the views are doubles. Every value is synthetic.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  access: { kind: 'unauthenticated' } as { kind: 'unauthenticated' } | { kind: 'not_agent' },
  redirects: [] as string[],
}))

vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { state.redirects.push(to); throw new Error(`NEXT_REDIRECT ${to}`) },
}))
vi.mock('next-intl/server', () => ({ getTranslations: async ({ namespace }: { namespace: string }) => (key: string) => `${namespace}.${key}` }))
vi.mock('@/lib/auth/server', () => ({ getUser: async () => state.user, resolveSession: async () => ({ user: state.user }) }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => { throw new Error('a page that redirects reads no data') } }))
vi.mock('@/modules/auth/components/AuthRedirect', () => ({ AuthRedirect: () => null }))
vi.mock('@/modules/cabinet/components/CabinetShell', () => ({ CabinetShell: () => null }))
vi.mock('@/modules/listings/components/RecentlyViewedSection', () => ({ RecentlyViewedSection: () => null }))
vi.mock('@/modules/listings/components/FavoritesShell', () => ({ FavoritesShell: () => null }))
vi.mock('@/modules/listings/lib/favoritesQueries', () => ({ getFavoriteListingsPaginated: async () => ({ listings: [], total: 0 }), getFavoriteTypeCounts: async () => ({}), getUserCollections: async () => [] }))
vi.mock('@/modules/listings/components/ListingFormLoader', () => ({ ListingFormLoader: () => null }))
vi.mock('@/modules/listings/components/ListingAccessRestrictedView', () => ({ ListingAccessRestrictedView: () => null }))
vi.mock('@/modules/listings/lib/listingAccessState', () => ({ getListingAccessState: async () => 'public' }))
vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => ({ ok: false, reason: 'unauthenticated' }) }))
vi.mock('@/modules/cabinet/statistics/access', () => ({ getAgentStatisticsAccess: async () => state.access }))
vi.mock('@/modules/cabinet/statistics/data', () => ({ getAgentStatisticsData: async () => ({}), getOwnListingTitles: async () => ({ ok: true, data: [] }) }))
vi.mock('@/modules/analytics/activity/read', () => ({ getOwnerActivitySeries: async () => ({}), getOwnerActivityByListing: async () => ({ ok: true, data: [] }), getActivityFreshness: async () => ({}) }))
vi.mock('@/modules/cabinet/statistics/components/AgentStatisticsView', () => ({ AgentStatisticsView: () => null }))

import { APP_LOCALES } from '@/i18n/uiLocale'
import { routing } from '@/i18n/routing'
import LoginPage from '../(site)/auth/login/page'
import CabinetPage from '../(site)/cabinet/page'
import AgentStatisticsPage from '../(site)/cabinet/statistics/page'
import FavoritesPage from '../(site)/favorites/page'
import CreateListingPage from '../(site)/listings/create/page'
import EditListingPage from '../(site)/listings/[slug]/edit/page'

const enc = encodeURIComponent
const sp = (extra: Record<string, string> = {}) => Promise.resolve(extra)
const login = (locale: string, path: string) => `/${locale}/auth/login?next=${enc(path)}&session=lost`

type Case = { name: string; run: (locale: string) => Promise<unknown>; expected: (locale: string) => string; prepare: () => void }
const PAGES: Case[] = [
  { name: 'the login page (signed in)', prepare: () => { state.user = { id: 'u-1' } }, run: (l) => LoginPage({ params: Promise.resolve({ locale: l }), searchParams: sp() }), expected: (l) => `/${l}/cabinet` },
  { name: 'the cabinet (signed out)', prepare: () => {}, run: (l) => CabinetPage({ params: Promise.resolve({ locale: l }), searchParams: sp() }), expected: (l) => login(l, `/${l}/cabinet`) },
  { name: 'the agent statistics page (signed out)', prepare: () => { state.access = { kind: 'unauthenticated' } }, run: (l) => AgentStatisticsPage({ params: Promise.resolve({ locale: l }), searchParams: sp() }), expected: (l) => login(l, `/${l}/cabinet/statistics`) },
  { name: 'the agent statistics page (not an agent)', prepare: () => { state.access = { kind: 'not_agent' } }, run: (l) => AgentStatisticsPage({ params: Promise.resolve({ locale: l }), searchParams: sp() }), expected: (l) => `/${l}/cabinet` },
  { name: 'the favorites page (signed out)', prepare: () => {}, run: (l) => FavoritesPage({ params: Promise.resolve({ locale: l }), searchParams: sp() }), expected: (l) => login(l, `/${l}/favorites`) },
  { name: 'the create page (signed out)', prepare: () => {}, run: (l) => CreateListingPage({ params: Promise.resolve({ locale: l }) }), expected: (l) => login(l, `/${l}/listings/create`) },
  { name: 'the edit page (signed out)', prepare: () => {}, run: (l) => EditListingPage({ params: Promise.resolve({ locale: l, slug: 'a-slug' }) }), expected: (l) => login(l, `/${l}/listings/a-slug/edit`) },
]

/** what the page did: the redirect or not-found it threw (as text), so a different outcome is a failed assertion and not a crash */
async function outcome(run: () => Promise<unknown>): Promise<string> {
  try { await run(); return 'rendered' } catch (error) { return (error as Error).message }
}

beforeEach(() => {
  state.user = null
  state.access = { kind: 'unauthenticated' }
  state.redirects = []
})

describe('localeRedirect', () => {
  for (const page of PAGES) {
    it(`[SEC-1098-LOCALE-DENY] ${page.name}: a segment outside the configured locales is not found and is never put into a redirect`, async () => {
      for (const locale of ['//evil.example', '/\\evil.example', 'xx', 'SQ']) {
        state.redirects = []
        page.prepare()
        expect(await outcome(() => page.run(locale)), JSON.stringify(locale)).toBe('NEXT_NOT_FOUND')
        expect(state.redirects, `${JSON.stringify(locale)}: no redirect was issued`).toEqual([])
      }
    })

    it(`[SEC-1098-LOCALE-ALLOW] ${page.name}: each of the four locales redirects exactly as before`, async () => {
      for (const locale of ['sq', 'en', 'uk', 'it']) {
        state.redirects = []
        page.prepare()
        expect(await outcome(() => page.run(locale)), locale).toBe(`NEXT_REDIRECT ${page.expected(locale)}`)
        expect(state.redirects, locale).toEqual([page.expected(locale)])
      }
    })
  }

  it('[SEC-1098-ONE-LIST] the codes isAppLocale accepts are the codes the router serves, in the same order', () => {
    expect([...APP_LOCALES]).toEqual([...routing.locales])
  })
})
