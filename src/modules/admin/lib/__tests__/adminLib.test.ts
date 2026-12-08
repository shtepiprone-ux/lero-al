// @vitest-environment node
/**
 * Site settings and property-type readers (Task 923 Revision 7). The settings are free text in a table an administrator edits; every reader must fall back to a safe
 * value for a missing, blank or malformed one, because the result decides the site's language and what search engines are told.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '@/tests/fakeSupabase'

let db = createFakeDb()
let dbThrows = false
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => { if (dbThrows) throw new Error('db down'); return db.client } }))
// As `unstable_cache` does: a fulfilled value is kept, a rejection is not (Task 1166); the store is emptied before each test.
const cached = new Map<string, unknown>()
vi.mock('next/cache', () => ({
  unstable_cache: (fn: (...args: unknown[]) => Promise<unknown>, keyParts: string[]) => async (...args: unknown[]) => {
    const key = JSON.stringify([keyParts, args])
    if (cached.has(key)) return cached.get(key)
    const value = await fn(...args)
    cached.set(key, value)
    return value
  },
}))
vi.mock('@/modules/listings/constants', () => ({ ARCHIVED_NOINDEX_DAYS: 90 }))

import { getAllSettings, getArchivedNoindexDays, getDefaultSiteLocale, getSetting, getSettings } from '../settings'
import { getLocalizedName, getLocalizedPropertyTypes, getPropertyTypes, PROPERTY_TYPES_CACHE_TAG } from '../propertyTypes'

const setSetting = (key: string, value: string) => { db.tables.site_settings = [...(db.tables.site_settings ?? []).filter((r) => r.key !== key), { key, value }] }

beforeEach(() => {
  db = createFakeDb({ site_settings: [{ key: 'site_name', value: 'Lero.al' }] })
  dbThrows = false
  cached.clear()
})

describe('getSetting', () => {
  it('returns the stored value, or the fallback when there is none', async () => {
    expect(await getSetting('site_name', 'x')).toBe('Lero.al')
    expect(await getSetting('missing', 'fallback')).toBe('fallback')
  })

  // Task 1110: the settings are read once, every row, into the cache; a key is looked up in that map (owner, 2026-12-08: this case follows the new read)
  it('reads every row of site_settings once, with no filter', async () => {
    await getSetting('og_image', 'x')
    expect(db.log).toHaveLength(1)
    expect(db.log[0].table).toBe('site_settings')
    expect(db.log[0].filters).toEqual([])
  })
})

// Task 989 Revision 3 (Review 4 F12): the layouts and the footer read several keys per request through `getSettings`.
describe('getSettings', () => {
  it('an empty key list is an empty map and creates no client', async () => {
    dbThrows = true // creating a client would throw
    expect(await getSettings([])).toEqual({})
    expect(db.log).toHaveLength(0)
  })

  it('maps the rows to key and value, only the keys given, from one read of every row', async () => {
    setSetting('logo_url', 'https://res.cloudinary.com/x/logo.png')
    setSetting('favicon_url', 'https://res.cloudinary.com/x/icon.png')
    expect(await getSettings(['logo_url', 'favicon_url', 'missing'])).toEqual({
      logo_url: 'https://res.cloudinary.com/x/logo.png',
      favicon_url: 'https://res.cloudinary.com/x/icon.png',
    })
    expect(db.log).toHaveLength(1)
    expect(db.log[0].table).toBe('site_settings')
    expect(db.log[0].filters).toEqual([])
  })

  it('a read error throws', async () => {
    const failing = { data: null, error: { message: 'down' } }
    const chain = { select: () => Promise.resolve(failing) }
    ;(db as { client: unknown }).client = { from: () => chain }
    await expect(getSettings(['logo_url'])).rejects.toThrow('site_settings read failed')
  })
})

describe('getDefaultSiteLocale', () => {
  it.each(['sq', 'en', 'uk', 'it'])('accepts %s', async (l) => { setSetting('default_locale', l); expect(await getDefaultSiteLocale()).toBe(l) })

  it.each([['xx'], [''], ['EN'], ['sq,en'], ['<script>']])('a stored %j falls back to Albanian', async (value) => {
    setSetting('default_locale', value)
    expect(await getDefaultSiteLocale()).toBe('sq')
  })

  it('no setting, or a database failure, is Albanian', async () => {
    expect(await getDefaultSiteLocale()).toBe('sq')
    dbThrows = true
    expect(await getDefaultSiteLocale()).toBe('sq')
  })
})

describe('getArchivedNoindexDays', () => {
  it('reads a positive whole number', async () => { setSetting('archived_noindex_days', '30'); expect(await getArchivedNoindexDays()).toBe(30) })

  it.each([['abc'], [''], ['0'], ['-5'], ['NaN'], ['Infinity']])('%j falls back to the default of 90', async (value) => {
    setSetting('archived_noindex_days', value)
    expect(await getArchivedNoindexDays()).toBe(90)
  })

  it('no setting is the default', async () => { expect(await getArchivedNoindexDays()).toBe(90) })
})

describe('getAllSettings', () => {
  it('returns a plain key to value map', async () => {
    setSetting('default_locale', 'it')
    expect(await getAllSettings()).toEqual({ site_name: 'Lero.al', default_locale: 'it' })
  })

  it('an empty table is an empty map', async () => {
    db.tables.site_settings = []
    expect(await getAllSettings()).toEqual({})
  })
})

describe('property types', () => {
  const type = (over: Record<string, unknown>) => ({ id: 1, slug: 'flat', name_sq: 'Apartament', name_en: 'Flat', name_uk: 'Квартира', name_it: 'Appartamento', is_active: true, sort_order: 1, created_at: '2026-01-01', ...over })

  it('the cache tag is the one the admin actions refresh', () => {
    expect(PROPERTY_TYPES_CACHE_TAG).toBe('property-types')
  })

  it('reads the types in display order', async () => {
    db.tables.property_types = [type({ id: 1 }), type({ id: 2, slug: 'land' })]
    expect((await getPropertyTypes()).map((t) => t.slug)).toEqual(['flat', 'land'])
  })

  it('an empty table gives an empty list', async () => {
    expect(await getPropertyTypes()).toEqual([])
  })

  it('a failed read rejects and is not cached: the next call reads the database again (Task 1166 AC1)', async () => {
    db.tables.property_types = [type({})]
    const failure = { message: 'connection refused' }
    const failing: Record<string, unknown> = { select: () => failing, order: () => failing, then: (resolve: (v: unknown) => void) => resolve({ data: null, error: failure }) }
    const healthy = db.client.from
    let down = true
    let reads = 0
    db.client.from = ((table: string) => { reads++; return down ? failing : healthy(table) }) as never
    await expect(getPropertyTypes()).rejects.toBe(failure)
    down = false
    expect((await getPropertyTypes()).map((t) => t.slug)).toEqual(['flat'])
    expect(reads).toBe(2)
  })

  it('shows only active types, with the label in the language asked for', async () => {
    db.tables.property_types = [type({}), type({ id: 2, slug: 'land', is_active: false })]
    expect(await getLocalizedPropertyTypes('uk')).toEqual([{ value: 'flat', label: 'Квартира' }])
  })

  it.each([
    ['en', 'Flat'], ['it', 'Appartamento'], ['sq', 'Apartament'], ['xx', 'Apartament'],
  ])('the name in %s is %s', (locale, expected) => {
    expect(getLocalizedName(type({}) as never, locale)).toBe(expected)
  })

  it('a blank or whitespace name falls back to Albanian, then to the slug', () => {
    expect(getLocalizedName(type({ name_en: '   ' }) as never, 'en')).toBe('Apartament')
    expect(getLocalizedName(type({ name_en: '', name_sq: '' }) as never, 'en')).toBe('flat')
  })
})
