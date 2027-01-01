// @vitest-environment node
/**
 * Task 1272 Revision 1 AC10: a results page past the end is no failure. The database refuses a range that starts past the last row (416 `PGRST103`); past page 1 the
 * search API answers 200 with an empty list and the right total, read by a count of its own with the same status rule and filters. Every other error, the same code
 * on page 1 and a count that cannot be read stay the 500 of before. The real route, visibility rule and filter engine run; the database is a double.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface Answer { data?: unknown[] | null; count?: number | null; error?: { code?: string; message?: string } | null }
interface Read { columns: string; options: { count?: string; head?: boolean } | undefined; filters: string[] }

let page: Answer
let counted: Answer
let reads: Read[] = []

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from() {
      const read: Read = { columns: '', options: undefined, filters: [] }
      reads.push(read)
      const query: Record<string, unknown> = {}
      for (const method of ['eq', 'in', 'gte', 'lte', 'or', 'not', 'contains', 'overlaps']) query[method] = (...args: unknown[]) => { read.filters.push(JSON.stringify([method, ...args])); return query }
      for (const method of ['order', 'range']) query[method] = () => query
      query.select = (columns: string, options?: Read['options']) => { read.columns = columns; read.options = options; return query }
      query.then = (resolve: (answer: Answer) => unknown) => resolve(read.options?.head ? counted : page)
      return query
    },
  }),
}))

const { GET } = await import('../route')

const PAST_END = { code: 'PGRST103', message: 'Requested range not satisfiable' }
const get = (query: string) => GET(new NextRequest(`http://localhost/api/listings?${query}`))

beforeEach(() => {
  reads = []
  page = { data: null, count: null, error: PAST_END }
  counted = { data: null, count: 3, error: null }
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('GET /api/listings past the last page (AC10)', () => {
  it.each(['location_id=43&page=100', 'tab=closed&location_id=43&rooms=2&page=2'])('[AC10] %s answers 200, an empty list and the total of the same search', async (query) => {
    const response = await get(query)

    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ listings: [], total: 3 })
    expect(reads).toHaveLength(2)
    expect(reads[1].columns).toBe('id, location:locations(id)')
    expect(reads[1].options).toEqual({ count: 'exact', head: true })
    expect(reads[1].filters.length).toBeGreaterThan(0)
    expect(reads[1].filters).toEqual(reads[0].filters)
  })

  it('another error past page 1 is the 500 of before, with no count read', async () => {
    page = { data: null, count: null, error: { code: '42703' } }
    const response = await get('page=100')

    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'Failed to fetch listings' })
    expect(reads).toHaveLength(1)
  })

  it('the same code on page 1 is the 500 of before', async () => {
    const response = await get('location_id=43')

    expect(response.status).toBe(500)
    expect(reads).toHaveLength(1)
  })

  it.each([
    ['an error', { count: null, error: { message: 'x' } }],
    ['no count and no error', { count: null, error: null }],
  ] as [string, Answer][])('a count read with %s is the 500 of before', async (_name, answer) => {
    counted = answer
    const response = await get('page=2')

    expect(response.status).toBe(500)
    expect(await response.json()).toEqual({ error: 'Failed to fetch listings' })
  })

  it('a page with rows is answered as before, with one read', async () => {
    page = { data: [{ id: 'l1' }], count: 25, error: null }
    const response = await get('page=2')

    expect(await response.json()).toEqual({ listings: [{ id: 'l1' }], total: 25 })
    expect(reads).toHaveLength(1)
  })
})
