import { constants, inflateSync } from 'node:zlib'
import { EncryptedPDFError, PDFArray, PDFDict, PDFDocument, PDFName, PDFStream, type PDFObject, type PDFPage } from '@cantoo/pdf-lib'
import type { AttachmentRefusal } from '@/types/database'

/**
 * Content disarm and reconstruction of a PDF received by mail (Task 1193, O1193-1): the document is rebuilt page by page in a new file, without JavaScript, actions,
 * embedded files, forms or annotations that act. A PDF that cannot be rebuilt is refused, never kept as received.
 *
 *  1. A guard runs before any parse. `@cantoo/pdf-lib` decodes without a limit (issue #179, open: `DecodeStream.ensureBuffer()` grows 1 MB to 2.1 GB), so a PDF that names
 *     LZW, RunLength, ASCIIHex or ASCII85 is refused, and every stream that is Flate data is inflated here with `node:zlib` under a shared 64 MiB limit on the output
 *     (again on its own output while it inflates, which catches a bomb inside a second Flate layer).
 *  2. The source is loaded (an encrypted one is `pdf_protected`), its form is flattened, and every source page is cleaned BEFORE it is copied: `/AA` and `/AF` of the page, `/A`,
 *     `/AA` and `/AF` of each annotation, and the annotations that carry code or files. Cleaning the copy would leave the removed annotation's objects (a file attachment's
 *     `/EmbeddedFile`) in the new document, because copying registers them there; cleaned first, they are never copied.
 *  3. The pages are copied into a new document, which has no catalog entries of the source (names, outlines, `/OpenAction`, `/AcroForm`, embedded files).
 *  4. Fail closed: the new document is read once more, and a dangerous name left anywhere in it (a popup that points back to a removed annotation, a file attached to an
 *     XObject) refuses the file.
 */

export type DisarmResult = { ok: true; bytes: Uint8Array<ArrayBuffer> } | { ok: false; refused: Extract<AttachmentRefusal, 'pdf_protected' | 'unreadable'> }

const MAX_INFLATED = 64 * 1024 * 1024
/** every `stream` keyword costs one inflate attempt; a file with more is refused before the guard itself becomes the cost */
const MAX_STREAMS = 100_000
/** a name longer than this cannot decode to one of FILTER_NAMES (`#xx` escapes make a name at most three times longer) */
const MAX_NAME_SCAN = 64
const FILTER_NAMES = new Set(['LZWDecode', 'LZW', 'RunLengthDecode', 'RL', 'ASCIIHexDecode', 'AHx', 'ASCII85Decode', 'A85'])
const REMOVED_ANNOTATIONS = new Set(['Widget', 'FileAttachment', 'Screen', 'Movie', 'Sound', 'RichMedia', '3D'])
/** names the rebuilt document must not hold anywhere, as key or as value */
const DANGEROUS_NAMES = new Set([
  'JS', 'JavaScript', 'Launch', 'OpenAction', 'AA', 'AF', 'EmbeddedFile', 'EmbeddedFiles', 'AcroForm', 'XFA',
  ...REMOVED_ANNOTATIONS,
])

const NAME = (value: string) => PDFName.of(value)

const isWhitespace = (b: number) => b === 0x00 || b === 0x09 || b === 0x0a || b === 0x0c || b === 0x0d || b === 0x20
// ( ) < > [ ] { } / %
const isDelimiter = (b: number) => b === 0x28 || b === 0x29 || b === 0x3c || b === 0x3e || b === 0x5b || b === 0x5d || b === 0x7b || b === 0x7d || b === 0x2f || b === 0x25
const hex = (b: number) => (b >= 0x30 && b <= 0x39 ? b - 0x30 : b >= 0x41 && b <= 0x46 ? b - 0x37 : b >= 0x61 && b <= 0x66 ? b - 0x57 : -1)

/** true when some PDF name of the file, with its `#xx` escapes decoded, is one of the filters the library decodes without a limit */
function namesUnboundedFilter(bytes: Uint8Array): boolean {
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (let slash = view.indexOf(0x2f); slash !== -1; slash = view.indexOf(0x2f, slash + 1)) {
    let end = slash + 1
    while (end < view.length && end - slash <= MAX_NAME_SCAN && !isWhitespace(view[end]) && !isDelimiter(view[end])) end++
    if (end - slash > MAX_NAME_SCAN) continue
    let name = ''
    for (let i = slash + 1; i < end; i++) {
      // `#` and two hex digits stand for one byte of the name
      if (view[i] === 0x23 && i + 2 < end) {
        const high = hex(view[i + 1])
        const low = hex(view[i + 2])
        if (high >= 0 && low >= 0) {
          name += String.fromCharCode(high * 16 + low)
          i += 2
          continue
        }
      }
      name += String.fromCharCode(view[i])
    }
    if (FILTER_NAMES.has(name)) return true
  }
  return false
}

/** a zlib header: deflate, a window of at most 32 KiB, no preset dictionary, and the check value of RFC 1950 */
const looksFlate = (data: Uint8Array, at: number) =>
  at + 1 < data.length && (data[at] & 0x0f) === 8 && data[at] >> 4 <= 7 && (data[at + 1] & 0x20) === 0 && ((data[at] << 8) | data[at + 1]) % 31 === 0

/** false when the streams of the file inflate to more than the limit in all, or when there are more streams than the guard accepts */
function inflatesWithinLimit(bytes: Uint8Array): boolean {
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let total = 0
  let streams = 0
  for (let hit = view.indexOf('stream', 0, 'latin1'); hit !== -1; hit = view.indexOf('stream', hit + 6, 'latin1')) {
    if (hit >= 3 && view.toString('latin1', hit - 3, hit) === 'end') continue
    const after = hit + 6
    const start = view[after] === 0x0d && view[after + 1] === 0x0a ? after + 2 : view[after] === 0x0a || view[after] === 0x0d ? after + 1 : -1
    if (start === -1) continue
    if (++streams > MAX_STREAMS) return false
    let data: Uint8Array = view.subarray(start)
    while (looksFlate(data, 0)) {
      let inflated: Buffer
      try {
        inflated = inflateSync(data, { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: MAX_INFLATED - total + 1 })
      } catch (error) {
        // past the budget: a bomb; any other error: not Flate data, which counts nothing
        if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') return false
        break
      }
      total += inflated.length
      if (total > MAX_INFLATED) return false
      data = inflated
    }
  }
  return true
}

/** a page cleaned of its actions, in the source, before it is copied */
function cleanPage(page: PDFPage): void {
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

/** true when the name, as a key or a value, is one the rebuilt document must not hold; a PDF string is text and is never read as a name */
function holdsDangerousName(object: PDFObject | undefined): boolean {
  if (object instanceof PDFName) return DANGEROUS_NAMES.has(object.decodeText())
  if (object instanceof PDFStream) return holdsDangerousName(object.dict)
  if (object instanceof PDFDict) return object.entries().some(([key, value]) => holdsDangerousName(key) || holdsDangerousName(value))
  if (object instanceof PDFArray) return object.asArray().some(holdsDangerousName)
  return false
}

export async function disarmPdf(bytes: Uint8Array): Promise<DisarmResult> {
  const refuse = (refused: 'pdf_protected' | 'unreadable'): DisarmResult => ({ ok: false, refused })
  if (namesUnboundedFilter(bytes) || !inflatesWithinLimit(bytes)) return refuse('unreadable')
  let source: PDFDocument
  try {
    source = await PDFDocument.load(bytes)
  } catch (error) {
    return refuse(error instanceof EncryptedPDFError ? 'pdf_protected' : 'unreadable')
  }
  try {
    if (source.getPageCount() === 0) return refuse('unreadable')
    source.getForm().flatten()
    for (const page of source.getPages()) cleanPage(page)
    const output = await PDFDocument.create()
    for (const page of await output.copyPages(source, source.getPageIndices())) output.addPage(page)
    if (output.context.enumerateIndirectObjects().some(([, object]) => holdsDangerousName(object))) return refuse('unreadable')
    const saved = await output.save({ addDefaultPage: false, updateFieldAppearances: false })
    return { ok: true, bytes: new Uint8Array(saved) }
  } catch {
    return refuse('unreadable')
  }
}
