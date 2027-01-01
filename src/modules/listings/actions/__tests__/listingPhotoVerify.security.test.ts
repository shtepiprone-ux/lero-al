// @vitest-environment node
/**
 * Task 1038 (AC4): `createListing` and `updateListing` read an R2 photo back before they attach it.
 *  - SEC-PHOTO-VERIFY: an R2 photo whose `full` or `thumb` object is missing, larger than 819 200 bytes, of a type other than the extension's, or whose first bytes are not that
 *    image, is refused with `images_invalid`, and NOTHING is written (no listing, no image row, no status move, no delete).
 *  - SEC-1245-PHOTO-LOCATION: a photo that says where it was taken (sent past the page, which takes it off) is refused the same way; other camera or browser fields are no reason to refuse.
 *  - A photo already on the listing is not read again; a Cloudinary photo is not read at all; an unreadable R2 (the read throws) refuses (fail closed).
 * The code under test is the real actions, `verifyListingPhoto` and the address rule. The doubles are the session, the database and the two R2 reads (`headObject`, `readHead`). Synthetic values.
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import sharp from 'sharp'
import { createFakeDb } from '@/tests/fakeSupabase'

let db = createFakeDb()
let currentUser: { id: string } | null = null
let role: string | null = 'user'
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: (t: string) => (t === 'users' ? { select: () => ({ eq: () => ({ single: async () => ({ data: role ? { role } : null }) }) }) } : db.from(t)),
  }),
}))
vi.mock('@/lib/auth/server', () => ({ getUser: async () => currentUser }))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (t: string) => (t === 'users' ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: role ? { role, status: 'active', suspended_until: null, deleted_at: null } : null, error: null }) }) }) } : db.from(t)),
  }),
}))
vi.mock('@/lib/auth/blockCheck', () => ({ getBlockedError: async () => null }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), updateTag: vi.fn() }))
vi.mock('@/modules/listings/actions/applyListingTransition', () => ({ applyListingTransitionByStatus: vi.fn(async (id: string, to: string) => ({ ok: true, nextStatus: to, listingId: id })) }))
vi.mock('@/lib/media/listingPhoto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/media/listingPhoto')>()),
  deleteListingPhotos: vi.fn(async () => ({ removed: 0, kept: 0, dryRun: false, failed: 0, purge: 'not_run', errors: [] })),
}))
vi.mock('@/modules/listings/validations', () => ({ listingSchema: { safeParse: (p: Record<string, unknown>) => { const { images: _images, ...rest } = p; return { success: true, data: rest } } } }))

const store = vi.hoisted(() => ({
  heads: new Map<string, { contentLength: number; contentType: string | null } | null>(),
  bytes: new Map<string, Uint8Array>(),
  headCalls: [] as string[],
  readCalls: [] as string[],
  headThrows: false,
}))
vi.mock('@/lib/media/r2', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/media/r2')>()),
  headObject: vi.fn(async (key: string) => { store.headCalls.push(key); if (store.headThrows) throw new Error('R2 unreachable'); return store.heads.get(key) ?? null }),
  readHead: vi.fn(async (key: string) => { store.readCalls.push(key); const b = store.bytes.get(key); if (!b) throw new Error('missing'); return b }),
}))

import { createListing } from '../createListing'
import { updateListing } from '../updateListing'

const UUID1 = '44444444-4444-4444-8444-444444444441'
const UUID2 = '44444444-4444-4444-8444-444444444442'
/** real photos: the check reads the metadata of each */
const drawn = () => sharp({ create: { width: 3, height: 2, channels: 3, background: '#c03020' } })
const WEBP = new Uint8Array(await drawn().webp().toBuffer())
const JPEG = new Uint8Array(await drawn().jpeg().toBuffer())
const HTML = new TextEncoder().encode('<html><script>alert(1)</script>')
const key = (owner: string, uuid: string, name: 'full' | 'thumb', ext = 'webp') => `${owner}/listings/${uuid}/${name}.${ext}`
const photo = (owner: string, uuid: string, n: number, ext = 'webp') => ({ url: `https://media.lero.al/${owner}/listings/${uuid}/full.${ext}`, is_cover: n === 0, order: n })
/** both objects of a good photo */
function stock(owner: string, uuid: string, ext = 'webp') {
  const type = ext === 'webp' ? 'image/webp' : 'image/jpeg'
  for (const name of ['full', 'thumb'] as const) {
    store.heads.set(key(owner, uuid, name, ext), { contentLength: 50_000, contentType: type })
    store.bytes.set(key(owner, uuid, name, ext), ext === 'webp' ? WEBP : JPEG)
  }
}
const base = { title: 'Flat in Tirana', price: 90000, currency: 'EUR' }
// Task 1278: a create request carries the id the form made; a photo of the new path lies in the folder of that listing
const NEW_ID = '55555555-5555-4555-8555-555555555555'
const newBase = { ...base, id: NEW_ID }
const listingPhoto = (owner: string, listing: string, uuid: string) => ({ url: `https://media.lero.al/${owner}/${listing}/${uuid}/full.webp`, is_cover: true, order: 0 })
/** both objects of a good photo of the new path */
function stockListing(owner: string, listing: string, uuid: string) {
  for (const name of ['full', 'thumb'] as const) {
    store.heads.set(`${owner}/${listing}/${uuid}/${name}.webp`, { contentLength: 50_000, contentType: 'image/webp' })
    store.bytes.set(`${owner}/${listing}/${uuid}/${name}.webp`, WEBP)
  }
}
const writes = () => db.log.filter((l) => l.op !== 'select')

const ENV = { R2_PUBLIC_URL: 'https://media.lero.al', R2_ENDPOINT: 'https://a.r2.cloudflarestorage.com', R2_BUCKET_NAME: 'b', R2_ACCESS_KEY_ID: 'k', R2_SECRET_ACCESS_KEY: 's', NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME: 'lero-cloud' } as Record<string, string>
const saved: Record<string, string | undefined> = {}

beforeEach(() => {
  for (const [name, value] of Object.entries(ENV)) { saved[name] = process.env[name]; process.env[name] = value }
  store.heads.clear(); store.bytes.clear(); store.headCalls = []; store.readCalls = []; store.headThrows = false
  db = createFakeDb({
    listings: [{ id: 'l-a', slug: 'a-listing', user_id: 'user-a', status: 'active', price: 1, price_old: null, currency: 'EUR', title: 'A' }],
    listing_images: [{ id: 'img-1', listing_id: 'l-a', url: `https://media.lero.al/user-a/listings/${UUID1}/full.webp`, is_cover: true, order: 0 }],
  })
  currentUser = { id: 'user-b' }
  role = 'user'
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  for (const name of Object.keys(ENV)) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name] }
  vi.restoreAllMocks()
})

describe('createListing reads an R2 photo back', () => {
  it('[SEC-PHOTO-VERIFY] a photo whose two objects are good is attached; both objects were read', async () => {
    stock('user-b', UUID1)
    const res = await createListing({ ...newBase, images: [photo('user-b', UUID1, 0)] } as never)
    expect('slug' in res).toBe(true)
    expect(store.headCalls.sort()).toEqual([key('user-b', UUID1, 'full'), key('user-b', UUID1, 'thumb')].sort())
    expect(db.tables.listing_images).toHaveLength(2)   // the fixture row plus the new one
  })

  it('[SEC-PHOTO-VERIFY] a JPEG photo (full.jpg, thumb.jpg, image/jpeg, JPEG bytes) is attached', async () => {
    stock('user-b', UUID1, 'jpg')
    expect('slug' in (await createListing({ ...newBase, images: [photo('user-b', UUID1, 0, 'jpg')] } as never))).toBe(true)
  })

  it.each([
    ['the full object is missing', (o: string) => store.heads.delete(key(o, UUID1, 'full'))],
    ['the thumb object is missing', (o: string) => store.heads.delete(key(o, UUID1, 'thumb'))],
    ['the full object is 819201 bytes', (o: string) => store.heads.set(key(o, UUID1, 'full'), { contentLength: 819_201, contentType: 'image/webp' })],
    ['the thumb object is 819201 bytes', (o: string) => store.heads.set(key(o, UUID1, 'thumb'), { contentLength: 819_201, contentType: 'image/webp' })],
    ['the full object is empty', (o: string) => store.heads.set(key(o, UUID1, 'full'), { contentLength: 0, contentType: 'image/webp' })],
    ['the full object is stored as image/png', (o: string) => store.heads.set(key(o, UUID1, 'full'), { contentLength: 100, contentType: 'image/png' })],
    ['the thumb object is stored as image/jpeg but the extension is webp', (o: string) => store.heads.set(key(o, UUID1, 'thumb'), { contentLength: 100, contentType: 'image/jpeg' })],
    ['the full object is stored as text/html', (o: string) => store.heads.set(key(o, UUID1, 'full'), { contentLength: 100, contentType: 'text/html' })],
    ['the full object has no content type', (o: string) => store.heads.set(key(o, UUID1, 'full'), { contentLength: 100, contentType: null })],
    ['the full bytes are an HTML page declared as image/webp', (o: string) => store.bytes.set(key(o, UUID1, 'full'), HTML)],
    ['the thumb bytes are JPEG while the type and extension are webp', (o: string) => store.bytes.set(key(o, UUID1, 'thumb'), JPEG)],
    ['the full bytes are empty', (o: string) => store.bytes.set(key(o, UUID1, 'full'), new Uint8Array())],
    ['the full bytes are only the first bytes of a WebP', (o: string) => store.bytes.set(key(o, UUID1, 'full'), WEBP.slice(0, 16))],
  ])('[SEC-PHOTO-VERIFY] %s: images_invalid and nothing is written', async (_label, spoil) => {
    stock('user-b', UUID1)
    spoil('user-b')
    const res = await createListing({ ...newBase, images: [photo('user-b', UUID1, 0)] } as never)
    expect(res).toEqual({ error: 'images_invalid' })
    expect(writes()).toEqual([])
  })

  const GPS = { IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '41/1 19/1 39/1', GPSLongitudeRef: 'E', GPSLongitude: '19/1 49/1 8/1' } }
  const XMP = (inside: string) => `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:exif="http://ns.adobe.com/exif/1.0/" ${inside}/></rdf:RDF></x:xmpmeta>`

  it.each([
    ['full.webp with a GPS position in its EXIF', 'webp', 'full', () => drawn().withExif(GPS).webp()],
    ['thumb.webp with a GPS position in its EXIF', 'webp', 'thumb', () => drawn().withExif(GPS).webp()],
    ['full.jpg with a GPS position in its EXIF', 'jpg', 'full', () => drawn().withExif(GPS).jpeg()],
    ['full.jpg with a GPS position in its XMP', 'jpg', 'full', () => drawn().withXmp(XMP('exif:GPSLatitude="41,19.65N"')).jpeg()],
    ['full.webp with a GPS position in its XMP', 'webp', 'full', () => drawn().withXmp(XMP('exif:GPSLatitude="41,19.65N"')).webp()],
    // Task 1245 R1-3: a longitude alone says where too, and a camera of its own may write the names in another case
    ['full.jpg with a longitude alone in its XMP', 'jpg', 'full', () => drawn().withXmp(XMP('exif:GPSLongitude="19,49.13E"')).jpeg()],
    ['full.jpg with a drone\'s own GpsLatitude in its XMP', 'jpg', 'full', () => drawn().withXmp(XMP('xmlns:drone-dji="http://www.dji.com/drone-dji/1.0/" drone-dji:GpsLatitude="41.3275"')).jpeg()],
  ] as const)('[SEC-1245-PHOTO-LOCATION] %s: images_invalid and nothing is written', async (_label, ext, name, make) => {
    stock('user-b', UUID1, ext)
    store.bytes.set(key('user-b', UUID1, name, ext), new Uint8Array(await make().toBuffer()))
    expect(await createListing({ ...newBase, images: [photo('user-b', UUID1, 0, ext)] } as never)).toEqual({ error: 'images_invalid' })
    expect(writes()).toEqual([])
  })

  it('[SEC-1245-PHOTO-LOCATION] a GPS position written in the other byte order (big endian) is found too', async () => {
    stock('user-b', UUID1, 'jpg')
    // a JPEG with an EXIF block of one entry, the pointer to the GPS block (0x8825)
    const tiff = [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 26, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    const block = [...Buffer.from('Exif'), 0, 0, ...tiff]
    store.bytes.set(key('user-b', UUID1, 'full', 'jpg'), Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0, block.length + 2, ...block, ...JPEG.slice(2)]))
    expect(await createListing({ ...newBase, images: [photo('user-b', UUID1, 0, 'jpg')] } as never)).toEqual({ error: 'images_invalid' })
    expect(writes()).toEqual([])
  })

  it('[SEC-1245-PHOTO-LOCATION] a JPEG whose big-endian EXIF has no pointer to a GPS block is attached', async () => {
    stock('user-b', UUID1, 'jpg')
    // the same block of one entry as above, its tag the orientation (0x0112) instead of the GPS pointer
    const tiff = [0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0]
    const block = [...Buffer.from('Exif'), 0, 0, ...tiff]
    store.bytes.set(key('user-b', UUID1, 'full', 'jpg'), Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, 0, block.length + 2, ...block, ...JPEG.slice(2)]))
    expect('slug' in (await createListing({ ...newBase, images: [photo('user-b', UUID1, 0, 'jpg')] } as never))).toBe(true)
  })

  it('[SEC-1245-PHOTO-LOCATION] a JPEG with other EXIF and XMP fields, which a browser may write by itself, is attached', async () => {
    stock('user-b', UUID1, 'jpg')
    const bytes = await drawn().withExif({ IFD0: { Software: 'browser' }, IFD2: { ColorSpace: '1' } }).withXmp(XMP('exif:ColorSpace="1"')).jpeg().toBuffer()
    store.bytes.set(key('user-b', UUID1, 'full', 'jpg'), new Uint8Array(bytes))
    expect('slug' in (await createListing({ ...newBase, images: [photo('user-b', UUID1, 0, 'jpg')] } as never))).toBe(true)
  })

  it('[SEC-PHOTO-VERIFY] one bad photo among good ones refuses the whole listing and writes nothing', async () => {
    stock('user-b', UUID1)   // the second photo has no objects at all
    const res = await createListing({ ...newBase, images: [photo('user-b', UUID1, 0), photo('user-b', UUID2, 1)] } as never)
    expect(res).toEqual({ error: 'images_invalid' })
    expect(writes()).toEqual([])
  })

  it('[SEC-PHOTO-VERIFY] an R2 that cannot be read refuses (fail closed) and writes nothing', async () => {
    stock('user-b', UUID1)
    store.headThrows = true
    expect(await createListing({ ...newBase, images: [photo('user-b', UUID1, 0)] } as never)).toEqual({ error: 'images_invalid' })
    expect(writes()).toEqual([])
  })

  it('[SEC-PHOTO-VERIFY] another person\'s photo is refused by the address rule before R2 is asked', async () => {
    stock('user-a', UUID1)
    expect(await createListing({ ...newBase, images: [photo('user-a', UUID1, 0)] } as never)).toEqual({ error: 'invalid_image' })
    expect(store.headCalls).toEqual([])
    expect(writes()).toEqual([])
  })

  it('[SEC-PHOTO-VERIFY] a Cloudinary photo is not read from R2', async () => {
    const cloud = { url: 'https://res.cloudinary.com/lero-cloud/image/upload/v1/user-b/listings/a.jpg', is_cover: true, order: 0 }
    expect('slug' in (await createListing({ ...newBase, images: [cloud] } as never))).toBe(true)
    expect(store.headCalls).toEqual([])
  })

  it('[SEC-PHOTO-VERIFY] a listing with no photo asks R2 nothing', async () => {
    expect('slug' in (await createListing({ ...newBase, images: [] } as never))).toBe(true)
    expect(store.headCalls).toEqual([])
  })

  it('[SEC-PHOTO-VERIFY] a photo in the folder of the new listing is read back and attached (Task 1278)', async () => {
    stockListing('user-b', NEW_ID, UUID1)
    expect('slug' in (await createListing({ ...newBase, images: [listingPhoto('user-b', NEW_ID, UUID1)] } as never))).toBe(true)
    expect(store.headCalls).toHaveLength(2)
  })

  it('[SEC-PHOTO-VERIFY] a photo whose path names another listing is refused before R2 is asked (Task 1278)', async () => {
    stockListing('user-b', UUID2, UUID1)
    expect(await createListing({ ...newBase, images: [listingPhoto('user-b', UUID2, UUID1)] } as never)).toEqual({ error: 'invalid_image' })
    expect(store.headCalls).toEqual([])
    expect(writes()).toEqual([])
  })
})

describe('updateListing reads an R2 photo back', () => {
  beforeEach(() => { currentUser = { id: 'user-a' } })

  it('[SEC-PHOTO-VERIFY] a new photo is read; one already on the listing is not read again', async () => {
    stock('user-a', UUID2)   // UUID1 is on the listing and has no objects in the double: reading it would fail
    const existing = photo('user-a', UUID1, 0)
    const res = await updateListing('l-a', { ...base, images: [existing, photo('user-a', UUID2, 1)] } as never)
    expect('slug' in res).toBe(true)
    expect(store.headCalls.every((k) => k.includes(UUID2))).toBe(true)
    expect(store.headCalls).toHaveLength(2)
  })

  it.each([
    ['a missing object', (o: string) => store.heads.delete(key(o, UUID2, 'thumb'))],
    ['an oversized object', (o: string) => store.heads.set(key(o, UUID2, 'full'), { contentLength: 819_201, contentType: 'image/webp' })],
    ['another type', (o: string) => store.heads.set(key(o, UUID2, 'full'), { contentLength: 100, contentType: 'image/png' })],
    ['bytes that are not that image', (o: string) => store.bytes.set(key(o, UUID2, 'full'), HTML)],
  ])('[SEC-PHOTO-VERIFY] %s: images_invalid; the listing, its images and its status stay as they were and nothing is deleted', async (_label, spoil) => {
    stock('user-a', UUID2)
    spoil('user-a')
    const res = await updateListing('l-a', { ...base, title: 'Updated', images: [photo('user-a', UUID1, 0), photo('user-a', UUID2, 1)] } as never)
    expect(res).toEqual({ error: 'images_invalid' })
    expect(db.tables.listings.find((l) => l.id === 'l-a')?.title).toBe('A')
    expect(db.tables.listing_images.map((i) => i.id)).toEqual(['img-1'])
    expect(writes()).toEqual([])
  })

  it('[SEC-PHOTO-VERIFY] a staff member editing the owner\'s listing has the photo checked in the OWNER\'s folder', async () => {
    currentUser = { id: 'user-b' }
    role = 'admin'
    stock('user-a', UUID2)
    const res = await updateListing('l-a', { ...base, images: [photo('user-a', UUID2, 0)] } as never)
    expect('slug' in res).toBe(true)
    expect(store.headCalls.every((k) => k.startsWith('user-a/listings/'))).toBe(true)
    // a photo in the staff member's own folder is refused: the folder is the owner's
    stock('user-b', UUID1)
    expect(await updateListing('l-a', { ...base, images: [photo('user-b', UUID1, 0)] } as never)).toEqual({ error: 'invalid_image' })
  })

  it('[SEC-PHOTO-VERIFY] an R2 that cannot be read refuses (fail closed)', async () => {
    stock('user-a', UUID2)
    store.headThrows = true
    expect(await updateListing('l-a', { ...base, images: [photo('user-a', UUID2, 0)] } as never)).toEqual({ error: 'images_invalid' })
    expect(writes()).toEqual([])
  })

  it('[SEC-PHOTO-VERIFY] an edit takes a photo of its own listing\'s folder and refuses one of another listing (Task 1278)', async () => {
    db.tables.listings.push({ id: NEW_ID, slug: 'second', user_id: 'user-a', status: 'active', price: 1, price_old: null, currency: 'EUR', title: 'B' })
    stockListing('user-a', NEW_ID, UUID1)
    stockListing('user-a', UUID2, UUID1)
    expect(await updateListing(NEW_ID, { ...base, images: [listingPhoto('user-a', UUID2, UUID1)] } as never)).toEqual({ error: 'invalid_image' })
    expect(writes()).toEqual([])
    expect('slug' in (await updateListing(NEW_ID, { ...base, images: [listingPhoto('user-a', NEW_ID, UUID1)] } as never))).toBe(true)
  })
})
