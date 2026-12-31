// @vitest-environment node
/**
 * Security (Task 923 Revision 7, finding S21): which image addresses a browser may send to the listing actions.
 */
import { describe, expect, it } from 'vitest'
import { allImagesTrusted, isBrandImageUrl, isOwnedListingImageUrl, isTrustedImageUrl, isValidImagePayload, parseR2ListingPhotoUrl, r2ThumbUrl } from '../imageUrl'

const CLOUD = 'lero-cloud'

// Owner, 2026-12-23: the logo and the favicon may also be a file of the brand folder `general-media/` on the media host, where only the owner puts files.
describe('isBrandImageUrl', () => {
  const BRAND = 'https://media.lero.al/general-media/logotype/lero-color-logotype-dark.png'

  it('[SEC-BRAND-MEDIA-ALLOW] accepts a file of the brand folder and an image of the project cloud', () => {
    expect(isBrandImageUrl(BRAND, CLOUD)).toBe(true)
    expect(isBrandImageUrl('https://media.lero.al/general-media/favicon.svg', CLOUD)).toBe(true)
    expect(isBrandImageUrl('https://res.cloudinary.com/lero-cloud/image/upload/v1/logo.svg', CLOUD)).toBe(true)
  })

  it.each([
    ['a listing photo of a user', 'https://media.lero.al/0b6f5c8e-1c2d-4e3f-8a9b-0c1d2e3f4a5b/listings/1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d/full.webp'],
    ['another folder', 'https://media.lero.al/other/logo.png'],
    ['a folder that only starts like it', 'https://media.lero.al/general-media-evil/logo.png'],
    ['the folder itself', 'https://media.lero.al/general-media/'],
    ['a dot segment out of the folder', 'https://media.lero.al/general-media/../other/logo.png'],
    ['an encoded dot segment', 'https://media.lero.al/general-media/%2e%2e/other/logo.png'],
    ['an encoded slash', 'https://media.lero.al/general-media/..%2fother/logo.png'],
    ['a backslash', 'https://media.lero.al/general-media\\logo.png'],
    ['a query', `${BRAND}?x=1`],
    ['a fragment', `${BRAND}#x`],
    ['a line break', `${BRAND}\n`],
    ['plain http', 'http://media.lero.al/general-media/logo.png'],
    ['a port', 'https://media.lero.al:8443/general-media/logo.png'],
    ['credentials', 'https://user:pw@media.lero.al/general-media/logo.png'],
    ['a host that only starts like it', 'https://media.lero.al.evil.example/general-media/logo.png'],
    ['a very long address', `https://media.lero.al/general-media/${'a'.repeat(3000)}.png`],
  ])('[SEC-BRAND-MEDIA-DENY] refuses %s', (_label, url) => {
    expect(isBrandImageUrl(url, CLOUD)).toBe(false)
  })

  it('[SEC-BRAND-MEDIA-DENY] a brand file is no listing photo: the listing rules stay as they were', () => {
    expect(isTrustedImageUrl(BRAND, CLOUD)).toBe(false)
    expect(allImagesTrusted([{ url: BRAND }])).toBe(false)
    expect(isOwnedListingImageUrl(BRAND, 'general-media', CLOUD)).toBe(false)
    expect(isOwnedListingImageUrl('https://media.lero.al/general-media/listings/logo.png', 'general-media', CLOUD)).toBe(false)
  })
})

describe('isTrustedImageUrl', () => {
  it.each([
    ['https://res.cloudinary.com/lero-cloud/image/upload/v1/listings/a.jpg'],
    ['https://res.cloudinary.com/lero-cloud/image/upload/c_fill,w_400/v1/x.webp'],
  ])('accepts %s', (url) => {
    expect(isTrustedImageUrl(url, CLOUD)).toBe(true)
  })

  it.each([
    ['another site (tracking pixel)', 'https://evil.example/pixel.gif'],
    ['another cloud on the same host', 'https://res.cloudinary.com/someone-else/image/upload/v1/x.jpg'],
    ['a host that only starts like it', 'https://res.cloudinary.com.evil.example/lero-cloud/x.jpg'],
    ['user-info trick', 'https://res.cloudinary.com@evil.example/lero-cloud/x.jpg'],
    ['plain http', 'http://res.cloudinary.com/lero-cloud/x.jpg'],
    ['a port', 'https://res.cloudinary.com:8443/lero-cloud/x.jpg'],
    ['credentials', 'https://user:pw@res.cloudinary.com/lero-cloud/x.jpg'],
    ['a data url', 'data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+'],
    ['a javascript url', 'javascript:alert(1)'],
    ['a protocol-relative url', '//res.cloudinary.com/lero-cloud/x.jpg'],
    ['a relative path', '/lero-cloud/x.jpg'],
    ['an empty string', ''],
    ['a path-confusing prefix of the cloud name', 'https://res.cloudinary.com/lero-cloud-evil/x.jpg'],
  ])('refuses %s', (_label, url) => {
    expect(isTrustedImageUrl(url, CLOUD)).toBe(false)
  })

  it.each([[null], [undefined], [5], [{}], [[]]])('refuses the non-string %j', (value) => {
    expect(isTrustedImageUrl(value, CLOUD)).toBe(false)
  })

  it('refuses a very long address', () => {
    expect(isTrustedImageUrl(`https://res.cloudinary.com/${CLOUD}/${'a'.repeat(3000)}.jpg`, CLOUD)).toBe(false)
  })

  it('without a configured cloud name it still requires the delivery host and https', () => {
    expect(isTrustedImageUrl('https://res.cloudinary.com/any/x.jpg', undefined)).toBe(true)
    expect(isTrustedImageUrl('https://evil.example/x.jpg', undefined)).toBe(false)
  })
})

describe('allImagesTrusted', () => {
  const good = { url: 'https://res.cloudinary.com/lero-cloud/a.jpg' }
  const bad = { url: 'https://evil.example/a.jpg' }

  it('an empty or missing list is fine', () => {
    expect(allImagesTrusted([])).toBe(true)
    expect(allImagesTrusted(undefined)).toBe(true)
  })

  it('one bad image makes the whole list untrusted', () => {
    process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME = CLOUD
    expect(allImagesTrusted([good, good])).toBe(true)
    expect(allImagesTrusted([good, bad])).toBe(false)
    expect(allImagesTrusted([{}])).toBe(false)
  })
})

// Task 923 R38 (case SEC-S21-SRV-DENY)
it('[SEC-S21-SRV-DENY] Only an image on the project Cloudinary account is accepted', () => {
  expect(isTrustedImageUrl('https://evil.example/pixel.gif', CLOUD)).toBe(false)                              // another host
  expect(isTrustedImageUrl('http://res.cloudinary.com/lero-cloud/x.jpg', CLOUD)).toBe(false)                  // plain http
  expect(isTrustedImageUrl('https://res.cloudinary.com/someone-else/image/upload/v1/x.jpg', CLOUD)).toBe(false) // another account on the same host
  process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME = CLOUD
  expect(allImagesTrusted([{ url: 'https://evil.example/pixel.gif' }])).toBe(false)
  expect(isTrustedImageUrl('https://res.cloudinary.com/lero-cloud/image/upload/v1/listings/a.jpg', CLOUD)).toBe(true)   // the control
})

// Task 957 (AC3, SEC-UPLOAD-OWNER-*): a listing accepts only photos under its OWNER's folder `<owner>/listings/`
describe('isOwnedListingImageUrl', () => {
  const OWNER = '22222222-2222-4222-8222-222222222222'
  const OTHER = '33333333-3333-4333-8333-333333333333'
  const LISTING = '44444444-4444-4444-8444-444444444444'
  const base = `https://res.cloudinary.com/${CLOUD}/image/upload`

  it.each([
    ['the folder of the person', `${base}/v1731000000/${OWNER}/listings/a1b2.jpg`],
    ['a listing folder', `${base}/v12/${OWNER}/listings/${LISTING}/a1b2.webp`],
    ['an address with no version', `${base}/${OWNER}/listings/a1b2.png`],
  ])('[SEC-UPLOAD-OWNER-ALLOW] accepts %s', (_label, url) => {
    expect(isOwnedListingImageUrl(url, OWNER, CLOUD)).toBe(true)
  })

  it.each([
    ['another account\'s folder', `${base}/v1/${OTHER}/listings/a.jpg`],
    ['the cloud root', `${base}/v1/a.jpg`],
    ['a folder that only starts like the owner\'s', `${base}/v1/${OWNER}x/listings/a.jpg`],
    ['the owner\'s other folder', `${base}/v1/${OWNER}/avatars/a.jpg`],
    ['the folder name with nothing after it', `${base}/v1/${OWNER}/listings/`],
    ['a .. segment that walks into the owner\'s folder', `${base}/v1/${OTHER}/../${OWNER}/listings/a.jpg`],
    ['a .. segment after the folder', `${base}/v1/${OWNER}/listings/../../${OTHER}/listings/a.jpg`],
    ['an encoded dot segment', `${base}/v1/${OWNER}/listings/%2e%2e/a.jpg`],
    ['a query string', `${base}/v1/${OWNER}/listings/a.jpg?x=1`],
    ['a fragment', `${base}/v1/${OWNER}/listings/a.jpg#x`],
    ['another cloud', `https://res.cloudinary.com/someone-else/image/upload/v1/${OWNER}/listings/a.jpg`],
    ['another host', `https://evil.example/${CLOUD}/image/upload/v1/${OWNER}/listings/a.jpg`],
    ['a video address', `https://res.cloudinary.com/${CLOUD}/video/upload/v1/${OWNER}/listings/a.mp4`],
  ])('[SEC-UPLOAD-OWNER-DENY] refuses %s', (_label, url) => {
    expect(isOwnedListingImageUrl(url, OWNER, CLOUD)).toBe(false)
  })

  it.each([[null], [undefined], [5], [{}]])('[SEC-UPLOAD-OWNER-DENY] refuses the non-string %j', (value) => {
    expect(isOwnedListingImageUrl(value, OWNER, CLOUD)).toBe(false)
  })

  it('[SEC-UPLOAD-OWNER-DENY] an empty owner id, and an id shaped like a pattern, match nothing (the id is compared as text, never used as a pattern)', () => {
    expect(isOwnedListingImageUrl(`${base}/v1/${OWNER}/listings/a.jpg`, '', CLOUD)).toBe(false)
    expect(isOwnedListingImageUrl(`${base}/v1/${OWNER}/listings/a.jpg`, '.*', CLOUD)).toBe(false)
    expect(isOwnedListingImageUrl(`${base}/v1/${OWNER}/listings/a.jpg`, `${OWNER}/listings`, CLOUD)).toBe(false)
  })

  it('[SEC-UPLOAD-OWNER-DENY] the whole payload is refused when one photo is another account\'s', () => {
    process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME = CLOUD
    const mine = { url: `${base}/v1/${OWNER}/listings/a.jpg`, is_cover: true, order: 0 }
    const theirs = { url: `${base}/v1/${OTHER}/listings/a.jpg`, is_cover: false, order: 1 }
    expect(isValidImagePayload([mine], OWNER, LISTING)).toBe(true)
    expect(isValidImagePayload([mine, theirs], OWNER, LISTING)).toBe(false)
    expect(isValidImagePayload([theirs], OWNER, LISTING)).toBe(false)
  })
})

// Task 1038 (AC5): a photo on the platform's own media host. The address is the `full` object of the OWNER's folder: `https://media.lero.al/<owner>/listings/<uuid>/full.{webp,jpg}`.
describe('an R2 listing photo address', () => {
  const OWNER = '22222222-2222-4222-8222-222222222222'
  const OTHER = '33333333-3333-4333-8333-333333333333'
  const FOLDER = '44444444-4444-4444-8444-444444444444'
  const good = (owner = OWNER, name = 'full.webp') => `https://media.lero.al/${owner}/listings/${FOLDER}/${name}`

  it.each([
    ['a WebP photo', good()],
    ['a JPEG photo', good(OWNER, 'full.jpg')],
  ])('[SEC-R2URL-OWNER-ALLOW] accepts %s of the owner', (_label, url) => {
    expect(isOwnedListingImageUrl(url, OWNER, CLOUD)).toBe(true)
    expect(isTrustedImageUrl(url, CLOUD)).toBe(true)
  })

  it.each([
    ['another account\'s folder', good(OTHER)],
    ['the thumb object (only full is stored)', good(OWNER, 'thumb.webp')],
    ['the thumb object as JPEG', good(OWNER, 'thumb.jpg')],
    ['another extension (png)', good(OWNER, 'full.png')],
    ['another extension (jpeg)', good(OWNER, 'full.jpeg')],
    ['another extension (svg)', good(OWNER, 'full.svg')],
    ['no extension', good(OWNER, 'full')],
    ['another object name', good(OWNER, 'original.webp')],
    ['a doubled extension', good(OWNER, 'full.webp.html')],
    ['a folder name that is not a UUID', `https://media.lero.al/${OWNER}/listings/x/full.webp`],
    ['an upper-case folder UUID', `https://media.lero.al/${OWNER}/listings/ABCDEF12-4444-4444-8444-444444444444/full.webp`],
    ['no folder UUID at all', `https://media.lero.al/${OWNER}/listings/full.webp`],
    ['a segment more', `https://media.lero.al/${OWNER}/listings/${FOLDER}/x/full.webp`],
    ['the owner\'s other folder', `https://media.lero.al/${OWNER}/avatars/${FOLDER}/full.webp`],
    ['a folder that only starts like the owner\'s', `https://media.lero.al/${OWNER}x/listings/${FOLDER}/full.webp`],
    ['a query string', `${good()}?v=1`],
    ['an empty query string', `${good()}?`],
    ['a fragment', `${good()}#x`],
    ['a .. segment', `https://media.lero.al/${OTHER}/../${OWNER}/listings/${FOLDER}/full.webp`],
    ['an encoded dot', `https://media.lero.al/${OWNER}/listings/%2e%2e/${FOLDER}/full.webp`],
    ['an encoded slash', `https://media.lero.al/${OWNER}%2flistings/${FOLDER}/full.webp`],
    ['a backslash', `https://media.lero.al/${OWNER}\listings\${FOLDER}\full.webp`],
    ['another host', `https://evil.example/${OWNER}/listings/${FOLDER}/full.webp`],
    ['a host that only starts like the media host', `https://media.lero.al.evil.example/${OWNER}/listings/${FOLDER}/full.webp`],
    ['the media host as user-info', `https://media.lero.al@evil.example/${OWNER}/listings/${FOLDER}/full.webp`],
    ['a sub-domain', `https://cdn.media.lero.al/${OWNER}/listings/${FOLDER}/full.webp`],
    ['the site itself', `https://lero.al/${OWNER}/listings/${FOLDER}/full.webp`],
    ['plain http', `http://media.lero.al/${OWNER}/listings/${FOLDER}/full.webp`],
    ['a port', `https://media.lero.al:8443/${OWNER}/listings/${FOLDER}/full.webp`],
    ['credentials', `https://user:pw@media.lero.al/${OWNER}/listings/${FOLDER}/full.webp`],
    ['a protocol-relative address', `//media.lero.al/${OWNER}/listings/${FOLDER}/full.webp`],
  ])('[SEC-R2URL-OWNER-DENY] refuses %s', (_label, url) => {
    expect(isOwnedListingImageUrl(url, OWNER, CLOUD)).toBe(false)
  })

  it('[SEC-R2URL-OWNER-DENY] the general rule has no owner to compare but still refuses every other shape', () => {
    expect(isTrustedImageUrl(good(OTHER), CLOUD)).toBe(true)                       // an address of someone's folder is a trusted shape; the owner rule above decides whose
    expect(isTrustedImageUrl(good(OWNER, 'thumb.webp'), CLOUD)).toBe(false)
    expect(isTrustedImageUrl('https://media.lero.al/anything.webp', CLOUD)).toBe(false)
    expect(isTrustedImageUrl('https://media.lero.al/', CLOUD)).toBe(false)
    expect(isTrustedImageUrl(`${good()}?x=1`, CLOUD)).toBe(false)
  })

  it('[SEC-R2URL-OWNER-DENY] the owner id is compared as text, never used as a pattern', () => {
    expect(isOwnedListingImageUrl(good(), '', CLOUD)).toBe(false)
    expect(isOwnedListingImageUrl(good(), '.*', CLOUD)).toBe(false)
    expect(isOwnedListingImageUrl(good(), `${OWNER}/listings`, CLOUD)).toBe(false)
  })

  it('[SEC-R2URL-OWNER-ALLOW] the payload takes the owner\'s R2 photos next to Cloudinary ones and refuses another owner\'s', () => {
    process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME = CLOUD
    const cloud = { url: `https://res.cloudinary.com/${CLOUD}/image/upload/v1/${OWNER}/listings/a.jpg`, is_cover: true, order: 0 }
    const mine = { url: good(), is_cover: false, order: 1 }
    const theirs = { url: good(OTHER), is_cover: false, order: 2 }
    expect(isValidImagePayload([cloud, mine], OWNER, FOLDER)).toBe(true)
    expect(isValidImagePayload([cloud, mine, theirs], OWNER, FOLDER)).toBe(false)
    expect(allImagesTrusted([cloud, mine])).toBe(true)
  })
})

// Task 1278 (AC3): a new photo lies in the folder of its listing, `https://media.lero.al/<owner>/<listing>/<uuid>/full.{webp,jpg}`; the old path stays accepted
describe('an R2 photo address that names its listing', () => {
  const OWNER = '22222222-2222-4222-8222-222222222222'
  const OTHER = '33333333-3333-4333-8333-333333333333'
  const LISTING = '55555555-5555-4555-8555-555555555555'
  const PHOTO = '44444444-4444-4444-8444-444444444444'
  const good = (listing = LISTING, name = 'full.webp', owner = OWNER) => `https://media.lero.al/${owner}/${listing}/${PHOTO}/${name}`
  const payload = (url: string) => [{ url, is_cover: true, order: 0 }]

  it.each([
    ['a WebP photo', good()],
    ['a JPEG photo', good(LISTING, 'full.jpg')],
  ])('[SEC-R2URL-OWNER-ALLOW] accepts %s of the owner and of that listing', (_label, url) => {
    expect(isOwnedListingImageUrl(url, OWNER, CLOUD, LISTING)).toBe(true)
    expect(isValidImagePayload(payload(url), OWNER, LISTING)).toBe(true)
    expect(isTrustedImageUrl(url, CLOUD)).toBe(true)
  })

  it.each([
    ['another listing', good(OTHER)],
    ['another owner', good(LISTING, 'full.webp', OTHER)],
    ['the thumb object', good(LISTING, 'thumb.webp')],
    ['a listing that is not a UUID', good('not-a-listing')],
    ['an upper-case listing id', good('ABCDEF12-5555-4555-8555-555555555555')],
    ['a segment more', good(`${LISTING}/x`)],
    ['no photo folder', `https://media.lero.al/${OWNER}/${LISTING}/full.webp`],
    ['a .. segment', `https://media.lero.al/${OWNER}/${OTHER}/../${LISTING}/${PHOTO}/full.webp`],
    ['a query string', `${good()}?v=1`],
  ])('[SEC-R2URL-OWNER-DENY] refuses %s', (_label, url) => {
    expect(isOwnedListingImageUrl(url, OWNER, CLOUD, LISTING)).toBe(false)
    expect(isValidImagePayload(payload(url), OWNER, LISTING)).toBe(false)
  })

  it('[SEC-R2URL-OWNER-DENY] without a listing to compare, a photo that names one is refused', () => {
    expect(isOwnedListingImageUrl(good(), OWNER, CLOUD)).toBe(false)
  })

  it('[SEC-R2URL-OWNER-ALLOW] a photo of the old path and a Cloudinary photo of the owner are still accepted', () => {
    process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME = CLOUD
    const old = `https://media.lero.al/${OWNER}/listings/${PHOTO}/full.webp`
    const cloud = `https://res.cloudinary.com/${CLOUD}/image/upload/v1/${OWNER}/listings/a.jpg`
    expect(isValidImagePayload(payload(old), OWNER, LISTING)).toBe(true)
    expect(isValidImagePayload(payload(cloud), OWNER, LISTING)).toBe(true)
  })

  it('[SEC-R2URL-OWNER-ALLOW] the thumb address is derived in the same folder, on both paths', () => {
    expect(r2ThumbUrl(good())).toBe(good(LISTING, 'thumb.webp'))
    expect(r2ThumbUrl(`https://media.lero.al/${OWNER}/listings/${PHOTO}/full.jpg`)).toBe(`https://media.lero.al/${OWNER}/listings/${PHOTO}/thumb.jpg`)
    expect(parseR2ListingPhotoUrl(good())).toEqual({ ownerId: OWNER, listingId: LISTING, folder: `${OWNER}/${LISTING}/${PHOTO}`, ext: 'webp' })
    expect(parseR2ListingPhotoUrl(`https://media.lero.al/${OWNER}/listings/${PHOTO}/full.jpg`)).toEqual({ ownerId: OWNER, listingId: null, folder: `${OWNER}/listings/${PHOTO}`, ext: 'jpg' })
  })
})
