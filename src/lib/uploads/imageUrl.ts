/**
 * Which image addresses the application accepts from a browser (Task 923 Revision 7, finding S21).
 *
 * `createListing` / `updateListing` wrote the `url` of every image straight from the request into `listing_images`, and the public pages render it in `<img src>`.
 * Any address was accepted: another site's tracking pixel (it learns every visitor's address and browser), content the platform does not host, a `data:` URL of
 * many megabytes. A listing photo goes from the browser straight to Cloudinary, signed by the server (`POST /api/listings/upload-signature`, Task 957): the signature fixes the
 * folder, so the only address that is ever legitimate is an https address on Cloudinary's delivery host, inside this project's own cloud and inside the folder of the LISTING
 * OWNER (`<owner>/listings/...`). `isOwnedListingImageUrl` is that rule; the trigger `listing_images_owner_folder` repeats it in the database.
 * Task 1038: a photo may also be the `full` object of the owner's folder on the platform's media host (the public address of the R2 bucket); the rule and the database accept both.
 * Task 1278: a new photo lies in the folder of its listing, `https://media.lero.al/<owner>/<listing>/<uuid>/full.webp|jpg`; `<owner>/listings/<uuid>/` stays accepted.
 */
const CLOUDINARY_HOST = 'res.cloudinary.com'

/**
 * Task 1038 (owner decision O1038-1): listing photos are served from the platform's own media host, the public address of the R2 bucket. The host is a constant here because this
 * file also runs in the browser, which cannot read the server's `R2_PUBLIC_URL`; the server module `src/lib/media/r2.ts` reads that variable for its own checks.
 */
export const MEDIA_HOST = 'media.lero.al'

/**
 * `/<owner>/<listing uuid>/<photo uuid>/full.<webp|jpg>` (Task 1278), and `/<owner>/listings/<photo uuid>/full.<webp|jpg>` for a photo uploaded before it: the one object whose
 * address a listing stores; `thumb` is derived from it (`r2ThumbUrl`).
 */
const R2_PHOTO_PATH = /^\/([^/]+)\/(?:listings|([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}))\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/full\.(webp|jpg)$/

/**
 * The parts of an address of an R2 listing photo, or null when the text is not exactly one: https on the media host, no port, credentials, query or fragment, no backslash and no
 * encoded dot or separator (read from the text as written: the URL parser folds `..` and `\` away and would hide them), and a path of one of the two forms above. `listingId` is null
 * for a path that names no listing; `folder` is the whole folder of the photo, which holds its two objects and nothing else.
 */
export function parseR2ListingPhotoUrl(raw: unknown): { ownerId: string; listingId: string | null; folder: string; ext: 'webp' | 'jpg' } | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return null
  if (/[?#\\]|%2e|%2f|%5c/i.test(raw)) return null
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.hostname !== MEDIA_HOST || url.username || url.password || url.port) return null
  if (raw !== `https://${MEDIA_HOST}${url.pathname}`) return null
  const match = R2_PHOTO_PATH.exec(url.pathname)
  if (!match || match[1] === '.' || match[1] === '..') return null
  const folder = url.pathname.slice(1, url.pathname.lastIndexOf('/'))
  return { ownerId: match[1], listingId: match[2] ?? null, folder, ext: match[3] as 'webp' | 'jpg' }
}

/** the address of the small object of a photo, from the address of its `full` object; null when the address is not an R2 listing photo */
export function r2ThumbUrl(fullUrl: unknown): string | null {
  const parts = parseR2ListingPhotoUrl(fullUrl)
  return parts ? `https://${MEDIA_HOST}/${parts.folder}/thumb.${parts.ext}` : null
}

export function isTrustedImageUrl(raw: unknown, cloudName: string | undefined = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME): boolean {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return false
  if (parseR2ListingPhotoUrl(raw)) return true
  return isCloudImageUrl(raw, cloudName)
}

/** the folder of the media host that holds the brand's own files; the application stores a photo under its owner's id only, so nothing a user sends lands here */
const BRAND_FOLDER = `https://${MEDIA_HOST}/general-media/`
/** the path inside the folder, as written: names of letters, digits, `.`, `_` and `-` that start with a letter or a digit, joined by one `/` (no dot segment, query, fragment or percent sign) */
const BRAND_PATH = /^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/

/**
 * An image of the brand (Task 989: the logo and the favicon every visitor's browser loads): one of the account's own Cloudinary, or (owner, 2026-12-23) a file of the brand folder on
 * the media host. Every other address of that host is refused: it holds the photos of the users, not the brand.
 */
export function isBrandImageUrl(raw: unknown, cloudName: string | undefined = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME): boolean {
  if (typeof raw === 'string' && raw.length <= 2048 && raw.startsWith(BRAND_FOLDER)) return BRAND_PATH.test(raw.slice(BRAND_FOLDER.length))
  return isCloudImageUrl(raw, cloudName)
}

/** an image of the account's own Cloudinary: https on `res.cloudinary.com`, no credentials or port, inside the project's cloud */
export function isCloudImageUrl(raw: unknown, cloudName: string | undefined = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME): boolean {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return false
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' || url.hostname !== CLOUDINARY_HOST || url.username || url.password || url.port) return false
  if (cloudName && !url.pathname.startsWith(`/${cloudName}/`)) return false
  return true
}

/**
 * A listing photo of `ownerId` (Task 957): a trusted address whose path is `/<cloud>/image/upload/[v<digits>/]<ownerId>/listings/<name...>`. The owner id is compared as a segment of text,
 * never used as a pattern. The address is judged as it is written: a `.` or `..` segment, an encoded dot, slash or backslash, a backslash, a query and a fragment are refused (the URL parser
 * would fold a `..` segment away and hide it). The same rule as the trigger `listing_images_owner_folder` (supabase/migrations). An R2 photo whose path names a listing must name
 * `listingId` (Task 1278); without one it is refused.
 */
export function isOwnedListingImageUrl(raw: unknown, ownerId: string, cloudName: string | undefined = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME, listingId?: string): boolean {
  if (typeof ownerId !== 'string' || ownerId.length === 0 || ownerId.includes('/')) return false
  // an R2 photo (Task 1038): the owner is the first segment of the address, compared as text
  const r2 = parseR2ListingPhotoUrl(raw)
  if (r2) return r2.ownerId === ownerId && (r2.listingId === null || r2.listingId === listingId)
  if (!isTrustedImageUrl(raw, cloudName)) return false
  const text = raw as string
  if (/[?#\\]|%2e|%2f|%5c/i.test(text)) return false
  const afterHost = text.slice('https://res.cloudinary.com/'.length).split('/')
  // [<cloud>, 'image', 'upload', ('v<digits>')?, <ownerId>, 'listings', <name...>]
  const [, kind, delivery, ...rest] = afterHost
  if (kind !== 'image' || delivery !== 'upload') return false
  if (rest.length > 0 && /^v[0-9]+$/.test(rest[0])) rest.shift()
  if (rest.length < 3 || rest[0] !== ownerId || rest[1] !== 'listings') return false
  return rest.slice(2).every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

/** true when EVERY image of the payload is a trusted address (an empty list is fine) */
export function allImagesTrusted(images: readonly { url?: unknown }[] | undefined | null): boolean {
  return (images ?? []).every((i) => isTrustedImageUrl(i?.url))
}

/** the most images one listing may carry; the form stops at the same number, the server now enforces it (Task 923 Revision 7) */
export const MAX_LISTING_IMAGES = 20

/**
 * The whole `images` list of a listing payload (Task 923 Revision 7, finding S49): a list (the types are erased at runtime), at most `MAX_LISTING_IMAGES` long,
 * every entry a photo in the folder of the listing OWNER `ownerId` (Task 957; the owner of the listing, also when staff edit it) and, when its path names a listing, of the listing
 * `listingId` (Task 1278), with a true / false cover flag and a whole-number position. The limit existed only in the upload widget; a request could carry thousands of rows.
 */
export function isValidImagePayload(images: unknown, ownerId: string, listingId: string): boolean {
  if (!Array.isArray(images) || images.length > MAX_LISTING_IMAGES) return false
  return images.every((i) => {
    if (!i || typeof i !== 'object') return false
    const { url, is_cover: isCover, order } = i as { url?: unknown; is_cover?: unknown; order?: unknown }
    return isOwnedListingImageUrl(url, ownerId, process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME, listingId) && typeof isCover === 'boolean' && typeof order === 'number' && Number.isInteger(order) && order >= 0 && order < 1000
  })
}
