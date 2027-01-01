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
const { createNotification } = await import('@/modules/notifications/lib/createNotification')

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

/** What a test reads back of one run: the columns counted, the writes to the saved search and the lower boundary of the count. */
interface Seen { selects: unknown[][]; updates: unknown[]; since: unknown[] }
const nothing = (): Seen => ({ selects: [], updates: [], since: [] })

/** A database double with one saved search on region 10 (changed by `own search`), one listing of a city of that region (20) and one of a city of another region (30, of 40). */
function fakeDb(seen: Seen, ownSearch: Record<string, unknown> = {}) {
  const rows = [{ location_id: 20, location: { id: 20, region_id: 10 } }, { location_id: 30, location: { id: 30, region_id: 40 } }]
  const search: Record<string, unknown> = { id: 's1', user_id: 'u1', name: 'Region', filters: { locationId: 10 }, notify_frequency: 'instant', last_checked_at: null, email_checked_at: null, new_count: 0, ...ownSearch }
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
      for (const m of ['order', 'limit', 'gte', 'in']) q[m] = () => q
      q.gt = (column: string, value: unknown) => { if (column === 'created_at') seen.since.push(value); return q }
      q.select = (c: string, options?: unknown) => { columns = c; if (table === 'listings') seen.selects.push([c, options]); return q }
      q.update = (values: unknown) => { update = true; seen.updates.push(values); return q }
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
        // as PostgREST does: a row holds only the columns the select names
        if (table === 'saved_searches') return resolve(update ? { error: null } : { data: [Object.fromEntries(columns.split(', ').map((c) => [c, search[c]]))], error: null })
        // as PostgREST does: a filter on an embedded row the select does not name is an error, and it narrows the rows only together with the not-null rule
        if (embeddedFilter && !columns.includes('location:locations(')) return resolve({ count: null, error: { code: 'PGRST108' } })
        return resolve({ count: rows.filter((row) => own(row) && (!placeRequired || place(row))).length, error: null })
      }
      return q
    },
  }
}

// Task 1272: a saved search on a region counts the listings of its cities, which the filter finds through the embedded place of each listing
describe('saved-searches count of a search on a region', () => {
  it('[AC4] the count selects the embedded place and counts a listing of a city for a search on its region', async () => {
    const seen = nothing()
    createAdminClient.mockImplementationOnce(() => fakeDb(seen) as never)
    vi.mocked(sendTemplatedEmail).mockResolvedValueOnce({ error: null } as never)

    const res = await GET(makeRequest('GET', 'Bearer test-secret'))

    expect(await res.json()).toMatchObject({ notified: 1, errors: 0 })
    expect(seen.selects).toEqual([['id, location:locations(id)', { count: 'exact', head: true }]])
    expect(sendTemplatedEmail).toHaveBeenCalledWith(expect.objectContaining({ variables: expect.objectContaining({ newCount: '1' }) }))
  })
})

// Task 1272 Revision 1 (AC7): the bell moves `last_checked_at` every half hour, so the letters have a mark of their own and the job touches no other
describe('the letters of a saved search keep their own mark', () => {
  const ago = (milliseconds: number) => new Date(Date.now() - milliseconds).toISOString()
  const MINUTE = 60_000
  const DAY = 24 * 60 * MINUTE
  /** a daily search the bell checked ten minutes ago */
  const daily = (mark: string, more: Record<string, unknown> = {}) => ({ notify_frequency: 'daily', last_checked_at: ago(10 * MINUTE), email_checked_at: mark, new_count: 4, ...more })

  beforeEach(() => {
    vi.mocked(sendTemplatedEmail).mockReset()
    vi.mocked(sendTemplatedEmail).mockResolvedValue({ error: null } as never)
    vi.mocked(createNotification).mockClear()
  })

  async function job(ownSearch: Record<string, unknown>) {
    const seen = nothing()
    createAdminClient.mockImplementationOnce(() => fakeDb(seen, ownSearch) as never)
    const res = await GET(makeRequest('GET', 'Bearer test-secret'))
    return { summary: await res.json(), ...seen }
  }

  it('[AC7] a search due by its own mark gets its letter, counted from that mark, and only that mark moves', async () => {
    const mark = ago(2 * DAY)
    const run = await job(daily(mark))

    expect(run.summary).toMatchObject({ notified: 1, skipped: 0, errors: 0 })
    expect(sendTemplatedEmail).toHaveBeenCalledTimes(1)
    expect(run.since).toEqual([mark])
    expect(run.updates).toEqual([{ email_checked_at: expect.any(String) }])
    expect(createNotification).not.toHaveBeenCalled()
  })

  it('[AC7] a search whose own mark is one hour old is not due', async () => {
    const run = await job(daily(ago(60 * MINUTE), { last_checked_at: ago(3 * DAY) }))

    expect(run.summary).toMatchObject({ notified: 0, skipped: 1 })
    expect(sendTemplatedEmail).not.toHaveBeenCalled()
    expect(run.updates).toEqual([])
  })

  it('[AC7] with nothing new only the mark of the letters moves', async () => {
    const run = await job(daily(ago(2 * DAY), { filters: { locationId: 99 } }))

    expect(run.summary).toMatchObject({ notified: 0, errors: 0 })
    expect(sendTemplatedEmail).not.toHaveBeenCalled()
    expect(run.updates).toEqual([{ email_checked_at: expect.any(String) }])
    expect(createNotification).not.toHaveBeenCalled()
  })

  it('[AC7] a letter that fails moves nothing', async () => {
    vi.mocked(sendTemplatedEmail).mockResolvedValue({ error: 'send_failed' } as never)
    const run = await job(daily(ago(2 * DAY)))

    expect(run.summary).toMatchObject({ notified: 0, errors: 1 })
    expect(run.updates).toEqual([])
    expect(createNotification).not.toHaveBeenCalled()
  })
})
