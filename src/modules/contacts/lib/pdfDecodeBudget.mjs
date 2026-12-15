// @ts-check
import { AsyncLocalStorage } from 'node:async_hooks'
import { PDFArray, PDFContext, PDFDict, PDFName, PDFRawStream, decodePDFRawStream } from '@cantoo/pdf-lib'

/**
 * A limit on the memory `@cantoo/pdf-lib` takes to decode one document (Task 1204). It is a temporary mitigation of the library's issue #179 (open: "Unbounded buffer growth in
 * DecodeStream allows decompression bombs", https://github.com/cantoo-scribe/pdf-lib/issues/179): this module goes when a release limits `ensureBuffer`.
 *
 * Two methods of the library are wrapped, once, at import. `DecodeStream.prototype.ensureBuffer`, the one way a decoder grows its output, is charged with the growth asked for,
 * before the memory is taken. `PDFDict.prototype.lookup`, through which `decodePDFRawStream` reads a `/Filter` array ahead of building one decoder for each entry, is charged
 * for those decoders. A charge past the limit throws; the library swallows errors of an object it parses, so the budget is marked too and its owner reads the mark.
 *
 * JavaScript, not TypeScript: it runs in the Worker of `pdfDisarm.worker.mjs`, whose files Node loads as they are, with no build step.
 */

const STREAM_LIMIT = 64 * 1024 * 1024
/** charged for one entry of a `/Filter` array, before any output: above what the largest decoder takes, an LZW decoder with 24 KiB of tables */
const DECODER_COST = 32 * 1024
const PUBLIC_FILTERS = ['FlateDecode', 'LZWDecode', 'ASCII85Decode', 'ASCIIHexDecode', 'RunLengthDecode']

export class DecodeBudgetError extends Error {
  constructor() {
    super('PDF decoding passed its memory budget')
    this.name = 'DecodeBudgetError'
  }
}

/** @typedef {{ limit: number, used: number, exceeded: boolean }} Budget */
/** @type {AsyncLocalStorage<Budget>} */
const budgets = new AsyncLocalStorage()

/**
 * takes `bytes` from the budget of the running call; outside one, `total` (all that this one stream asks for) must stay within 64 MiB by itself
 * @param {number} bytes
 * @param {number} total
 */
function charge(bytes, total) {
  const budget = budgets.getStore()
  if (budget) {
    budget.used += bytes
    if (budget.used <= budget.limit) return
    budget.exceeded = true
  } else if (total <= STREAM_LIMIT) {
    return
  }
  throw new DecodeBudgetError()
}

/**
 * a stream of the filter; the two bytes are the zlib header `FlateDecode` reads as its decoder is built
 * @param {string} filter
 */
const probe = (filter) => PDFRawStream.of(PDFContext.create().obj({ Filter: filter }), new Uint8Array([0x78, 0x9c]))

/** @typedef {(this: object, requested: number) => Uint8Array} Grow */
/** @typedef {(this: PDFDict, key: PDFName, ...types: unknown[]) => import('@cantoo/pdf-lib').PDFObject | undefined} Lookup */

/** the class of the library's decoders is not exported: it is the parent of any decoder's class */
const decoderBase = /** @type {{ ensureBuffer?: Grow }} */ (Object.getPrototypeOf(Object.getPrototypeOf(decodePDFRawStream(probe('RunLengthDecode')))))
const grow = decoderBase.ensureBuffer
/**
 * the highest size each stream has asked for, which it has been charged for
 * @type {WeakMap<object, number>}
 */
const charged = new WeakMap()

/**
 * @this {object}
 * @param {number} requested
 */
function budgetedGrow(requested) {
  const before = charged.get(this) ?? 0
  if (requested > before) {
    charge(requested - before, requested)
    charged.set(this, requested)
  }
  return /** @type {Grow} */ (grow).call(this, requested)
}

const lookup = /** @type {Lookup} */ (PDFDict.prototype.lookup)
const FILTER = PDFName.of('Filter')

/**
 * @this {PDFDict}
 * @param {PDFName} key
 * @param {...unknown} types
 */
function budgetedLookup(key, ...types) {
  const value = lookup.call(this, key, ...types)
  if (key === FILTER && value instanceof PDFArray) charge(value.size() * DECODER_COST, value.size() * DECODER_COST)
  return value
}

if (grow) decoderBase.ensureBuffer = budgetedGrow
PDFDict.prototype.lookup = /** @type {typeof PDFDict.prototype.lookup} */ (budgetedLookup)

/**
 * true when a call of `name` on `target` runs `method`: the first object of the prototype chain that has the name holds that method
 * @param {object} target
 * @param {string} name
 * @param {unknown} method
 */
function runs(target, name, method) {
  /** @type {object | null} */
  let holder = target
  while (holder && !Object.prototype.hasOwnProperty.call(holder, name)) holder = Object.getPrototypeOf(holder)
  return holder !== null && /** @type {Record<string, unknown>} */ (holder)[name] === method
}

/** false when a decoder of a public filter, or the dictionary its filter is read from, would run another method than the wrapped one: nothing would be counted there */
export function decodeBudgetInstalled() {
  return PUBLIC_FILTERS.every((filter) => {
    const stream = probe(filter)
    return runs(decodePDFRawStream(stream), 'ensureBuffer', budgetedGrow) && runs(stream.dict, 'lookup', budgetedLookup)
  })
}

/**
 * runs `fn` with one budget of `limit` bytes for all that the library decodes in it; `exceeded` is true when a charge passed it, whatever `fn` then returned
 * @template T
 * @param {number} limit
 * @param {() => T | Promise<T>} fn
 * @returns {Promise<{ result: T, exceeded: boolean }>}
 */
export async function withDecodeBudget(limit, fn) {
  /** @type {Budget} */
  const budget = { limit, used: 0, exceeded: false }
  const result = await budgets.run(budget, fn)
  return { result, exceeded: budget.exceeded }
}
