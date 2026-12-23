// @vitest-environment node
/**
 * The preview of a PDF of a chat (Task 1245 R1-12): the top of the first page as WebP, drawn by PDFium in a Worker with a time and a memory limit; no drawing is null. Every PDF is
 * synthetic and built in the test.
 */
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import { PDFDocument, rgb } from '@cantoo/pdf-lib'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { drawPdfPreview, previewRuntime } from '../drawPdfPreview'
import { drawFirstPage, limitMemory } from '../pdfPreview.worker.mjs'

/** what every Worker of this file was started with; the Workers themselves are real */
const started = vi.hoisted(() => [] as object[])
vi.mock('node:worker_threads', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:worker_threads')>()
  class Recorded extends real.Worker {
    constructor(...args: ConstructorParameters<typeof real.Worker>) {
      super(...args)
      started.push({ ...args[1] })
    }
  }
  return { ...real, default: { ...real, Worker: Recorded }, Worker: Recorded }
})

/** one page with a red band across its top tenth and a blue one across its bottom tenth */
async function pdf(width = 600, height = 800): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const page = doc.addPage([width, height])
  page.drawRectangle({ x: 0, y: height * 0.9, width, height: height * 0.1, color: rgb(1, 0, 0) })
  page.drawRectangle({ x: 0, y: 0, width, height: height * 0.1, color: rgb(0, 0, 1) })
  return doc.save()
}
const pixel = async (picture: Uint8Array, left: number, top: number) => [...(await sharp(picture).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer())]

afterEach(() => vi.restoreAllMocks())

describe('drawPdfPreview', () => {
  it('[FILE-PDF-PREVIEW] is the top of the first page as a WebP 320 px wide and at most 240 px high, on white', async () => {
    const picture = await drawPdfPreview(await pdf())
    expect(picture).not.toBeNull()
    const { format, width, height } = await sharp(picture!).metadata()
    expect([format, width, height]).toEqual(['webp', 320, 240])
    const [red, green, blue] = await pixel(picture!, 160, 5)
    expect([red > 200, green < 60, blue < 60], 'the top of the page is shown').toEqual([true, true, true])
    expect((await pixel(picture!, 160, 200)).every((value) => value > 240), 'the paper is white').toBe(true)
  })

  it('[FILE-PDF-PREVIEW] a wide page is shown whole, and a page of an extreme shape draws none', async () => {
    const wide = await sharp((await drawPdfPreview(await pdf(800, 400)))!).metadata()
    expect([wide.width, wide.height]).toEqual([320, 160])
    // 1280 px of height leave less than one pixel of width
    expect(await drawPdfPreview(await pdf(10, 14_400))).toBeNull()
    expect(await drawPdfPreview(await pdf(14_400, 3))).toBeNull()
  })

  // the picture that is stored is cut to 240 px, so the limit of the drawing itself is read where it draws (Task 1245 R2-3)
  it('[FILE-PDF-LIMIT] a very tall page is drawn at most 1280 px high, narrower rather than taller', async () => {
    const drawn = await drawFirstPage(await pdf(600, 8000))
    expect([drawn?.width, drawn?.height]).toEqual([96, 1280])
  })

  it.each([['bytes that are no PDF', () => new TextEncoder().encode('not a pdf')], ['empty bytes', () => new Uint8Array(0)]])('[FILE-PDF-PREVIEW] %s give no preview and no error', async (_label, make) => {
    expect(await drawPdfPreview(make())).toBeNull()
  })

  it('[FILE-PDF-LIMIT] a Worker that takes too long is ended and gives nothing', async () => {
    expect(await previewRuntime.runWorker(await pdf(), { timeoutMs: 1 })).toBeNull()
  })

  it('[FILE-PDF-LIMIT] the memory of a WebAssembly module cannot grow past the limit', () => {
    const grow = WebAssembly.Memory.prototype.grow
    try {
      limitMemory(2 * 65_536)
      const memory = new WebAssembly.Memory({ initial: 1 })
      expect(memory.grow(1)).toBe(1)
      expect(() => memory.grow(1)).toThrow(RangeError)
      expect(memory.buffer.byteLength).toBe(2 * 65_536)
    } finally {
      WebAssembly.Memory.prototype.grow = grow
    }
  })

  it('[FILE-PDF-LIMIT] the Worker is started with none of this process\'s environment and a bounded heap', async () => {
    started.length = 0
    expect(await previewRuntime.runWorker(await pdf())).not.toBeNull()
    expect(started).toEqual([expect.objectContaining({ env: {}, resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16 } })])
  })

  it('[FILE-PDF-LIMIT] the Worker itself refuses to grow a WebAssembly memory past its limit', async () => {
    // the file runs as in its own Worker, then a growth past the limit is tried in the same thread
    const probe = `
      const { parentPort, workerData } = require('node:worker_threads')
      import(workerData.url).then(({ MAX_MEMORY }) => {
        try { new WebAssembly.Memory({ initial: 1 }).grow(MAX_MEMORY / 65536); parentPort.postMessage('grew') } catch (error) { parentPort.postMessage(error.name) }
      })`
    const url = pathToFileURL(path.join(process.cwd(), 'src/modules/chats/lib/pdfPreview.worker.mjs')).href
    const worker = new Worker(probe, { eval: true, env: {}, workerData: { url, bytes: await pdf() } })
    try {
      const answer = await new Promise((resolve, reject) => {
        // the drawing arrives first, as an object; the probe answers with a string
        worker.on('message', (message) => { if (typeof message === 'string') resolve(message) })
        worker.on('error', reject)
      })
      expect(answer).toBe('RangeError')
    } finally {
      await worker.terminate()
    }
  })

  it.each([
    ['pdfium.wasm', '0b09d2540ec690555cd83614f15423cb6a650a1377cc5e140d3db72ad320d2cb'],
    ['pdfium.js', '726eed167c406c228ec8ec7f5892dfa0c87f802b165b0bcd8df06e9a054a0e9b'],
  ])('[FILE-PDF-VENDOR] vendor/pdfium-8230/%s is the file of the pinned release', (file, sha256) => {
    expect(createHash('sha256').update(readFileSync(path.join(process.cwd(), 'vendor/pdfium-8230', file))).digest('hex')).toBe(sha256)
  })

  it('[FILE-PDF-PREVIEW] the files next.config.ts traces into the upload route are enough to rebuild a PDF and draw it', async () => {
    const glob = createRequire(import.meta.url)('next/dist/compiled/glob') as (pattern: string, options: object, done: (error: Error | null, files: string[]) => void) => void
    const root = process.cwd()
    const expand = (pattern: string) => new Promise<string[]>((resolve, reject) => {
      glob(pattern, { cwd: root, nodir: true, dot: true }, (error, files) => { if (error) reject(error); else resolve(files) })
    })
    const config = (await import('../../../../../next.config')).default as { outputFileTracingIncludes?: Record<string, string[]> }
    const included = (await Promise.all((config.outputFileTracingIncludes?.['/api/chats/*/files'] ?? []).map(expand))).flat()
    const alone = mkdtempSync(path.join(tmpdir(), 'lero-chat-pdf-'))
    try {
      for (const file of included) cpSync(path.join(root, file), path.join(alone, file))
      for (const script of ['src/modules/contacts/lib/pdfDisarm.worker.mjs', 'src/modules/chats/lib/pdfPreview.worker.mjs']) {
        const worker = new Worker(path.join(alone, script), { workerData: { bytes: await pdf() }, env: {} })
        // `once` rejects on the Worker's `error`, which a module it cannot find raises
        const [answer] = await once(worker, 'message')
        expect(answer, script).toMatchObject(script.includes('Disarm') ? { ok: true } : { width: 320 })
        await worker.terminate()
      }
    } finally {
      rmSync(alone, { recursive: true, force: true })
    }
  }, 30_000)
})
