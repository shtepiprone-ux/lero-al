// @vitest-environment node
/**
 * Task 1200 AC3 (T1) [SEC-1200-GUEST-NO-REQUEST]: the guest tree is cached for everyone (ISR, `revalidate = 300`), so it must read nothing of the request. `next/headers`
 * (`cookies`, `headers`), the session client of `@/lib/supabase/server` and `@/lib/auth/server` are doubles that THROW; `GuestLayout`, `GuestHomePage` and every async
 * component of their element trees (walked recursively: `Footer`, `PopularLocations`) resolve. The walk fails when it visited no async component (the empty input).
 * The segment config is `revalidate === 300` and `generateStaticParams()` → `[]` (the empty list that lets a path be built at runtime and revalidated).
 * Task 1200 AC4: the guest frame and the guest home equal the signed-in ones for a visitor without a session: the element tree of `GuestLayout` equals that of
 * `SiteLayout` with `resolveSession` → `{ user: null }`, and `HomeContent` gets the same lists and an empty favourite set.
 *
 * Task 1200 Revision 2 R2-2 (Review 1 F2): a failed read in the guest tree throws, so ISR keeps the last good page (`incremental-static-regeneration.md`: "the last successfully
 * generated data will continue to be served"); a swallowed failure would be cached for every guest for five minutes. With the database (the anon double) or the settings
 * answering an error, `GuestHomePage` and `GuestLayout` reject, while `HomePage` and `SiteLayout` still render the empty rails and the default frame as on `main`.
 *
 * The client components (`Header`, `AuthProvider`, the three performance components) are named doubles; the database is the in-memory double (`createFakeDb`) behind
 * the anon client and the settings are none. The element trees are read; nothing is rendered. Every value is a synthetic placeholder.
 */
import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb, type Row } from '@/tests/fakeSupabase'

const h = vi.hoisted(() => ({
  deny: true,
  t: (key: string) => key,
  /** the settings read answers an error */
  settingsFail: false,
  /** Revision 3 (R3-1): one read of the footer answers an error: its content, its shared settings block, its site name (`getSettings(['site_name'])`) */
  footerContentFail: false,
  footerSettingsFail: false,
  siteNameFail: false,
  /** the signed-in home (R2-2): its lists come from the real `loadHomeListings` with a visitor's session client and `isGuestRequest()` → false */
  signedIn: false,
  session: null as unknown,
}))
const denied = (what: string) => new Error(`REQUEST_API_READ ${what}`)
const blocked = (what: string) => { if (h.deny) throw denied(what) }

vi.mock('next/headers', () => ({
  cookies: async () => { blocked('cookies()'); return { getAll: () => [], get: () => undefined } },
  headers: async () => { blocked('headers()'); return { get: () => null } },
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => { blocked('createClient()'); return h.session ?? { name: 'session client' } } }))
vi.mock('@/lib/auth/server', () => ({
  resolveSession: async () => { blocked('resolveSession()'); return { user: null } },
  getUser: async () => { blocked('getUser()'); return null },
}))
vi.mock('next-intl/server', () => ({
  setRequestLocale: () => {},
  getTranslations: async () => h.t,
  getLocale: async () => 'sq',
}))
vi.mock('@/modules/admin/lib/settings', () => ({
  getSettings: async (keys: readonly string[]) => {
    if (h.settingsFail) throw new Error('settings read failed')
    if (h.footerSettingsFail && keys.includes('contact_phone')) throw new Error('footer settings read failed')
    if (h.siteNameFail && keys.length === 1 && keys[0] === 'site_name') throw new Error('site name read failed')
    return {}
  },
  // like the real `getSetting`: a failed read gives the fallback
  getSetting: async (_key: string, fallback: string) => fallback,
  // like the real `getFooterContent` (Revision 4 R4-1): a failed read gives `null`, and only `{ strict: true }` lets it through
  getFooterContent: async (_locale: string, options: { strict?: boolean } = {}) => {
    if (h.footerContentFail && options.strict === true) throw new Error('footer content read failed')
    return null
  },
}))
vi.mock('@/modules/auth/context/AuthContext', () => ({ AuthProvider: function AuthProvider({ children }: { children?: React.ReactNode }) { return children ?? null } }))
vi.mock('@/components/layout/Header', () => ({ Header: function Header() { return null } }))
vi.mock('@/components/shared/WebVitalsReporter', () => ({ WebVitalsReporter: function WebVitalsReporter() { return null } }))
vi.mock('@/components/shared/PerformanceStoreInit', () => ({ PerformanceStoreInit: function PerformanceStoreInit() { return null } }))
vi.mock('@/components/shared/PerfDevOverlay', () => ({ PerfDevOverlay: function PerfDevOverlay() { return null } }))
vi.mock('@/lib/cache/publicData', () => ({
  readPublic: async (_namespace: string, _id: string, loader: () => Promise<unknown>) => loader(),
  isGuestRequest: async () => { if (!h.signedIn) throw denied('isGuestRequest()'); return false },
}))
let anonDb = createFakeDb()
vi.mock('@/lib/supabase/anon', () => ({ createAnonClient: () => anonDb.client }))
vi.mock('@/modules/listings/lib/loadUserFavoriteListingIds', () => ({ loadUserFavoriteListingIds: async () => new Set<string>() }))
// the signed-in home reads the lists of a visitor without a session: those of the guest loader (AC4)
vi.mock('@/modules/listings/lib/homeListings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/modules/listings/lib/homeListings')>()
  return { ...actual, loadHomeListings: async (session: never) => (h.signedIn ? actual.loadHomeListings(session) : actual.loadGuestHomeListings()) }
})

import GuestLayout from '../layout'
import { Footer } from '@/components/layout/Footer'
import GuestHomePage, { generateMetadata as guestHomeMetadata, generateStaticParams, revalidate } from '../page'
import { localeAlternates } from '@/lib/seo/alternates'
import type { ResolvingMetadata } from 'next'
import SiteLayout from '../../(site)/layout'
import HomePage from '../../(site)/page'
import { HomeContent } from '../../homeContent'

const DAY = 86_400_000
const listing = (id: string, extra: Row = {}): Row => ({ id, title: `Placeholder ${id}`, status: 'active', expires_at: new Date(Date.now() + 30 * DAY).toISOString(), is_premium: false, created_at: `2026-01-0${id.slice(-1)}`, ...extra })
const seed = (): Record<string, Row[]> => ({
  listings: [listing('l1', { is_premium: true }), listing('l2'), listing('l3', { status: 'sold' }), listing('l4', { is_premium: true })],
  locations: [{ id: 1, name_al: 'Qyteti 1', name_en: 'City 1', slug: 'city-1', type: 'city', is_featured: true, display_order: 1, image_url: null }],
})
const params = Promise.resolve({ locale: 'sq' })

beforeEach(() => {
  h.deny = true
  h.settingsFail = false
  h.footerContentFail = false
  h.footerSettingsFail = false
  h.siteNameFail = false
  h.signedIn = false
  h.session = null
  anonDb = createFakeDb(seed())
})

/** the query whose `.limit(n)` is asked (6: featured, 8: latest and the cities) answers with a database error */
function failingLimit(db: ReturnType<typeof createFakeDb>, n: number) {
  const real = db.client.from
  db.client.from = ((t: string) => {
    const c = real(t) as Record<string, unknown>
    const limit = c.limit as (k: number) => unknown
    c.limit = (k: number) => (k === n ? { then: (r: (v: unknown) => void) => r({ data: null, error: { message: 'boom', name: 'PostgrestError' } }) } : limit(k))
    return c
  }) as never
}

// ── the walk ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

type El = React.ReactElement<Record<string, unknown>>
const isEl = (v: unknown): v is El => typeof v === 'object' && v !== null && '$$typeof' in v && 'props' in v
const isAsync = (fn: unknown) => typeof fn === 'function' && fn.constructor.name === 'AsyncFunction'

/**
 * Calls every function component of the tree and walks what it returns. An async component must resolve (a request read throws `REQUEST_API_READ` and fails the test);
 * a sync one that cannot run outside a render (a client component's hooks) is read through its props only. Returns the names of the async components it visited.
 */
async function walk(node: unknown, visited: string[] = []): Promise<string[]> {
  if (Array.isArray(node)) {
    for (const child of node) await walk(child, visited)
    return visited
  }
  if (!isEl(node)) return visited
  const { type, props } = node
  let produced: unknown
  let ran = false
  if (typeof type === 'function') {
    const call = type as (p: unknown) => unknown
    if (isAsync(type)) {
      produced = await call(props)
      visited.push(type.name)
      ran = true
    } else {
      try { produced = call(props); ran = true } catch (err) {
        if (err instanceof Error && err.message.startsWith('REQUEST_API_READ')) throw err
      }
    }
  }
  if (ran) await walk(produced, visited)
  else for (const value of Object.values(props)) await walk(value, visited)
  return visited
}

/** the walk that fails when it visited no async component: a walk over nothing proves nothing */
async function walkAsync(root: unknown): Promise<string[]> {
  const visited = await walk(root)
  if (visited.length === 0) throw new Error('the walk visited no async component')
  return visited
}

describe('[SEC-1200-GUEST-NO-REQUEST] the guest tree reads nothing of the request (Task 1200 AC3)', () => {
  it('GuestLayout resolves with the request APIs throwing, and its tree holds the async Footer', async () => {
    const tree = await GuestLayout({ children: <p>child</p>, params })
    expect(await walkAsync(tree)).toContain('Footer')
  })

  it('GuestHomePage resolves with the request APIs throwing, and its tree holds the async PopularLocations', async () => {
    const tree = await GuestHomePage({ params })
    expect(await walkAsync(tree)).toContain('PopularLocations')
  })

  it('the metadata of the guest layout reads no request API', async () => {
    const { generateMetadata } = await import('../layout')
    await expect(generateMetadata({ params })).resolves.toMatchObject({ title: expect.any(String) })
  })

  it('the walk itself fails on an empty input and on a tree with no async component, and a request read in an async component fails the walk', async () => {
    await expect(walkAsync(null)).rejects.toThrow('visited no async component')
    await expect(walkAsync(<p>nothing async</p>)).rejects.toThrow('visited no async component')
    const Reads = async function Reads() { await (await import('next/headers')).cookies(); return null }
    await expect(walkAsync(<Reads />)).rejects.toThrow('REQUEST_API_READ cookies()')
    await expect(walkAsync(<div><Reads /></div>)).rejects.toThrow('REQUEST_API_READ cookies()')
  })

  it('the page is cached for five minutes and built at runtime: revalidate is 300, generateStaticParams is empty', async () => {
    expect(revalidate).toBe(300)
    expect(await generateStaticParams()).toEqual([])
  })
})

// ── the guest tree equals the signed-in one for a visitor without a session ─────────────────────────────────────────────────────────────────────────────────

/** an element tree as data: component names, props (functions as `[function]`), children; two trees that look alike are equal */
function shape(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(shape)
  if (isEl(node)) {
    const { children, ...rest } = node.props
    const type = node.type as unknown
    const name = typeof type === 'string' ? type : typeof type === 'function' ? type.name : typeof type === 'symbol' ? String(type) : ((type as { displayName?: string }).displayName ?? 'object')
    return { type: name, props: Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, shape(v)])), children: shape(children) }
  }
  return typeof node === 'function' ? '[function]' : node
}

type Shaped = { type: string; props: Record<string, unknown>; children: unknown }
/** the shape of the signed-in frame with the one difference of the guest frame named: `strict` on every `Footer` (Revision 3 R3-1); returns the count of `Footer`s marked */
function markFooterStrict(node: unknown, found: { count: number }): unknown {
  if (Array.isArray(node)) return node.map((child) => markFooterStrict(child, found))
  if (typeof node !== 'object' || node === null || !('type' in node)) return node
  const { type, props, children } = node as Shaped
  if (type === 'Footer') found.count += 1
  const marked = Object.fromEntries(Object.entries(props).map(([k, v]) => [k, markFooterStrict(v, found)]))
  return { type, props: type === 'Footer' ? { ...marked, strict: true } : marked, children: markFooterStrict(children, found) }
}

describe('the guest frame and home equal the signed-in ones for a visitor without a session (Task 1200 AC4)', () => {
  it('the element tree of GuestLayout equals that of SiteLayout with resolveSession → { user: null }, but for `strict` on the Footer', async () => {
    h.deny = false
    const child = <p>child</p>
    const guest = await GuestLayout({ children: child, params })
    const signedIn = await SiteLayout({ children: child })
    const found = { count: 0 }
    expect(shape(guest)).toEqual(markFooterStrict(shape(signedIn), found))
    expect(found.count).toBe(1)
    expect((guest as El).props.initialUser).toBeNull()
  })

  it('HomeContent gets the same lists and an empty favourite set, and only `guest` differs', async () => {
    h.deny = false
    const guest = (await GuestHomePage({ params })) as El
    const signedIn = (await HomePage()) as El
    expect(guest.type).toBe(HomeContent)
    expect(signedIn.type).toBe(HomeContent)
    expect((guest.props.featured as { id: string }[]).map((l) => l.id)).toEqual(['l4', 'l1'])
    expect((guest.props.latest as { id: string }[]).map((l) => l.id)).toEqual(['l4', 'l1', 'l2'])
    expect((guest.props.favoriteIds as Set<string>).size).toBe(0)
    expect(guest.props.guest).toBe(true)
    expect(signedIn.props.guest).toBe(false)
    expect(guest.props).toEqual({ ...signedIn.props, guest: true })
  })
})

// ── a failed read in the guest tree throws; the signed-in tree keeps main's empty rails ─────────────────────────────────────────────────────────────────────────
describe('a failed read is not cached for every guest (Task 1200 Revision 2 R2-2)', () => {
  it('[SEC-1200-GUEST-FAILED-READ-THROWS] GuestHomePage rejects when the featured read fails, and when the latest read fails', async () => {
    h.deny = false
    failingLimit(anonDb, 6)
    await expect(GuestHomePage({ params })).rejects.toBeDefined()
    anonDb = createFakeDb(seed())
    failingLimit(anonDb, 8)
    await expect(GuestHomePage({ params })).rejects.toBeDefined()
  })

  it('[SEC-1200-GUEST-FAILED-READ-THROWS] GuestLayout rejects when the settings read fails', async () => {
    h.deny = false
    h.settingsFail = true
    await expect(GuestLayout({ children: <p>child</p>, params })).rejects.toThrow('settings read failed')
  })

  it('the same reads, answered, render: no rejection without a failure', async () => {
    h.deny = false
    await expect(GuestHomePage({ params })).resolves.toBeDefined()
    await expect(GuestLayout({ children: <p>child</p>, params })).resolves.toBeDefined()
  })

  it('HomePage keeps main\'s empty rail when its read fails: the other rail arrives, nothing rejects', async () => {
    h.deny = false
    h.signedIn = true
    const sessionDb = createFakeDb(seed())
    failingLimit(sessionDb, 6)
    h.session = sessionDb.client
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const home = (await HomePage()) as El
    expect(home.type).toBe(HomeContent)
    expect(home.props.featured).toEqual([])
    expect((home.props.latest as { id: string }[]).map((l) => l.id)).toEqual(['l4', 'l1', 'l2'])
    expect(anonDb.log).toEqual([])
  })

  it('SiteLayout keeps main\'s frame when the settings read fails: it renders with the default site name', async () => {
    h.deny = false
    h.settingsFail = true
    const tree = (await SiteLayout({ children: <p>child</p> })) as El
    expect(tree.props.initialUser).toBeNull()
    expect(JSON.stringify(shape(tree))).toContain('Lero.al')
  })
})

// ── Revision 3 R3-1 (Review 2 F5): the footer and the metadata of the cached guest page throw on a failed read; the signed-in tree keeps main's defaults ─────────
describe('the footer and the metadata of the guest page are not cached with defaults (Task 1200 Revision 3 R3-1)', () => {
  const footerFailures = [
    ['the footer content read', 'footerContentFail', 'footer content read failed'],
    ['the footer settings read', 'footerSettingsFail', 'footer settings read failed'],
    ['the footer site name read', 'siteNameFail', 'site name read failed'],
  ] as const
  const DEFAULT_TITLE = 'Lero.al — Real estate marketplace in Albania'

  it.each(footerFailures)('[SEC-1200-GUEST-FAILED-READ-THROWS] GuestLayout rejects when %s fails: its Footer is strict', async (_name, flag, message) => {
    h.deny = false
    h[flag] = true
    await expect(walkAsync(await GuestLayout({ children: <p>child</p>, params }))).rejects.toThrow(message)
  })

  it.each(footerFailures)('SiteLayout renders the footer defaults of main when %s fails', async (_name, flag) => {
    h.deny = false
    h[flag] = true
    await expect(walkAsync(await SiteLayout({ children: <p>child</p> }))).resolves.toContain('Footer')
  })

  it.each(footerFailures)('Footer without `strict` renders the built-in footer when %s fails; with `strict` it rejects', async (_name, flag, message) => {
    h.deny = false
    h[flag] = true
    const footer = (await Footer({})) as El
    expect(footer.props.brand).toBeDefined()
    await expect(Footer({ strict: true })).rejects.toThrow(message)
  })

  it('Footer renders the same element with `strict` as without it when every read answers', async () => {
    h.deny = false
    expect(shape(await Footer({ strict: true }))).toEqual(shape(await Footer({})))
  })

  it('[SEC-1200-GUEST-FAILED-READ-THROWS] the metadata of the guest layout rejects when the settings read fails', async () => {
    h.deny = false
    h.settingsFail = true
    const { generateMetadata } = await import('../layout')
    await expect(generateMetadata({ params })).rejects.toThrow('settings read failed')
  })

  it('the metadata of the guest layout equals siteMetadata of the settings read, and an unknown language is Albanian', async () => {
    h.deny = false
    const { generateMetadata } = await import('../layout')
    const { siteMetadata } = await import('../../siteMetadata')
    expect(await generateMetadata({ params })).toEqual(siteMetadata('sq', {}))
    expect(await generateMetadata({ params: Promise.resolve({ locale: 'xx' }) })).toEqual(siteMetadata('sq', {}))
    expect(siteMetadata('en', { meta_title_en: ' Title ', meta_desc_en: ' Text ', favicon_url: '' })).toMatchObject({ title: 'Title', description: 'Text', icons: { icon: '/favicon.ico' } })
  })

  it('Task 1233 AC6: the metadata of the guest home gives openGraph.url = its canonical (the home page\'s, never /guest) and the image of the layout, with its size, type and alt text', async () => {
    h.deny = false
    const { generateMetadata: layoutMetadata } = await import('../layout')
    const parentMetadata = await layoutMetadata({ params })
    const parent = Promise.resolve(parentMetadata) as unknown as ResolvingMetadata
    const m = await guestHomeMetadata({ params }, parent)
    const canonical = localeAlternates('sq', '').canonical
    expect(m.alternates?.canonical).toBe(canonical)
    expect(canonical).not.toContain('/guest')
    expect(m.openGraph).toEqual({ ...parentMetadata.openGraph, url: canonical })
    expect((m.openGraph?.images as unknown[])[0]).toMatchObject({ width: 1200, height: 630, type: 'image/png', alt: DEFAULT_TITLE })
  })

  it('the (site) metadata keeps main\'s defaults when the settings read fails', async () => {
    h.deny = false
    h.settingsFail = true
    const { generateMetadata } = await import('../../(site)/layout')
    await expect(generateMetadata({ params })).resolves.toMatchObject({ title: DEFAULT_TITLE, icons: { icon: '/favicon.ico' } })
  })
})
