// @ts-check
import { isMainThread, parentPort, workerData } from 'node:worker_threads'
import { EncryptedPDFError, PDFArray, PDFDict, PDFDocument, PDFName, PDFStream } from '@cantoo/pdf-lib'
import { decodeBudgetInstalled, withDecodeBudget } from './pdfDecodeBudget.mjs'

/**
 * The rebuild of a received PDF (steps 2-4 of the header comment of `pdfDisarm`), run in a throwaway Worker, one per file (Task 1204, O1204-3): the objects the library
 * builds from decoded bytes are bounded by the Worker's heap limit, and the names and references it keeps for good in module-level maps end with the Worker. The decode
 * budget stays inside it, because a heap limit does not count an `ArrayBuffer`.
 *
 * JavaScript, not TypeScript: Node loads this file as it is, with no build step and no path alias. A file it imports is traced into the inbound route by `next.config.ts`.
 */

const MAX_DECODED = 64 * 1024 * 1024
const REMOVED_ANNOTATIONS = new Set(['Widget', 'FileAttachment', 'Screen', 'Movie', 'Sound', 'RichMedia', '3D'])
/** names the rebuilt document must not hold anywhere, as key or as value */
const DANGEROUS_NAMES = new Set([
  'JS', 'JavaScript', 'Launch', 'OpenAction', 'AA', 'AF', 'EmbeddedFile', 'EmbeddedFiles', 'AcroForm', 'XFA',
  ...REMOVED_ANNOTATIONS,
])

/** @param {string} value */
const NAME = (value) => PDFName.of(value)

/**
 * a page cleaned of its actions, in the source, before it is copied
 * @param {import('@cantoo/pdf-lib').PDFPage} page
 */
function cleanPage(page) {
  const context = page.doc.context
  page.node.delete(NAME('AA'))
  page.node.delete(NAME('AF'))
  const annotations = page.node.Annots()
  if (!annotations) return
  for (let i = annotations.size() - 1; i >= 0; i--) {
    const annotation = context.lookup(annotations.get(i))
    const subtype = annotation instanceof PDFDict ? context.lookup(annotation.get(NAME('Subtype'))) : undefined
    if (!(annotation instanceof PDFDict) || (subtype instanceof PDFName && REMOVED_ANNOTATIONS.has(subtype.decodeText()))) {
      annotations.remove(i)
      continue
    }
    annotation.delete(NAME('A'))
    annotation.delete(NAME('AA'))
    annotation.delete(NAME('AF'))
  }
}

/**
 * true when the name, as a key or a value, is one the rebuilt document must not hold; a PDF string is text and is never read as a name
 * @param {import('@cantoo/pdf-lib').PDFObject | undefined} object
 * @returns {boolean}
 */
function holdsDangerousName(object) {
  if (object instanceof PDFName) return DANGEROUS_NAMES.has(object.decodeText())
  if (object instanceof PDFStream) return holdsDangerousName(object.dict)
  if (object instanceof PDFDict) return object.entries().some(([key, value]) => holdsDangerousName(key) || holdsDangerousName(value))
  if (object instanceof PDFArray) return object.asArray().some(holdsDangerousName)
  return false
}

/** @typedef {'not-installed' | 'encrypted' | 'unreadable' | 'no-pages' | 'dangerous' | 'budget'} RebuildStage where a file was refused */
/** @typedef {{ ok: true, bytes: Uint8Array<ArrayBuffer> } | { ok: false, refused: 'pdf_protected' | 'unreadable', stage: RebuildStage }} Rebuilt */

/**
 * The rebuilt PDF, or why there is none. Fail closed: nothing is read when the budget is not installed, and a passed budget refuses whatever the library returned.
 * @param {Uint8Array} bytes
 * @returns {Promise<Rebuilt>}
 */
export async function rebuild(bytes) {
  /**
   * @param {RebuildStage} stage
   * @returns {Rebuilt}
   */
  const refuse = (stage) => ({ ok: false, refused: stage === 'encrypted' ? 'pdf_protected' : 'unreadable', stage })
  if (!decodeBudgetInstalled()) return refuse('not-installed')
  const { result, exceeded } = await withDecodeBudget(MAX_DECODED, /** @returns {Promise<Rebuilt>} */ async () => {
    /** @type {PDFDocument} */
    let source
    try {
      source = await PDFDocument.load(bytes)
    } catch (error) {
      return refuse(error instanceof EncryptedPDFError ? 'encrypted' : 'unreadable')
    }
    try {
      if (source.getPageCount() === 0) return refuse('no-pages')
      source.getForm().flatten()
      for (const page of source.getPages()) cleanPage(page)
      const output = await PDFDocument.create()
      for (const page of await output.copyPages(source, source.getPageIndices())) output.addPage(page)
      if (output.context.enumerateIndirectObjects().some(([, object]) => holdsDangerousName(object))) return refuse('dangerous')
      const saved = await output.save({ addDefaultPage: false, updateFieldAppearances: false })
      return { ok: true, bytes: new Uint8Array(saved) }
    } catch {
      return refuse('unreadable')
    }
  })
  return exceeded ? refuse('budget') : result
}

// as a Worker: one file, one answer, the saved bytes moved rather than copied
if (!isMainThread && parentPort) {
  const answer = await rebuild(workerData.bytes)
  parentPort.postMessage(answer, answer.ok ? [answer.bytes.buffer] : [])
}
