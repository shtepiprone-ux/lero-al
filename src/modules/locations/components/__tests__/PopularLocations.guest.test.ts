// @vitest-environment node
/**
 * Task 1200 AC8 (T1): `<PopularLocations guest />` is the section of the cached guest page. It reads the featured cities through `readPublic('locations', 'popular')`,
 * filled by the cookie-less anon client, and never asks `isGuestRequest()` (which reads the request's cookies) or builds the session client (`createClient`, which
 * does the same). Without `guest` the component is the one of `main`: it asks `isGuestRequest()` and, for a signed-in request, reads with the session client.
 * `publicData` is a recording double, the anon and the session client are two separate in-memory databases (`createFakeDb`). Every value is a synthetic placeholder.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type Row } from '@/tests/fakeSupabase'

const h = vi.hoisted(() => ({
  reads: [] as [string, string][],
  guestChecks: 0,
  sessionClients: 0,
  anonClients: 0,
}))
let anonDb = createFakeDb()
let sessionDb = createFakeDb()

vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
  getLocale: async () => 'en',
}))
vi.mock('@/lib/cache/publicData', () => ({
  isGuestRequest: async () => { h.guestChecks++; return false },
  readPublic: async (namespace: string, id: string, loader: () => Promise<unknown>) => { h.reads.push([namespace, id]); return loader() },
}))
vi.mock('@/lib/supabase/anon', () => ({ createAnonClient: () => { h.anonClients++; return anonDb.client } }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => { h.sessionClients++; return sessionDb.client } }))

import { PopularLocations } from '../PopularLocations'

const city = (id: number, extra: Row = {}): Row => ({ id, name_al: `Qyteti ${id}`, name_en: `City ${id}`, slug: `city-${id}`, type: 'city', is_featured: true, display_order: id, image_url: null, ...extra })
const seed = () => ({ locations: [city(1), city(2), city(3, { is_featured: false }), city(4, { type: 'region' })] })
type View = { props: { heading: string; locations: { id: string; name: string; href: string }[] } } | null

beforeEach(() => {
  h.reads = []
  h.guestChecks = 0
  h.sessionClients = 0
  h.anonClients = 0
  anonDb = createFakeDb(seed())
  sessionDb = createFakeDb({ locations: [city(9, { name_en: 'Session only' })] })
})

describe('<PopularLocations guest /> (Task 1200 AC8)', () => {
  it('[SEC-1200-GUEST-LOCATIONS-ANON] reads through readPublic and the anon client only: no isGuestRequest, no session client', async () => {
    const view = (await PopularLocations({ guest: true })) as View
    expect(h.reads).toEqual([['locations', 'popular']])
    expect(h.anonClients).toBe(1)
    expect(h.guestChecks).toBe(0)
    expect(h.sessionClients).toBe(0)
    expect(sessionDb.log).toEqual([])
    expect(anonDb.log.filter((e) => e.table === 'locations' && e.op === 'select')).toHaveLength(1)
    expect(view?.props.locations.map((l) => ({ id: l.id, name: l.name, href: l.href }))).toEqual([
      { id: '1', name: 'City 1', href: '/en/listings?location_id=1' },
      { id: '2', name: 'City 2', href: '/en/listings?location_id=2' },
    ])
    expect(view?.props.heading).toBe('popular_locations')
  })

  it('no featured city: the section is gone (null), still without a request read', async () => {
    anonDb = createFakeDb({ locations: [city(3, { is_featured: false })] })
    expect(await PopularLocations({ guest: true })).toBeNull()
    expect(h.guestChecks).toBe(0)
    expect(h.sessionClients).toBe(0)
  })
})

/** the query whose `.limit(8)` is asked (the cities) answers with a database error */
function failingCities(db: ReturnType<typeof createFakeDb>) {
  const real = db.client.from
  db.client.from = ((t: string) => {
    const c = real(t) as Record<string, unknown>
    const limit = c.limit as (k: number) => unknown
    c.limit = (k: number) => (k === 8 ? { then: (r: (v: unknown) => void) => r({ data: null, error: { message: 'boom', name: 'PostgrestError' } }) } : limit(k))
    return c
  }) as never
}

describe('a failed read in the guest section is not cached (Task 1200 Revision 2 R2-2)', () => {
  it('[SEC-1200-GUEST-FAILED-READ-THROWS] <PopularLocations guest /> rejects when the anon query answers an error: it is not an empty section', async () => {
    failingCities(anonDb)
    await expect(PopularLocations({ guest: true })).rejects.toMatchObject({ message: 'boom' })
    expect(h.sessionClients).toBe(0)
  })

  it('without `guest` the component of main hides the section for the same failure (a request is lost, not a cache)', async () => {
    failingCities(sessionDb)
    expect(await PopularLocations({})).toBeNull()
  })
})

describe('<PopularLocations /> without `guest` is the component of main', () => {
  it('asks isGuestRequest, and for a request that is not a guest reads with the session client', async () => {
    const view = (await PopularLocations({})) as View
    expect(h.guestChecks).toBe(1)
    expect(h.sessionClients).toBe(1)
    expect(h.anonClients).toBe(0)
    expect(anonDb.log).toEqual([])
    expect(view?.props.locations.map((l) => l.name)).toEqual(['Session only'])
  })

  it('takes no props at all, as before', async () => {
    const view = (await (PopularLocations as () => Promise<View>)()) as View
    expect(h.guestChecks).toBe(1)
    expect(view?.props.locations.map((l) => l.name)).toEqual(['Session only'])
  })
})
