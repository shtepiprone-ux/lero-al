import 'server-only'
import sharp from 'sharp'

/** the tag of the first EXIF block that points to the GPS block */
const GPS_POINTER = 0x8825
const EXIF_PREFIX = 'Exif\0\0'
const ENTRY_BYTES = 12

/** whether the first block of an EXIF field holds the pointer to a GPS block; a block that runs past its end throws */
function exifHasGps(exif: Buffer): boolean {
  const tiff = exif.toString('latin1', 0, EXIF_PREFIX.length) === EXIF_PREFIX ? exif.subarray(EXIF_PREFIX.length) : exif
  const little = tiff.toString('latin1', 0, 2) === 'II'
  const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at))
  const first = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4)
  const entries = u16(first)
  for (let i = 0; i < entries; i += 1) if (u16(first + 2 + i * ENTRY_BYTES) === GPS_POINTER) return true
  return false
}

/**
 * Whether a photo says where it was taken, in its EXIF or its XMP (Task 1245, owner decision 2026-12-23). The page takes all metadata off a listing photo, but a signed-in person can upload one
 * without the page, and the photos of a listing are public. Only the position counts: a browser may write other fields into a JPEG it draws, and a photo of the site's own page must never be
 * refused. The pixels are not decoded and the photo is not changed. A photo whose metadata cannot be read throws, so the caller refuses it.
 */
export async function hasLocation(bytes: Uint8Array): Promise<boolean> {
  const { exif, xmp } = await sharp(bytes).metadata()
  if (exif !== undefined && exifHasGps(exif)) return true
  // a latitude or a longitude under any namespace and in any case: `exif:GPSLatitude`, `drone-dji:GpsLongitude`
  const text = xmp?.toString('latin1').toLowerCase() ?? ''
  return text.includes('gpslat') || text.includes('gpslong')
}
