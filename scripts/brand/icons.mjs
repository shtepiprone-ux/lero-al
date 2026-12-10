/**
 * Task 1181: the Lero icon, a white "L" on the brand colour, drawn without any package (`node:zlib` only).
 * `iconPng(size, color)` gives the PNG of one square icon; `faviconIco(color)` gives the ICO of the 16, 32 and 48 px PNGs.
 * Run by hand, `node scripts/brand/icons.mjs` writes `public/favicon.ico` and `public/apple-touch-icon.png` in `BRAND_PRIMARY`.
 */
import { writeFileSync } from 'node:fs'
import { crc32, deflateSync } from 'node:zlib'

/** the "L" on a 192 grid, edges inclusive: [x0, x1, y0, y1] of the stem and of the foot (the saved 192 px favicon of 2026-12-08) */
const L_GRID = [
  [60, 84, 24, 167],
  [60, 143, 144, 167],
]
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const FAVICON_SIZES = [16, 32, 48]

/** one PNG chunk: length, type, data and the CRC of type and data */
function chunk(type, data) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, crc])
}

/** the PNG bytes of a `size` square of `color` (`#RRGGBB`) with a white "L": RGBA, 8 bits, filter 0 */
export function iconPng(size, color) {
  const fill = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16))
  const boxes = L_GRID.map((box) => box.map((edge) => Math.round((edge * size) / 192)))
  const stride = 1 + size * 4
  const raw = Buffer.alloc(stride * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const white = boxes.some(([x0, x1, y0, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1)
      const [r, g, b] = white ? [255, 255, 255] : fill
      raw.set([r, g, b, 255], y * stride + 1 + x * 4)
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([PNG_SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

/** the ICO bytes holding the 16, 32 and 48 px PNGs of `color` */
export function faviconIco(color) {
  const images = FAVICON_SIZES.map((size) => iconPng(size, color))
  const directory = Buffer.alloc(6 + 16 * images.length)
  directory.writeUInt16LE(0, 0)
  directory.writeUInt16LE(1, 2)
  directory.writeUInt16LE(images.length, 4)
  let offset = directory.length
  images.forEach((png, index) => {
    const at = 6 + index * 16
    directory.set([FAVICON_SIZES[index], FAVICON_SIZES[index], 0, 0], at)
    directory.writeUInt16LE(1, at + 4)
    directory.writeUInt16LE(32, at + 6)
    directory.writeUInt32LE(png.length, at + 8)
    directory.writeUInt32LE(offset, at + 12)
    offset += png.length
  })
  return Buffer.concat([directory, ...images])
}

if (import.meta.filename === process.argv[1]) {
  const { BRAND_PRIMARY } = await import('../../src/design-system/brand.ts')
  writeFileSync(new URL('../../public/favicon.ico', import.meta.url), faviconIco(BRAND_PRIMARY))
  writeFileSync(new URL('../../public/apple-touch-icon.png', import.meta.url), iconPng(180, BRAND_PRIMARY))
}
