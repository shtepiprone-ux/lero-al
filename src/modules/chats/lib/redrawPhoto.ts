import 'server-only'
import sharp, { type Sharp } from 'sharp'

/** the most pixels a photo made by the page has: 1920 x 1920 (`FULL_MAX_SIDE` of `src/lib/uploads/compressPhoto.ts`, which holds browser code and is not imported here) */
const MAX_PHOTO_PIXELS = 1920 * 1920
const TIMEOUT_SECONDS = 10
/** the quality of the page's own pass */
const QUALITY = 85

/** the photo is written in the type it was sent in, so its name and its row keep that type */
const WRITERS: Readonly<Record<string, (photo: Sharp) => Sharp>> = {
  'image/jpeg': (photo) => photo.jpeg({ quality: QUALITY }),
  'image/png': (photo) => photo.png(),
  'image/webp': (photo) => photo.webp({ quality: QUALITY }),
}

/**
 * A chat photo drawn again by the server (Task 1245, owner decision 2026-12-23): the page makes a photo smaller and takes its metadata off, but a signed-in person can post to the route without
 * the page. Only the pixels are kept, turned upright: no GPS position, no other metadata, no bytes hidden in the file or after its end. Null for a photo that cannot be drawn, is damaged, takes
 * too long or has more pixels than the page ever sends, and for a type that is not a photo.
 */
export async function redrawPhoto(bytes: Uint8Array, contentType: string): Promise<Uint8Array<ArrayBuffer> | null> {
  const write = WRITERS[contentType]
  if (!write) return null
  try {
    return new Uint8Array(await write(sharp(bytes, { limitInputPixels: MAX_PHOTO_PIXELS }).autoOrient().timeout({ seconds: TIMEOUT_SECONDS })).toBuffer())
  } catch {
    return null
  }
}
