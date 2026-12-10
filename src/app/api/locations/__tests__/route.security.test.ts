// @vitest-environment node
/**
 * Task 1182 AC1-AC4: GET /api/locations answers the searchable locations of `useLocations`. A guest's list comes from `readPublic('locations', 'searchable')`, filled by
 * the cookie-less anon client; a signed-in visitor's never touches the cache and runs on their own session client; a failed read answers `503 {"error":"unavailable"}`
 * and logs the error's name only; every answer is `Cache-Control: no-store`.
 *
 * The REAL route and the REAL query run; `publicData.ts` is a recording double (the guest decision and the cache), and the anon and session clients are two separate
 * in-memory databases (`createFakeDb`), so a test can see which one answered. Every value is a synthetic placeholder.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '@/tests/fakeSupabase'

const h = vi.hoisted(() => ({
  guest: true,
  reads: [] as [string, string][],
  anonCalls: 0,
  sessionCalls: 0,
}))
let anonDb = createFakeDb()
let sessionDb = createFakeDb()

vi.mock('@/lib/cache/publicData', () => ({
  isGuestRequest: async () => h.guest,
  readPublic: async (namespace: string, id: string, loader: () => Promise<unknown>) => {
    h.reads.push([namespace, id])
    return loader()
  },
}))
vi.mock('@/lib/supabase/anon', () => ({ createAnonClient: () => { h.anonCalls++; return anonDb.client } }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => { h.sessionCalls++; return sessionDb.client } }))

import { GET } from '../route'

const seed = () => ({
  locations: [
    { id: 1, type: 'region', name_al: 'B' }, { id: 2, type: 'city', name_al: 'A' }, { id: 3, type: 'country', name_al: 'Z' }, { id: 4, type: 'village', name_al: 'C' },
  ],
})
const ids = (rows: { id: number }[]) => rows.map((r) => r.id).sort()

/** every read of `locations` answers with a database error whose message is `boom` */
function failing(db: ReturnType<typeof createFakeDb>) {
  const real = db.client.from
  db.client.from = ((t: string) => {
    const c = real(t) as Record<string, unknown>
    if (t === 'locations') {
      const chain: unknown = new Proxy(function () {}, { get: (_t, k) => (k === 'then' ? (r: (v: unknown) => void) => r({ data: null, error: { message: 'boom', details: 'boom', code: 'XX000' } }) : chain), apply: () => chain })
      c.select = () => chain
    }
    return c
  }) as never
}

beforeEach(() => {
  h.guest = true
  h.reads = []
  h.anonCalls = 0
  h.sessionCalls = 0
  anonDb = createFakeDb(seed())
  sessionDb = createFakeDb(seed())
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(console.error).mockClear()
})

describe('a guest (Task 1182 AC1)', () => {
  it('[SEC-1182-GUEST-ANON-ALLOW] the list comes from readPublic, filled by the anon client; the session client is not built', async () => {
    const res = await GET()
    expect(h.reads).toEqual([['locations', 'searchable']])
    expect(h.anonCalls).toBe(1)
    expect(anonDb.log.filter((e) => e.table === 'locations' && e.op === 'select')).toHaveLength(1)
    expect(h.sessionCalls).toBe(0)
    expect(sessionDb.log).toEqual([])
    expect(res.status).toBe(200)
    expect(ids(await res.json())).toEqual([1, 2, 4])
  })
})

describe('a signed-in visitor (Task 1182 AC2)', () => {
  it('[SEC-1182-SIGNED-IN-NO-CACHE-DENY] neither readPublic nor createAnonClient is called; the query runs on the session client', async () => {
    h.guest = false
    const res = await GET()
    expect(h.reads).toEqual([])
    expect(h.anonCalls).toBe(0)
    expect(anonDb.log).toEqual([])
    expect(h.sessionCalls).toBe(1)
    expect(sessionDb.log.filter((e) => e.table === 'locations' && e.op === 'select')).toHaveLength(1)
    expect(res.status).toBe(200)
    expect(ids(await res.json())).toEqual([1, 2, 4])
  })
})

describe('a failed read (Task 1182 AC3, AC4)', () => {
  it.each([
    ['the guest path', true],
    ['the session path', false],
  ])('[SEC-1182-ERROR-GENERIC-DENY] on %s: 503, exactly {"error":"unavailable"}, no-store, and no "boom" in the body or the log', async (_path, guest) => {
    h.guest = guest
    failing(anonDb)
    failing(sessionDb)
    const res = await GET()
    expect(res.status).toBe(503)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const body = await res.text()
    expect(body).toBe('{"error":"unavailable"}')
    expect(body).not.toContain('boom')
    expect(console.error).toHaveBeenCalledTimes(1)
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls[0])
    expect(logged).toContain('[api/locations]')
    expect(logged).not.toContain('boom')
  })
})

describe('no answer is kept by a shared cache (Task 1182 AC4)', () => {
  it.each([
    ['a guest', true],
    ['a signed-in visitor', false],
  ])('the 200 answer of %s carries Cache-Control: no-store', async (_who, guest) => {
    h.guest = guest
    const res = await GET()
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
})
