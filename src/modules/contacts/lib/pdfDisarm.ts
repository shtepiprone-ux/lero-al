import { constants, inflateRawSync } from 'node:zlib'
import { EncryptedPDFError, PDFArray, PDFDict, PDFDocument, PDFName, PDFStream, type PDFObject, type PDFPage } from '@cantoo/pdf-lib'
import type { AttachmentRefusal } from '@/types/database'

/**
 * Content disarm and reconstruction of a PDF received by mail (Task 1193, O1193-1): the document is rebuilt page by page in a new file, without JavaScript, actions,
 * embedded files, forms or annotations that act. A PDF that cannot be rebuilt is refused, never kept as received.
 *
 *  1. A guard runs before any parse. `@cantoo/pdf-lib` decodes without a limit (issue #179, open: `DecodeStream.ensureBuffer()` grows 1 MB to 2.1 GB), so it takes for
 *     stream data what the parser takes (after `stream` with any of its five line ends) and for Flate data what the library's `FlateStream` accepts, and inflates each with
 *     `node:zlib` under a shared 64 MiB limit on the output (again on its own output while that is Flate data, which catches a bomb inside a second Flate layer). A PDF that
 *     names LZW, RunLength, ASCIIHex or ASCII85 where the parser reads a name is refused: in its bytes outside stream data (all of its bytes when a word the parser resumes
 *     at after an error stands in a comment, a string or stream data), in its bytes from stream data that can be an object stream as they stand on, or in what inflates to
 *     an object stream. So is one with a segment `node:zlib` rejects: the library decodes some of those (a bad empty stored block), so their size cannot be counted.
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
 * true when the data can be an object stream, which starts, after the whitespace and comments the parser skips, with an object number; nothing else is parsed. Data that
 * ends inside such a comment can be one too: a part cut at an `endstream` the comment holds goes on past it.
 */
function opensObjectStream(data: Uint8Array): boolean {
  let at = 0
  while (at < data.length) {
    if (isWhitespace(data[at])) at++
    else if (data[at] === 0x25) {
      while (at < data.length && data[at] !== 0x0a && data[at] !== 0x0d) at++
      if (at === data.length) return true
    } else break
  }
  return data[at] >= 0x30 && data[at] <= 0x39
}

/**
 * Where, in order, the words stand that the parser resumes at after an error (`PDFParser.skipJibberish`): `xref` (and so `startxref`), `trailer`, and the `obj` of an
 * indirect-object header, read as `parseIndirectObjectHeader` reads it (two integers, whitespace or comments between them and, if any, before `obj`). It resumes at any
 * byte, so a header is looked for from every digit, whatever stands around it.
 */
function resumePoints(view: Buffer): number[] {
  const points: number[] = []
  for (const word of ['xref', 'trailer']) {
    for (let at = view.indexOf(word, 0, 'latin1'); at !== -1; at = view.indexOf(word, at + 1, 'latin1')) points.push(at)
  }
  // what of a header has been read, as bits: a number, the gap after it, a comment in that gap; the same for the second number; `o`; `ob`
  const NUM1 = 1, GAP1 = 2, NOTE1 = 4, NUM2 = 8, GAP2 = 16, NOTE2 = 32, O = 64, OB = 128
  let state = 0
  for (let i = 0; i < view.length; i++) {
    const b = view[i]
    let next = 0
    if (b >= 0x30 && b <= 0x39) next = NUM1 | (state & (GAP1 | NUM2) ? NUM2 : 0)
    else if (isWhitespace(b)) next = (state & (NUM1 | GAP1) ? GAP1 : 0) | (state & (NUM2 | GAP2) ? GAP2 : 0)
    else if (b === 0x25) next = (state & (NUM1 | GAP1) ? NOTE1 : 0) | (state & (NUM2 | GAP2) ? NOTE2 : 0)
    else if (b === 0x6f) next = state & (NUM2 | GAP2) ? O : 0
    else if (b === 0x62) next = state & O ? OB : 0
    else if (b === 0x6a && state & OB) points.push(i - 2)
    // a comment runs to the end of its line, whatever it holds
    if (state & NOTE1) next |= b === 0x0a || b === 0x0d ? GAP1 : NOTE1
    if (state & NOTE2) next |= b === 0x0a || b === 0x0d ? GAP2 : NOTE2
    state = next
  }
  return points.sort((a, b) => a - b)
}

/** the index after the literal string that opens at `from`, read as `PDFObjectParser.parseString` reads it: parentheses nest, a backslash escapes the next byte */
function literalStringEnd(view: Buffer, from: number): number {
  let depth = 0
  for (let i = from; i < view.length; i++) {
    if (view[i] === 0x5c) i++
    else if (view[i] === 0x28) depth++
    else if (view[i] === 0x29 && --depth === 0) return i + 1
  }
  return view.length
}

/**
 * The stream data the name scan leaves out: the parser reads no name there. One pass reads comments, literal and hex strings as the parser does; data opens at `stream`
 * after `>>` and ends before the next `endstream`. The pass agrees with the parser only while every word it resumes at after an error stands in neither a comment, a
 * string nor such data; when one does, nothing is left out. Data that can be an object stream is never left out, nor is anything after it.
 */
function unreadData(view: Buffer): Array<[start: number, end: number]> {
  const points = resumePoints(view)
  let point = 0
  /** asked about spans in the order of the file */
  const holdsPoint = (start: number, end: number) => {
    while (point < points.length && points[point] < start) point++
    return point < points.length && points[point] < end
  }
  const data: Array<[number, number]> = []
  let afterDictionary = false
  let at = 0
  while (at < view.length) {
    const b = view[at]
    let end = at + 1
    if (isWhitespace(b)) {
      at = end
      continue
    }
    if (b === 0x25) {
      while (end < view.length && view[end] !== 0x0a && view[end] !== 0x0d) end++
      if (holdsPoint(at, end)) return []
      at = end
      continue
    }
    const doubled = (b === 0x3c || b === 0x3e) && view[at + 1] === b
    if (doubled) end = at + 2
    if (b === 0x28 || (b === 0x3c && !doubled)) {
      const close = b === 0x3c ? view.indexOf(0x3e, at + 1) : -1
      end = b === 0x28 ? literalStringEnd(view, at) : close === -1 ? view.length : close + 1
      if (holdsPoint(at, end)) return []
    } else if (afterDictionary && view.toString('latin1', at, at + 6) === 'stream') {
      const after = at + 6
      const start = after + (STREAM_LINE_ENDS.find((lineEnd) => view.toString('latin1', after, after + lineEnd.length) === lineEnd)?.length ?? 0)
      const next = view.indexOf('endstream', start, 'latin1')
      end = next === -1 ? view.length : next
      if (holdsPoint(start, end)) return []
      // the parser reads an object stream's data as objects, with a filter or without one, and takes its end from `/Length`, which this pass does not read: the data may
      // hold an `endstream` of its own, so from an object stream on nothing is left out
      if (opensObjectStream(view.subarray(start, end))) return data
      data.push([start, end])
    }
    afterDictionary = b === 0x3e && doubled
    at = end
  }
  return data
}

/** true when a filter of FILTER_NAMES is named anywhere the parser can read a name from the file itself */
function namesFilter(bytes: Uint8Array): boolean {
  const view = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let from = 0
  for (const [start, end] of unreadData(view)) {
    if (holdsName(view.subarray(from, start), FILTER_NAMES)) return true
    from = end
  }
  return holdsName(view.subarray(from), FILTER_NAMES)
}

/**
 * Inflates, before the parser does, every segment the parser can take for Flate data. `unbounded`: they pass the limit in all, one inflates to an object stream that names a
 * filter the library decodes without a limit, or there are more streams than the guard accepts. `undecodable`: `node:zlib` rejects a segment, so its size is not known.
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
      if (total > MAX_INFLATED || (opensObjectStream(inflated) && holdsName(inflated, FILTER_NAMES))) return 'unbounded'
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
  if (namesFilter(bytes)) return refuse('unreadable')
  const streams = inspectStreams(bytes)
  if (streams === 'unbounded') return refuse('unreadable')
  // the stream data of an encrypted file is random: a part of it that passes for a Flate header must not replace the reason staff are shown
  if (streams === 'undecodable') return refuse(holdsName(bytes, ENCRYPTION_NAMES) ? 'pdf_protected' : 'unreadable')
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
