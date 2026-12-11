import { Unzip, UnzipInflate, unzipSync } from 'fflate'
import { sniffImageType } from '@/lib/uploads/imageSniff'
import type { AttachmentRefusal } from '@/types/database'
import { disarmPdf } from './pdfDisarm'

/**
 * What a file of a received mail may become before anyone can open it (Task 1193; owner decisions O1193-1 to O1193-4, 2026-12-11): only documents, pictures and PDFs.
 * The BYTES decide, never the declared type and never the name (the name only tells a text file from unknown bytes). `admitAttachment` answers `kept` with the bytes to store,
 * their type and whether a browser may show them inline, or `refused` with a code the inquiry dialog turns into words. In this order:
 *  1. `%PDF-` within the first 1024 bytes, under any name: the PDF is rebuilt without active content (`pdfDisarm`), else refused.
 *  2. JPEG, PNG, WebP: as received, inline. HEIC, HEIF, AVIF, TIFF, BMP: as received, attachment. GIF, SVG and every other image are not on the list.
 *  3. ZIP: DOCX, XLSX, ODT, ODS only, and only without macros, embedded objects, ActiveX, external links, Basic or Scripts parts, a remote template or DDE.
 *  4. OLE2 (DOC, XLS, a password-protected Office file) and RTF: refused as old or protected.
 *  5. A name ending `.txt` or `.csv` over bytes without NUL: attachment.
 *  6. Anything else, an empty file included: refused.
 * Refused bytes are never stored. A kept file that is not a picture or a PDF is stored as `application/octet-stream` and `attachment`, so a browser downloads it.
 */

export type Admission =
  | { kept: true; bytes: Uint8Array<ArrayBuffer>; contentType: string; inline: boolean }
  | { kept: false; refused: AttachmentRefusal }

const PDF_WINDOW = 1024
/** the files read from a ZIP are inflated under one limit on the OUTPUT: a size the ZIP declares is never trusted */
const MAX_ZIP_INFLATED = 32 * 1024 * 1024
/** a start tag this long is not a field or a relationship of an Office file */
const MAX_TAG_LENGTH = 8192
const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'avif', 'avis'])
const OLE2 = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
const RTF = [0x7b, 0x5c, 0x72, 0x74, 0x66]   // {\rtf
const ODF_TYPES = new Set(['application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.spreadsheet'])
/** parts that hold code, objects or links (compared in lower case: a part name of an Office package is case-insensitive) */
const ACTIVE_PARTS = ['vbaproject.bin', 'vbadata.xml', 'activex/', 'embeddings/', 'macrosheets/', 'xl/externallinks/', 'basic/', 'scripts/']
const ACTIVE_PREFIX = 'object '

/** `bytes` are what the caller read from the mail (`new Uint8Array(content)`), or what the rebuild of a PDF saved: both own an ArrayBuffer */
const kept = (bytes: Uint8Array, contentType: string, inline: boolean): Admission => ({ kept: true, bytes: bytes as Uint8Array<ArrayBuffer>, contentType, inline })
const refused = (code: AttachmentRefusal): Admission => ({ kept: false, refused: code })
const startsWith = (bytes: Uint8Array, signature: readonly number[]) => bytes.length >= signature.length && signature.every((b, i) => bytes[i] === b)
const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to))

/** the `ftyp` box of the HEIF and AVIF family: the brand at byte 8 */
const isHeif = (bytes: Uint8Array) => bytes.length >= 12 && ascii(bytes, 4, 8) === 'ftyp' && HEIF_BRANDS.has(ascii(bytes, 8, 12))

/** TIFF (`II*\0`, `MM\0*`) and BMP (`BM`) */
const isTiffOrBmp = (bytes: Uint8Array) => startsWith(bytes, [0x49, 0x49, 0x2a, 0x00]) || startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a]) || startsWith(bytes, [0x42, 0x4d])

const hasPdfHeader = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, PDF_WINDOW)).indexOf('%PDF-', 0, 'latin1') !== -1

// ── XML, read in one pass ───────────────────────────────────────────────────

class LimitError extends Error {}

/** the XML entities and character references of an attribute or a text, decoded (a `Target` written as `&#104;ttps:` is an https target) */
function decodeXml(value: string): string {
  return value.replace(/&#x([0-9a-f]{1,6});|&#(\d{1,7});|&(lt|gt|amp|quot|apos);/gi, (_whole, hexCode: string | undefined, decimal: string | undefined, named: string | undefined) => {
    if (named) return { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[named.toLowerCase()] ?? ''
    const code = hexCode ? parseInt(hexCode, 16) : parseInt(decimal ?? '', 10)
    return code <= 0x10ffff ? String.fromCodePoint(code) : ''
  })
}

interface StartTag {
  /** the element name without its namespace prefix */
  name: string
  /** the attributes by lower-case name, without their prefix; a value is read between the quotes it has, entities decoded */
  attributes: Map<string, string>
  /** the text up to the next tag, entities decoded */
  text: string
}

/**
 * The start tags of an XML text with their text, in ONE pass (a pattern with a quoted value that never closes would be re-tried from every `<`, which is quadratic on a
 * 32 MiB part). Comments, CDATA sections and processing instructions are skipped whole, so a quote inside one never swallows the real tags after it. An unterminated tag ends
 * the text. Only the tags `wanted` are decoded; a wanted tag longer than `MAX_TAG_LENGTH` is a hostile file.
 */
function* startTags(xml: string, wanted: ReadonlySet<string>): Generator<StartTag> {
  const length = xml.length
  let at = xml.indexOf('<')
  while (at !== -1) {
    if (xml.startsWith('<!--', at) || xml.startsWith('<![CDATA[', at) || xml.startsWith('<?', at)) {
      const close = xml.startsWith('<!--', at) ? '-->' : xml.startsWith('<?', at) ? '?>' : ']]>'
      const end = xml.indexOf(close, at + 2)
      if (end === -1) return
      at = xml.indexOf('<', end + close.length)
      continue
    }
    if (xml[at + 1] === '/') {
      // an end tag: nothing to read, its text belongs to no start tag
      const close = xml.indexOf('>', at)
      if (close === -1) return
      at = xml.indexOf('<', close + 1)
      continue
    }
    let nameEnd = at + 1
    while (nameEnd < length && !' \t\r\n/>'.includes(xml[nameEnd])) nameEnd++
    let quote = ''
    let end = nameEnd
    for (; end < length; end++) {
      const c = xml[end]
      if (quote) { if (c === quote) quote = '' } else if (c === '"' || c === "'") quote = c
      else if (c === '>') break
    }
    if (end >= length) return
    const qualified = xml.slice(at + 1, nameEnd)
    const name = qualified.slice(qualified.indexOf(':') + 1)
    const next = xml.indexOf('<', end + 1)
    if (wanted.has(name)) {
      if (end - nameEnd > MAX_TAG_LENGTH) throw new LimitError()
      const attributes = new Map<string, string>()
      // the look-behind keeps a long run of name characters from being re-tried from each of its letters
      for (const match of xml.slice(nameEnd, end).matchAll(/(?<![\w:.-])([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
        const key = match[1].toLowerCase()
        attributes.set(key.slice(key.indexOf(':') + 1), decodeXml(match[2] ?? match[3] ?? ''))
      }
      yield { name, attributes, text: decodeXml(xml.slice(end + 1, next === -1 ? length : next)) }
    }
    at = next
  }
}

/** a template that Word loads from the network or from a share when the document opens */
function hasRemoteTemplate(relationships: string): boolean {
  for (const { attributes } of startTags(relationships, new Set(['Relationship']))) {
    if (!(attributes.get('type') ?? '').toLowerCase().endsWith('/attachedtemplate')) continue
    if ((attributes.get('targetmode') ?? '').toLowerCase() !== 'external') continue
    const target = (attributes.get('target') ?? '').trim().toLowerCase()
    if (target.startsWith('http:') || target.startsWith('https:') || target.startsWith('\\\\')) return true
  }
  return false
}

const isDdeInstruction = (instruction: string) => /^\s*DDE(?:AUTO)?(?![A-Za-z0-9])/i.test(instruction)

/** a DDE or DDEAUTO field: its instruction is read per field, as Word reads it, so a name split over runs (`DD` + `EAUTO`) is one instruction */
function hasDdeField(xml: string): boolean {
  const open: string[] = []
  for (const { name, attributes, text } of startTags(xml, new Set(['fldChar', 'instrText', 'fldSimple']))) {
    if (name === 'fldChar') {
      const type = attributes.get('fldchartype')
      if (type === 'begin') open.push('')
      else if (type === 'end') {
        const instruction = open.pop()
        if (instruction !== undefined && isDdeInstruction(instruction)) return true
      }
    } else if (name === 'instrText') {
      if (open.length > 0) open[open.length - 1] += text
      else if (isDdeInstruction(text)) return true
    } else if (isDdeInstruction(attributes.get('instr') ?? '')) {
      return true
    }
  }
  return open.some(isDdeInstruction)
}

// ── ZIP: DOCX, XLSX, ODT, ODS ───────────────────────────────────────────────

/**
 * Reads the named entries of a ZIP, inflating with a count on the OUTPUT (the declared size is never used). Returns their texts and every name the local headers showed.
 * Entries not wanted are never inflated.
 */
function readEntries(bytes: Uint8Array, wanted: ReadonlySet<string>): { contents: Map<string, string>; localNames: string[] } {
  const contents = new Map<string, string>()
  const localNames: string[] = []
  let total = 0
  const unzip = new Unzip((file) => {
    localNames.push(file.name)
    if (!wanted.has(file.name) || contents.has(file.name)) return
    const chunks: Uint8Array[] = []
    file.ondata = (error, chunk, final) => {
      if (error) throw error
      total += chunk.length
      if (total > MAX_ZIP_INFLATED) {
        file.terminate()
        throw new LimitError()
      }
      chunks.push(chunk)
      if (final) contents.set(file.name, new TextDecoder().decode(Buffer.concat(chunks)))
    }
    file.start()
  })
  unzip.register(UnzipInflate)
  unzip.push(bytes, true)
  return { contents, localNames }
}

function admitZip(bytes: Uint8Array): Admission {
  const names: string[] = []
  try {
    // the central directory is read without inflating anything: the filter refuses every entry
    unzipSync(bytes, { filter: (file) => { names.push(file.name); return false } })
  } catch {
    return refused('unreadable')
  }
  if (new Set(names).size !== names.length) return refused('unreadable')
  const has = (name: string) => names.includes(name)
  const ooxml = has('[Content_Types].xml')
  const kind = ooxml && has('word/document.xml') ? 'docx' : ooxml && has('xl/workbook.xml') ? 'xlsx' : has('mimetype') && has('content.xml') ? 'odf' : null
  if (kind === null) return refused('type_not_allowed')

  try {
    const wanted = new Set<string>(kind === 'docx' ? ['word/document.xml', 'word/_rels/settings.xml.rels'] : kind === 'odf' ? ['mimetype', 'content.xml'] : [])
    const { contents, localNames } = readEntries(bytes, wanted)
    // an entry the central directory names, and the local headers do not reach, is a broken ZIP
    for (const name of wanted) if (names.includes(name) && !contents.has(name)) return refused('unreadable')
    if (kind === 'odf' && !ODF_TYPES.has((contents.get('mimetype') ?? '').trim())) return refused('type_not_allowed')
    // a part named in the central directory or in a local header alike is a part
    const active = [...names, ...localNames].some((name) => {
      const part = name.toLowerCase()
      return part.startsWith(ACTIVE_PREFIX) || ACTIVE_PARTS.some((marker) => part.includes(marker))
    })
    if (active) return refused('active_content')
    if (kind === 'docx' && (hasRemoteTemplate(contents.get('word/_rels/settings.xml.rels') ?? '') || hasDdeField(contents.get('word/document.xml') ?? ''))) return refused('active_content')
    if (kind === 'odf' && /dde-connection|dde-source/i.test(contents.get('content.xml') ?? '')) return refused('active_content')
  } catch {
    return refused('unreadable')
  }
  return kept(bytes, 'application/octet-stream', false)
}

// ── the order of the checks ─────────────────────────────────────────────────

export async function admitAttachment(bytes: Uint8Array, filename: string): Promise<Admission> {
  if (hasPdfHeader(bytes)) {
    const result = await disarmPdf(bytes)
    return result.ok ? kept(result.bytes, 'application/pdf', true) : refused(result.refused)
  }
  const image = sniffImageType(bytes)
  if (image !== null) return kept(bytes, image, true)
  if (isHeif(bytes) || isTiffOrBmp(bytes)) return kept(bytes, 'application/octet-stream', false)
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return admitZip(bytes)
  if (startsWith(bytes, OLE2) || startsWith(bytes, RTF)) return refused('office_legacy_or_protected')
  if (/\.(?:txt|csv)$/i.test(filename.trim()) && bytes.length > 0 && !bytes.includes(0)) return kept(bytes, 'application/octet-stream', false)
  return refused('type_not_allowed')
}
