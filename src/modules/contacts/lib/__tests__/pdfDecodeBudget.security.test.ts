// @vitest-environment node
/**
 * Security (Task 1204): `@cantoo/pdf-lib` decodes a received PDF under one 64 MiB budget per document. Every file here is synthetic and built in the test.
 *  - AC2 [SEC-1204-BUDGET]: a long `/Filter` array is charged before its decoders are built; no decoder is let grow past the limit.
 *  - AC3 [SEC-1204-BUDGET]: one budget per call; outside a budget each stream has its own 64 MiB.
 *  - AC4 [SEC-1204-BUDGET]: when a method the budget counts in is not the one the library runs, every PDF is refused.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PDFArray, PDFContext, PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from '@cantoo/pdf-lib'

const MIB = 1024 * 1024
const context = PDFContext.create()
const rawStream = (filter: string | string[], data: Uint8Array = new Uint8Array(0)) => PDFRawStream.of(context.obj({ Filter: filter }), data)

// the recorders go under the budget's wrappers: the modules are imported after them, so they see what the library's own methods are asked for
const base = Object.getPrototypeOf(Object.getPrototypeOf(decodePDFRawStream(rawStream('RunLengthDecode')))) as { ensureBuffer: (requested: number) => Uint8Array }
const original = base.ensureBuffer
let largest = 0
base.ensureBuffer = function (requested: number) {
  largest = Math.max(largest, requested)
  return original.call(this, requested)
}
const originalLookup = PDFDict.prototype.lookup
let filterEntries = 0
PDFDict.prototype.lookup = function (this: PDFDict, key: PDFName, ...types: unknown[]) {
  const value: unknown = Reflect.apply(originalLookup, this, [key, ...types])
  if (key === PDFName.of('Filter') && value instanceof PDFArray) filterEntries = Math.max(filterEntries, value.size())
  return value
} as typeof originalLookup
const { DecodeBudgetError, decodeBudgetInstalled, withDecodeBudget } = await import('../pdfDecodeBudget')
const { disarmPdf } = await import('../pdfDisarm')

const text = (value: string) => new TextEncoder().encode(value)
const concat = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts))
const refused = { ok: false, refused: 'unreadable' }

/** RunLength of `head` and then `mib` MiB of spaces */
function runLength(mib: number, head = ''): Uint8Array {
  const runs = new Uint8Array((mib * MIB / 128) * 2)
  for (let i = 0; i < runs.length; i += 2) { runs[i] = 0x81; runs[i + 1] = 0x20 }
  const literal = head ? concat(new Uint8Array([head.length - 1]), text(head)) : new Uint8Array(0)
  return concat(literal, runs, new Uint8Array([128]))
}

const objStm = (id: number, filter: string, data: Uint8Array) =>
  concat(text(`${id} 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Length ${data.length} /Filter ${filter} >>\nstream\n`), data, text('\nendstream\nendobj\n'))

/** a one-page PDF with `objects` ahead of its trailer */
const onePage = (...objects: Uint8Array[]) =>
  concat(
    text('%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'),
    text('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>\nendobj\n'),
    ...objects,
    text('trailer\n<< /Root 1 0 R /Size 9 >>\n%%EOF\n'),
  )

afterEach(() => { vi.restoreAllMocks() })

describe('AC2 the budget is charged before the memory is taken', () => {
  // first in the file: the process peak read before the call is that of the imports alone
  it('[SEC-1204-BUDGET] an object stream whose /Filter array holds 20 000 /LZWDecode is unreadable, and the call stays under 100 MiB', async () => {
    const bytes = onePage(objStm(4, `[${'/LZWDecode'.repeat(20_000)}]`, new Uint8Array(0)))
    const load = vi.spyOn(PDFDocument, 'load')
    const peak = process.resourceUsage().maxRSS // KiB
    expect(await disarmPdf(bytes)).toEqual(refused)
    expect(process.resourceUsage().maxRSS - peak).toBeLessThan(100 * 1024)
    // the library read the array itself: the refusal is the budget's
    expect(load).toHaveBeenCalledTimes(1)
    expect(filterEntries).toBe(20_000)
  })

  it('[SEC-1204-BUDGET] a stream with 2 100 /LZWDecode entries passes 64 MiB before a decoder is built; one with 3 does not', async () => {
    const built = (entries: number) =>
      withDecodeBudget(64 * MIB, () => {
        try {
          decodePDFRawStream(rawStream(Array<string>(entries).fill('LZWDecode')))
          return 'built'
        } catch (error) {
          return error instanceof DecodeBudgetError ? 'over' : error
        }
      })
    expect(await built(2_100)).toEqual({ result: 'over', exceeded: true })
    expect(await built(3)).toEqual({ result: 'built', exceeded: false })
  })

  it.each<[string, () => Uint8Array]>([
    ['a 73 MiB RunLength object stream', () => onePage(objStm(4, '/RunLengthDecode', runLength(73, '5 0 (x)')))],
    ['two RunLength object streams of 40 MiB each', () => onePage(objStm(4, '/RunLengthDecode', runLength(40, '5 0 (x)')), objStm(6, '/RunLengthDecode', runLength(40, '7 0 (x)')))],
  ])('[SEC-1204-BUDGET] %s is unreadable, and no call of the original ensureBuffer asks for more than 64 MiB', async (_label, build) => {
    largest = 0
    expect(await disarmPdf(build())).toEqual(refused)
    // the recorder saw the decoding
    expect(largest).toBeGreaterThan(32 * MIB)
    expect(largest).toBeLessThanOrEqual(64 * MIB)
  })
})

describe('AC3 one budget per call', () => {
  const tick = () => new Promise<void>((resolve) => { setImmediate(resolve) })
  const decode = (mib: number) => decodePDFRawStream(rawStream('RunLengthDecode', runLength(mib))).decode()

  it('[SEC-1204-BUDGET] of two calls that run at once, only the one that passes its limit is exceeded', async () => {
    const run = (sizes: number[]) =>
      withDecodeBudget(4 * MIB, async () => {
        let thrown = 0
        for (const mib of sizes) {
          await tick()
          try { decode(mib) } catch (error) { if (error instanceof DecodeBudgetError) thrown++ }
        }
        return thrown
      })
    const [over, under] = await Promise.all([run([3, 3]), run([1, 1, 1])])
    expect(over).toEqual({ result: 1, exceeded: true })
    expect(under).toEqual({ result: 0, exceeded: false })
  })

  it('[SEC-1204-BUDGET] outside a budget each stream has its own 64 MiB', () => {
    expect(decode(40)).toHaveLength(40 * MIB)
    expect(decode(40)).toHaveLength(40 * MIB)
    largest = 0
    expect(() => decode(70)).toThrow(DecodeBudgetError)
    expect(largest).toBeLessThanOrEqual(64 * MIB)
    expect(() => decodePDFRawStream(rawStream(Array<string>(2_100).fill('LZWDecode')))).toThrow(DecodeBudgetError)
  })

  it('[SEC-1204-BUDGET] a budget with no decode is not exceeded', async () => {
    expect(await withDecodeBudget(0, () => 'result')).toEqual({ result: 'result', exceeded: false })
  })
})

describe('AC4 a budget that is not installed refuses every PDF', () => {
  async function refusesUntilRestored(replace: () => () => void) {
    const load = vi.spyOn(PDFDocument, 'load')
    expect(decodeBudgetInstalled()).toBe(true)
    const restore = replace()
    try {
      expect(decodeBudgetInstalled()).toBe(false)
      expect(await disarmPdf(onePage())).toEqual(refused)
      expect(load).not.toHaveBeenCalled()
    } finally {
      restore()
    }
    expect(decodeBudgetInstalled()).toBe(true)
    expect(await disarmPdf(onePage())).toMatchObject({ ok: true })
    expect(load).toHaveBeenCalledTimes(1)
  }

  it('[SEC-1204-BUDGET] with ensureBuffer defined on the RunLength decoder’s own prototype, as a library update could', async () => {
    const own = Object.getPrototypeOf(decodePDFRawStream(rawStream('RunLengthDecode'))) as { ensureBuffer?: unknown }
    await refusesUntilRestored(() => {
      own.ensureBuffer = original
      return () => { delete own.ensureBuffer }
    })
  })

  it('[SEC-1204-BUDGET] with PDFDict.prototype.lookup replaced by the original', async () => {
    await refusesUntilRestored(() => {
      const wrapped = PDFDict.prototype.lookup
      PDFDict.prototype.lookup = originalLookup
      return () => { PDFDict.prototype.lookup = wrapped }
    })
  })
})
