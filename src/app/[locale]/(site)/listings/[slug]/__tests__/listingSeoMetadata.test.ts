// @vitest-environment node
/**
 * Task 1036 AC2: a listing's SEO metadata is written in the page's language and names the page itself as canonical.
 *
 * The REAL `generateMetadata` of the listing page runs against an in-memory database, with REAL translators of the REAL message bundles: an active listing in `en` and in `uk`
 * gets its SEO title and description from that language's `seo` templates, with that language's property type, and neither carries the author's text; Open Graph keeps the
 * author's title; `alternates` is `localeAlternates(locale, '/listings/<slug>')`; a part with no value is left out. A hidden, a non-public, a closed-past-limit and a synthetic
 * listing keep their noindex metadata and carry no alternates.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type Row } from '@/tests/fakeSupabase'

const state = vi.hoisted(() => ({ noindexDays: 30, access: 'not_found' as string }))

let sessionDb = createFakeDb()
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ from: (t: string) => sessionDb.from(t) }) }))
vi.mock('@/modules/admin/lib/settings', () => ({
  getArchivedNoindexDays: async () => state.noindexDays,
  getSetting: async (_key: string, fallback: string) => fallback,
}))
vi.mock('@/modules/listings/lib/listingAccessState', () => ({ getListingAccessState: async () => state.access }))
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('NEXT_NOT_FOUND') } }))
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl')
  const { readFileSync: read } = await import('node:fs')
  const { join: joinPath } = await import('node:path')
  return {
    getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) =>
      createTranslator({ locale, namespace, timeZone: 'UTC', messages: JSON.parse(read(joinPath(process.cwd(), 'messages', `${locale}.json`), 'utf-8')) }),
  }
})

import { generateMetadata } from '../page'
import { localeAlternates } from '@/lib/seo/alternates'
import { formatCount } from '@/lib/formatters'

const DAY = 86_400_000
const recently = new Date(Date.now() - 2 * DAY).toISOString()
const longAgo = new Date(Date.now() - 90 * DAY).toISOString()
const AUTHOR_TITLE = 'Shitet AUTHORTITLE 1+1 Golem'
const AUTHOR_TEXT = 'AUTHORTEXT apartament me pamje nga deti'

function listing(slug: string, overrides: Partial<Row> = {}): Row {
  return {
    id: slug, slug, status: 'active', title: AUTHOR_TITLE, description: AUTHOR_TEXT, price: 65000, currency: 'EUR', updated_at: recently, created_at: recently,
    listing_type: 'sale', property_type: 'apartment', rooms: 2, area_gross: 65, area_net: 58,
    location: { name_al: 'Durrës', name_en: 'Durres' }, images: [],
    ...overrides,
  }
}

type Meta = {
  title?: string
  description?: string
  robots?: { index: boolean; follow: boolean }
  alternates?: unknown
  openGraph?: { title?: string; description?: string }
  twitter?: { title?: string }
}
const meta = async (locale: string, slug: string) => (await generateMetadata({ params: Promise.resolve({ locale, slug }) })) as Meta

function messagesOf(locale: string) {
  return JSON.parse(readFileSync(join(process.cwd(), 'messages', `${locale}.json`), 'utf-8'))
}

beforeEach(() => {
  state.noindexDays = 30
  state.access = 'not_found'
  sessionDb = createFakeDb({
    listings: [
      listing('apartament-1'),
      listing('toke-1', { listing_type: 'rent', property_type: 'land', rooms: null, area_gross: null, area_net: null, location: null, price: 300 }),
      listing('net-only', { area_gross: null, area_net: 58 }),
      listing('one-room', { rooms: 1 }),
      listing('five-rooms', { rooms: 5 }),
      listing('arkiv-1', { status: 'archived' }),
      listing('shitur-1', { status: 'sold', updated_at: longAgo }),
      listing('zz_synth_abc-flat'),
    ],
  })
})

describe('listing SEO metadata (Task 1036 AC2)', () => {
  it('an active listing in en and in uk: the title and description come from that language, without the author\'s text', async () => {
    const price = `${formatCount(65000, 'en')} EUR`

    const en = await meta('en', 'apartament-1')
    expect(en.title).toBe('Apartment for sale in Durres, 2 rooms, 65 m² | Lero.al')
    expect(en.description).toBe(`Apartment for sale in Durres, rooms: 2, 65 m². Price: ${price}. Photos, full description and owner contact on Lero.al, real estate in Albania.`)

    const uk = await meta('uk', 'apartament-1')
    expect(uk.title).toBe('Квартира — продаж, Durres, 2 кімнати, 65 м² | Lero.al')
    expect(uk.description).toBe(`Квартира — продаж, Durres, кімнат: 2, 65 м². Ціна: ${price}. Фото, повний опис і зв'язок із власником на Lero.al, нерухомість в Албанії.`)

    // the property type is the language's own word, from listing.property_type_apartment
    expect(en.title).toContain(messagesOf('en').listing.property_type_apartment)
    expect(uk.title).toContain(messagesOf('uk').listing.property_type_apartment)

    // sq uses the Albanian location name
    expect((await meta('sq', 'apartament-1')).title).toContain('Durrës')

    // Task 1151 AC1: sq and it name the rooms and the area too
    expect((await meta('sq', 'apartament-1')).title).toBe('Apartament në shitje në Durrës, 2 dhoma, 65 m² | Lero.al')
    expect((await meta('it', 'apartament-1')).title).toBe('Appartamento in vendita a Durres, 2 locali, 65 m² | Lero.al')

    for (const [locale, m] of [['en', en], ['uk', uk]] as const) {
      expect(m.title, `${locale}: the SEO title has no author's text`).not.toContain('AUTHOR')
      expect(m.description, `${locale}: the SEO description has no author's text`).not.toContain('AUTHOR')
      expect(m.openGraph?.title, `${locale}: Open Graph keeps the author's title`).toBe(AUTHOR_TITLE)
      expect(m.twitter?.title, `${locale}: Twitter keeps the author's title`).toBe(AUTHOR_TITLE)
      expect(m.openGraph?.description, `${locale}: Open Graph keeps the author's text`).toContain('AUTHORTEXT')
      expect(m.alternates, `${locale}: the alternates of its own path`).toEqual(localeAlternates(locale, '/listings/apartament-1'))
      expect(m.robots, `${locale}: an active listing is indexed`).toBeUndefined()
    }
  })

  it('a listing with no rooms, no area and no location leaves those parts out; the net area stands in for a missing gross area', async () => {
    const land = await meta('en', 'toke-1')
    expect(land.title).toBe('Land for rent | Lero.al')
    // Task 1151 Revision 1 (R1-1): every language leaves out the missing rooms and area
    expect((await meta('sq', 'toke-1')).title).toBe('Tokë me qira | Lero.al')
    expect((await meta('uk', 'toke-1')).title).toBe('Земля — оренда | Lero.al')
    expect((await meta('it', 'toke-1')).title).toBe('Terreno in affitto | Lero.al')
    expect(land.description).toBe(`Land for rent. Price: ${formatCount(300, 'en')} EUR. Photos, full description and owner contact on Lero.al, real estate in Albania.`)
    expect(land.description).not.toContain('rooms')
    expect(land.description).not.toContain('m²')
    expect(land.alternates).toEqual(localeAlternates('en', '/listings/toke-1'))

    expect((await meta('en', 'net-only')).description).toContain(', 58 m².')
  })

  it('Task 1151 AC1: a one-room listing names its room in the singular of the page\'s language; five rooms take the Ukrainian many form', async () => {
    // Task 1151 Revision 1 (R1-2)
    expect((await meta('uk', 'five-rooms')).title).toBe('Квартира — продаж, Durres, 5 кімнат, 65 м² | Lero.al')
    expect((await meta('en', 'one-room')).title).toBe('Apartment for sale in Durres, 1 room, 65 m² | Lero.al')
    expect((await meta('uk', 'one-room')).title).toBe('Квартира — продаж, Durres, 1 кімната, 65 м² | Lero.al')
    expect((await meta('sq', 'one-room')).title).toBe('Apartament në shitje në Durrës, 1 dhomë, 65 m² | Lero.al')
    expect((await meta('it', 'one-room')).title).toBe('Appartamento in vendita a Durres, 1 locale, 65 m² | Lero.al')
  })

  it('Task 1185 AC1: a listing with its place, rooms, area and price has a meta description of 120 to 160 characters in every language, ending in the approved closing sentence', async () => {
    const closing = {
      sq: '. Foto, përshkrimi i plotë dhe kontakti me pronarin në Lero.al, prona në Shqipëri.',
      en: '. Photos, full description and owner contact on Lero.al, real estate in Albania.',
      uk: '. Фото, повний опис і зв\'язок із власником на Lero.al, нерухомість в Албанії.',
      it: '. Foto, descrizione e contatto del proprietario su Lero.al, immobili in Albania.',
    } as const

    for (const locale of ['sq', 'en', 'uk', 'it'] as const) {
      const description = (await meta(locale, 'apartament-1')).description ?? ''
      const length = [...description].length
      expect(length, `${locale}: ${length} characters`).toBeGreaterThanOrEqual(120)
      expect(length, `${locale}: ${length} characters`).toBeLessThanOrEqual(160)
      expect(description.endsWith(closing[locale]), `${locale}: ends in the approved closing sentence`).toBe(true)
      expect(description, `${locale}: no author's text`).not.toContain('AUTHOR')
    }
  })

  it('a hidden, a non-public, a closed-past-limit and a synthetic listing keep their noindex metadata and carry no alternates', async () => {
    state.access = 'hidden'
    expect(await meta('en', 'no-row-for-this-session'), 'hidden').toEqual({ title: 'Lero.al', robots: { index: false, follow: true } })
    expect(await meta('en', 'arkiv-1'), 'archived').toEqual({ title: 'Lero.al', robots: { index: false, follow: true } })
    expect(await meta('en', 'zz_synth_abc-flat'), 'synthetic').toEqual({ title: 'Lero.al', robots: { index: false, follow: false } })

    const closed = await meta('en', 'shitur-1')
    expect(closed.robots, 'sold past archived_noindex_days').toEqual({ index: false, follow: true })
    expect(closed.alternates, 'a noindex listing names no canonical').toBeUndefined()
  })
})
