// @vitest-environment node
/**
 * Task 1224 AC3: the card of a listing is drawn only for an open listing, from its content, and is cached.
 *
 * `GET /<locale>/listings/<slug>/og.jpg` reads one row through the anon client (no session), answers 404 for anything a visitor may not open, fetches the cover and the logo
 * only from an address `isTrustedImageUrl` / `isBrandImageUrl` accepts (no redirect, 3 s) and passes them as `ArrayBuffer` sources, and draws the card with `ImageResponse`.
 * `next/og` is mocked to capture the element and the options; the element tree of plain host elements is read, nothing is rendered.
 * Threats of the kickoff: T1 (a closed listing), T2 (SSRF), T3 (denial of service), T4 (injection into the card), T5 (a personal answer in a shared cache).
 */
import { randomBytes } from 'node:crypto'
import sharp from 'sharp'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const og = vi.hoisted(() => ({ calls: [] as { element: unknown; options: { width: number; height: number } }[], png: new Uint8Array() }))
const db = vi.hoisted(() => ({
  created: 0,
  calls: [] as { method: string; args: unknown[] }[],
  result: { data: null as unknown, error: null as unknown },
}))
const settings = vi.hoisted(() => ({ values: {} as Record<string, string>, fail: false, getSetting: undefined as unknown as ReturnType<typeof vi.fn> }))
const forbidden = vi.hoisted(() => ({ cookies: vi.fn(), headers: vi.fn(), createClient: vi.fn() }))

vi.mock('next/og', () => ({
  ImageResponse: class {
    constructor(element: unknown, options: { width: number; height: number }) {
      og.calls.push({ element, options })
      // Task 1224 Revision 1: `ImageResponse` is a `Response` whose body is the PNG of the card (S16)
      return new Response(og.png, { status: 200, headers: { 'Content-Type': 'image/png' } }) as unknown as object
    }
  },
}))
vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => {
    db.created += 1
    const chain: Record<string, unknown> = {}
    for (const method of ['from', 'select', 'eq', 'in']) chain[method] = (...args: unknown[]) => { db.calls.push({ method, args }); return chain }
    chain.maybeSingle = async () => { db.calls.push({ method: 'maybeSingle', args: [] }); return db.result }
    return chain
  },
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: forbidden.createClient }))
vi.mock('next/headers', () => ({ cookies: forbidden.cookies, headers: forbidden.headers }))
vi.mock('@/modules/admin/lib/settings', () => {
  settings.getSetting = vi.fn(async (key: string, fallback: string) => (settings.fail ? fallback : (settings.values[key] ?? fallback)))
  return { getSetting: settings.getSetting }
})
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl')
  const { readFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  return {
    getTranslations: async ({ locale, namespace }: { locale: string; namespace: string }) =>
      createTranslator({ locale, namespace, timeZone: 'UTC', messages: JSON.parse(readFileSync(join(process.cwd(), 'messages', `${locale}.json`), 'utf-8')) }),
  }
})

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { GET } from '../route'
import { formatPrice } from '@/lib/formatters'

const CLOUD = 'lero'
const PHOTO = 'https://media.lero.al/0b6f5c8e-1c2d-4e3f-8a9b-0c1d2e3f4a5b/listings/1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d/full.webp'
const CLOUD_PHOTO = `https://res.cloudinary.com/${CLOUD}/image/upload/v1/owner/listings/p.jpg`
const CLOUD_PHOTO_FETCHED = `https://res.cloudinary.com/${CLOUD}/image/upload/w_1200,h_630,c_fill,g_auto,q_80,f_jpg/v1/owner/listings/p.jpg`
const LOGO = `https://res.cloudinary.com/${CLOUD}/image/upload/v1/Lero/logo.svg`
const LOGO_FETCHED = `https://res.cloudinary.com/${CLOUD}/image/upload/h_96,f_png/v1/Lero/logo.svg`
const CACHE_CARD = 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400'
const CACHE_404 = 'public, max-age=0, s-maxage=300'
const SELECT = 'title, status, expires_at, price, currency, listing_type, rooms, area_gross, area_net, location:locations(name_al, name_en), images:listing_images(url, is_cover, "order")'
const LOCALES = ['sq', 'en', 'uk', 'it'] as const
const MAX_PICTURE_BYTES = 1_048_576
const TITLE = 'Apartament 2+1 me pamje nga deti'

const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
/** the head of a PNG and nothing after it: it passes the signature check and is no image `sharp` can decode */
const pngBytes = (length = 32) => Uint8Array.from({ length }, (_, i) => PNG_HEAD[i] ?? 0)

/** Task 1224 (design change 1): real pictures, made with `sharp` (a 16 × 9 grey image in each format); the WebP is what the media host stores and `next/og` cannot draw */
const picture = { webp: new Uint8Array(), jpeg: new Uint8Array(), png: new Uint8Array() }
beforeAll(async () => {
  const base = () => sharp({ create: { width: 16, height: 9, channels: 3, background: '#888888' } })
  picture.webp = new Uint8Array(await base().webp().toBuffer())
  picture.jpeg = new Uint8Array(await base().jpeg().toBuffer())
  picture.png = new Uint8Array(await base().png().toBuffer())
  // Task 1224 Revision 1 (R1-1): the PNG `ImageResponse` answers, a 1200 × 630 image of random pixels, a photo-like worst case for a PNG
  cardPng = new Uint8Array(await sharp(randomBytes(1200 * 630 * 3), { raw: { width: 1200, height: 630, channels: 3 } }).png().toBuffer())
})
let cardPng = new Uint8Array()
const JPEG_HEAD = [0xff, 0xd8, 0xff]
const headOf = (value: unknown) => Array.from(new Uint8Array(value as ArrayBuffer).slice(0, 3))

type Row = Record<string, unknown>
const future = new Date(Date.now() + 30 * 86_400_000).toISOString()
const past = new Date(Date.now() - 86_400_000).toISOString()
function listing(overrides: Row = {}): Row {
  return {
    title: TITLE, status: 'active', expires_at: future, price: 65000, currency: 'EUR', listing_type: 'sale', rooms: 2, area_gross: 65, area_net: 58,
    location: { name_al: 'Durrës', name_en: 'Durres' }, images: [{ url: PHOTO, is_cover: true, order: 0 }],
    ...overrides,
  }
}

const fetchMock = vi.fn()
let fetchPlan: Record<string, () => Response | Promise<Response>> = {}

type El = { type: unknown; props: { children?: unknown; style?: Record<string, unknown>; src?: unknown } }
const isEl = (node: unknown): node is El => !!node && typeof node === 'object' && 'props' in node
function elements(node: unknown, acc: El[] = []): El[] {
  if (Array.isArray(node)) { node.forEach((n) => elements(n, acc)); return acc }
  if (isEl(node)) { acc.push(node); elements(node.props.children, acc) }
  return acc
}
function texts(node: unknown): string[] {
  if (typeof node === 'string' || typeof node === 'number') return [String(node)]
  if (Array.isArray(node)) return node.flatMap(texts)
  return isEl(node) ? texts(node.props.children) : []
}
const isArrayBuffer = (value: unknown) => Object.prototype.toString.call(value) === '[object ArrayBuffer]'

async function draw(locale = 'en', slug = 'apartament-1') {
  const response = await GET(new Request(`https://lero.test/${locale}/listings/${slug}/og.jpg`), { params: Promise.resolve({ locale, slug }) })
  const element = og.calls.at(-1)?.element
  return { response, element, texts: texts(element), images: elements(element).filter((e) => e.type === 'img'), all: elements(element) }
}
const fetchedUrls = () => fetchMock.mock.calls.map((call) => String(call[0]))

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME', CLOUD)
  og.calls.length = 0
  og.png = cardPng
  db.created = 0
  db.calls.length = 0
  db.result = { data: listing(), error: null }
  settings.values = {}
  settings.fail = false
  settings.getSetting.mockClear()
  forbidden.cookies.mockReset()
  forbidden.headers.mockReset()
  forbidden.createClient.mockReset()
  fetchPlan = {}
  fetchMock.mockReset()
  // by default the logo is a PNG and every other picture (the cover) is a WebP, as the media host stores it
  fetchMock.mockImplementation(async (url: string) => {
    if (fetchPlan[url]) return fetchPlan[url]()
    return url === LOGO_FETCHED ? new Response(picture.png, { status: 200, headers: { 'content-type': 'image/png' } }) : new Response(picture.webp, { status: 200, headers: { 'content-type': 'image/webp' } })
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('Task 1224 AC3 — an open listing is drawn from its content and cached', () => {
  it.each(LOCALES)('%s: 200, the cache header of the kickoff, 1200×630, and the title, the price, the deal type and the line of the parts in that language', async (locale) => {
    const messages = JSON.parse(readFileSync(join(process.cwd(), 'messages', `${locale}.json`), 'utf-8')) as { listing: Record<string, string> }
    const { response, texts: shown } = await draw(locale)
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe(CACHE_CARD)
    expect(og.calls).toHaveLength(1)
    expect(og.calls[0].options).toMatchObject({ width: 1200, height: 630 })
    expect(shown).toContain(TITLE)
    expect(shown).toContain(formatPrice(65000, 'EUR', locale))
    expect(shown).toContain(messages.listing.sale)
    expect(shown).toContain(`2 ${messages.listing.rooms} · 65 m² · ${locale === 'sq' ? 'Durrës' : 'Durres'}`)
  })

  it('a rented listing carries the rent label; the net area stands in for a missing gross area', async () => {
    db.result = { data: listing({ listing_type: 'rent', status: 'rented', area_gross: null, area_net: 58 }), error: null }
    const { texts: shown } = await draw('en')
    expect(shown).toContain('For rent')
    expect(shown).toContain('2 Rooms · 58 m² · Durres')
  })

  // Task 1272 (owner, 2026-12-31): the word follows the number
  it('a listing of one room says one room', async () => {
    db.result = { data: listing({ rooms: 1 }), error: null }
    expect((await draw('en')).texts).toContain('1 Room · 65 m² · Durres')
  })

  it('[T4] a title with markup is a text node, never an element', async () => {
    const title = '<script>alert(1)</script><img src=x onerror=alert(1)>'
    db.result = { data: listing({ title }), error: null }
    const { texts: shown, all } = await draw('en')
    expect(shown).toContain(title)
    expect(all.some((e) => e.type === 'script')).toBe(false)
    expect(all.filter((e) => e.type === 'img').every((e) => isArrayBuffer(e.props.src))).toBe(true)
  })

  it('a listing with no rooms, no area and no location shows only the deal type, the title and the price (and the name of the site)', async () => {
    db.result = { data: listing({ rooms: null, area_gross: null, area_net: null, location: null }), error: null }
    const { texts: shown } = await draw('en')
    expect(shown).toEqual(['For sale', 'Lero.al', TITLE, formatPrice(65000, 'EUR', 'en')])
  })

  it('a location array of the database client is read as its first item; a missing English name falls back to the Albanian one', async () => {
    db.result = { data: listing({ location: [{ name_al: 'Vlorë', name_en: null }] }), error: null }
    expect((await draw('en')).texts).toContain('2 Rooms · 65 m² · Vlorë')
  })

  it('the card has the cover over the whole card, then the logo; every picture is an ArrayBuffer', async () => {
    settings.values = { logo_url: LOGO }
    const { images, texts: shown } = await draw('en')
    expect(images).toHaveLength(2)
    expect(images.every((e) => isArrayBuffer(e.props.src))).toBe(true)
    expect(images[0].props.style).toMatchObject({ objectFit: 'cover' })
    expect(shown).not.toContain('Lero.al')
  })

  it('every element with more than one child is a flex box (the renderer refuses anything else)', async () => {
    settings.values = { logo_url: LOGO }
    const { all } = await draw('en')
    for (const e of all) {
      const count = Array.isArray(e.props.children) ? e.props.children.filter((c) => c !== null && c !== false && c !== undefined).length : 1
      if (typeof e.type === 'string' && e.type !== 'img' && count > 1) expect(e.props.style?.display, String(e.type)).toBe('flex')
      expect(JSON.stringify(e.props.style ?? {})).not.toContain('grid')
    }
  })

  it('[T1] one read through the anon client: the public statuses of the address, and nothing is read from a session', async () => {
    await draw('en', 'apartament-1')
    expect(db.created).toBe(1)
    expect(db.calls).toEqual([
      { method: 'from', args: ['listings'] },
      { method: 'select', args: [SELECT] },
      { method: 'eq', args: ['slug', 'apartament-1'] },
      { method: 'in', args: ['status', ['active', 'sold', 'rented']] },
      { method: 'maybeSingle', args: [] },
    ])
  })

  it('[T5] no cookie, no header and no session client is touched', async () => {
    settings.values = { logo_url: LOGO }
    await draw('en')
    expect(forbidden.cookies).not.toHaveBeenCalled()
    expect(forbidden.headers).not.toHaveBeenCalled()
    expect(forbidden.createClient).not.toHaveBeenCalled()
  })

  it('a sold listing is drawn whatever its expiry; the cover is the first photo of the order when no flag is set', async () => {
    db.result = { data: listing({ status: 'sold', expires_at: past, images: [{ url: CLOUD_PHOTO, is_cover: false, order: 2 }, { url: PHOTO, is_cover: false, order: 1 }] }), error: null }
    const { response } = await draw('en')
    expect(response.status).toBe(200)
    expect(fetchedUrls()).toEqual([PHOTO])
  })

  it('[R1-1] the answer is a JPEG under 600 000 bytes (WhatsApp), made from a PNG that is larger than that', async () => {
    // the premise: the PNG the renderer answers is over the limit, so only the encode can bring the answer under it
    expect(og.png.byteLength).toBeGreaterThan(600_000)
    const { response } = await draw('en')
    const body = new Uint8Array(await response.arrayBuffer())
    expect(response.status).toBe(200)
    expect(Array.from(body.slice(0, 3))).toEqual(JPEG_HEAD)
    expect(response.headers.get('Content-Type')).toBe('image/jpeg')
    expect(body.byteLength).toBeLessThan(600_000)
    expect(response.headers.get('Cache-Control')).toBe(CACHE_CARD)
    const meta = await sharp(Buffer.from(body)).metadata()
    expect({ format: meta.format, width: meta.width, height: meta.height }).toEqual({ format: 'jpeg', width: 1200, height: 630 })
  })

  it.each([
    ['an empty body', new Uint8Array()],
    ['the head of a PNG and nothing after it', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])],
  ])('[R1-1] a PNG that cannot be encoded (%s) is a 404 with the short cache, never the PNG', async (_name, bytes) => {
    og.png = bytes
    const { response } = await draw('en')
    expect(response.status).toBe(404)
    expect(response.headers.get('Cache-Control')).toBe(CACHE_404)
    expect(response.headers.get('Content-Type')).not.toBe('image/png')
    expect((await response.arrayBuffer()).byteLength).toBe(0)
  })
})

describe('Task 1224 AC3 — a listing a visitor may not open is a 404', () => {
  async function expectNotFound(locale: string, slug: string) {
    const response = await GET(new Request('https://lero.test/x/og.jpg'), { params: Promise.resolve({ locale, slug }) })
    expect(response.status).toBe(404)
    expect(response.headers.get('Cache-Control')).toBe(CACHE_404)
    expect(og.calls).toHaveLength(0)
  }

  it.each(['xx', '', 'SQ', 'sq/..', 'default'])('[T3] the language %j is not one of the site\'s: 404 before any read or fetch', async (locale) => {
    await expectNotFound(locale, 'apartament-1')
    expect(db.created).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each(['?x=1', '?v=2&x=3'])('[R1-2] an address with the query string %j is 404 before any read or fetch, so a changed query is not a new cache key that draws a card', async (query) => {
    const response = await GET(new Request(`https://lero.test/en/listings/apartament-1/og.jpg${query}`), { params: Promise.resolve({ locale: 'en', slug: 'apartament-1' }) })
    expect(response.status).toBe(404)
    expect(response.headers.get('Cache-Control')).toBe(CACHE_404)
    expect(og.calls).toHaveLength(0)
    expect(db.created).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('[T3] a slug of 301 characters is 404 before any read or fetch; one of 300 is read', async () => {
    await expectNotFound('en', 'a'.repeat(301))
    expect(db.created).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
    expect((await draw('en', 'a'.repeat(300))).response.status).toBe(200)
    expect(db.created).toBe(1)
  })

  it('[T1] no row is a 404', async () => {
    db.result = { data: null, error: null }
    await expectNotFound('en', 'missing')
    expect(db.created).toBe(1)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('[T1] a read error is a 404, never a card', async () => {
    db.result = { data: listing(), error: { code: 'PGRST000', message: 'down' } }
    await expectNotFound('en', 'apartament-1')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('[T1] an active listing past its expiry, and one with no expiry, is a 404', async () => {
    for (const expires_at of [past, null]) {
      db.result = { data: listing({ expires_at }), error: null }
      await expectNotFound('en', 'apartament-1')
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('[T1] a row of a status the address does not open is a 404, whatever the database answered', async () => {
    for (const status of ['archived', 'pending', 'inactive', 'expired']) {
      db.result = { data: listing({ status }), error: null }
      await expectNotFound('en', 'apartament-1')
    }
  })
})

describe('Task 1224 AC3 — the pictures are fetched only from checked addresses, with no redirect and a time limit', () => {
  it('[T2] the cover and the logo are fetched with redirect "error" and an abort signal; a Cloudinary address gets its crop, the logo its height and format', async () => {
    db.result = { data: listing({ images: [{ url: CLOUD_PHOTO, is_cover: true, order: 0 }] }), error: null }
    settings.values = { logo_url: LOGO }
    await draw('en')
    expect(fetchedUrls().sort()).toEqual([CLOUD_PHOTO_FETCHED, LOGO_FETCHED].sort())
    for (const call of fetchMock.mock.calls) {
      expect(call[1]).toMatchObject({ redirect: 'error' })
      expect(call[1].signal).toBeInstanceOf(AbortSignal)
    }
    expect(settings.getSetting).toHaveBeenCalledWith('logo_url', '')
  })

  it('[SEC-BRAND-MEDIA-ALLOW] a logo of the brand folder on the media host is fetched at its own address and drawn', async () => {
    const logo = 'https://media.lero.al/general-media/logotype/logo.png'
    db.result = { data: listing({ images: [] }), error: null }
    settings.values = { logo_url: logo }
    const { images, texts: shown } = await draw('en')
    expect(fetchedUrls()).toEqual([logo])
    expect(images).toHaveLength(1)
    expect(shown).not.toContain('Lero.al')
  })

  it('[Task 1250 R1-1] a WebP logo of the brand folder reaches the renderer as a PNG, at most 96px high and never enlarged', async () => {
    const logo = 'https://media.lero.al/general-media/logotype/logo.webp'
    db.result = { data: listing({ images: [] }), error: null }
    settings.values = { logo_url: logo }
    for (const [height, drawn] of [[200, 96], [40, 40]]) {
      const webp = new Uint8Array(await sharp({ create: { width: height * 2, height, channels: 4, background: { r: 136, g: 136, b: 136, alpha: 0.5 } } }).webp().toBuffer())
      og.calls.length = 0
      fetchPlan = { [logo]: () => new Response(webp, { status: 200 }) }
      const { images } = await draw('en')
      expect(images, `${height}px`).toHaveLength(1)
      const meta = await sharp(Buffer.from(images[0].props.src as ArrayBuffer)).metadata()
      expect({ format: meta.format, width: meta.width, height: meta.height, hasAlpha: meta.hasAlpha }, `${height}px`).toEqual({ format: 'png', width: drawn * 2, height: drawn, hasAlpha: true })
    }
  })

  it('[Task 1250 R1-1] a logo that begins like a WebP and cannot be decoded gives the name of the site, never an empty badge', async () => {
    const logo = 'https://media.lero.al/general-media/logotype/logo.webp'
    db.result = { data: listing({ images: [] }), error: null }
    settings.values = { logo_url: logo }
    fetchPlan = { [logo]: () => new Response(Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]), { status: 200 }) }
    const { response, images, texts: shown } = await draw('en')
    expect(response.status).toBe(200)
    expect(fetchedUrls()).toEqual([logo])
    expect(images).toHaveLength(0)
    expect(shown).toContain('Lero.al')
  })

  it('[Task 1250 R1-2] a brand file of the media host whose path holds /upload/ is fetched as saved, with no Cloudinary transform', async () => {
    const logo = 'https://media.lero.al/general-media/upload/logo.png'
    db.result = { data: listing({ images: [] }), error: null }
    settings.values = { logo_url: logo }
    await draw('en')
    expect(fetchedUrls()).toEqual([logo])
  })

  it.each([
    'https://evil.example/x.png',
    'http://media.lero.al/0b6f5c8e-1c2d-4e3f-8a9b-0c1d2e3f4a5b/listings/1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d/full.webp',
    'https://169.254.169.254/latest/meta-data',
    'https://res.cloudinary.com/another-cloud/image/upload/v1/x.png',
    'https://user:pass@media.lero.al/0b6f5c8e-1c2d-4e3f-8a9b-0c1d2e3f4a5b/listings/1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d/full.webp',
    'javascript:alert(1)',
    '',
  ])('[T2] an untrusted cover %j is not fetched; the card is still drawn', async (url) => {
    db.result = { data: listing({ images: [{ url, is_cover: true, order: 0 }] }), error: null }
    const { response, images } = await draw('en')
    expect(response.status).toBe(200)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(images).toHaveLength(0)
  })

  it.each([
    `http://res.cloudinary.com/${CLOUD}/image/upload/v1/logo.svg`,
    'https://res.cloudinary.com/another-cloud/image/upload/v1/logo.svg',
    'https://media.lero.al/0b6f5c8e-1c2d-4e3f-8a9b-0c1d2e3f4a5b/listings/1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d/full.webp',
    'https://evil.example/logo.png',
    `https://user:pass@res.cloudinary.com/${CLOUD}/image/upload/logo.svg`,
  ])('[T2] an untrusted logo %j is not fetched; the card shows the name of the site', async (url) => {
    db.result = { data: listing({ images: [] }), error: null }
    settings.values = { logo_url: url }
    const { response, texts: shown } = await draw('en')
    expect(response.status).toBe(200)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(shown).toContain('Lero.al')
  })

  it('[T3] a fetch that rejects, a 500, a redirect refused and a body that is not an image each draw the card without that picture, with status 200', async () => {
    settings.values = { logo_url: LOGO }
    const failures: (() => Response | Promise<Response>)[] = [
      () => { throw new TypeError('fetch failed') },
      () => new Response('nope', { status: 500 }),
      () => new Response('', { status: 404 }),
      () => new Response('<html>not an image</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
      () => new Response(pngBytes(MAX_PICTURE_BYTES + 1), { status: 200, headers: { 'content-type': 'image/png' } }),
      () => new Response(pngBytes(), { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(MAX_PICTURE_BYTES + 1) } }),
    ]
    for (const failure of failures) {
      og.calls.length = 0
      fetchPlan = { [PHOTO]: failure, [LOGO_FETCHED]: failure }
      const { response, images, texts: shown } = await draw('en')
      expect(response.status).toBe(200)
      expect(images).toHaveLength(0)
      expect(shown).toContain('Lero.al')
      expect(shown).toContain(TITLE)
    }
  })

  it('[design change 1] a WebP cover, a JPEG cover and a PNG cover each reach the card as a JPEG of the card\'s size; the logo stays a PNG', async () => {
    settings.values = { logo_url: LOGO }
    for (const [kind, bytes] of [['webp', picture.webp], ['jpeg', picture.jpeg], ['png', picture.png]] as const) {
      og.calls.length = 0
      fetchPlan = { [PHOTO]: () => new Response(bytes, { status: 200 }) }
      const { images, response } = await draw('en')
      expect(response.status, kind).toBe(200)
      expect(images, kind).toHaveLength(2)
      expect(headOf(images[0].props.src), `${kind} cover`).toEqual(JPEG_HEAD)
      expect(headOf(images[1].props.src), 'logo').toEqual(PNG_HEAD.slice(0, 3))
      const meta = await sharp(Buffer.from(images[0].props.src as ArrayBuffer)).metadata()
      expect({ format: meta.format, width: meta.width, height: meta.height }, kind).toEqual({ format: 'jpeg', width: 1200, height: 630 })
    }
  })

  it('[design change 1] bytes that carry the signature of an image and are none draw the card without the cover, with status 200; the logo stays', async () => {
    settings.values = { logo_url: LOGO }
    for (const bytes of [pngBytes(), pngBytes(4096), Uint8Array.from([0xff, 0xd8, 0xff, 0x00, 0x01]), Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])]) {
      og.calls.length = 0
      fetchPlan = { [PHOTO]: () => new Response(bytes, { status: 200 }) }
      const { images, response } = await draw('en')
      expect(response.status).toBe(200)
      expect(images).toHaveLength(1)
      expect(headOf(images[0].props.src)).toEqual(PNG_HEAD.slice(0, 3))
    }
  })

  it('one failed picture does not take the other with it', async () => {
    settings.values = { logo_url: LOGO }
    fetchPlan = { [PHOTO]: () => new Response('', { status: 500 }) }
    const { images, texts: shown } = await draw('en')
    expect(images).toHaveLength(1)
    expect(shown).not.toContain('Lero.al')
  })

  it('a failed settings read gives the name of the site and no logo fetch', async () => {
    settings.fail = true
    settings.values = { logo_url: LOGO }
    const { response, texts: shown } = await draw('en')
    expect(response.status).toBe(200)
    expect(shown).toContain('Lero.al')
    expect(fetchedUrls()).toEqual([PHOTO])
  })
})
