// @vitest-environment node
/**
 * Task 1277 Revision 1 (owner, 2026-12-31): the price letter is sent only for a lower price of a listing its reader can open, and carries the data of the listing's card. A higher
 * price is told on the site only, and the baseline moves so that a later fall is measured from it.
 * Revision 2 (owner, 2026-12-31): a price is compared only with a price in the same currency. After a change of currency, or with a stored currency that is not known, neither a letter
 * nor a notice goes out and the new price is remembered with its currency. The letter is a template of its own, `price_drop_alert`.
 * The real route runs; the database, the e-mail sender and the notification writer are doubles. Every value is synthetic.
 */
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  emails: [] as Array<{ key: string; variables: Record<string, string> }>,
  notifications: [] as unknown[],
  upserts: [] as unknown[],
  listing: {} as Record<string, unknown>,
  lastPrice: 100000,
  lastCurrency: 'EUR' as string | null,
  seenBefore: true,
  pages: 0,
}))

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    auth: { admin: { getUserById: async () => ({ data: { user: { email: 'zz-synth@example.com' } }, error: null }) } },
    from(table: string) {
      const chain: Record<string, unknown> = {}
      let columns: string[] = []
      for (const method of ['eq', 'order', 'limit', 'gt', 'in', 'neq', 'update']) chain[method] = () => chain
      chain.select = (list: string) => { columns = list.split(',').map((column) => column.trim()); return chain }
      chain.upsert = (rows: unknown) => { state.upserts.push(rows); return chain }
      chain.then = (resolve: (value: unknown) => unknown) => {
        if (table === 'favorites') return resolve({ data: state.pages++ === 0 ? [{ id: 'f1', user_id: 'u1', listing_id: 'l1' }] : [], error: null })
        if (table === 'listings') return resolve({ data: [state.listing], error: null })
        // as the database does: a baseline holds only the columns the job asked for
        const stored: Record<string, unknown> = { user_id: 'u1', listing_id: 'l1', last_notified_price: state.lastPrice, last_notified_currency: state.lastCurrency }
        if (table === 'favorite_price_alerts') return resolve({ data: state.seenBefore ? [Object.fromEntries(columns.map((column) => [column, stored[column]]))] : [], error: null })
        return resolve({ data: null, error: null })
      }
      return chain
    },
  }),
}))
vi.mock('@/modules/notifications/lib/sendTemplatedEmail', () => ({ sendTemplatedEmail: async (letter: { key: string; variables: Record<string, string> }) => { state.emails.push(letter); return { error: null } } }))
vi.mock('@/modules/notifications/lib/createNotification', () => ({ createNotification: async (notification: unknown) => { state.notifications.push(notification) } }))
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl')
  const { readFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  return {
    getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) =>
      createTranslator({ locale, namespace, timeZone: 'UTC', messages: JSON.parse(readFileSync(join(process.cwd(), 'messages', `${locale}.json`), 'utf-8')) }),
  }
})

const PHOTO = 'https://media.lero.al/0b6f5c8e-1c2d-4e3f-8a9b-0c1d2e3f4a5b/listings/1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d/full.webp'
const future = new Date(Date.now() + 30 * 86_400_000).toISOString()
const past = new Date(Date.now() - 86_400_000).toISOString()

async function run() {
  const { GET } = await import('../route')
  const response = await GET(new NextRequest('http://localhost/api/cron/price-alerts', { headers: { authorization: 'Bearer test-secret' } }))
  expect(response.status).toBe(200)
}

beforeEach(() => {
  state.emails = []
  state.notifications = []
  state.upserts = []
  state.pages = 0
  state.lastPrice = 100000
  state.lastCurrency = 'EUR'
  state.seenBefore = true
  state.listing = {
    id: 'l1', title: 'Apartament', slug: 'zz-synth-apartament', price: 90000, currency: 'EUR', status: 'active', expires_at: future,
    rooms: 2, area_gross: '91', area_net: null, location: { name_al: 'Tiranë' }, images: [{ url: PHOTO, is_cover: true, order: 0 }],
  }
  vi.stubEnv('CRON_SECRET', 'test-secret')
})

describe('the letter of a lower price', () => {
  it('carries the card of the listing: the picture, the line of its facts in Albanian, both prices once', async () => {
    await run()
    expect(state.emails).toHaveLength(1)
    const { variables } = state.emails[0]
    expect(variables.listingImage).toMatch(/^https?:\/\/[^/]+\/sq\/listings\/zz-synth-apartament\/cover\.jpg$/)
    expect(variables).toMatchObject({ listingTitle: 'Apartament', listingFacts: 'Tiranë · 2 dhoma · 91 m²', oldPrice: '100,000 EUR', newPrice: '90,000 EUR' })
    expect(state.upserts).toEqual([{ user_id: 'u1', listing_id: 'l1', last_notified_price: 90000, last_notified_currency: 'EUR', last_notified_at: expect.any(String) }])
  })

  // AC15: the template of its own, given exactly the variables its body names (`supabase/sql_migrations/__tests__/task1277Sql.test.ts` holds the same list)
  it('is the template price_drop_alert, given every variable of its body and no other', async () => {
    await run()
    expect(state.emails[0].key).toBe('price_drop_alert')
    expect(Object.keys(state.emails[0].variables).sort()).toEqual(['listingFacts', 'listingImage', 'listingTitle', 'listingUrl', 'newPrice', 'oldPrice'])
  })

  // Task 1272 (owner, 2026-12-31): the word follows the number
  it('a listing of one room says one room', async () => {
    state.listing = { ...state.listing, rooms: 1 }
    await run()
    expect(state.emails[0].variables.listingFacts).toBe('Tiranë · 1 dhomë · 91 m²')
  })

  it('leaves out the parts the listing does not have; the net area stands in for a missing gross area', async () => {
    state.listing = { ...state.listing, rooms: null, area_gross: null, area_net: '58', location: null }
    await run()
    expect(state.emails[0].variables.listingFacts).toBe('58 m²')
  })

  it.each([['no photo', []], ['a photo of another host', [{ url: 'https://evil.example/x.jpg', is_cover: true, order: 0 }]]])(
    'with %s the picture is the card the site draws for a link', async (_what, images) => {
      state.listing = { ...state.listing, images }
      await run()
      expect(state.emails[0].variables.listingImage).toMatch(/\/sq\/listings\/zz-synth-apartament\/og\.jpg$/)
    })

  it.each([['sold', past], ['rented', past]])('is sent for a %s listing, whose page is open', async (status, expires_at) => {
    state.listing = { ...state.listing, status, expires_at }
    await run()
    expect(state.emails).toHaveLength(1)
  })
})

describe('no letter', () => {
  it('a higher price is told on the site only, and the baseline moves to it', async () => {
    state.lastPrice = 80000
    await run()
    expect(state.emails).toEqual([])
    expect(state.notifications).toHaveLength(1)
    expect(state.upserts).toEqual([{ user_id: 'u1', listing_id: 'l1', last_notified_price: 90000, last_notified_currency: 'EUR', last_notified_at: expect.any(String) }])
  })

  it.each([['pending', future], ['inactive', future], ['expired', past], ['active', past]])('a %s listing (expiry %s) that a reader cannot open sends none', async (status, expires_at) => {
    state.listing = { ...state.listing, status, expires_at }
    await run()
    expect(state.emails).toEqual([])
    expect(state.notifications).toHaveLength(1)
  })
})

// AC14: the listing's price is 90000; a baseline of 100000 would read as a reduction, and the same number in another currency would read as no change
describe('a price that cannot be compared with the stored one (AC14)', () => {
  it.each([
    ['a change from ALL to EUR', 'ALL', 'EUR', 100000],
    ['a change from EUR to ALL', 'EUR', 'ALL', 100000],
    ['a stored currency that is not known', null, 'EUR', 100000],
    ['the same number in another currency', 'ALL', 'EUR', 90000],
    ['a higher number in another currency', 'ALL', 'EUR', 80000],
  ])('%s: no letter and no notice, and the baseline takes the price with its currency', async (_what, stored, currency, lastPrice) => {
    state.lastCurrency = stored
    state.lastPrice = lastPrice
    state.listing = { ...state.listing, currency }
    await run()
    expect(state.emails).toEqual([])
    expect(state.notifications).toEqual([])
    expect(state.upserts).toEqual([[{ user_id: 'u1', listing_id: 'l1', last_notified_price: 90000, last_notified_currency: currency, last_notified_at: expect.any(String) }]])
  })

  it('a pair seen for the first time is recorded with the currency', async () => {
    state.seenBefore = false
    await run()
    expect(state.emails).toEqual([])
    expect(state.notifications).toEqual([])
    expect(state.upserts).toEqual([[{ user_id: 'u1', listing_id: 'l1', last_notified_price: 90000, last_notified_currency: 'EUR', last_notified_at: expect.any(String) }]])
  })

  it('a lower price in the same currency ALL is still mailed', async () => {
    state.lastCurrency = 'ALL'
    state.listing = { ...state.listing, currency: 'ALL' }
    await run()
    expect(state.emails).toHaveLength(1)
    expect(state.emails[0].variables).toMatchObject({ oldPrice: '100,000 ALL', newPrice: '90,000 ALL' })
  })
})
