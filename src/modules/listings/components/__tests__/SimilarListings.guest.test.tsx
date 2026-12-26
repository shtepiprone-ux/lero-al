// @vitest-environment node
/**
 * Task 1201 AC1, AC2, AC4: `SimilarListings` with `guest` is the below-the-fold rail of the cached guest listing page (`src/app/[locale]/guest/listings/[slug]`), built once for every
 * guest and kept by ISR for five minutes. So in guest mode it reads nothing of the request, and every failure reaches ISR as a throw:
 *  - [SEC-1201-GUEST-REQUEST-DENY] `next/headers` (`cookies`, `headers`), the session client, `getUser()` and `isGuestRequest()` are doubles that THROW; the rail resolves, and its ladder
 *    ran on the anon client only;
 *  - [SEC-1201-FAILED-READ-DENY] a rung's database error rejects (a swallowed one would keep an empty rail for 300 s), while the signed-in rail keeps `main`'s answer (`null`);
 *  - AC4: the element tree equals the one a request with no session and no `Save-Data` gets on `main` (the Speculation Rules script included), for the same rows.
 * The database is the in-memory double (`createFakeDb`) behind each client; the views are not rendered, the element tree is read. Every value is a synthetic placeholder.
 */
import React from 'react'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type Row } from '@/tests/fakeSupabase'

const h = vi.hoisted(() => ({
  deny: true,
  saveData: null as string | null,
  /** `isGuestRequest()` of a request on `main` (the Redis cache is not configured in this test) */
  guestRequest: false,
  readPublic: [] as { namespace: string; id: string }[],
  /** what `readPublic` answers instead of running its loader (a kept value), when set */
  kept: undefined as unknown,
}))
const denied = (what: string) => new Error(`REQUEST_API_READ ${what}`)
const blocked = (what: string) => { if (h.deny) throw denied(what) }

let sessionDb = createFakeDb()
let anonDb = createFakeDb()
vi.mock('next/headers', () => ({
  cookies: async () => { blocked('cookies()'); return { getAll: () => [], get: () => undefined } },
  headers: async () => { blocked('headers()'); return { get: (name: string) => (name === 'Save-Data' ? h.saveData : null) } },
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => { blocked('createClient()'); return sessionDb.client } }))
vi.mock('@/lib/supabase/anon', () => ({ createAnonClient: () => anonDb.client }))
vi.mock('@/lib/auth/server', () => ({ getUser: async () => { blocked('getUser()'); return null } }))
vi.mock('@/lib/getExchangeRateServer', () => ({ getExchangeRates: async () => null }))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key, getLocale: async () => 'sq' }))
vi.mock('@/lib/cache/publicData', () => ({
  isGuestRequest: async () => { blocked('isGuestRequest()'); return h.guestRequest },
  readPublic: async (namespace: string, id: string, loader: () => Promise<unknown>) => {
    h.readPublic.push({ namespace, id })
    return h.kept !== undefined ? h.kept : loader()
  },
}))

import { SimilarListings } from '../SimilarListings'
import { SpeculationRulesScript } from '../SpeculationRulesScript'

const NOW = new Date('2026-12-11T12:00:00Z')
const DAY = 86_400_000
const listing = (id: string, extra: Row = {}): Row => ({
  id, slug: `slug-${id}`, status: 'active', expires_at: new Date(NOW.getTime() + 30 * DAY).toISOString(), property_type: 'apartment', listing_type: 'sale', ...extra,
})
const seed = (): Record<string, Row[]> => ({
  listings: [
    listing('cur'), listing('a1'), listing('a2'), listing('a3'),
    listing('other-type', { property_type: 'house' }),
    listing('expired', { expires_at: new Date(NOW.getTime() - DAY).toISOString() }),
  ],
})
const props = {
  currentId: 'cur', propertyType: 'apartment', listingType: 'sale', locationId: null, condition: null, heating: null, wallType: null, marketType: null, offerType: null,
  purchaseConditions: null, rooms: null, areaGross: null, floor: null, yearBuilt: null,
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  h.deny = true
  h.saveData = null
  h.guestRequest = false
  h.readPublic = []
  h.kept = undefined
  sessionDb = createFakeDb(seed())
  anonDb = createFakeDb(seed())
})
afterEach(() => vi.useRealTimers())

type El = React.ReactElement<Record<string, unknown>>
const isEl = (v: unknown): v is El => typeof v === 'object' && v !== null && '$$typeof' in v && 'props' in v
/** an element tree as data: component names, props (functions as `[function]`), children */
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
const listingsOf = (tree: unknown): string[] => {
  const view = (tree as El).props.children as El[]
  return ((view[0].props.listings as { id: string }[]) ?? []).map((l) => l.id)
}
const scriptOf = (tree: unknown): string | null => {
  const script = ((tree as El).props.children as (El | false)[]).find((c): c is El => isEl(c) && c.type === SpeculationRulesScript)
  return script ? (script.props.json as string) : null
}

describe('[SEC-1201-GUEST-REQUEST-DENY] SimilarListings with `guest` reads nothing of the request', () => {
  it('resolves with every request API and the session client throwing; the ladder ran on the anon client only', async () => {
    const tree = await SimilarListings({ ...props, guest: true })
    expect(tree).not.toBeNull()
    expect(listingsOf(tree).sort()).toEqual(['a1', 'a2', 'a3'])
    expect(anonDb.log.filter((e) => e.table === 'listings').length).toBeGreaterThan(0)
    expect(sessionDb.log).toEqual([])
  })

  it('the rail comes from the public cache namespace `listings`, one entry per listing: `similar:<id>`', async () => {
    await SimilarListings({ ...props, guest: true })
    expect(h.readPublic).toEqual([{ namespace: 'listings', id: 'similar:cur' }])
  })

  it('the control: without `guest` the same call reads the request and fails with the doubles throwing', async () => {
    await expect(SimilarListings({ ...props })).rejects.toThrow('REQUEST_API_READ')
    await expect(SimilarListings({ ...props, guest: false })).rejects.toThrow('REQUEST_API_READ')
  })

  it('the Speculation Rules script is written as for a request without `Save-Data: on`, with the first two rendered slugs', async () => {
    const script = scriptOf(await SimilarListings({ ...props, guest: true }))
    expect(script).not.toBeNull()
    expect(JSON.parse(script as string)).toEqual({ prerender: [{ source: 'list', urls: ['/sq/listings/slug-a1', '/sq/listings/slug-a2'], eagerness: 'conservative' }] })
  })

  it('no similar listing: the rail is null, not an error and not a read of the session', async () => {
    anonDb = createFakeDb({ listings: [listing('cur')] })
    expect(await SimilarListings({ ...props, guest: true })).toBeNull()
    expect(sessionDb.log).toEqual([])
  })

  it('a kept rail that is no longer publicly visible (an expiry passed within the hour) is dropped, as on main', async () => {
    h.kept = {
      listings: [listing('a1'), listing('expired', { expires_at: new Date(NOW.getTime() - DAY).toISOString() }), listing('sold-one', { status: 'sold', expires_at: null })],
      settledEntries: [],
    }
    const listings = listingsOf(await SimilarListings({ ...props, guest: true }))
    expect(listings).toContain('a1')
    expect(listings).not.toContain('expired')
  })
})

describe('[SEC-1201-FAILED-READ-DENY] a rung\'s error is not an empty rail kept for five minutes', () => {
  /** the n-th `.limit(9)` read answers with a database error (the ladder asks one rung after the other) */
  function failRung(db: ReturnType<typeof createFakeDb>, n: number) {
    const real = db.client.from
    let rung = 0
    db.client.from = ((t: string) => {
      const c = real(t) as Record<string, unknown>
      const limit = c.limit as (k: number) => unknown
      c.limit = (k: number) => {
        rung += 1
        return rung === n ? { then: (r: (v: unknown) => void) => r({ data: null, error: { message: 'boom', code: 'XX000' } }) } : limit(k)
      }
      return c
    }) as never
  }

  it.each([[1], [2], [4]])('guest: the error of rung %i rejects', async (rung) => {
    // rows of another type only, so the rungs before the failing one answer empty
    anonDb = createFakeDb({ listings: [listing('cur'), listing('other-type', { property_type: 'house' })] })
    failRung(anonDb, rung)
    await expect(SimilarListings({ ...props, guest: true })).rejects.toThrow('similar listings read failed')
  })

  it('guest: a rung that answers after an empty rung renders', async () => {
    anonDb = createFakeDb(seed())
    await expect(SimilarListings({ ...props, guest: true })).resolves.not.toBeNull()
  })

  it('the signed-in rail keeps main\'s answer: the same error is ignored and the rail is null', async () => {
    h.deny = false
    sessionDb = createFakeDb({ listings: [listing('cur'), listing('other-type', { property_type: 'house' })] })
    failRung(sessionDb, 1)
    const real = sessionDb.client.from
    let calls = 0
    sessionDb.client.from = ((t: string) => { calls += 1; return real(t) }) as never
    // every rung of the session ladder answers empty or with the error: nothing is thrown
    await expect(SimilarListings({ ...props })).resolves.toBeNull()
    expect(calls).toBe(4)
  })
})

describe('AC4: the guest rail equals the rail of a request with no session and no `Save-Data` on main', () => {
  it('the element trees are equal for the same rows, the Speculation Rules script included', async () => {
    h.deny = false
    const main = await SimilarListings({ ...props })
    h.deny = true
    const guest = await SimilarListings({ ...props, guest: true })
    expect(scriptOf(main)).not.toBeNull()
    expect(shape(guest)).toEqual(shape(main))
    expect((guest as El).props.className).toBe('similar-listings')
  })

  it('main drops the script for `Save-Data: on` (the reason the proxy keeps that request on the site\'s tree); guest has no Save-Data to read', async () => {
    h.deny = false
    h.saveData = 'on'
    expect(scriptOf(await SimilarListings({ ...props }))).toBeNull()
    h.deny = true
    expect(scriptOf(await SimilarListings({ ...props, guest: true }))).not.toBeNull()
  })

  it('no similar listing: both are null', async () => {
    h.deny = false
    sessionDb = createFakeDb({ listings: [listing('cur')] })
    anonDb = createFakeDb({ listings: [listing('cur')] })
    const main = await SimilarListings({ ...props })
    h.deny = true
    expect(main).toBeNull()
    expect(await SimilarListings({ ...props, guest: true })).toBeNull()
  })
})
