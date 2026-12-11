// @vitest-environment node
/**
 * Task 1110 AC1: the public readers of `site_settings` and `site_footer` read through Next's data cache, tagged `site-settings` / `site-footer`, one hour
 * (O1110-1), so a page view no longer reads the two tables on every request. The `next/cache` double keeps a resolved value per key parts and arguments and
 * never a rejection, as `unstable_cache` does; the service-role double counts the reads of each table. Every value is a synthetic placeholder.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '@/tests/fakeSupabase'

const state = vi.hoisted(() => ({
  /** every `unstable_cache(fn, keyParts, options)` call, made when the module loads */
  registrations: [] as Array<{ keyParts: unknown; options: unknown }>,
  /** the arguments of every call of a cached function, by its first key part */
  calls: [] as Array<{ key: string; args: unknown[] }>,
  store: new Map<string, unknown>(),
}))

vi.mock('next/cache', () => ({
  unstable_cache: (fn: (...args: unknown[]) => Promise<unknown>, keyParts: string[], options: unknown) => {
    state.registrations.push({ keyParts, options })
    return async (...args: unknown[]) => {
      state.calls.push({ key: String(keyParts?.[0]), args })
      const key = JSON.stringify([keyParts, args])
      if (state.store.has(key)) return state.store.get(key)
      const value = await fn(...args)   // a rejection propagates and is not stored
      state.store.set(key, value)
      return value
    }
  },
}))

let db = createFakeDb()
/** the tables whose reads fail, as a database error does */
const failing = new Set<string>()
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      if (!failing.has(table)) return db.client.from(table)
      db.log.push({ table, op: 'select', filters: [], affected: 0 })
      const chain: unknown = new Proxy(function () {}, { get: (_t, k) => (k === 'then' ? (r: (v: unknown) => void) => r({ data: null, error: { message: 'down' } }) : chain), apply: () => chain })
      return chain
    },
  }),
}))
vi.mock('@/modules/listings/constants', () => ({ ARCHIVED_NOINDEX_DAYS: 90 }))

import { getAllSettings, getArchivedNoindexDays, getFooterContent, getSetting, getSettings, SITE_FOOTER_CACHE_TAG, SITE_SETTINGS_CACHE_TAG } from '../settings'

const reads = (table: string) => db.log.filter((l) => l.table === table && l.op === 'select').length

const footerRow = (locale: string) => ({
  locale, brand_title: `T-${locale}`, tagline: 'tag', nav_section_title: 'Nav', nav_links: [], info_section_title: 'Info', info_links: [],
  social_section_title: 'Social', social_links: [], copyright_template: '© {year}',
})

beforeEach(() => {
  db = createFakeDb({
    site_settings: [{ key: 'site_name', value: 'Lero.al' }, { key: 'logo_url', value: '' }],
    site_footer: [footerRow('sq'), footerRow('en')],
  })
  failing.clear()
  state.store.clear()
  state.calls = []
})

describe('Task 1110 AC1: the settings and footer readers read through the cache', () => {
  it('three reads of the settings make one site_settings read, each result as before', async () => {
    expect(await getSettings(['site_name'])).toEqual({ site_name: 'Lero.al' })
    expect(await getSetting('logo_url', 'x')).toBe('')               // an empty value is kept, not replaced by the fallback
    expect(await getSettings(['contact_phone'])).toEqual({})          // an absent key is absent
    expect(await getSetting('missing', 'fallback')).toBe('fallback')
    expect(await getSettings([])).toEqual({})
    expect(reads('site_settings')).toBe(1)
  })

  it('both cached functions are tagged and live one hour', () => {
    expect(SITE_SETTINGS_CACHE_TAG).toBe('site-settings')
    expect(SITE_FOOTER_CACHE_TAG).toBe('site-footer')
    expect(state.registrations).toContainEqual({ keyParts: ['site-settings'], options: { revalidate: 3600, tags: ['site-settings'] } })
    expect(state.registrations).toContainEqual({ keyParts: ['site-footer'], options: { revalidate: 3600, tags: ['site-footer'] } })
  })

  it('a failed settings read is not cached: getSettings rejects, getSetting falls back, the next call reads again', async () => {
    failing.add('site_settings')
    await expect(getSettings(['site_name'])).rejects.toThrow()
    expect(await getSetting('site_name', 'fb')).toBe('fb')
    failing.clear()
    expect(await getSettings(['site_name'])).toEqual({ site_name: 'Lero.al' })
    expect(reads('site_settings')).toBe(3)
  })

  it('a failed footer read is not cached: null, and the next call reads again', async () => {
    failing.add('site_footer')
    expect(await getFooterContent('sq')).toBeNull()
    failing.clear()
    expect((await getFooterContent('sq'))?.brand_title).toBe('T-sq')
    expect(reads('site_footer')).toBe(2)
  })

  it('Task 1200 R4-1: with `strict` a failed footer read rejects, the rejection is not cached, and the next call reads again', async () => {
    failing.add('site_footer')
    await expect(getFooterContent('sq', { strict: true })).rejects.toThrow('site_footer read failed')
    failing.clear()
    expect((await getFooterContent('sq', { strict: true }))?.brand_title).toBe('T-sq')
    expect(reads('site_footer')).toBe(2)
  })

  it('Task 1200 R4-1: `strict` keeps the language rule, and a footer with no rows is null with and without it', async () => {
    expect((await getFooterContent('xx', { strict: true }))?.brand_title).toBe('T-sq')
    expect(state.calls.filter((c) => c.key === 'site-footer').map((c) => c.args)).toEqual([['sq']])
    db = createFakeDb({ site_settings: [], site_footer: [] })
    state.store.clear()
    expect(await getFooterContent('sq', { strict: true })).toBeNull()
    expect(await getFooterContent('sq')).toBeNull()
  })

  it('the footer key is the normalised language: an unknown language shares the Albanian entry', async () => {
    expect((await getFooterContent('xx'))?.brand_title).toBe('T-sq')
    expect((await getFooterContent('sq'))?.brand_title).toBe('T-sq')
    expect(reads('site_footer')).toBe(1)
    expect(state.calls.filter((c) => c.key === 'site-footer').map((c) => c.args)).toEqual([['sq'], ['sq']])
    expect((await getFooterContent('en'))?.brand_title).toBe('T-en')
    expect(reads('site_footer')).toBe(2)
  })

  it('getAllSettings is not cached: two calls, two reads', async () => {
    await getAllSettings()
    await getAllSettings()
    expect(reads('site_settings')).toBe(2)
  })
})

// Task 1201 AC6 [SEC-1201-FAILED-READ-DENY]: the metadata of the cached guest listing page reads `og_image` and `archived_noindex_days`; a failed read must reject (ISR then keeps the last good
// page, `incremental-static-regeneration.md:467`) and not give the fallback for five minutes. Without `strict` both keep `main`'s fallback.
describe('Task 1201 AC6: `strict` lets a failed settings read through', () => {
  it('[SEC-1201-FAILED-READ-DENY] getSetting(…, true) and getArchivedNoindexDays(true) reject on a failed read, and the rejection is not cached', async () => {
    failing.add('site_settings')
    await expect(getSetting('og_image', 'fb', true)).rejects.toThrow('site_settings read failed')
    await expect(getArchivedNoindexDays(true)).rejects.toThrow('site_settings read failed')
    failing.clear()
    expect(await getSetting('site_name', 'fb', true)).toBe('Lero.al')
    expect(reads('site_settings')).toBe(3)
  })

  it('without `strict` (the default and `false`) a failed read keeps the fallback, as on main', async () => {
    failing.add('site_settings')
    expect(await getSetting('og_image', 'fb')).toBe('fb')
    expect(await getSetting('og_image', 'fb', false)).toBe('fb')
    expect(await getArchivedNoindexDays()).toBe(90)
    expect(await getArchivedNoindexDays(false)).toBe(90)
  })

  it('an answered read is the same with `strict`: the value, the fallback of an absent key, an empty value and the day count', async () => {
    expect(await getSetting('site_name', 'fb', true)).toBe('Lero.al')
    expect(await getSetting('logo_url', 'fb', true)).toBe('')
    expect(await getSetting('missing', 'fb', true)).toBe('fb')
    expect(await getArchivedNoindexDays(true)).toBe(90)
    expect(reads('site_settings')).toBe(1)
  })
})
