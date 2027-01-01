/**
 * Task 1272 Revision 1 AC10 (threat T5): a search page past the end sends the visitor to the first page of the same search, every other parameter kept. The address is
 * the constant `/<locale>/listings`, built only for a known locale, so no parameter leads the redirect out of the site. Another error, and the same code on page 1,
 * do not redirect. The real page component runs; its reads and its components are doubles.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

let listingsAnswer: { data: unknown[] | null; count: number | null; error: { code: string } | null }
let listingReads = 0

vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw new Error(`REDIRECT:${url}`) },
  notFound: () => { throw new Error('NOT_FOUND') },
}))
vi.mock('next-intl/server', () => ({ getTranslations: async () => (key: string) => key }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from(table: string) {
      const query: Record<string, unknown> = {}
      for (const method of ['select', 'eq', 'in', 'gte', 'lte', 'or', 'not', 'contains', 'overlaps', 'order', 'range']) query[method] = () => query
      query.then = (resolve: (answer: unknown) => unknown) => {
        if (table !== 'listings') return resolve({ data: [], error: null })
        listingReads++
        return resolve(listingsAnswer)
      }
      return query
    },
  }),
}))
vi.mock('@/lib/supabase/anon', () => ({ createAnonClient: () => ({}) }))
vi.mock('@/lib/cache/publicData', () => ({ isGuestRequest: async () => false, readPublic: async () => null }))
vi.mock('@/lib/auth/server', () => ({ getUser: async () => null }))
vi.mock('@/modules/listings/components/ListingsPageFrame', () => ({ ListingsPageFrame: () => null }))
vi.mock('@/modules/listings/components/ListingsShell', () => ({ ListingsShell: () => null }))

const { default: ListingsPage } = await import('../page')

const open = (searchParams: Record<string, string | string[]>, locale = 'uk') =>
  ListingsPage({ params: Promise.resolve({ locale }), searchParams: Promise.resolve(searchParams) })

beforeEach(() => {
  listingReads = 0
  listingsAnswer = { data: null, count: null, error: { code: 'PGRST103' } }
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('the search page past the last page (AC10)', () => {
  it('[AC10] goes to the first page of the same search, every other parameter kept', async () => {
    await expect(open({ location_id: '43', page: '100', sort: 'price_asc', rooms: ['2', '3'] }))
      .rejects.toThrow(new Error('REDIRECT:/uk/listings?location_id=43&sort=price_asc&rooms=2&rooms=3'))
  })

  it('with no other parameter the address has no query', async () => {
    await expect(open({ page: '2' }, 'sq')).rejects.toThrow(new Error('REDIRECT:/sq/listings'))
  })

  it('a parameter value stays inside the query of the constant path', async () => {
    await expect(open({ page: '5', next: '//evil.example/x', q: 'a&page=9#b' }))
      .rejects.toThrow(new Error('REDIRECT:/uk/listings?next=%2F%2Fevil.example%2Fx&q=a%26page%3D9%23b'))
  })

  it('another error does not redirect', async () => {
    listingsAnswer = { data: null, count: null, error: { code: '42703' } }
    await expect(open({ page: '100' })).resolves.toBeTruthy()
    expect(listingReads).toBe(1)
  })

  it.each([[{}], [{ page: '1' }], [{ page: '0' }]] as Record<string, string>[][])('the same code on page 1 (%j) does not redirect', async (searchParams) => {
    await expect(open(searchParams)).resolves.toBeTruthy()
    expect(listingReads).toBe(1)
  })

  it('an unknown locale is refused before any read', async () => {
    await expect(open({ page: '100' }, '/evil.example')).rejects.toThrow(new Error('NOT_FOUND'))
    expect(listingReads).toBe(0)
  })
})
