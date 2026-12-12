import { constants, inflateRawSync } from 'node:zlib'
import { EncryptedPDFError, PDFArray, PDFDict, PDFDocument, PDFName, PDFStream, type PDFObject, type PDFPage } from '@cantoo/pdf-lib'
import type { AttachmentRefusal } from '@/types/database'
import { decodeBudgetInstalled, withDecodeBudget } from './pdfDecodeBudget'

/**
 * Content disarm and reconstruction of a PDF received by mail (Task 1193, O1193-1): the document is rebuilt page by page in a new file, without JavaScript, actions,
 * embedded files, forms or annotations that act. A PDF that cannot be rebuilt is refused, never kept as received.
 *
 *  1. `@cantoo/pdf-lib` decodes without a limit (issue #179, open), so it runs under one budget of 64 MiB on what it takes to decode a document (`pdfDecodeBudget`, which
 *     names when it goes): past it the file is refused, whatever the library returned, and every PDF is refused when the budget is not installed. A guard runs before any
 *     parse as well: it takes for stream data what the parser takes (after `stream` with any of its five line ends) and for Flate data what the library's `FlateStream`
 *     accepts, and inflates each with `node:zlib` under a shared 64 MiB limit on the output (again on its own output while that is Flate data, which catches a bomb inside a
 *     second Flate layer). A file with a segment `node:zlib` rejects is refused too: the library decodes some of those (a bad empty stored block), so their size cannot be counted.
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
/** a name longer than this cannot decode to one of ENCRYPTION_NAMES (`#xx` escapes make a name at most three times longer) */
const MAX_NAME_SCAN = 64
const ENCRYPTION_NAMES = new Set(['Encrypt'])
/** what may stand between `stream` and its data, in the order the parser tries them (`Keywords.streamEOF1` to `streamEOF4`); with none of them the data follows at once */
const STREAM_LINE_ENDS = [' \r\n', '\r\n', '\r', '\n']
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

/** true when some PDF name of the bytes, with its `#xx` escapes decoded, is one of `wanted` */
function holdsName(bytes: Uint8Array, wanted: ReadonlySet<string>): boolean {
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
    if (wanted.has(name)) return true
  }
  return false
}

/** the header check of the library's `FlateStream`: the deflate method, the check value of RFC 1950, no preset dictionary, any window size */
const isFlate = (data: Uint8Array) => data.length >= 2 && (data[0] & 0x0f) === 8 && ((data[0] << 8) | data[1]) % 31 === 0 && (data[1] & 0x20) === 0

/**
 * Inflates, before the parser does, every segment the parser can take for Flate data. `unbounded`: they pass the limit in all, or there are more streams than the guard
 * accepts. `undecodable`: `node:zlib` rejects a segment, so its size is not known.
 */
function inspectStreams(bytes: Uint8Array): 'bounded' | 'unbounded' | 'undecodable' {
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let total = 0
  let streams = 0
  for (let hit = view.indexOf('stream', 0, 'latin1'); hit !== -1; hit = view.indexOf('stream', hit + 6, 'latin1')) {
    if (hit >= 3 && view.toString('latin1', hit - 3, hit) === 'end') continue
    if (++streams > MAX_STREAMS) return 'unbounded'
    const after = hit + 6
    const lineEnd = STREAM_LINE_ENDS.find((end) => view.toString('latin1', after, after + end.length) === end) ?? ''
    let data: Uint8Array = view.subarray(after + lineEnd.length)
    while (isFlate(data)) {
      let inflated: Buffer
      try {
        // raw, after the two header bytes: `node:zlib` refuses a header with a window over 32 KiB, which the library accepts
        inflated = inflateRawSync(data.subarray(2), { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: MAX_INFLATED - total + 1 })
      } catch (error) {
        return (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? 'unbounded' : 'undecodable'
      }
      total += inflated.length
      if (total > MAX_INFLATED) return 'unbounded'
      data = inflated
    }
  }
  return 'bounded'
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
  if (!decodeBudgetInstalled()) return refuse('unreadable')
  const streams = inspectStreams(bytes)
  if (streams === 'unbounded') return refuse('unreadable')
  // the stream data of an encrypted file is random: a part of it that passes for a Flate header must not replace the reason staff are shown
  if (streams === 'undecodable') return refuse(holdsName(bytes, ENCRYPTION_NAMES) ? 'pdf_protected' : 'unreadable')
  const { result, exceeded } = await withDecodeBudget(MAX_INFLATED, async (): Promise<DisarmResult> => {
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
  })
  return exceeded ? refuse('unreadable') : result
}
