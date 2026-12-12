// @vitest-environment node
/**
 * Task 1180 AC1-AC4: the home page's featured and latest cards are read on the server. A guest's two lists come from `readPublic('listings', 'home:featured' |
 * 'home:latest')`, filled by the cookie-less anon client; a signed-in visitor's never touch the cache and run on their own session client; a kept row that is no longer
 * public is dropped; a list whose read fails is empty and logged, and the other list still arrives.
 *
 * The REAL `homeListings.ts` and the REAL queries run; `publicData.ts` is a recording double (the guest decision and the cache), and the anon and session clients are two
 * separate in-memory databases (`createFakeDb`), so a test can see which one answered. Every value is a synthetic placeholder.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type Row } from '@/tests/fakeSupabase'

const h = vi.hoisted(() => ({
  guest: true,
  reads: [] as [string, string][],
  cached: new Map<string, unknown>(),
  anonCalls: 0,
  guestChecks: 0,
}))
let anonDb = createFakeDb()
let sessionDb = createFakeDb()

vi.mock('@/lib/cache/publicData', () => ({
  isGuestRequest: async () => { h.guestChecks++; return h.guest },
  readPublic: async (namespace: string, id: string, loader: () => Promise<unknown>) => {
    h.reads.push([namespace, id])
    return h.cached.has(id) ? h.cached.get(id) : loader()
  },
}))
vi.mock('@/lib/supabase/anon', () => ({ createAnonClient: () => { h.anonCalls++; return anonDb.client } }))

import { loadGuestHomeListings, loadHomeListings } from '../homeListings'

const DAY = 86_400_000
const future = () => new Date(Date.now() + 30 * DAY).toISOString()
const past = () => new Date(Date.now() - DAY).toISOString()
const L = (id: string, extra: Row = {}): Row => ({ id, title: `Placeholder ${id}`, status: 'active', expires_at: future(), is_premium: false, created_at: `2026-01-0${id.slice(-1)}`, ...extra })
const seed = () => ({ listings: [L('l1', { is_premium: true }), L('l2'), L('l3', { status: 'sold' }), L('l4', { is_premium: true })] })
const ids = (rows: { id: string }[]) => rows.map((r) => r.id)

/** the query whose `.limit(n)` is asked (6: featured, 8: latest) answers with a database error */
function failingLimit(db: ReturnType<typeof createFakeDb>, n: number) {
  const real = db.client.from
  db.client.from = ((t: string) => {
    const c = real(t) as Record<string, unknown>
    const limit = c.limit as (k: number) => unknown
    c.limit = (k: number) => (k === n ? { then: (r: (v: unknown) => void) => r({ data: null, error: { message: 'boom', name: 'PostgrestError' } }) } : limit(k))
    return c
  }) as never
}

beforeEach(() => {
  h.guest = true
  h.reads = []
  h.cached = new Map()
  h.anonCalls = 0
  h.guestChecks = 0
  anonDb = createFakeDb(seed())
  sessionDb = createFakeDb(seed())
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(console.error).mockClear()
})

describe('a guest (Task 1180 AC1)', () => {
  it('[SEC-1180-GUEST-ANON-ALLOW] both lists come from readPublic, filled by the anon client; the session client is not queried', async () => {
    const result = await loadHomeListings(sessionDb.client as never)
    expect(h.reads).toEqual(expect.arrayContaining([['listings', 'home:featured'], ['listings', 'home:latest']]))
    expect(h.reads).toHaveLength(2)
    expect(h.anonCalls).toBe(2)
    expect(anonDb.log.filter((e) => e.table === 'listings' && e.op === 'select')).toHaveLength(2)
    expect(sessionDb.log).toEqual([])
    expect(ids(result.featured as { id: string }[])).toEqual(['l4', 'l1'])
    expect(ids(result.latest as { id: string }[])).toEqual(['l4', 'l1', 'l2'])
  })
})

describe('a signed-in visitor (Task 1180 AC2)', () => {
  it('[SEC-1180-SIGNED-IN-NO-CACHE-DENY] neither readPublic nor createAnonClient is called; both queries run on the session client', async () => {
    h.guest = false
    const result = await loadHomeListings(sessionDb.client as never)
    expect(h.reads).toEqual([])
    expect(h.anonCalls).toBe(0)
    expect(anonDb.log).toEqual([])
    expect(sessionDb.log.filter((e) => e.table === 'listings' && e.op === 'select')).toHaveLength(2)
    expect(ids(result.featured as { id: string }[])).toEqual(['l4', 'l1'])
    expect(ids(result.latest as { id: string }[])).toEqual(['l4', 'l1', 'l2'])
  })
})

describe('a kept row that is no longer public (Task 1180 AC3)', () => {
  it('[SEC-1180-EXPIRED-DROP-DENY] an expired or a sold cached row is dropped from both lists; an active unexpired row is kept', async () => {
    const rows = [L('l1', { is_premium: true }), L('l5', { is_premium: true, expires_at: past() }), L('l6', { is_premium: true, status: 'sold' })]
    h.cached.set('home:featured', rows)
    h.cached.set('home:latest', rows)
    const result = await loadHomeListings(sessionDb.client as never)
    expect(ids(result.featured as { id: string }[])).toEqual(['l1'])
    expect(ids(result.latest as { id: string }[])).toEqual(['l1'])
    expect(anonDb.log).toEqual([])
  })
})

describe('a failed read empties only its rail (Task 1180 AC4)', () => {
  const logged = () => vi.mocked(console.error).mock.calls.filter((c) => c[0] === '[homeListings]')

  it('guest: the featured read throws → featured is empty, latest arrives, one line is logged', async () => {
    failingLimit(anonDb, 6)
    const result = await loadHomeListings(sessionDb.client as never)
    expect(result.featured).toEqual([])
    expect(ids(result.latest as { id: string }[])).toEqual(['l4', 'l1', 'l2'])
    expect(logged()).toEqual([['[homeListings]', 'featured', expect.any(String)]])
  })

  it('guest: the latest read throws → latest is empty, featured arrives, one line is logged', async () => {
    failingLimit(anonDb, 8)
    const result = await loadHomeListings(sessionDb.client as never)
    expect(result.latest).toEqual([])
    expect(ids(result.featured as { id: string }[])).toEqual(['l4', 'l1'])
    expect(logged()).toEqual([['[homeListings]', 'latest', expect.any(String)]])
  })

  it('signed in: the featured read throws → featured is empty, latest arrives, one line is logged', async () => {
    h.guest = false
    failingLimit(sessionDb, 6)
    const result = await loadHomeListings(sessionDb.client as never)
    expect(result.featured).toEqual([])
    expect(ids(result.latest as { id: string }[])).toEqual(['l4', 'l1', 'l2'])
    expect(logged()).toEqual([['[homeListings]', 'featured', expect.any(String)]])
  })

  it('signed in: the latest read throws → latest is empty, featured arrives, one line is logged', async () => {
    h.guest = false
    failingLimit(sessionDb, 8)
    const result = await loadHomeListings(sessionDb.client as never)
    expect(result.latest).toEqual([])
    expect(ids(result.featured as { id: string }[])).toEqual(['l4', 'l1'])
    expect(logged()).toEqual([['[homeListings]', 'latest', expect.any(String)]])
  })

  it('the logged line holds the list and the error name only, never a row or the message', async () => {
    failingLimit(anonDb, 6)
    await loadHomeListings(sessionDb.client as never)
    const line = logged()[0]
    expect(line).toHaveLength(3)
    expect(JSON.stringify(line)).not.toContain('boom')
  })
})

describe('the guest page\'s lists (Task 1200 AC8)', () => {
  it('[SEC-1200-GUEST-LISTS-ANON] both lists come from readPublic, filled by the anon client, with no request read: isGuestRequest is never asked, whatever it would answer', async () => {
    h.guest = false
    const result = await loadGuestHomeListings()
    expect(h.guestChecks).toBe(0)
    expect(h.reads).toEqual(expect.arrayContaining([['listings', 'home:featured'], ['listings', 'home:latest']]))
    expect(h.reads).toHaveLength(2)
    expect(h.anonCalls).toBe(2)
    expect(anonDb.log.filter((e) => e.table === 'listings' && e.op === 'select')).toHaveLength(2)
    expect(sessionDb.log).toEqual([])
    expect(ids(result.featured as { id: string }[])).toEqual(['l4', 'l1'])
    expect(ids(result.latest as { id: string }[])).toEqual(['l4', 'l1', 'l2'])
  })

  it('[SEC-1200-GUEST-LISTS-EXPIRED-DROP] a kept row past its expires_at, and a sold one, is dropped from both lists', async () => {
    const rows = [L('l1', { is_premium: true }), L('l5', { is_premium: true, expires_at: past() }), L('l6', { is_premium: true, status: 'sold' })]
    h.cached.set('home:featured', rows)
    h.cached.set('home:latest', rows)
    const result = await loadGuestHomeListings()
    expect(ids(result.featured as { id: string }[])).toEqual(['l1'])
    expect(ids(result.latest as { id: string }[])).toEqual(['l1'])
    expect(anonDb.log).toEqual([])
  })

  it('an empty database gives two empty lists', async () => {
    anonDb = createFakeDb({ listings: [] })
    expect(await loadGuestHomeListings()).toEqual({ featured: [], latest: [] })
  })

  // Task 1200 Revision 2 R2-2 (Review 1 F2): the page is kept by ISR for five minutes; a read that failed must not become the kept page, so it throws and the last good page stays
  it('[SEC-1200-GUEST-FAILED-READ-THROWS] a failed featured read, or a failed latest read, rejects: it is not an empty rail', async () => {
    failingLimit(anonDb, 6)
    await expect(loadGuestHomeListings()).rejects.toMatchObject({ message: 'boom' })
    anonDb = createFakeDb(seed())
    failingLimit(anonDb, 8)
    await expect(loadGuestHomeListings()).rejects.toMatchObject({ message: 'boom' })
  })

  it('the signed-in loader keeps main\'s empty rail for the same failure (guest request, and a session)', async () => {
    failingLimit(anonDb, 6)
    expect((await loadHomeListings(sessionDb.client as never)).featured).toEqual([])
    h.guest = false
    failingLimit(sessionDb, 8)
    expect((await loadHomeListings(sessionDb.client as never)).latest).toEqual([])
  })
})
