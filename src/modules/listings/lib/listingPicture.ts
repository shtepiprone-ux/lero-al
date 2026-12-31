/**
 * The photo of a listing drawn by the server: the card of a link to it (Task 1224, `og.jpg`) and the picture of the price letter (Task 1277, `cover.jpg`). Both take the cover the same
 * way, fetch it only from a trusted address, with no redirect and a time limit, and hand out a JPEG, which every reader of them draws: the media host stores WebP as often as JPEG.
 */
import 'server-only'
import sharp from 'sharp'
import { sniffImageType } from '@/lib/uploads/imageSniff'
import { isTrustedImageUrl } from '@/lib/uploads/imageUrl'

const FETCH_TIMEOUT_MS = 3000
/** a listing photo is at most 819 200 bytes (`MAX_PHOTO_BYTES`); a picture drawn here is never more than this */
const MAX_PICTURE_BYTES = 1_048_576

export type ListingImageRow = { url: string; is_cover: boolean; order: number }

/** the cover as the listing page picks it: the flagged one, else the first of the order; null when the listing has none or its address is not trusted */
export function trustedCoverUrl(images: readonly ListingImageRow[] | null | undefined): string | null {
  const list = Array.isArray(images) ? images : []
  const cover = list.find((image) => image.is_cover) ?? [...list].sort((a, b) => a.order - b.order)[0]
  return cover && isTrustedImageUrl(cover.url) ? cover.url : null
}

/** the bytes of a picture, or null: a refused redirect, a timeout, an answer that is not 2xx, a body over the limit or one that is not a JPEG, PNG or WebP */
export async function fetchPicture(url: string | null): Promise<ArrayBuffer | null> {
  if (!url) return null
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
    if (!response.ok) return null
    const declared = Number(response.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > MAX_PICTURE_BYTES) return null
    const bytes = await response.arrayBuffer()
    return bytes.byteLength <= MAX_PICTURE_BYTES && sniffImageType(bytes) ? bytes : null
  } catch {
    return null
  }
}

/** the picture cut to `width` × `height` and encoded as a JPEG; bytes `sharp` cannot decode give null, never an error */
export async function pictureAsJpeg(bytes: ArrayBuffer | null, width: number, height: number): Promise<ArrayBuffer | null> {
  if (!bytes) return null
  try {
    const jpeg = await sharp(Buffer.from(bytes)).resize(width, height, { fit: 'cover' }).jpeg({ quality: 80 }).toBuffer()
    // a copy: a `Buffer` may be a view into a shared pool, and a reader takes a whole `ArrayBuffer`
    return new Uint8Array(jpeg).buffer
  } catch {
    return null
  }
}
