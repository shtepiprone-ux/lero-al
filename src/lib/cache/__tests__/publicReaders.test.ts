// @vitest-environment node
/**
 * Task 1157 AC2 (T1, T7): the guest pages read the listing metadata and page, the similar listings, the CMS page and both location lists through `readPublic` with the
 * cookie-less anon client, never with the session client of `server.ts` nor the service role; a cached listing whose expiry has passed is not served; a miss with no row
 * runs today's read; a request that carries a Supabase session cookie neither reads nor fills the cache and runs today's read with its session.
 *
 * The REAL page functions and the REAL `publicData.ts` run; Redis is a recording double of `@upstash/redis`, the three Supabase clients are separate in-memory databases
 * (`createFakeDb`) so a test can see which one answered, and the components the pages render are named doubles. Every value is a synthetic placeholder.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type Row } from '@/tests/fakeSupabase'

const redis = vi.hoisted(() => ({ commands: [] as unknown[][], store: new Map<string, unknown>() }))
vi.mock('@upstash/redis', () => ({
  Redis: class {
    async get(key: string) { redis.commands.push(['get', key]); return redis.store.has(key) ? redis.store.get(key) : null }
    async set(key: string, value: unknown) { redis.commands.push(['set', key]); redis.store.set(key, JSON.parse(JSON.stringify(value))); return 'OK' }
    async incr(key: string) { redis.commands.push(['incr', key]); return 1 }
  },
}))

const h = vi.hoisted(() => ({
  cookies: [] as { name: string; value: string }[],
  user: null as { id: string; email: string } | null,
  adminCalls: 0,
  anonArgs: [] as unknown[][],
  rendered: {} as Record<string, unknown>,
  stub: (name: string) => (props: Record<string, unknown>) => { h.rendered[name] = props; return null },
}))
let anonDb = createFakeDb()
let sessionDb = createFakeDb()

vi.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => h.cookies }),
  headers: async () => new Headers(),
}))
vi.mock('@/lib/supabase/anon', () => ({ createAnonClient: () => anonDb.client }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => sessionDb.client }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => { h.adminCalls++; throw new Error('the service role is not a reader of the guest pages') } }))
vi.mock('@supabase/supabase-js', () => ({ createClient: (...args: unknown[]) => { h.anonArgs.push(args); return { kind: 'anon' } } }))
vi.mock('@/lib/auth/server', () => ({ getUser: async () => h.user }))
vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => ({ ok: false }) }))
vi.mock('@/lib/getExchangeRateServer', () => ({ getExchangeRates: async () => null }))
vi.mock('@/modules/admin/lib/settings', () => ({ getSetting: async (_k: string, fallback: string) => fallback, getArchivedNoindexDays: async () => 30 }))
vi.mock('@/modules/listings/lib/listingAccessState', () => ({ getListingAccessState: async () => 'missing' }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key, getLocale: async () => 'sq', setRequestLocale: () => {} }))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))
vi.mock('@/modules/listings/components/ListingDetailView', () => ({ ListingDetailView: h.stub('ListingDetailView') }))
vi.mock('@/modules/listings/components/ListingAccessRestrictedView', () => ({ ListingAccessRestrictedView: h.stub('ListingAccessRestrictedView') }))
vi.mock('@/modules/listings/components/SimilarListingsView', () => ({ SimilarListingsView: h.stub('SimilarListingsView') }))
vi.mock('@/modules/cms/components/CmsPageView', () => ({ CmsPageView: h.stub('CmsPageView') }))
vi.mock('@/modules/locations/components/PopularLocationsView', () => ({ PopularLocationsView: h.stub('PopularLocationsView') }))
vi.mock('@/modules/listings/components/ListingsPageFrame', () => ({ ListingsPageFrame: h.stub('ListingsPageFrame') }))
vi.mock('@/modules/listings/components/ListingsShell', () => ({ ListingsShell: h.stub('ListingsShell') }))

import ListingPage, { generateMetadata as listingMetadata } from '@/app/[locale]/(site)/listings/[slug]/page'
import CmsSlugPage, { generateMetadata as cmsMetadata } from '@/app/[locale]/(site)/[slug]/page'
import ListingsPage from '@/app/[locale]/(site)/listings/page'
import { SimilarListings } from '@/modules/listings/components/SimilarListings'
import { PopularLocations } from '@/modules/locations/components/PopularLocations'
import type { ResolvingMetadata } from 'next'

// Task 1233: the CMS page's `generateMetadata` takes the layout's resolved metadata as its second argument (the parent); these reads do not look at it
const parent = Promise.resolve({ openGraph: {} }) as unknown as ResolvingMetadata

const DAY = 86_400_000
const future = () => new Date(Date.now() + 30 * DAY).toISOString()
const past = () => new Date(Date.now() - DAY).toISOString()
const listing = (over: Row = {}): Row => ({
  id: 'l-1', public_id: 1, slug: 'flat-1', title: 'Placeholder flat', description: 'Placeholder text', status: 'active', expires_at: future(), created_at: past(), updated_at: past(),
  user_id: 'owner-1', price: 100000, price_old: null, currency: 'EUR', listing_type: 'sale', property_type: 'apartment', rooms: 2, area_gross: 60, area_net: null,
  is_premium: false, location: null, images: [], ...over,
})
const seed = () => ({
  listings: [
    listing(),
    listing({ id: 'l-2', slug: 'flat-2', title: 'Similar visible' }),
    listing({ id: 'l-3', slug: 'flat-3', title: 'Similar visible too' }),
  ],
  pages: [{ id: 1, slug: 'about', title: 'About', is_published: true, content: { sq: { title: 'Rreth nesh', body: '<p>Placeholder</p>' }, en: { title: 'About us', body: '<p>Placeholder</p>' } } }],
  locations: [
    { id: 1, type: 'region', name_al: 'Region A', name_en: 'Region A', is_featured: false, display_order: 0, image_url: null },
    { id: 2, type: 'city', name_al: 'City B', name_en: 'City B', is_featured: true, display_order: 1, image_url: null },
  ],
  favorites: [],
})

const ENV = { ...process.env }
beforeEach(() => {
  redis.commands.length = 0
  redis.store.clear()
  h.cookies = []
  h.user = null
  h.adminCalls = 0
  h.anonArgs.length = 0
  h.rendered = {}
  anonDb = createFakeDb(seed())
  sessionDb = createFakeDb(seed())
  process.env.UPSTASH_REDIS_REST_URL = 'https://placeholder-redis.example.test'
  process.env.UPSTASH_REDIS_REST_TOKEN = 'placeholder-token'
  delete process.env.VERCEL_ENV
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  process.env = { ...ENV }
  vi.restoreAllMocks()
})

const reads = (db: ReturnType<typeof createFakeDb>, table: string) => db.log.filter((l) => l.table === table && l.op === 'select').length
const listingParams = { params: Promise.resolve({ locale: 'sq', slug: 'flat-1' }) }
const cmsParams = { params: Promise.resolve({ locale: 'en', slug: 'about' }) }
const SIMILAR_PROPS = {
  currentId: 'l-1', propertyType: 'apartment', listingType: 'sale', locationId: null, condition: null, heating: null, wallType: null, marketType: null, offerType: null,
  purchaseConditions: null, rooms: null, areaGross: null, floor: null, yearBuilt: null,
}
const renderSimilar = async () => {
  const el = await SimilarListings(SIMILAR_PROPS)
  if (el) renderToStaticMarkup(el)
  return (h.rendered.SimilarListingsView as { listings: { slug: string }[] } | undefined)?.listings.map((l) => l.slug) ?? null
}
const renderListingPage = async () => {
  renderToStaticMarkup((await ListingPage(listingParams)) as ReactElement)
  return h.rendered.ListingDetailView as { listing: { slug: string } } | undefined
}

describe('Task 1157 AC2: a guest reads the cached rows through the anon client', () => {
  it('the listing metadata: a miss fills from the anon client, the next view is a hit; no session or service-role read', async () => {
    const first = await listingMetadata(listingParams) as { openGraph?: { title?: string } }
    expect(first.openGraph?.title).toBe('Placeholder flat')
    expect(reads(anonDb, 'listings')).toBe(1)
    const second = await listingMetadata(listingParams) as { openGraph?: { title?: string } }
    expect(second.openGraph?.title).toBe('Placeholder flat')
    expect(reads(anonDb, 'listings'), 'the second view is served from Redis').toBe(1)
    expect(reads(sessionDb, 'listings')).toBe(0)
    expect(h.adminCalls).toBe(0)
    expect(anonDb.log[0].filters).toContainEqual(['status', 'in', ['active', 'sold', 'rented']])
  })

  it('the listing page: a miss fills from the anon client, the next view is a hit', async () => {
    expect((await renderListingPage())?.listing.slug).toBe('flat-1')
    expect((await renderListingPage())?.listing.slug).toBe('flat-1')
    expect(reads(anonDb, 'listings')).toBe(1)
    expect(reads(sessionDb, 'listings')).toBe(0)
    expect(h.adminCalls).toBe(0)
  })

  it('the similar listings: the ladder runs on the anon client once, then from Redis', async () => {
    expect(await renderSimilar()).toEqual(['flat-2', 'flat-3'])
    const anonReads = reads(anonDb, 'listings')
    expect(anonReads).toBeGreaterThan(0)
    expect(await renderSimilar()).toEqual(['flat-2', 'flat-3'])
    expect(reads(anonDb, 'listings')).toBe(anonReads)
    expect(reads(sessionDb, 'listings')).toBe(0)
  })

  it('the CMS page: the metadata and the page share one anon read', async () => {
    expect(((await cmsMetadata(cmsParams, parent)) as { title?: string }).title).toBe('About us')
    renderToStaticMarkup((await CmsSlugPage(cmsParams)) as ReactElement)
    expect((h.rendered.CmsPageView as { title: string }).title).toBe('About us')
    expect(reads(anonDb, 'pages')).toBe(1)
    expect(reads(sessionDb, 'pages')).toBe(0)
    expect(anonDb.log[0].filters).toEqual([['slug', 'eq', 'about'], ['is_published', 'eq', true]])
  })

  it('the regions and cities of the catalogue and the popular cities come from the anon client, then from Redis', async () => {
    for (let i = 0; i < 2; i++) {
      renderToStaticMarkup((await ListingsPage({ params: Promise.resolve({ locale: 'sq' }), searchParams: Promise.resolve({}) })) as ReactElement)
      const frame = h.rendered.ListingsPageFrame as { children: ReactElement<{ locations: { id: number }[] }> }
      expect(frame.children.props.locations.map((l) => l.id), 'ordered by name_al').toEqual([2, 1])
      renderToStaticMarkup((await PopularLocations()) as ReactElement)
      expect((h.rendered.PopularLocationsView as { locations: { id: string }[] }).locations.map((l) => l.id)).toEqual(['2'])
    }
    expect(reads(anonDb, 'locations')).toBe(2)
    expect(reads(sessionDb, 'locations')).toBe(0)
  })

  it('createAnonClient: the anon key, no persisted session, no token refresh, no cookie', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://placeholder.supabase.test'
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'placeholder-anon-key'
    const { createAnonClient } = await vi.importActual<typeof import('@/lib/supabase/anon')>('@/lib/supabase/anon')
    createAnonClient()
    expect(h.anonArgs).toEqual([['https://placeholder.supabase.test', 'placeholder-anon-key', { auth: { persistSession: false, autoRefreshToken: false } }]])
  })
})

describe('Task 1157 AC2 (T1): a cached listing whose expiry has passed is not served', () => {
  const expired = () => listing({ expires_at: past() })

  it('the metadata falls to today\'s session read', async () => {
    redis.store.set('lero:local:listings:0:meta:flat-1', expired())
    await listingMetadata(listingParams)
    expect(reads(sessionDb, 'listings'), 'today\'s read ran').toBe(1)
    expect(reads(anonDb, 'listings')).toBe(0)
  })

  it('the page falls to today\'s session read', async () => {
    redis.store.set('lero:local:listings:0:page:flat-1', expired())
    await renderListingPage()
    expect(reads(sessionDb, 'listings')).toBe(1)
    expect(reads(anonDb, 'listings')).toBe(0)
  })

  it('the similar listings drop it', async () => {
    redis.store.set('lero:local:listings:0:similar:l-1', { listings: [listing({ id: 'l-2', slug: 'flat-2' }), listing({ id: 'l-9', slug: 'flat-9', expires_at: past() })], settledEntries: [] })
    expect(await renderSimilar()).toEqual(['flat-2'])
    expect(reads(anonDb, 'listings') + reads(sessionDb, 'listings')).toBe(0)
  })
})

describe('Task 1157 AC2: a miss with no row runs today\'s read', () => {
  it('a listing the anon client cannot read: today\'s metadata and page reads run on the session', async () => {
    anonDb = createFakeDb({ ...seed(), listings: [] })
    await listingMetadata(listingParams)
    await renderListingPage()
    expect(reads(sessionDb, 'listings')).toBe(2)
    expect(redis.commands.filter((c) => c[0] === 'set'), 'nothing is stored for a missing row').toEqual([])
  })

  it('a CMS page the anon client does not find: today\'s query runs; a missing page is still not found', async () => {
    anonDb = createFakeDb({ ...seed(), pages: [] })
    sessionDb = createFakeDb({ ...seed(), pages: [] })
    expect(await cmsMetadata(cmsParams, parent)).toEqual({})
    await expect(CmsSlugPage(cmsParams)).rejects.toThrow('NEXT_NOT_FOUND')
    expect(reads(sessionDb, 'pages')).toBe(2)
  })
})

describe('Task 1157 AC2 (T7): a request with a Supabase session cookie neither reads nor fills the cache', () => {
  for (const name of ['sb-placeholder-auth-token', 'sb-placeholder-auth-token.0']) {
    it(`${name}: every reader runs today's read with its session`, async () => {
      h.cookies = [{ name, value: 'placeholder' }]
      await listingMetadata(listingParams)
      await renderListingPage()
      await renderSimilar()
      await cmsMetadata(cmsParams, parent)
      renderToStaticMarkup((await CmsSlugPage(cmsParams)) as ReactElement)
      renderToStaticMarkup((await ListingsPage({ params: Promise.resolve({ locale: 'sq' }), searchParams: Promise.resolve({}) })) as ReactElement)
      renderToStaticMarkup((await PopularLocations()) as ReactElement)
      expect(redis.commands).toEqual([])
      expect(anonDb.log).toEqual([])
      expect(reads(sessionDb, 'listings')).toBeGreaterThanOrEqual(3)
      expect(reads(sessionDb, 'pages')).toBe(2)
      expect(reads(sessionDb, 'locations')).toBe(2)
    })
  }

  it('another cookie keeps the request a guest', async () => {
    h.cookies = [{ name: 'NEXT_LOCALE', value: 'sq' }, { name: 'sb-placeholder-code-verifier', value: 'x' }]
    await cmsMetadata(cmsParams, parent)
    expect(reads(anonDb, 'pages')).toBe(1)
  })

  it('with the Redis variables unset every reader runs today\'s read on the session, as before the task', async () => {
    delete process.env.UPSTASH_REDIS_REST_URL
    delete process.env.UPSTASH_REDIS_REST_TOKEN
    await listingMetadata(listingParams)
    await cmsMetadata(cmsParams, parent)
    renderToStaticMarkup((await PopularLocations()) as ReactElement)
    expect(anonDb.log).toEqual([])
    expect(redis.commands).toEqual([])
    expect(reads(sessionDb, 'listings') + reads(sessionDb, 'pages') + reads(sessionDb, 'locations')).toBe(3)
  })
})
