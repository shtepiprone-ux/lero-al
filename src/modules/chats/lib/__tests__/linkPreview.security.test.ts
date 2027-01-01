// @vitest-environment node
/**
 * The card of a page (`readLinkPreview`): plain text from the page's own tags and a picture this server drew. Markup of the page never reaches the card, a file that is no picture by its
 * bytes is never decoded, and a page that cannot be read gives no card. The double is the outbound call; the HTML parser and the image library are real.
 */
import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ pages: {} as Record<string, { contentType: string; body: Uint8Array }>, asked: [] as string[], options: [] as { maxBytes: number; overflow: string; signal: AbortSignal }[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/security/publicFetch', () => ({
  fetchPublic: async (url: string, options: { maxBytes: number; overflow: string; signal: AbortSignal }) => {
    h.asked.push(url)
    h.options.push(options)
    return h.pages[url] ? { url, ...h.pages[url] } : null
  },
}))

import { readLinkPreview } from '../linkPreview'

const PAGE = 'https://a.example/flat/1'
const page = (html: string, contentType = 'text/html; charset=utf-8') => { h.pages[PAGE] = { contentType, body: new TextEncoder().encode(html) } }

beforeEach(() => {
  h.pages = {}
  h.asked = []
  h.options = []
})

describe('readLinkPreview', () => {
  it('reads the Open Graph tags and draws the picture again as WebP', async () => {
    page('<html><head><title>Other</title><meta property="og:title" content="Two rooms &amp; a &quot;view&quot;"><meta property="og:description" content="Near\n the lake"><meta property="og:image" content="/p.png"></head>')
    h.pages['https://a.example/p.png'] = { contentType: 'image/png', body: await sharp({ create: { width: 1200, height: 630, channels: 3, background: '#478dec' } }).png().toBuffer() }
    const card = await readLinkPreview(PAGE)
    expect(card).toMatchObject({ title: 'Two rooms & a "view"', description: 'Near the lake' })
    const drawn = await sharp(Buffer.from(card!.image!.replace('data:image/webp;base64,', ''), 'base64')).metadata()
    expect([drawn.format, drawn.width, drawn.height]).toEqual(['webp', 640, 336])
  })

  it('falls back to the title of the page, its entities decoded', async () => {
    page('<title>Flats &amp; houses</title><p>text</p>')
    expect(await readLinkPreview(PAGE)).toEqual({ title: 'Flats & houses', description: null, image: null })
  })

  it('keeps no control or bidirectional character and cuts a long text', async () => {
    page(`<meta property="og:title" content="a${String.fromCharCode(0x202e)}b${'x'.repeat(500)}">`)
    const title = (await readLinkPreview(PAGE))!.title
    expect(title.startsWith('abx')).toBe(true)
    expect(title).toHaveLength(100)
    expect(title.endsWith('x…')).toBe(true)
  })

  it('an SVG and a GIF the image library could draw, a text file and a broken picture give a card without a picture', async () => {
    const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>')
    const gif = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#478dec' } }).gif().toBuffer()
    expect([(await sharp(svg).metadata()).format, (await sharp(gif).metadata()).format]).toEqual(['svg', 'gif'])
    for (const body of [svg, gif, new TextEncoder().encode('text'), new Uint8Array([...head, 1, 2, 3])]) {
      page('<meta property="og:title" content="T"><meta property="og:image" content="https://a.example/p">')
      h.pages['https://a.example/p'] = { contentType: 'image/png', body }
      expect(await readLinkPreview(PAGE)).toEqual({ title: 'T', description: null, image: null })
    }
  })

  it('reads the page and its picture under one deadline of 6 seconds, the page cut at 1 MB and the picture refused over 5 MB', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    page('<meta property="og:title" content="T"><meta property="og:image" content="/p.png">')
    await readLinkPreview(PAGE)
    expect(timeout.mock.calls).toEqual([[6000]])
    expect(h.options.map((options) => [options.maxBytes, options.overflow])).toEqual([[1024 * 1024, 'cut'], [5 * 1024 * 1024, 'refuse']])
    expect(h.options.filter((options) => options.signal === timeout.mock.results[0].value)).toHaveLength(2)
    timeout.mockRestore()
  })

  it('a picture of more than 40 million pixels gives a card without a picture', async () => {
    page('<meta property="og:title" content="T"><meta property="og:image" content="/big.png">')
    // 40 008 000 pixels, a small file: one colour
    h.pages['https://a.example/big.png'] = { contentType: 'image/png', body: await sharp({ create: { width: 8000, height: 5001, channels: 3, background: '#478dec' } }).png().toBuffer() }
    expect(await readLinkPreview(PAGE)).toEqual({ title: 'T', description: null, image: null })
  }, 30_000)

  it('cuts a description of 141 characters to 140', async () => {
    page(`<meta property="og:title" content="T"><meta property="og:description" content="${'y'.repeat(141)}">`)
    expect((await readLinkPreview(PAGE))!.description).toBe(`${'y'.repeat(139)}…`)
  })

  it.each([['no title', '<p>x</p>', 'text/html'], ['a page that is not HTML', '<title>x</title>', 'application/json'], ['an empty page', '', 'text/html']])('%s gives no card', async (_name, html, type) => {
    page(html, type)
    expect(await readLinkPreview(PAGE)).toBeNull()
  })

  // Task 1119: sanitize-html stops at 1000 open elements (GHSA-c66r-83j7-mw2j), so a page a chat user links to cannot make the parser's work grow with the square of its nesting
  it('[AC5] reads no title behind 1001 open elements, and reads it behind 900', async () => {
    page(`${'<b>'.repeat(1001)}<title>Deep</title>`)
    expect(await readLinkPreview(PAGE)).toBeNull()
    page(`${'<b>'.repeat(900)}<title>Deep</title>`)
    expect(await readLinkPreview(PAGE)).toEqual({ title: 'Deep', description: null, image: null })
  })

  it('a page that cannot be opened gives no card and asks for no picture', async () => {
    expect(await readLinkPreview(PAGE)).toBeNull()
    expect(h.asked).toEqual([PAGE])
  })
})
