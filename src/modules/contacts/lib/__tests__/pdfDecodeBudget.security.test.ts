// @vitest-environment node
/**
 * Security (Task 1204): `@cantoo/pdf-lib` decodes a received PDF under one 64 MiB budget per document. Every file here is synthetic and built in the test.
 *  - AC2 [SEC-1204-BUDGET]: a long `/Filter` array is charged before its decoders are built; no decoder is let grow past the limit.
 *  - AC3 [SEC-1204-BUDGET]: one budget per call; outside a budget each stream has its own 64 MiB.
 *  - AC4 [SEC-1204-BUDGET]: when a method the budget counts in is not the one the library runs, every PDF is refused.
 *  - Revision 1 [SEC-1204-WORKER]: the library runs in a throwaway Worker per file, under heap limits and a timeout, with no environment; its files are traced into the route.
 *  - Revision 2 [SEC-1204-WORKER]: a Worker is terminated or given up at once; a rebuild that failed by a fault of the system, not of the file, is logged.
 * The budget's own cases run `rebuild`, what the Worker runs, in this thread: a spy or a recorder here sees nothing of a Worker.
 */
import { once } from 'node:events'
import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { Worker, type WorkerOptions } from 'node:worker_threads'
import { deflateSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PDFArray, PDFContext, PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from '@cantoo/pdf-lib'

/** the options of every Worker built in this thread */
const built = vi.hoisted((): unknown[] => [])
/** every Worker built in this thread; `next` makes the next one terminate itself at once, or fail to be created */
const recorded = vi.hoisted(() => ({ workers: [] as Worker[], next: undefined as 'terminate' | 'throw' | undefined }))
vi.mock('node:worker_threads', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:worker_threads')>()
  class RecordedWorker extends actual.Worker {
    constructor(file: string | URL, options?: WorkerOptions) {
      const next = recorded.next
      recorded.next = undefined
      // as Node does when the thread cannot be created: the constructor throws, and no event follows
      if (next === 'throw') throw new Error('The Worker initialization failed.')
      built.push(options)
      super(file, options)
      recorded.workers.push(this)
      if (next === 'terminate') void this.terminate()
    }
  }
  return { ...actual, Worker: RecordedWorker, default: { ...actual, Worker: RecordedWorker } }
})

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
const { DecodeBudgetError, decodeBudgetInstalled, withDecodeBudget } = await import('../pdfDecodeBudget.mjs')
const { rebuild } = await import('../pdfDisarm.worker.mjs')
const { disarmPdf, disarmRuntime } = await import('../pdfDisarm')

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
    expect(await rebuild(bytes)).toEqual({ ...refused, stage: 'budget' })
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
    expect(await rebuild(build())).toEqual({ ...refused, stage: 'budget' })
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
      expect(await rebuild(onePage())).toEqual({ ...refused, stage: 'not-installed' })
      expect(load).not.toHaveBeenCalled()
    } finally {
      restore()
    }
    expect(decodeBudgetInstalled()).toBe(true)
    expect(await rebuild(onePage())).toMatchObject({ ok: true })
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

describe('Revision 1 the library runs in a throwaway Worker per file', () => {
  // a collection on demand, to read what stays in this thread
  setFlagsFromString('--expose-gc')
  const collect = runInNewContext('gc') as () => void

  /** a one-page PDF whose object stream holds `objects` as object 5, through Flate */
  const flateStm = (objects: string) => {
    const data = deflateSync(text(`5 0 ${objects}`))
    return onePage(concat(text(`4 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Length ${data.length} /Filter /FlateDecode >>\nstream\n`), data, text('\nendstream\nendobj\n')))
  }

  it('[SEC-1204-WORKER] an object stream of 16 000 000 [] is unreadable: the Worker passes its heap limit', async () => {
    const bytes = flateStm(`[${'[]'.repeat(16_000_000)}]`)
    const run = vi.spyOn(disarmRuntime, 'runWorker')
    expect(await disarmPdf(bytes)).toEqual(refused)
    await expect(run.mock.results[0].value).resolves.toMatchObject({ stage: 'memory' })
  })

  it('[SEC-1204-WORKER] three PDFs of 1 000 000 unique names each leave less than 16 MiB of heap in this thread', async () => {
    const files = ['a', 'b', 'c'].map((prefix) => flateStm(`[${Array.from({ length: 1_000_000 }, (_, i) => `/${prefix}${i}`).join('')}]`))
    collect()
    const before = process.memoryUsage().heapUsed
    // each is read and kept, so the names were parsed
    for (const bytes of files) expect((await disarmPdf(bytes)).ok).toBe(true)
    collect()
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(16 * MIB)
  })

  it('[SEC-1204-WORKER] a Worker that does not answer in time is stopped and the file is unreadable', async () => {
    expect(await disarmRuntime.runWorker(onePage(), { timeoutMs: 1 })).toEqual({ result: refused, stage: 'timeout' })
  })

  it('[SEC-1204-WORKER] empty bytes are unreadable, never kept', async () => {
    expect(await disarmRuntime.runWorker(new Uint8Array(0))).toEqual({ result: refused, stage: 'unreadable' })
    expect(await disarmPdf(new Uint8Array(0))).toEqual(refused)
  })

  it('[SEC-1204-WORKER] the Worker gets none of the environment and runs under heap limits', async () => {
    built.length = 0
    expect(await disarmPdf(onePage())).toMatchObject({ ok: true })
    expect(built).toEqual([expect.objectContaining({ env: {}, resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32 } })])
  })

  it('[SEC-1204-WORKER] the files traced into the inbound route are enough for the Worker to run', async () => {
    // a function holds what Next traced: `outputFileTracingIncludes` adds only the files its globs match, never what they import, and no import of the route's names the Worker
    const glob = createRequire(import.meta.url)('next/dist/compiled/glob') as (pattern: string, options: object, done: (error: Error | null, files: string[]) => void) => void
    const root = process.cwd()
    const expand = (pattern: string) => new Promise<string[]>((resolve, reject) => {
      glob(pattern, { cwd: root, nodir: true, dot: true }, (error, files) => { if (error) reject(error); else resolve(files) })
    })
    const config = (await import('../../../../../next.config')).default as { outputFileTracingIncludes?: Record<string, string[]> }
    const included = (await Promise.all((config.outputFileTracingIncludes?.['/api/email/inbound'] ?? []).map(expand))).flat()
    const alone = mkdtempSync(path.join(tmpdir(), 'lero-pdf-worker-'))
    try {
      for (const file of included) cpSync(path.join(root, file), path.join(alone, file))
      const worker = new Worker(path.join(alone, 'src/modules/contacts/lib/pdfDisarm.worker.mjs'), { workerData: { bytes: onePage() }, env: {} })
      // `once` rejects on the Worker's `error`, which a module it cannot find raises
      const [answer] = await once(worker, 'message')
      expect(answer).toMatchObject({ ok: true })
      await worker.terminate()
    } finally {
      rmSync(alone, { recursive: true, force: true })
    }
  })
})

describe('Revision 2 the end of a Worker, and a fault of the system in the log', () => {
  const failed = (stage: string) => ['[inbound-email]', { outcome: 'pdf_rebuild_failed', stage }]

  it('[SEC-1204-WORKER] a Worker past its time is terminated: it ends without ever answering', async () => {
    recorded.workers.length = 0
    const run = disarmRuntime.runWorker(onePage(), { timeoutMs: 1 })
    const answers: unknown[] = []
    recorded.workers[0].on('message', (answer) => answers.push(answer))
    const exit = once(recorded.workers[0], 'exit')
    expect(await run).toEqual({ result: refused, stage: 'timeout' })
    await exit
    // left to itself it posts its answer ahead of `exit`. The exit code tells nothing: a thread stopped before Node built its environment exits with 0
    expect(answers).toEqual([])
  })

  it('[SEC-1204-WORKER] a Worker that ends with no answer is unreadable at once', async () => {
    recorded.next = 'terminate'
    const started = Date.now()
    expect(await disarmRuntime.runWorker(onePage())).toEqual({ result: refused, stage: 'exit' })
    expect(Date.now() - started).toBeLessThan(5_000)
  })

  it.each(['error', 'exit', 'not-installed'] as const)('[SEC-1204-WORKER] a rebuild that ends with stage %s is logged as a fault of the system', async (stage) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(disarmRuntime, 'runWorker').mockResolvedValue({ result: { ok: false, refused: 'unreadable' }, stage })
    expect(await disarmPdf(onePage())).toEqual(refused)
    expect(log.mock.calls).toEqual([failed(stage)])
  })

  it('[SEC-1204-WORKER] a file past the decode budget, and a kept file, write no such line', async () => {
    const log = vi.spyOn(console, 'error')
    const run = vi.spyOn(disarmRuntime, 'runWorker').mockResolvedValueOnce({ result: { ok: false, refused: 'unreadable' }, stage: 'budget' })
    expect(await disarmPdf(onePage())).toEqual(refused)
    // the second call is the real Worker
    expect(await disarmPdf(onePage())).toMatchObject({ ok: true })
    expect(run).toHaveBeenCalledTimes(2)
    expect(log).not.toHaveBeenCalled()
  })

  it('[SEC-1204-WORKER] a thread Node cannot create is unreadable and logged', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    recorded.next = 'throw'
    expect(await disarmPdf(onePage())).toEqual(refused)
    expect(log.mock.calls).toEqual([failed('error')])
  })
})
