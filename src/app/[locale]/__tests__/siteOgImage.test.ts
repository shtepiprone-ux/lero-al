// @vitest-environment node
/**
 * Task 1224 AC1: every page of the site carries the image the administrator saved ("OG image URL", `og_image`), or `public/og-default.png` while none is saved.
 *
 * `siteMetadata` (`src/app/[locale]/siteMetadata.ts`) builds the Open Graph and Twitter tags of both layouts. The saved address reaches the tags only as an absolute `https:` address
 * with no user name, password or port (T4, Transport_Layer_Security); every other value (empty, missing, `http:`, relative, `javascript:`, credentials, a port) gives the default
 * image. Both layouts read `og_image`; a failed read of `(site)/layout.tsx` gives the default image, a failed read of `guest/layout.tsx` throws (so ISR keeps the last good page).
 * The element trees are read, nothing is rendered.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'

const store = vi.hoisted(() => ({ values: {} as Record<string, string>, fail: false, asked: [] as string[][] }))

vi.mock('@/modules/admin/lib/settings', () => ({
  getSettings: async (keys: string[]) => {
    store.asked.push(keys)
    if (store.fail) throw new Error('db down')
    return Object.fromEntries(keys.filter((key) => key in store.values).map((key) => [key, store.values[key]]))
  },
}))
vi.mock('@/lib/auth/server', () => ({ resolveSession: async () => ({ user: null }) }))
vi.mock('@/modules/auth/context/AuthContext', () => ({ AuthProvider: ({ children }: { children: ReactNode }) => children }))
vi.mock('@/components/layout/Header', () => ({ Header: function Header() { return null } }))
vi.mock('@/components/layout/Footer', () => ({ Footer: function Footer() { return null } }))
vi.mock('@/components/shared/WebVitalsReporter', () => ({ WebVitalsReporter: () => null }))
vi.mock('@/components/shared/PerformanceStoreInit', () => ({ PerformanceStoreInit: () => null }))
vi.mock('@/components/shared/PerfDevOverlay', () => ({ PerfDevOverlay: () => null }))
vi.mock('next-intl/server', () => ({ setRequestLocale: () => {} }))

import { generateMetadata as siteLayoutMetadata } from '../(site)/layout'
import { generateMetadata as guestLayoutMetadata } from '../guest/layout'
import { OG_LOCALE, siteMetadata, siteOgImage, siteOgImageTag, toOgImageUrl } from '../siteMetadata'

const SITE = 'https://site.test'
const DEFAULT_IMAGE = `${SITE}/og-default.png`
const SAVED = 'https://res.cloudinary.com/lero/image/upload/v1/Lero/OG_Image_en.png'
/** Task 1233 AC1: the saved address of the project's cloud goes out through the project's transform, 1200×630 */
const SAVED_TRANSFORMED = toOgImageUrl(SAVED)
/** Task 1233 AC2: the default image's tag, a 1200×630 PNG */
const defaultTag = (alt: string) => ({ url: DEFAULT_IMAGE, width: 1200, height: 630, type: 'image/png', alt })
/** Task 1233 AC1: the transformed image's tag, a 1200×630 JPEG */
const savedTag = (alt: string) => ({ url: SAVED_TRANSFORMED, width: 1200, height: 630, type: 'image/jpeg', alt })
const LOCALES = ['sq', 'en', 'uk', 'it'] as const

/** Task 1224 AC1: none of these is an absolute `https:` address without credentials or a port */
const REFUSED = ['', '   ', 'http://x/a.png', '/a.png', 'a.png', 'javascript:alert(1)', 'data:image/png;base64,AAAA', 'https://u:p@x/a.png', 'https://u@x/a.png', 'https://x:8443/a.png', 'not a url']

type Meta = {
  title?: string
  description?: string
  openGraph?: { type?: string; siteName?: string; locale?: string; title?: string; description?: string; url?: unknown; images?: { url: string; width?: number; height?: number; type?: string; alt?: string }[] }
  twitter?: { card?: string; title?: string; description?: string; images?: string[] }
}
const meta = (value: unknown) => value as Meta
const params = (locale: string) => ({ params: Promise.resolve({ locale }) })

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SITE_URL', SITE)
  store.values = {}
  store.fail = false
  store.asked = []
})
afterEach(() => vi.unstubAllEnvs())

describe('Task 1224 AC1 — siteOgImage', () => {
  it('an absolute https address is kept, trimmed', () => {
    expect(siteOgImage(SAVED, SITE)).toBe(SAVED)
    expect(siteOgImage(`  ${SAVED}\n`, SITE)).toBe(SAVED)
  })

  it.each(REFUSED)('refuses %j and gives the default image', (value) => {
    expect(siteOgImage(value, SITE)).toBe(DEFAULT_IMAGE)
  })

  it('a missing value gives the default image', () => {
    expect(siteOgImage(undefined, SITE)).toBe(DEFAULT_IMAGE)
  })
})

describe('Task 1233 AC1, AC2 — siteOgImageTag', () => {
  it('an image of the project\'s cloud goes out through the transform as a 1200×630 JPEG, with the alt text', () => {
    vi.stubEnv('NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME', 'lero')
    expect(SAVED_TRANSFORMED).toContain('/upload/w_1200,h_630,c_fill,g_auto,q_80,f_jpg/')
    expect(siteOgImageTag(SAVED, SITE, 'The title')).toEqual(savedTag('The title'))
    expect(siteOgImageTag(`  ${SAVED}\n`, SITE, 'The title')).toEqual(savedTag('The title'))
  })

  it('no saved image, or a refused one, gives og-default.png as a 1200×630 PNG', () => {
    expect(siteOgImageTag(undefined, SITE, 'The title')).toEqual(defaultTag('The title'))
    for (const value of REFUSED) expect(siteOgImageTag(value, SITE, 'The title'), JSON.stringify(value)).toEqual(defaultTag('The title'))
  })

  it('a saved address that is the default image itself gives the PNG tag', () => {
    expect(siteOgImageTag(DEFAULT_IMAGE, SITE, 'The title')).toEqual(defaultTag('The title'))
  })

  it('an https address of another host or of another Cloudinary cloud is kept as saved, with no size and no type', () => {
    vi.stubEnv('NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME', 'lero')
    expect(siteOgImageTag('https://cdn.example.com/a.png', SITE, 'The title')).toEqual({ url: 'https://cdn.example.com/a.png', alt: 'The title' })
    const other = 'https://res.cloudinary.com/other/image/upload/v1/a.png'
    expect(siteOgImageTag(other, SITE, 'The title')).toEqual({ url: other, alt: 'The title' })
  })

  it('an address of the project\'s cloud that the transform does not change is kept as saved, with no size and no type', () => {
    vi.stubEnv('NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME', 'lero')
    const raw = 'https://res.cloudinary.com/lero/image/fetch/https://x.test/a.png'
    expect(toOgImageUrl(raw)).toBe(raw)
    expect(siteOgImageTag(raw, SITE, 'The title')).toEqual({ url: raw, alt: 'The title' })
  })

  it('[Task 1250 R1-2] a brand file of the media host whose path holds /upload/ is kept as saved, with no size and no type', () => {
    vi.stubEnv('NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME', 'lero')
    const raw = 'https://media.lero.al/general-media/upload/og.png'
    expect(siteOgImageTag(raw, SITE, 'The title')).toEqual({ url: raw, alt: 'The title' })
  })
})

describe('Task 1224 AC1 — siteMetadata', () => {
  it.each(LOCALES)('%s: the saved address is the Open Graph and the Twitter image, with the page\'s own title and description', (locale) => {
    const m = meta(siteMetadata(locale, { og_image: SAVED, [`meta_title_${locale}`]: `Title ${locale}`, [`meta_desc_${locale}`]: `Description ${locale}` }))
    // Task 1233 AC1: the saved image of the project's cloud goes out through the transform with its size, type and alt text
    expect(m.openGraph?.images?.[0]).toEqual(savedTag(`Title ${locale}`))
    expect(m.twitter?.images?.[0]).toBe(SAVED_TRANSFORMED)
    expect(m.openGraph).toMatchObject({ type: 'website', siteName: 'Lero.al', locale: OG_LOCALE[locale], title: `Title ${locale}`, description: `Description ${locale}` })
    expect(m.twitter).toMatchObject({ card: 'summary_large_image', title: `Title ${locale}`, description: `Description ${locale}` })
    expect(m.title).toBe(`Title ${locale}`)
    expect(m.description).toBe(`Description ${locale}`)
    // the address differs per page: no `url` here, the page's own canonical stands
    expect(m.openGraph).not.toHaveProperty('url')
  })

  it('the language codes of Open Graph are the ones the listing page used', () => {
    expect(OG_LOCALE).toEqual({ sq: 'sq_AL', en: 'en_US', uk: 'uk_UA', it: 'it_IT' })
  })

  it.each(['og_image missing', ...REFUSED])('[T4] %j gives the default image in both tags', (value) => {
    const settings: Record<string, string> = value === 'og_image missing' ? {} : { og_image: value }
    const m = meta(siteMetadata('en', settings))
    expect(m.openGraph?.images?.[0].url).toBe(DEFAULT_IMAGE)
    expect(m.twitter?.images?.[0]).toBe(DEFAULT_IMAGE)
    // Task 1233 AC2: the default image carries its size, type and alt text
    expect(m.openGraph?.images?.[0]).toEqual(defaultTag('Lero.al — Real estate marketplace in Albania'))
  })

  it('Task 1233 AC2: an https address of another host is kept as saved, with its alt text and no size, in both tags', () => {
    const m = meta(siteMetadata('en', { og_image: 'https://cdn.example.com/a.png', meta_title_en: 'Title en' }))
    expect(m.openGraph?.images).toEqual([{ url: 'https://cdn.example.com/a.png', alt: 'Title en' }])
    expect(m.twitter?.images).toEqual(['https://cdn.example.com/a.png'])
  })

  it('the title, the description and the icons stay as on main', () => {
    const m = siteMetadata('en', {})
    expect(m).toMatchObject({ title: 'Lero.al — Real estate marketplace in Albania', description: 'Gjeni shtëpinë tuaj të ëndrrave në Shqipëri', icons: { icon: '/favicon.ico', apple: '/apple-touch-icon.png' } })
  })
})

describe('Task 1224 AC1 — the layouts read og_image', () => {
  it.each(LOCALES)('(site)/layout.tsx %s reads og_image and gives it as the image', async (locale) => {
    store.values = { og_image: SAVED }
    const m = meta(await siteLayoutMetadata(params(locale)))
    expect(store.asked.flat()).toContain('og_image')
    // Task 1233 AC3: the saved image of the project's cloud, transformed, with its size, type and alt text (the page's title)
    expect(m.openGraph?.images?.[0]).toEqual(savedTag(m.openGraph?.title as string))
    expect(m.twitter?.images?.[0]).toBe(SAVED_TRANSFORMED)
  })

  it.each(LOCALES)('guest/layout.tsx %s reads og_image and gives it as the image', async (locale) => {
    store.values = { og_image: SAVED }
    const m = meta(await guestLayoutMetadata(params(locale)))
    expect(store.asked.flat()).toContain('og_image')
    // Task 1233 AC3: the same tag as the (site) layout's
    expect(m.openGraph?.images?.[0]).toEqual(savedTag(m.openGraph?.title as string))
    expect(m.twitter?.images?.[0]).toBe(SAVED_TRANSFORMED)
  })

  it('(site)/layout.tsx: a failed read gives the default image, as it gives today\'s title', async () => {
    store.fail = true
    const m = meta(await siteLayoutMetadata(params('en')))
    expect(m.openGraph?.images?.[0].url).toBe(DEFAULT_IMAGE)
    expect(m.twitter?.images?.[0]).toBe(DEFAULT_IMAGE)
    expect(m.title).toBe('Lero.al — Real estate marketplace in Albania')
  })

  it('guest/layout.tsx: a failed read throws, so ISR keeps the last good page', async () => {
    store.fail = true
    await expect(guestLayoutMetadata(params('en'))).rejects.toThrow('db down')
  })

  it('(site)/layout.tsx: no saved image gives the default image', async () => {
    expect(meta(await siteLayoutMetadata(params('sq'))).openGraph?.images?.[0].url).toBe(DEFAULT_IMAGE)
  })
})
