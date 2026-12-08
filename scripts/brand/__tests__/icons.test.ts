// @vitest-environment node
/**
 * Task 1181: the site's fixed tab icon and its iPhone icon are the Lero icon, a white "L" on `BRAND_PRIMARY`, drawn by
 * `scripts/brand/icons.mjs`. AC1: `public/favicon.ico` is the script's ICO byte for byte and holds exactly the 16, 32 and
 * 48 px PNGs, each with a brand-colour corner and a white stem. AC2: `public/apple-touch-icon.png` is the script's 180 px
 * PNG byte for byte, its header says 180x180 and its corner is the brand colour.
 */
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { BRAND_PRIMARY } from '@/design-system/brand'
import { faviconIco, iconPng } from '../icons.mjs'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const BRAND_RGBA = [...[1, 3, 5].map((at) => parseInt(BRAND_PRIMARY.slice(at, at + 2), 16)), 255]
const WHITE_RGBA = [255, 255, 255, 255]

/** the width, the height and the RGBA pixels of an 8-bit RGBA, filter-0 PNG */
function decodePng(png: Buffer) {
  expect(png.subarray(0, 8).equals(PNG_SIGNATURE), 'a PNG signature').toBe(true)
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  expect([png[24], png[25]], 'bit depth 8, colour type RGBA').toEqual([8, 6])
  const idat: Buffer[] = []
  for (let at = 8; at < png.length; ) {
    const length = png.readUInt32BE(at)
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') idat.push(png.subarray(at + 8, at + 8 + length))
    at += 12 + length
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = 1 + width * 4
  expect(raw.length).toBe(stride * height)
  const pixel = (x: number, y: number) => {
    expect(raw[y * stride], `row ${y} uses filter 0`).toBe(0)
    return [...raw.subarray(y * stride + 1 + x * 4, y * stride + 1 + x * 4 + 4)]
  }
  return { width, height, pixel }
}

/** a pixel in the middle of the stem (x 60-84, y 24-167 on the 192 grid), scaled to `size` */
const stem = (size: number) => [Math.round((72 * size) / 192), Math.round((96 * size) / 192)] as const

describe('Task 1181 AC1 — the fixed tab icon is the Lero icon in the brand colour', () => {
  it('public/favicon.ico equals faviconIco(BRAND_PRIMARY) byte for byte', () => {
    const ico = readFileSync('public/favicon.ico')
    expect(ico.equals(faviconIco(BRAND_PRIMARY))).toBe(true)
  })

  it('its directory lists exactly the 16, 32 and 48 px PNG entries; each has a brand-colour corner and a white stem', () => {
    const ico = readFileSync('public/favicon.ico')
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2)], 'an icon file').toEqual([0, 1])
    const count = ico.readUInt16LE(4)
    const sizes: number[] = []
    for (let entry = 0; entry < count; entry++) {
      const at = 6 + entry * 16
      const size = ico[at] || 256
      const png = ico.subarray(ico.readUInt32LE(at + 12), ico.readUInt32LE(at + 12) + ico.readUInt32LE(at + 8))
      const { width, height, pixel } = decodePng(png)
      expect([width, height, ico[at + 1] || 256]).toEqual([size, size, size])
      expect(pixel(0, 0), `${size} px corner`).toEqual(BRAND_RGBA)
      expect(pixel(...stem(size)), `${size} px stem`).toEqual(WHITE_RGBA)
      sizes.push(size)
    }
    expect(sizes).toEqual([16, 32, 48])
  })
})

describe('Task 1181 AC2 — the iPhone icon exists', () => {
  it('public/apple-touch-icon.png equals iconPng(180, BRAND_PRIMARY) byte for byte', () => {
    const png = readFileSync('public/apple-touch-icon.png')
    expect(png.equals(iconPng(180, BRAND_PRIMARY))).toBe(true)
  })

  it('its header says 180x180 and its corner pixel is the brand colour', () => {
    const png = readFileSync('public/apple-touch-icon.png')
    const { width, height, pixel } = decodePng(png)
    expect([width, height]).toEqual([180, 180])
    expect(pixel(0, 0)).toEqual(BRAND_RGBA)
    expect(pixel(...stem(180))).toEqual(WHITE_RGBA)
  })
})
