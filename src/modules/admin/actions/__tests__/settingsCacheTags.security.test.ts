// @vitest-environment node
/**
 * Task 1110 AC2 (T2, T5): each Server Action that writes `site_settings` or `site_footer` expires the cache tag of the table it changed after each successful
 * write, so a save in the admin shows on the site at once; a refused caller, an invalid payload or a failed write expires nothing. The `updateTag` calls are
 * recorded by the `next/cache` double. Every value is a synthetic placeholder.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '@/tests/fakeSupabase'
import type { FooterLocalePayload } from '../footer'

const tags: string[] = []
vi.mock('next/cache', () => ({
  updateTag: (t: string) => { tags.push(t) },
  revalidateTag: (t: string, profile?: string) => { tags.push(`revalidateTag:${t}:${profile}`) },
  revalidatePath: () => {},
  unstable_cache: (fn: unknown) => fn,
}))

let db = createFakeDb()
/** the one table and write that fails, as a database error does */
let failing: { table: string; op: 'upsert' | 'update' } | null = null
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const c = db.client.from(table) as Record<string, unknown>
      if (failing && failing.table === table) {
        const chain: unknown = new Proxy(function () {}, { get: (_t, k) => (k === 'then' ? (r: (v: unknown) => void) => r({ data: null, error: { message: 'down' } }) : chain), apply: () => chain })
        c[failing.op] = () => chain
      }
      return c
    },
  }),
}))

let allowed = true
vi.mock('@/lib/auth/permissions', () => ({
  hasPermission: async () => allowed,
  assertPermission: async () => { if (!allowed) throw new Error('forbidden') },
  roleHasPermission: () => allowed,
}))
vi.mock('@/lib/auth/staff', () => ({
  checkStaff: async () => (allowed ? { ok: true, userId: 'adm', role: 'admin' } : { ok: false }),
  checkActorRank: async () => ({ ok: false }),
}))
vi.mock('@/modules/notifications/lib/createNotification', () => ({ createNotification: vi.fn().mockResolvedValue({}) }))
vi.mock('@/modules/listings/actions/applyListingTransition', () => ({ applyListingTransitionByStatus: vi.fn().mockResolvedValue({ ok: true }) }))

import { saveSettings } from '../index'
import { saveFooterShared, upsertFooterContent } from '../footer'

const writes = () => db.log.filter((l) => l.op !== 'select').length

const localePayload = (url = '/contact'): FooterLocalePayload => ({
  brand_title: 'Lero', tagline: 'tag', nav_section_title: 'Nav', nav_links: [{ id: 'a', label: 'A', url, enabled: true, order: 0 }],
  info_section_title: 'Info', info_links: [], social_section_title: 'Social', copyright_template: '© {year}',
})

beforeEach(() => {
  db = createFakeDb({ site_settings: [], site_footer: [{ locale: 'sq' }, { locale: 'en' }, { locale: 'uk' }, { locale: 'it' }], pages: [] })
  failing = null
  allowed = true
  tags.length = 0
})

describe('Task 1110 AC2: saveSettings expires the settings tag after a successful save only', () => {
  it('a valid save expires site-settings', async () => {
    expect(await saveSettings({ site_name: 'Lero.al' })).toEqual({})
    expect(tags).toEqual(['site-settings'])
  })

  it('a refused caller, an invalid value or a failed upsert expires nothing', async () => {
    allowed = false
    await expect(saveSettings({ site_name: 'Lero.al' })).rejects.toThrow('forbidden')
    allowed = true
    expect(await saveSettings({ default_locale: 'xx' })).toEqual({ error: 'validation' })
    failing = { table: 'site_settings', op: 'upsert' }
    expect(await saveSettings({ site_name: 'Lero.al' })).toEqual({ error: 'save_failed' })
    expect(tags).toEqual([])
    expect(writes()).toBe(0)
  })
})

describe('Task 1110 AC2: saveFooterShared expires the tag of each table it changed', () => {
  const payload = { settings: { contact_phone: '+355 69 000 0000' }, social_links: [] }

  it('a valid save expires site-settings, then site-footer', async () => {
    expect(await saveFooterShared(payload)).toEqual({})
    expect(tags).toEqual(['site-settings', 'site-footer'])
  })

  it('a failed footer update after the settings upsert expires the settings tag only', async () => {
    failing = { table: 'site_footer', op: 'update' }
    expect(await saveFooterShared(payload)).toEqual({ error: 'transient' })
    expect(tags).toEqual(['site-settings'])
  })

  it('a non-admin caller or a validation error expires nothing', async () => {
    allowed = false
    expect(await saveFooterShared(payload)).toEqual({ error: 'forbidden' })
    allowed = true
    expect(await saveFooterShared({ settings: { contact_phone: 'not a phone' }, social_links: [] })).toEqual({ error: 'validation' })
    expect(tags).toEqual([])
    expect(writes()).toBe(0)
  })
})

describe('Task 1110 AC2: upsertFooterContent expires the footer tag after a successful save only', () => {
  it('a valid save expires site-footer', async () => {
    expect(await upsertFooterContent('en', localePayload())).toEqual({})
    expect(tags).toEqual(['site-footer'])
  })

  it('a non-admin caller, an invalid link or a failed upsert expires nothing', async () => {
    allowed = false
    expect(await upsertFooterContent('en', localePayload())).toEqual({ error: 'forbidden' })
    allowed = true
    expect(await upsertFooterContent('en', localePayload('javascript:alert(1)'))).toEqual({ error: 'invalid_url' })
    failing = { table: 'site_footer', op: 'upsert' }
    expect(await upsertFooterContent('en', localePayload())).toEqual({ error: 'transient' })
    expect(tags).toEqual([])
    expect(writes()).toBe(0)
  })
})
