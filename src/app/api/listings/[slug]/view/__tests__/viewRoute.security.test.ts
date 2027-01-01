// @vitest-environment node
/**
 * Security (Task 923 Revision 56, R171, release blocker S62): the listing view route.
 *  - a view of a listing that is not public (pending, inactive, expired, archived: Task 956 AC6, archived leaves the public set; an active listing whose expiry passed or that has none:
 *    Task 956 F7, the one rule of visibility.ts) is refused with 404 and `record_listing_view` is never called; a sold listing with a past expiry is still recorded (owner decision D72);
 *  - the viewer id handed to the function is the one Supabase Auth gives the route, and a guest gets null;
 *  - the owner's own view is not recorded.
 * Doubles, stated: the admin client is the in-memory database of src/tests/fakeSupabase.ts plus a recording `rpc`; the session client answers `auth.getUser` with the
 * person of the step. The route's own status filter, owner exclusion and fingerprint are the real code. This does not prove the function's grant (SEC-DB-S62-DENY / -ALLOW do).
 */
import { NextRequest } from 'next/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { createFakeDb } from '@/tests/fakeSupabase'

const OWNER = 'owner-1'
const VIEWER = 'viewer-1'

let db = createFakeDb()
let currentUser: { id: string } | null = null
const rpc = vi.fn(async (_name: string, _args: Record<string, unknown>) => ({ data: true, error: null }))

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ ...db.client, rpc }) }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: currentUser } }) } }) }))
/** the browser's `rv_listings` cookie, and every cookie the route sets */
const jar: { value: string | undefined; sets: { name: string; value: string; options: Record<string, unknown> }[] } = { value: undefined, sets: [] }
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => (jar.value === undefined ? undefined : { value: jar.value }),
    set: (name: string, value: string, options: Record<string, unknown>) => { jar.sets.push({ name, value, options }) },
  }),
}))

import { POST } from '../route'

const post = (slug: string, headers: Record<string, string> = {}) => POST(
  new NextRequest(`http://localhost:3000/api/listings/${slug}/view`, {
    method: 'POST',
    headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 'x-forwarded-for': '203.0.113.7', ...headers },
  }),
  { params: Promise.resolve({ slug }) },
)

const FUTURE = new Date(Date.now() + 86_400_000).toISOString()
const PAST = new Date(Date.now() - 86_400_000).toISOString()

beforeEach(() => {
  db = createFakeDb({
    listings: [
      ...['pending', 'inactive', 'expired', 'archived', 'active'].map((status) => ({ id: `id-${status}`, slug: `slug-${status}`, user_id: OWNER, status, expires_at: FUTURE })),
      // Task 956 F7: an active listing past its expiry or with none is closed by the one rule; a sold listing is open whatever its expiry (D72)
      { id: 'id-active-past', slug: 'slug-active-past', user_id: OWNER, status: 'active', expires_at: PAST },
      { id: 'id-active-none', slug: 'slug-active-none', user_id: OWNER, status: 'active', expires_at: null },
      { id: 'id-sold-past', slug: 'slug-sold-past', user_id: OWNER, status: 'sold', expires_at: PAST },
      { id: 'id-rented-none', slug: 'slug-rented-none', user_id: OWNER, status: 'rented', expires_at: null },
    ],
  })
  currentUser = null
  rpc.mockClear()
  jar.value = undefined
  jar.sets.length = 0
})

// The cached guest page keeps the recently viewed list through this route: a Server Action that sets a cookie makes Next.js render the page again, from the site's own tree, and the header
// with the open sign-in sheet was mounted anew (mutating-data.md, "When you set or delete a cookie in a Server Action").
const OLD = '22222222-2222-4222-8222-222222222222'
const SAME_ORIGIN: Record<string, string>[] = [{ 'sec-fetch-site': 'same-origin' }, { origin: 'http://localhost:3000' }]

it('[SEC-X-SRV-VIEW-COOKIE-ALLOW] a guest\'s view from a page of the site puts the listing first in the `rv_listings` cookie, for 30 days', async () => {
  for (const headers of SAME_ORIGIN) {
    jar.value = JSON.stringify([OLD])
    jar.sets.length = 0
    expect((await post('slug-active', headers)).status).toBe(200)
    expect(jar.sets, JSON.stringify(headers)).toEqual([{
      name: 'rv_listings', value: JSON.stringify(['id-active', OLD]), options: { maxAge: 2592000, path: '/', sameSite: 'lax', httpOnly: false },
    }])
  }
})

it('[SEC-X-SRV-VIEW-COOKIE-DENY] no cookie for a request of another site or of no known origin, a signed-in person, a bot or a listing that is not public', async () => {
  for (const headers of [{}, { origin: 'https://evil.example' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site', origin: 'http://localhost:3000' }, { 'sec-fetch-site': 'same-site' }] as Record<string, string>[]) {
    const res = await post('slug-active', headers)
    expect(await res.json(), `${JSON.stringify(headers)}: the view is counted as before`).toEqual({ ok: true, recorded: true })
    expect(jar.sets, JSON.stringify(headers)).toEqual([])
  }
  await post('slug-active', { ...SAME_ORIGIN[0], 'user-agent': 'Googlebot/2.1' })
  expect(jar.sets, 'a bot').toEqual([])
  for (const slug of ['slug-pending', 'slug-archived', 'slug-active-past', 'slug-missing']) {
    expect((await post(slug, SAME_ORIGIN[0])).status, slug).toBe(404)
    expect(jar.sets, slug).toEqual([])
  }
  for (const id of [VIEWER, OWNER]) {
    currentUser = { id }
    expect((await post('slug-active', SAME_ORIGIN[0])).status, id).toBe(200)
    expect(jar.sets, id).toEqual([])
  }
})

it('[SEC-X-SRV-VIEW-DENY] the view route records no view of a pending, inactive, expired or archived listing, takes the viewer id from Supabase Auth, and never records the owner\'s own', async () => {
  for (const status of ['pending', 'inactive', 'expired', 'archived']) {
    const res = await post(`slug-${status}`)
    expect(res.status, `${status}: not found`).toBe(404)
    expect(rpc, `${status}: no view is recorded`).not.toHaveBeenCalled()
    rpc.mockClear()
  }

  // a guest on an active listing: the view is recorded with no user id
  const guest = await post('slug-active')
  expect(guest.status, 'guest: the listing is served').toBe(200)
  expect(await guest.json(), 'guest: the view is recorded').toEqual({ ok: true, recorded: true })
  expect(rpc, 'guest: one call').toHaveBeenCalledTimes(1)
  expect(rpc, 'guest: the call carries no user id').toHaveBeenCalledWith('record_listing_view', {
    p_listing_id: 'id-active', p_user_id: null, p_ip_hash: expect.stringMatching(/^[0-9a-f]{24}$/),
  })
  rpc.mockClear()

  // a signed-in viewer (not the owner): the user id is the one of Supabase Auth
  currentUser = { id: VIEWER }
  const viewer = await post('slug-active')
  expect(viewer.status, 'viewer: the listing is served').toBe(200)
  expect(await viewer.json(), 'viewer: the view is recorded').toEqual({ ok: true, recorded: true })
  expect(rpc, 'viewer: one call').toHaveBeenCalledTimes(1)
  expect(rpc.mock.calls[0][1].p_user_id, 'viewer: the id comes from Supabase Auth').toBe(VIEWER)
  rpc.mockClear()

  // the owner: nothing is recorded
  currentUser = { id: OWNER }
  const owner = await post('slug-active')
  expect(owner.status, 'owner: the request is answered').toBe(200)
  expect(await owner.json(), 'owner: no view is recorded').toEqual({ ok: true, recorded: false })
  expect(rpc, 'owner: no call').not.toHaveBeenCalled()
})

it('[SEC-X-SRV-VIEW-EXPIRY-DENY] an active listing past its expiry or with no expiry is not found and no view is recorded', async () => {
  for (const slug of ['slug-active-past', 'slug-active-none']) {
    const res = await post(slug)
    expect(res.status, `${slug}: not found`).toBe(404)
    expect(rpc, `${slug}: the function is not called`).not.toHaveBeenCalled()
  }
})

it('[SEC-X-SRV-VIEW-EXPIRY-ALLOW] a sold or rented listing is recorded whatever its expiry (owner decision D72)', async () => {
  for (const slug of ['slug-sold-past', 'slug-rented-none']) {
    const res = await post(slug)
    expect(res.status, `${slug}: the listing is served`).toBe(200)
    expect(await res.json(), `${slug}: the view is recorded`).toEqual({ ok: true, recorded: true })
    expect(rpc, `${slug}: one call`).toHaveBeenCalledTimes(1)
    rpc.mockClear()
  }
})
