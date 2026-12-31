/**
 * /api/cron/saved-searches auth boundary — Task 851 (Sprint 78).
 *
 * Vercel invokes cron routes with GET; owners may still trigger with POST. Both must
 * be refused (401) BEFORE any Supabase client is created when the secret is missing,
 * unset, or wrong.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

const createAdminClient = vi.fn(() => {
  throw new Error('createAdminClient must not be called for an unauthorized request')
})

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => createAdminClient() }))
vi.mock('@/modules/notifications/lib/emails/send', () => ({ sendEmail: vi.fn() }))
vi.mock('@/modules/notifications/lib/sendTemplatedEmail', () => ({ sendTemplatedEmail: vi.fn() }))
vi.mock('@/modules/notifications/lib/createNotification', () => ({ createNotification: vi.fn() }))
vi.mock('@/modules/listings/actions/applyListingTransition', () => ({
  applyListingTransitionByStatus: vi.fn(),
}))

const { GET, POST } = await import('../route')
const { sendTemplatedEmail } = await import('@/modules/notifications/lib/sendTemplatedEmail')

beforeEach(() => {
  createAdminClient.mockClear()
  vi.stubEnv('CRON_SECRET', 'test-secret')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

function makeRequest(method: 'GET' | 'POST', authHeader?: string): NextRequest {
  const headers: Record<string, string> = {}
  if (authHeader) headers.authorization = authHeader
  return new NextRequest('http://localhost/api/cron/saved-searches', { method, headers })
}

describe.each([
  ['GET', GET],
  ['POST', POST],
] as const)('saved-searches %s auth', (method, handler) => {
  it('wrong secret → 401, no Supabase call', async () => {
    const res = await handler(makeRequest(method, 'Bearer wrong-secret'))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthorized' })
    expect(createAdminClient).not.toHaveBeenCalled()
  })

  it('no Authorization header → 401, no Supabase call', async () => {
    const res = await handler(makeRequest(method))
    expect(res.status).toBe(401)
    expect(createAdminClient).not.toHaveBeenCalled()
  })

  it('CRON_SECRET unset → 401, no Supabase call', async () => {
    delete process.env.CRON_SECRET
    const res = await handler(makeRequest(method, 'Bearer undefined'))
    expect(res.status).toBe(401)
    expect(createAdminClient).not.toHaveBeenCalled()
  })
})

// Task 1272: a saved search on a region counts the listings of its cities, which the filter finds through the embedded place of each listing
describe('saved-searches count of a search on a region', () => {
  /** A database double with one saved search on region 10, one listing of a city of that region (20) and one of a city of another region (30, of 40). */
  function fakeDb(selects: unknown[][]) {
    const rows = [{ location_id: 20, location: { id: 20, region_id: 10 } }, { location_id: 30, location: { id: 30, region_id: 40 } }]
    const search = { id: 's1', user_id: 'u1', name: 'Region', filters: { locationId: 10 }, notify_frequency: 'instant', last_checked_at: null, new_count: 0 }
    return {
      auth: { admin: { getUserById: async () => ({ data: { user: { email: 'zz-synth@example.com' } }, error: null }) } },
      from(table: string) {
        let columns = ''
        let embeddedFilter = false
        let own: (row: (typeof rows)[number]) => boolean = () => true
        let place: (row: (typeof rows)[number]) => boolean = () => true
        let placeRequired = false
        let update = false
        const q: Record<string, unknown> = {}
        for (const m of ['order', 'limit', 'gt', 'gte', 'in']) q[m] = () => q
        q.select = (c: string, options?: unknown) => { columns = c; if (table === 'listings') selects.push([c, options]); return q }
        q.update = () => { update = true; return q }
        q.eq = (column: string, value: unknown) => { if (column === 'location_id') own = (row) => row.location_id === value; return q }
        q.or = (text: string, options?: { referencedTable?: string }) => {
          if (options?.referencedTable === 'location') {
            embeddedFilter = true
            const ids = /^id\.in\.\((\d+)\),region_id\.in\.\((\d+)\)$/.exec(text)
            place = (row) => !!ids && (row.location.id === Number(ids[1]) || row.location.region_id === Number(ids[2]))
          }
          return q
        }
        q.not = (column: string) => { if (column === 'location') { embeddedFilter = true; placeRequired = true } return q }
        q.then = (resolve: (v: unknown) => unknown) => {
          if (table === 'saved_searches') return resolve(update ? { error: null } : { data: [search], error: null })
          // as PostgREST does: a filter on an embedded row the select does not name is an error, and it narrows the rows only together with the not-null rule
          if (embeddedFilter && !columns.includes('location:locations(')) return resolve({ count: null, error: { code: 'PGRST108' } })
          return resolve({ count: rows.filter((row) => own(row) && (!placeRequired || place(row))).length, error: null })
        }
        return q
      },
    }
  }

  it('[AC4] the count selects the embedded place and counts a listing of a city for a search on its region', async () => {
    const selects: unknown[][] = []
    createAdminClient.mockImplementationOnce(() => fakeDb(selects) as never)
    vi.mocked(sendTemplatedEmail).mockResolvedValueOnce({ error: null } as never)

    const res = await GET(makeRequest('GET', 'Bearer test-secret'))

    expect(await res.json()).toMatchObject({ notified: 1, errors: 0 })
    expect(selects).toEqual([['id, location:locations(id)', { count: 'exact', head: true }]])
    expect(sendTemplatedEmail).toHaveBeenCalledWith(expect.objectContaining({ variables: expect.objectContaining({ newCount: '1' }) }))
  })
})
