// @vitest-environment node
/**
 * Task 1036 AC3: the home, catalogue, contact and CMS pages name themselves as canonical with all four language versions, and the catalogue has its own description.
 *
 * The REAL `generateMetadata` of each page runs with REAL translators of the REAL message bundles; the database is a double (the CMS page's `pages` read), and the
 * page components the metadata does not use are named doubles, never rendered.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ cmsPage: null as { content: unknown } | null }))

vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl')
  const { readFileSync: read } = await import('node:fs')
  const { join: joinPath } = await import('node:path')
  return {
    setRequestLocale: () => {},
    getLocale: async () => 'sq',
    getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) =>
      createTranslator({ locale, namespace, timeZone: 'UTC', messages: JSON.parse(read(joinPath(process.cwd(), 'messages', `${locale}.json`), 'utf-8')) }),
  }
})
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: () => ({ select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: state.cmsPage, error: null }) }) }) }) }),
  }),
}))
vi.mock('@/components/shared/HeroSearchClient', () => ({ HeroSearchClient: () => null }))
vi.mock('@/modules/listings/components/FeaturedListings', () => ({ FeaturedListings: () => null }))
vi.mock('@/modules/listings/components/LatestListings', () => ({ LatestListings: () => null }))
vi.mock('@/modules/locations/components/PopularLocations', () => ({ PopularLocations: () => null }))
vi.mock('@/modules/contacts/components/ContactForm', () => ({ ContactForm: () => null }))
vi.mock('@/modules/cms/components/CmsPageView', () => ({ CmsPageView: () => null }))
vi.mock('@/modules/admin/lib/settings', () => ({ getSettings: async () => ({}) }))

import { generateMetadata as homeMetadata } from '../page'
import { generateMetadata as listingsMetadata } from '../listings/page'
import { generateMetadata as contactMetadata } from '../contact/page'
import { generateMetadata as cmsMetadata } from '../[slug]/page'
import { generateMetadata as layoutMetadata } from '../layout'
import { localeAlternates } from '@/lib/seo/alternates'

const en = JSON.parse(readFileSync(join(process.cwd(), 'messages', 'en.json'), 'utf-8'))
const params = (locale: string) => ({ params: Promise.resolve({ locale }) })
type Meta = { title?: unknown; description?: unknown; alternates?: { canonical?: string; languages?: Record<string, string> } }

beforeEach(() => {
  state.cmsPage = null
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('locale metadata of the public pages (Task 1036 AC3)', () => {
  it('the catalogue has its own description in each language, not the layout\'s', async () => {
    const catalogue = (await listingsMetadata({ ...params('en'), searchParams: Promise.resolve({}) })) as Meta
    expect(catalogue.description).toBe(en.seo.listings_description)
    expect(catalogue.description).not.toBe((await layoutMetadata(params('en'))).description)
    for (const locale of ['sq', 'uk', 'it']) {
      const messages = JSON.parse(readFileSync(join(process.cwd(), 'messages', `${locale}.json`), 'utf-8'))
      expect(((await listingsMetadata({ ...params(locale), searchParams: Promise.resolve({}) })) as Meta).description, locale).toBe(messages.seo.listings_description)
    }
  })

  it('home, catalogue, contact and a found CMS page return their alternates; the catalogue\'s canonical has no query string', async () => {
    for (const locale of ['sq', 'en', 'uk', 'it']) {
      const home = (await homeMetadata(params(locale))) as Meta
      expect(home.alternates, `${locale}: home`).toEqual(localeAlternates(locale, ''))
      expect(home.title, `${locale}: home keeps the layout's title`).toBeUndefined()
      expect(home.description, `${locale}: home keeps the layout's description`).toBeUndefined()

      const catalogue = (await listingsMetadata({ ...params(locale), searchParams: Promise.resolve({ page: '3', type: 'sale' }) })) as Meta
      expect(catalogue.alternates, `${locale}: catalogue`).toEqual(localeAlternates(locale, '/listings'))
      expect(catalogue.alternates?.canonical, `${locale}: no query string`).not.toContain('?')

      expect(((await contactMetadata(params(locale))) as Meta).alternates, `${locale}: contact`).toEqual(localeAlternates(locale, '/contact'))
    }

    state.cmsPage = { content: { sq: { title: 'Rreth nesh', body: 'x' }, en: { title: 'About us', body: 'x' } } }
    const cms = (await cmsMetadata({ params: Promise.resolve({ locale: 'en', slug: 'about' }) })) as Meta
    expect(cms.title, 'the CMS title is unchanged').toBe('About us')
    expect(cms.alternates, 'a found CMS page').toEqual(localeAlternates('en', '/about'))
  })

  it('a missing CMS page returns no alternates', async () => {
    state.cmsPage = null
    expect(await cmsMetadata({ params: Promise.resolve({ locale: 'en', slug: 'missing' }) })).toEqual({})
  })
})
