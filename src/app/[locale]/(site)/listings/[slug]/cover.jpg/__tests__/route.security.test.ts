// @vitest-environment node
/**
 * Task 1277 Revision 1 (owner, 2026-12-31: the price letter shows the listing's card). `GET /<locale>/listings/<slug>/cover.jpg` is the picture of that card: the listing's cover as a
 * JPEG, which every mail program draws (the media host stores WebP as often as JPEG). The address is public and reads no session.
 *  - [SEC-1277-LETTER-COVER-ALLOW] an open listing gives its cover, cut to the card's size, from a trusted address only, with no redirect and a time limit.
 *  - [SEC-1277-LETTER-COVER-DENY] a listing a visitor may not open, an address that is not trusted, and anything that is not a picture give a 404 and no bytes.
 * The route runs; the database and `fetch` are doubles, `sharp` is real. Every value is synthetic.
 */
import sharp from 'sharp'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ calls: [] as { method: string; args: unknown[] }[], result: { data: null as unknown, error: null as unknown } }))
const forbidden = vi.hoisted(() => ({ cookies: vi.fn(), headers: vi.fn(), createClient: vi.fn() }))

vi.mock('@/lib/supabase/anon', () => ({
  createAnonClient: () => {
    const chain: Record<string, unknown> = {}
    for (const method of ['from', 'select', 'eq', 'in']) chain[method] = (...args: unknown[]) => { db.calls.push({ method, args }); return chain }
    chain.maybeSingle = async () => db.result
    return chain
  },
}))
vi.mock('@/lib/supabase/server', () => ({ createClient: forbidden.createClient }))
vi.mock('next/headers', () => ({ cookies: forbidden.cookies, headers: forbidden.headers }))

import { GET } from '../route'

const CLOUD = 'lero'
const PHOTO = 'https://media.lero.al/0b6f5c8e-1c2d-4e3f-8a9b-0c1d2e3f4a5b/listings/1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d/full.webp'
const CLOUD_PHOTO = `https://res.cloudinary.com/${CLOUD}/image/upload/v1/owner/listings/p.jpg`
// the picture the site's listing card shows: the small `thumb` object of the media host, and the card's crop of a Cloudinary photo
const THUMB = PHOTO.replace('/full.webp', '/thumb.webp')
const CLOUD_PHOTO_FETCHED = `https://res.cloudinary.com/${CLOUD}/image/upload/w_800,h_600,c_fill,g_auto,f_auto,q_auto,dpr_auto/v1/owner/listings/p.jpg`
const CACHE_PICTURE = 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400'
const CACHE_404 = 'public, max-age=0, s-maxage=300'
const MAX_PICTURE_BYTES = 1_048_576

let webp = new Uint8Array()
beforeAll(async () => {
  webp = new Uint8Array(await sharp({ create: { width: 1920, height: 1080, channels: 3, background: '#888888' } }).webp().toBuffer())
})

const future = new Date(Date.now() + 30 * 86_400_000).toISOString()
const past = new Date(Date.now() - 86_400_000).toISOString()
const listing = (overrides: Record<string, unknown> = {}) => ({ status: 'active', expires_at: future, images: [{ url: PHOTO, is_cover: true, order: 0 }], ...overrides })

const fetchMock = vi.fn()
const get = (locale = 'sq', slug = 'apartament-1', query = '') =>
  GET(new Request(`https://lero.test/${locale}/listings/${slug}/cover.jpg${query}`), { params: Promise.resolve({ locale, slug }) })

async function expectNotFound(response: Response) {
  expect(response.status).toBe(404)
  expect(response.headers.get('Cache-Control')).toBe(CACHE_404)
  expect((await response.arrayBuffer()).byteLength).toBe(0)
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME', CLOUD)
  db.calls.length = 0
  db.result = { data: listing(), error: null }
  forbidden.cookies.mockReset()
  forbidden.headers.mockReset()
  forbidden.createClient.mockReset()
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => new Response(webp, { status: 200, headers: { 'content-type': 'image/webp' } }))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('the cover of an open listing', () => {
  it('[SEC-1277-LETTER-COVER-ALLOW] is a JPEG of 640 by 480, the shape of the site\'s card, from the WebP thumb the media host stores, cached', async () => {
    const response = await get()
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('image/jpeg')
    expect(response.headers.get('Cache-Control')).toBe(CACHE_PICTURE)
    const meta = await sharp(Buffer.from(await response.arrayBuffer())).metadata()
    expect({ format: meta.format, width: meta.width, height: meta.height }).toEqual({ format: 'jpeg', width: 640, height: 480 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toBe(THUMB)
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: 'error' })
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal)
  })

  it('[SEC-1277-LETTER-COVER-ALLOW] one read through the anon client, of the statuses an address opens, and no session', async () => {
    await get()
    expect(db.calls).toEqual([
      { method: 'from', args: ['listings'] },
      { method: 'select', args: ['status, expires_at, images:listing_images(url, is_cover, "order")'] },
      { method: 'eq', args: ['slug', 'apartament-1'] },
      { method: 'in', args: ['status', ['active', 'sold', 'rented']] },
    ])
    expect(forbidden.cookies).not.toHaveBeenCalled()
    expect(forbidden.headers).not.toHaveBeenCalled()
    expect(forbidden.createClient).not.toHaveBeenCalled()
  })

  it('[SEC-1277-LETTER-COVER-ALLOW] with no flagged photo the first of the order is taken; a Cloudinary photo goes through its transform', async () => {
    db.result = { data: listing({ images: [{ url: PHOTO, is_cover: false, order: 2 }, { url: CLOUD_PHOTO, is_cover: false, order: 1 }] }), error: null }
    expect((await get()).status).toBe(200)
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([CLOUD_PHOTO_FETCHED])
  })
})

describe('nothing else is answered', () => {
  it.each([['xx', 'apartament-1', ''], ['sq', 'a'.repeat(301), ''], ['sq', 'apartament-1', '?x=1']])(
    '[SEC-1277-LETTER-COVER-DENY] the address %s/%s%s is refused before any read or fetch', async (locale, slug, query) => {
      await expectNotFound(await get(locale, slug, query))
      expect(db.calls).toEqual([])
      expect(fetchMock).not.toHaveBeenCalled()
    })

  it.each([
    ['no row', { data: null, error: null }],
    ['a read error', { data: listing(), error: { code: 'PGRST000' } }],
    ['an archived listing', { data: listing({ status: 'archived' }), error: null }],
    ['a pending listing', { data: listing({ status: 'pending' }), error: null }],
    ['an inactive listing', { data: listing({ status: 'inactive' }), error: null }],
    ['an expired active listing', { data: listing({ expires_at: past }), error: null }],
    ['a listing with no photo', { data: listing({ images: [] }), error: null }],
    ['a photo of another host', { data: listing({ images: [{ url: 'https://evil.example/x.jpg', is_cover: true, order: 0 }] }), error: null }],
    ['a photo at a private address', { data: listing({ images: [{ url: 'https://169.254.169.254/latest/meta-data', is_cover: true, order: 0 }] }), error: null }],
  ])('[SEC-1277-LETTER-COVER-DENY] %s gives no picture and no fetch', async (_what, result) => {
    db.result = result
    await expectNotFound(await get())
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['a fetch that fails', () => { throw new TypeError('fetch failed') }],
    ['an answer of 500', () => new Response('no', { status: 500 })],
    ['a body that is no image', () => new Response('<html></html>', { status: 200 })],
    ['a body over the limit', () => new Response(new Uint8Array(MAX_PICTURE_BYTES + 1), { status: 200 })],
    ['the head of a PNG and nothing after it', () => new Response(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]), { status: 200 })],
  ])('[SEC-1277-LETTER-COVER-DENY] %s gives no picture', async (_what, answer) => {
    fetchMock.mockImplementation(async () => answer())
    await expectNotFound(await get())
  })

  // the two size limits of a fetched picture: each case is a picture `sharp` can draw, so only its own limit refuses it
  it.each([
    ['a picture over the limit that declares no length', () => {
      const padded = new Uint8Array(MAX_PICTURE_BYTES + 1)
      padded.set(webp)
      return new Response(padded, { status: 200 })
    }],
    ['a small picture that declares a length over the limit', () => new Response(webp, { status: 200, headers: { 'content-length': String(MAX_PICTURE_BYTES + 1) } })],
  ])('[SEC-1277-LETTER-COVER-DENY] %s gives no picture', async (_what, answer) => {
    fetchMock.mockImplementation(async () => answer())
    await expectNotFound(await get())
  })
})
