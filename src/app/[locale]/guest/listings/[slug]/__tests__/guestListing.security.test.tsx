// @vitest-environment node
/**
 * Task 1201 [SEC-1201-GUEST-REQUEST-DENY] AC1 (T1): a guest's listing page is built once per address and kept by ISR for five minutes (`revalidate = 300`), so the page, its metadata and
 * every async component of its element tree must read nothing of the request. `next/headers` (`cookies`, `headers`), the session client of `@/lib/supabase/server`, `@/lib/auth/server`,
 * `@/lib/auth/requireViewer` and `isGuestRequest()` are doubles that THROW; `generateMetadata` and `GuestListingPage` resolve for a public, a hidden and a missing slug, and the walk
 * over the element tree (recursive: `ListingDetailView`, `SimilarListings`, `RecentlyViewedSection`) resolves every async component. The walk fails when it visited no async
 * component (the empty input). The segment config is `revalidate === 300` and `generateStaticParams()` → `[]`.
 * Task 1201 [SEC-1201-FAILED-READ-DENY] AC2 (T5, T6): in guest mode an anon read error, an access-state read error, a settings read error and a similar rung's error each REJECT, never a
 * 404 (a real listing's 404 kept for every guest) or an empty section; a hidden slug renders `ListingAccessRestrictedView` with the sign-in action and no listing field; a missing slug
 * calls `notFound()`. The signed-in page (`guest` false) keeps `main`'s answers for the same failures.
 * Task 1201 AC4: the guest page equals the page of a request with no session on `main`: `listingPage(slug, locale, true)` and the `(site)` `ListingPage` with `getUser` → `null` give equal
 * element trees (only the `guest` prop differs), and so do `listingMetadata` and the `(site)` `generateMetadata`; `RecentlyViewedSection` `guest` equals the request without `rv_listings`.
 * The database is the in-memory double (`createFakeDb`) behind each client: the anon and the session doubles are given EVERY row (no row-level security is simulated), so what keeps a hidden
 * listing out of the page is what the CODE asks for. The element trees are read; nothing is rendered. Every value is a synthetic placeholder.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type Row } from '@/tests/fakeSupabase'

const h = vi.hoisted(() => ({
  deny: true,
  /** the settings read answers an error (the real `getSetting` gives the fallback, and only `strict` lets the failure through) */
  settingsFail: false,
  /** the value of the `rv_listings` cookie of a request on `main` */
  rvCookie: undefined as string | undefined,
  setRequestLocale: [] as string[],
  readPublic: [] as { namespace: string; id: string }[],
}))
const denied = (what: string) => new Error(`REQUEST_API_READ ${what}`)
const blocked = (what: string) => { if (h.deny) throw denied(what) }

let anonDb = createFakeDb()
let sessionDb = createFakeDb()
let adminDb = createFakeDb()
vi.mock('next/headers', () => ({
  cookies: async () => { blocked('cookies()'); return { getAll: () => [], get: (name: string) => (name === 'rv_listings' && h.rvCookie !== undefined ? { name, value: h.rvCookie } : undefined) } },
  headers: async () => { blocked('headers()'); return { get: () => null } },
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => { blocked('createClient()'); return sessionDb.client } }))
vi.mock('@/lib/supabase/anon', () => ({ createAnonClient: () => anonDb.client }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => adminDb.client }))
vi.mock('@/lib/auth/server', () => ({ getUser: async () => { blocked('getUser()'); return null } }))
vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => { blocked('requireViewer()'); return { ok: false, reason: 'unauthenticated' } } }))
vi.mock('@/lib/getExchangeRateServer', () => ({ getExchangeRates: async () => null }))
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NEXT_NOT_FOUND') },
  redirect: (to: string) => { throw new Error(`NEXT_REDIRECT ${to}`) },
}))
vi.mock('next-intl/server', () => ({
  setRequestLocale: (locale: string) => { h.setRequestLocale.push(locale) },
  getTranslations: async (arg?: string | { namespace?: string }) => {
    const namespace = typeof arg === 'string' ? arg : arg?.namespace
    return (key: string) => (namespace ? `${namespace}.${key}` : key)
  },
  getLocale: async () => 'sq',
}))
vi.mock('@/modules/admin/lib/settings', () => ({
  // like the real functions: a failed read gives the fallback, and only `strict` lets it through
  getSetting: async (_key: string, fallback: string, strict = false) => { if (h.settingsFail && strict) throw new Error('settings read failed'); return fallback },
  getArchivedNoindexDays: async (strict = false) => { if (h.settingsFail && strict) throw new Error('settings read failed'); return 30 },
}))
vi.mock('@/lib/cache/publicData', () => ({
  readPublic: async (namespace: string, id: string, loader: () => Promise<unknown>) => { h.readPublic.push({ namespace, id }); return loader() },
  // a request of the guest tree must never ask; on `main` this is the answer of a request without the Redis cache
  isGuestRequest: async () => { blocked('isGuestRequest()'); return false },
}))

import GuestListingPage, { generateMetadata, generateStaticParams, revalidate } from '../page'
import ListingPage, { generateMetadata as siteGenerateMetadata } from '../../../../(site)/listings/[slug]/page'
import GuestLoading from '../loading'
import SiteLoading from '../../../../(site)/listings/[slug]/loading'
import GuestNotFound from '../../../not-found'
import SiteNotFound from '../../../../(site)/not-found'
import { listingMetadata, listingPage } from '../../../../listingPage'
import { ListingAccessRestrictedView } from '@/modules/listings/components/ListingAccessRestrictedView'
import { ListingDetailView } from '@/modules/listings/components/ListingDetailView'
import { RecentlyViewedSection } from '@/modules/listings/components/RecentlyViewedSection'

const NOW = new Date('2026-12-11T12:00:00Z')
const DAY = 86_400_000
const iso = (offsetDays: number) => new Date(NOW.getTime() + offsetDays * DAY).toISOString()
const MARKER = { title: 'MARKER-TITLE', description: 'MARKER-DESCRIPTION', address: 'MARKER-ADDRESS', owner: 'MARKER-OWNER' }
const PUBLIC = 'villa-mvhxxz40'
const HIDDEN = 'hidden-mvhxxz41'
const MISSING = 'missing-mvhxxz42'
const SOLD = 'sold-mvhxxz43'
const NO_IMAGE = 'bare-mvhxxz47'

function listing(id: string, slug: string, extra: Row = {}): Row {
  return {
    id, slug, status: 'active', expires_at: iso(30), user_id: 'owner-1', title: `${MARKER.title} ${id}`, description: `${MARKER.description} ${id}`, address: `${MARKER.address} ${id}`, owner_marker: MARKER.owner,
    price: 100000, price_old: null, currency: 'EUR', listing_type: 'sale', property_type: 'apartment', rooms: 2, area_gross: 80, area_net: 70,
    created_at: iso(-3), updated_at: iso(-3), location: { id: 1, name_al: 'Durrës', name_en: 'Durres', slug: 'durres', type: 'city' }, location_id: 1,
    images: [{ url: 'https://example.com/a.jpg', is_cover: true, order: 0 }],
    ...extra,
  }
}
const seed = (): Record<string, Row[]> => ({
  listings: [
    listing('l1', PUBLIC),
    listing('l2', HIDDEN, { status: 'archived' }),
    listing('l3', SOLD, { status: 'sold', updated_at: iso(-100) }),
    listing('l4', 'other-mvhxxz44'),
    listing('l5', 'other-mvhxxz45'),
    listing('l6', NO_IMAGE, { images: [] }),
  ],
})
const params = (slug: string, locale = 'sq') => ({ params: Promise.resolve({ locale, slug }) })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  h.deny = true
  h.settingsFail = false
  h.rvCookie = undefined
  h.setRequestLocale = []
  h.readPublic = []
  anonDb = createFakeDb(seed())
  sessionDb = createFakeDb(seed())
  adminDb = createFakeDb(seed())
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

// ── helpers: the walk, the shape, the failing reads ───────────────────────────────────────────────────────────────────────────────────────────────────────────

type El = React.ReactElement<Record<string, unknown>>
const isEl = (v: unknown): v is El => typeof v === 'object' && v !== null && '$$typeof' in v && 'props' in v
const isAsync = (fn: unknown) => typeof fn === 'function' && fn.constructor.name === 'AsyncFunction'

/**
 * Calls every function component of the tree and walks what it returns. An async component must resolve (a request read throws `REQUEST_API_READ` and fails the test);
 * a sync one that cannot run outside a render (a client component's hooks) is read through its props only. Returns the names of the async components it visited.
 */
async function walk(node: unknown, visited: string[] = []): Promise<string[]> {
  if (Array.isArray(node)) {
    for (const child of node) await walk(child, visited)
    return visited
  }
  if (!isEl(node)) return visited
  const { type, props } = node
  let produced: unknown
  let ran = false
  if (typeof type === 'function') {
    const call = type as (p: unknown) => unknown
    if (isAsync(type)) {
      produced = await call(props)
      visited.push(type.name)
      ran = true
    } else {
      try { produced = call(props); ran = true } catch (err) {
        if (err instanceof Error && err.message.startsWith('REQUEST_API_READ')) throw err
      }
    }
  }
  // the props are read too: the slots of a presentational body (`similarListingsSlot`, `recentlyViewedSlot`) hold the async components
  if (ran) await walk(produced, visited)
  for (const [key, value] of Object.entries(props)) if (key !== 'children' || !ran) await walk(value, visited)
  return visited
}

/** the walk that fails when it visited no async component: a walk over nothing proves nothing */
async function walkAsync(root: unknown): Promise<string[]> {
  const visited = await walk(root)
  if (visited.length === 0) throw new Error('the walk visited no async component')
  return visited
}

/** an element tree as data: component names, props (functions as `[function]`), children; two trees that look alike are equal */
function shape(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(shape)
  if (isEl(node)) {
    const { children, ...rest } = node.props
    const type = node.type as unknown
    const name = typeof type === 'string' ? type : typeof type === 'function' ? type.name : typeof type === 'symbol' ? String(type) : ((type as { displayName?: string }).displayName ?? 'object')
    return { type: name, props: Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, shape(v)])), children: shape(children) }
  }
  return typeof node === 'function' ? '[function]' : node
}

/** every read of `table` of this database answers with an error, as a database error does */
function failTable(db: ReturnType<typeof createFakeDb>, table: string) {
  const real = db.from
  db.client.from = ((t: string) => {
    if (t !== table) return real(t)
    db.log.push({ table: t, op: 'select', filters: [], affected: 0 })
    const chain: unknown = new Proxy(function () {}, { get: (_t, k) => (k === 'then' ? (r: (v: unknown) => void) => r({ data: null, error: { message: 'boom', code: 'XX000' } }) : chain), apply: () => chain })
    return chain
  }) as never
}

/** the query whose `.limit(n)` is asked answers with a database error */
function failingLimit(db: ReturnType<typeof createFakeDb>, n: number) {
  const real = db.client.from
  db.client.from = ((t: string) => {
    const c = real(t) as Record<string, unknown>
    const limit = c.limit as (k: number) => unknown
    c.limit = (k: number) => (k === n ? { then: (r: (v: unknown) => void) => r({ data: null, error: { message: 'boom', code: 'XX000' } }) } : limit(k))
    return c
  }) as never
}

/** what the page did: the element it rendered, or the error it threw (as text) */
async function outcome(run: () => Promise<unknown>): Promise<{ element?: El; thrown?: string }> {
  try { return { element: (await run()) as El } } catch (error) { return { thrown: (error as Error).message } }
}

// ── AC1 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('[SEC-1201-GUEST-REQUEST-DENY] the guest listing page reads nothing of the request (Task 1201 AC1)', () => {
  it('the page is cached for five minutes and built at runtime: revalidate is 300, generateStaticParams is empty', async () => {
    expect(revalidate).toBe(300)
    expect(await generateStaticParams()).toEqual([])
  })

  it('GuestListingPage resolves for a public slug with the request APIs throwing, and the walk visits the three async sections', async () => {
    const tree = await GuestListingPage(params(PUBLIC))
    expect((tree as El).type).toBe(ListingDetailView)
    const visited = await walkAsync(tree)
    expect(visited).toEqual(expect.arrayContaining(['ListingDetailView', 'SimilarListings', 'RecentlyViewedSection']))
    expect(sessionDb.log).toEqual([])
  })

  it('generateMetadata resolves for a public, a hidden and a missing slug with the request APIs throwing', async () => {
    await expect(generateMetadata(params(PUBLIC))).resolves.toMatchObject({ openGraph: { url: `https://lero.al/sq/listings/${PUBLIC}` } })
    await expect(generateMetadata(params(HIDDEN))).resolves.toEqual({ title: 'Lero.al', robots: { index: false, follow: true } })
    await expect(generateMetadata(params(MISSING))).resolves.toEqual({})
    expect(sessionDb.log).toEqual([])
  })

  it('a hidden slug resolves to the restricted page (no async component in it), and a missing slug calls notFound() before any request read', async () => {
    const hidden = (await GuestListingPage(params(HIDDEN))) as El
    expect(hidden.type).toBe(ListingAccessRestrictedView)
    await expect(GuestListingPage(params(MISSING))).rejects.toThrow('NEXT_NOT_FOUND')
    expect(sessionDb.log).toEqual([])
  })

  it('the page tells next-intl its language from the address first, and the rows come from the public cache `listings` under `page:<slug>` and `meta:<slug>`', async () => {
    await GuestListingPage(params(PUBLIC, 'uk'))
    expect(h.setRequestLocale).toEqual(['uk'])
    await generateMetadata(params(PUBLIC))
    expect(h.readPublic).toEqual(expect.arrayContaining([{ namespace: 'listings', id: `page:${PUBLIC}` }, { namespace: 'listings', id: `meta:${PUBLIC}` }]))
  })

  it('the guest tree keeps the loading shell and the 404 page of the site', () => {
    expect(GuestLoading).toBe(SiteLoading)
    expect(GuestNotFound).toBe(SiteNotFound)
  })

  it('the walk itself fails on an empty input and on a tree with no async component, and a request read in an async component fails the walk', async () => {
    await expect(walkAsync(null)).rejects.toThrow('visited no async component')
    await expect(walkAsync(<p>nothing async</p>)).rejects.toThrow('visited no async component')
    const Reads = async function Reads() { await (await import('next/headers')).cookies(); return null }
    await expect(walkAsync(<Reads />)).rejects.toThrow('REQUEST_API_READ cookies()')
    await expect(walkAsync(<div><Reads /></div>)).rejects.toThrow('REQUEST_API_READ cookies()')
  })

  it('the control: the signed-in page (`guest` false) reads the request, and with the doubles throwing it fails', async () => {
    await expect(listingPage(PUBLIC, 'sq', false)).rejects.toThrow('REQUEST_API_READ')
    await expect(ListingPage(params(PUBLIC))).rejects.toThrow('REQUEST_API_READ')
  })
})

// ── AC2 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('[SEC-1201-FAILED-READ-DENY] a failed read is not a 404 or an empty section kept for every guest (Task 1201 AC2)', () => {
  it('an anon read error rejects the page and the metadata (never notFound, never the restricted page)', async () => {
    failTable(anonDb, 'listings')
    const page = await outcome(() => GuestListingPage(params(PUBLIC)))
    expect(page.thrown).toBeDefined()
    expect(page.thrown).not.toBe('NEXT_NOT_FOUND')
    expect(page.thrown).toContain('listing read failed')
    await expect(generateMetadata(params(PUBLIC))).rejects.toThrow('listing read failed')
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('boom')
  })

  it('an access-state read error rejects the page and the metadata of a slug the anon read does not return', async () => {
    failTable(adminDb, 'listings')
    for (const slug of [HIDDEN, MISSING]) {
      const page = await outcome(() => GuestListingPage(params(slug)))
      expect(page.thrown, slug).toContain('could not be read')
      await expect(generateMetadata(params(slug)), slug).rejects.toThrow('could not be read')
    }
  })

  it('a settings read error rejects the metadata (og_image), also of a sold listing (archived_noindex_days)', async () => {
    h.settingsFail = true
    await expect(generateMetadata(params(PUBLIC))).rejects.toThrow('settings read failed')
    await expect(generateMetadata(params(SOLD))).rejects.toThrow('settings read failed')
  })

  it('a similar rung\'s error rejects the page when its sections are walked (never an empty rail)', async () => {
    failingLimit(anonDb, 9)
    const tree = await GuestListingPage(params(PUBLIC))
    await expect(walkAsync(tree)).rejects.toThrow('similar listings read failed')
  })

  it('the controls: with no failure the same calls resolve', async () => {
    await expect(GuestListingPage(params(PUBLIC))).resolves.toBeDefined()
    await expect(generateMetadata(params(PUBLIC))).resolves.toBeDefined()
    await expect(walkAsync(await GuestListingPage(params(PUBLIC)))).resolves.toBeDefined()
  })

  it('the signed-in page (`guest` false) keeps main\'s answers: an access-state error is `missing` (not found), a settings error gives the fallbacks', async () => {
    h.deny = false
    failTable(adminDb, 'listings')
    await expect(listingPage(MISSING, 'sq', false)).rejects.toThrow('NEXT_NOT_FOUND')
    await expect(listingPage(HIDDEN, 'sq', false)).rejects.toThrow('NEXT_NOT_FOUND')
    await expect(listingMetadata(MISSING, 'sq', false)).resolves.toEqual({})
    adminDb = createFakeDb(seed())
    h.settingsFail = true
    await expect(listingMetadata(SOLD, 'sq', false)).resolves.toMatchObject({ robots: { index: false, follow: true } })
    await expect(listingMetadata(NO_IMAGE, 'sq', false)).resolves.toMatchObject({ openGraph: { images: [{ url: 'https://lero.al/og-default.png' }] } })
  })
})

describe('[SEC-1201-RESTRICTED-DENY] a hidden listing\'s page holds strings only (Task 1201 AC2, T6)', () => {
  it('a hidden slug renders the restricted page with the sign-in action, and no listing field reaches the element or the metadata', async () => {
    // the anon double holds EVERY row (no row-level security): the hidden row stays out because the read asks for the public statuses
    const element = (await GuestListingPage(params(HIDDEN))) as El
    expect(element.type).toBe(ListingAccessRestrictedView)
    expect(element.props).toEqual({
      homeHref: '/sq', homeLabel: 'nav.home', listingsHref: '/sq/listings', listingsLabel: 'listing.all_listings', currentLabel: 'listing.access_restricted_crumb',
      breadcrumbAriaLabel: 'common.aria_breadcrumb', title: 'listing.access_restricted_title', description: 'listing.access_restricted_text',
      actionHref: `/sq/auth/login?next=${encodeURIComponent(`/sq/listings/${HIDDEN}`)}`, actionLabel: 'listing.access_restricted_sign_in',
    })
    const seen = JSON.stringify([element.props, await generateMetadata(params(HIDDEN))])
    for (const marker of Object.values(MARKER)) expect(seen).not.toContain(marker)
    expect(anonDb.log.some((e) => e.table === 'listings' && e.filters.some(([c, k, v]) => c === 'status' && k === 'in' && (v as string[]).includes('archived')))).toBe(false)
  })

  it('a missing slug calls notFound()', async () => {
    await expect(GuestListingPage(params(MISSING))).rejects.toThrow('NEXT_NOT_FOUND')
  })
})

// ── AC4 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('AC4: the guest page equals the page of a request with no session on main', () => {
  it('listingPage(slug, locale, true) and the (site) ListingPage with getUser → null give equal element trees, only `guest` differs', async () => {
    h.deny = true
    const guest = (await listingPage(PUBLIC, 'sq', true)) as El
    h.deny = false
    const signedOut = (await ListingPage(params(PUBLIC))) as El
    expect(guest.type).toBe(ListingDetailView)
    expect(signedOut.type).toBe(ListingDetailView)
    expect(guest.props.guest).toBe(true)
    expect(signedOut.props.guest).toBe(false)
    expect(guest.props).toEqual({ ...signedOut.props, guest: true })
    // the props of a guest: no viewer, no favourite, no owner profile, the sign-in call to action
    expect(guest.props).toMatchObject({ isGuest: true, viewerId: null, canReport: false, isInitiallyFavorited: false, listingId: undefined, canSendInquiry: true, isStaffPreview: false })
  })

  it('the same for a sold listing and in each language', async () => {
    for (const [slug, locale] of [[SOLD, 'en'], [PUBLIC, 'uk'], [PUBLIC, 'it']] as const) {
      h.deny = true
      const guest = (await listingPage(slug, locale, true)) as El
      h.deny = false
      const signedOut = (await ListingPage(params(slug, locale))) as El
      expect(guest.props, `${slug} ${locale}`).toEqual({ ...signedOut.props, guest: true })
    }
  })

  it('the restricted page of a hidden slug is the same element', async () => {
    h.deny = true
    const guest = (await listingPage(HIDDEN, 'sq', true)) as El
    h.deny = false
    const signedOut = (await ListingPage(params(HIDDEN))) as El
    expect(shape(guest)).toEqual(shape(signedOut))
  })

  it('listingMetadata(slug, locale, true) equals the (site) generateMetadata, for a public, a sold, a hidden and a missing slug', async () => {
    for (const slug of [PUBLIC, SOLD, HIDDEN, MISSING]) {
      h.deny = true
      const guest = await listingMetadata(slug, 'sq', true)
      h.deny = false
      expect(guest, slug).toEqual(await siteGenerateMetadata(params(slug)))
    }
  })

  it('RecentlyViewedSection `guest` equals the request without `rv_listings` (an empty list, the same markup), and resolves with the request APIs throwing', async () => {
    h.deny = true
    const guest = await RecentlyViewedSection({ currentListingId: 'l1', guest: true })
    h.deny = false
    const signedOut = await RecentlyViewedSection({ currentListingId: 'l1' })
    expect(shape(guest)).toEqual(shape(signedOut))
    expect(((guest as El).props.children as El).props.listings).toEqual([])
  })

  it('the control: with the cookie a request on main gets its recently viewed listings, a guest never (the reason the proxy keeps such a request on the site\'s tree)', async () => {
    const id = '11111111-1111-4111-8111-111111111111'
    sessionDb = createFakeDb({ listings: [listing(id, 'viewed-mvhxxz46')] })
    h.deny = false
    h.rvCookie = JSON.stringify([id])
    const withCookie = (await RecentlyViewedSection({ currentListingId: 'l1' })) as El
    const guest = (await RecentlyViewedSection({ currentListingId: 'l1', guest: true })) as El
    expect(((withCookie.props.children as El).props.listings as unknown[]).length).toBe(1)
    expect(((guest.props.children as El).props.listings as unknown[]).length).toBe(0)
  })
})
