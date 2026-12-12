import { inflateRawSync } from 'node:zlib'
import { Unzip, unzipSync } from 'fflate'
import { sniffImageType } from '@/lib/uploads/imageSniff'
import type { AttachmentRefusal } from '@/types/database'
import { disarmPdf } from './pdfDisarm'

/**
 * What a file of a received mail may become before anyone can open it (Task 1193; owner decisions O1193-1 to O1193-4, 2026-12-11): only documents, pictures and PDFs.
 * The BYTES decide, never the declared type and never the name (the name only tells a text file from unknown bytes). `admitAttachment` answers `kept` with the bytes to store,
 * their type and whether a browser may show them inline, or `refused` with a code the inquiry dialog turns into words. In this order:
 *  1. `%PDF-` within the first 1024 bytes, under any name: the PDF is rebuilt without active content (`pdfDisarm`), else refused.
 *  2. JPEG, PNG, WebP: as received, inline. HEIC, HEIF, AVIF, TIFF, BMP: as received, attachment. GIF, SVG and every other image are not on the list.
 *  3. ZIP: DOCX, XLSX, ODT, ODS only, and only without macros, embedded objects, ActiveX, external links, Basic or Scripts parts, a remote template or DDE. The parts of a
 *     DOCX are read under their usual names and under those its relationships give them; names are compared without ASCII case, as OPC compares part names.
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
  /** the attributes by lower-case name, without their prefix; a value is read between the quotes it has, entities decoded. Two that differ in value under one such name are a hostile file */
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
        const qualifiedKey = match[1].toLowerCase()
        const key = qualifiedKey.slice(qualifiedKey.indexOf(':') + 1)
        const value = decodeXml(match[2] ?? match[3] ?? '')
        // which of `Target` and `x:Target` Office reads is not decided here: a tag that says two things is refused
        if (attributes.has(key) && attributes.get(key) !== value) throw new LimitError()
        attributes.set(key, value)
      }
      yield { name, attributes, text: decodeXml(xml.slice(end + 1, next === -1 ? length : next)) }
    }
    at = next
  }
}

const RELATIONSHIP: ReadonlySet<string> = new Set(['Relationship'])

/** a template that Word loads from the network or from a share when the document opens */
function hasRemoteTemplate(relationships: string): boolean {
  for (const { attributes } of startTags(relationships, RELATIONSHIP)) {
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

// The parts the checks decide on are read as Office reads them: found in the central directory, not by walking the local headers, and inflated by `node:zlib`
// (fflate only lists names: its issue #302, open, loses output of a long block of literals without an error).

const END_SIGNATURE = 0x06054b50
const END_LENGTH = 22
const ZIP64_LOCATOR = 0x07064b50
const CENTRAL_SIGNATURE = 0x02014b50
const LOCAL_SIGNATURE = 0x04034b50
const ZIP64_VALUE = 0xffffffff

class ZipError extends Error {}

interface CentralEntry { name: Buffer; method: number; compressedSize: number; offset: number }

/**
 * The central directory, from the end-of-central-directory record. Throws for what is not read: a Zip64 record or value, an encrypted entry, a method other than
 * stored (0) and deflate (8), two entry counts that differ, two records of one name, a directory that does not end where the end record starts, and any read past the file.
 */
function centralDirectory(zip: Buffer): Map<string, CentralEntry> {
  // fflate has listed the names from this record, found from the end as here, and has refused any entry whose data runs past the file
  let end = zip.length - END_LENGTH
  while (zip.readUInt32LE(end) !== END_SIGNATURE) end--
  // fflate, which lists the names, follows a Zip64 locator even when no 32-bit field asks for it: both must read one directory
  if (end >= 20 && zip.readUInt32LE(end - 20) === ZIP64_LOCATOR) throw new ZipError()
  const count = zip.readUInt16LE(end + 10)
  const directorySize = zip.readUInt32LE(end + 12)
  let at = zip.readUInt32LE(end + 16)
  // fflate reads the count of this disk (at 8), the total is at 10
  if (count === 0xffff || zip.readUInt16LE(end + 8) !== count || at + directorySize !== end) throw new ZipError()
  const entries = new Map<string, CentralEntry>()
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== CENTRAL_SIGNATURE) throw new ZipError()
    const encrypted = (zip.readUInt16LE(at + 8) & 1) !== 0
    const method = zip.readUInt16LE(at + 10)
    const compressedSize = zip.readUInt32LE(at + 20)
    const size = zip.readUInt32LE(at + 24)
    const nameLength = zip.readUInt16LE(at + 28)
    const offset = zip.readUInt32LE(at + 42)
    if (encrypted || (method !== 0 && method !== 8) || [compressedSize, size, offset].includes(ZIP64_VALUE)) throw new ZipError()
    const name = zip.subarray(at + 46, at + 46 + nameLength)
    // two records of one name would leave one unread; a decoded list of names (the UTF-8 flag set on one of them) can show them as two
    const key = name.toString('latin1')
    if (entries.has(key)) throw new ZipError()
    entries.set(key, { name, method, compressedSize, offset })
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32)
  }
  if (at !== end) throw new ZipError()
  return entries
}

/** the bytes of one part, from the local header the central directory points at; `limit` is what the parts of the file may still inflate to */
function readPart(zip: Buffer, { name, method, compressedSize, offset }: CentralEntry, limit: number): Uint8Array {
  if (zip.readUInt32LE(offset) !== LOCAL_SIGNATURE || zip.readUInt16LE(offset + 8) !== method) throw new ZipError()
  const nameLength = zip.readUInt16LE(offset + 26)
  if (!zip.subarray(offset + 30, offset + 30 + nameLength).equals(name)) throw new ZipError()
  const start = offset + 30 + nameLength + zip.readUInt16LE(offset + 28)
  const data = zip.subarray(start, start + compressedSize)
  // the count is on the OUTPUT: a size the ZIP declares is never trusted
  const part = method === 0 ? data : inflateRawSync(data, { maxOutputLength: limit + 1 })
  if (part.length > limit) throw new LimitError()
  return part
}

/**
 * The text of a part: XML is UTF-8 or UTF-16 told by its byte order mark (XML 1.0, 4.3.3). A NUL beside a `<` in what was decoded is markup in an encoding that is
 * not read here (UTF-16 without the mark, UTF-32), where no tag would be found.
 */
function partText(part: Uint8Array): string {
  const encoding = part[0] === 0xff && part[1] === 0xfe ? 'utf-16le' : part[0] === 0xfe && part[1] === 0xff ? 'utf-16be' : 'utf-8'
  const text = new TextDecoder(encoding).decode(part)
  if (text.includes('<\u0000') || text.includes('\u0000<')) throw new ZipError()
  return text
}

/** part names are equal when they differ only in the case of `A`-`Z` (ECMA-376 Part 2, 6.2.2.3) */
const foldCase = (name: string) => name.replace(/[A-Z]/g, (letter) => letter.toLowerCase())

interface Parts {
  has: (name: string) => boolean
  /** the text of a part, or `undefined` when the central directory names none */
  text: (name: string) => string | undefined
}

/** the parts of one file, found in its central directory without regard to case; one limit covers what all of them inflate to, and a part is inflated once */
function zipParts(bytes: Uint8Array): Parts {
  const zip = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const directory = new Map([...centralDirectory(zip)].map(([name, entry]) => [foldCase(name), entry]))
  const texts = new Map<string, string>()
  let total = 0
  return {
    has: (name) => directory.has(foldCase(name)),
    text: (name) => {
      const key = foldCase(name)
      const entry = directory.get(key)
      if (!entry || texts.has(key)) return texts.get(key)
      const part = readPart(zip, entry, MAX_ZIP_INFLATED - total)
      total += part.length
      const text = partText(part)
      texts.set(key, text)
      return text
    },
  }
}

/** the folder of a part, with its last `/`; empty at the root of the package */
const folderOf = (part: string) => part.slice(0, part.lastIndexOf('/') + 1)
const relationshipsPartOf = (part: string) => `${folderOf(part)}_rels/${part.slice(folderOf(part).length)}.rels`

/**
 * The parts a relationships part names by relationships whose type ends with `type`, resolved from `folder`, the folder of their source part (a leading `/` is the root).
 * A target outside the package, with a `.` or `..` segment, an escape or a backslash, or one that names no part of the file, is not read: the file is refused.
 */
function relatedParts(parts: Parts, relationships: string, folder: string, type: string): string[] {
  const related: string[] = []
  for (const { attributes } of startTags(parts.text(relationships) ?? '', RELATIONSHIP)) {
    if (!(attributes.get('type') ?? '').toLowerCase().endsWith(type)) continue
    const target = (attributes.get('target') ?? '').trim()
    const part = target.startsWith('/') ? target.slice(1) : folder + target
    const external = (attributes.get('targetmode') ?? '').toLowerCase() === 'external'
    if (external || /[%\\]|(?:^|\/)\.{1,2}(?:\/|$)/.test(target) || !parts.has(part)) throw new ZipError()
    related.push(part)
  }
  return related
}

/** Word finds its main part, and from it the settings part, by relationship (ECMA-376 Part 1, 11.3.3 and 11.3.10): both those and the usual names are checked */
function holdsActiveWordContent(parts: Parts): boolean {
  const mains = relatedParts(parts, '_rels/.rels', '', '/officedocument')
  const settings = mains.flatMap((main) => relatedParts(parts, relationshipsPartOf(main), folderOf(main), '/settings'))
  return ['word/_rels/settings.xml.rels', ...settings.map(relationshipsPartOf)].some((name) => hasRemoteTemplate(parts.text(name) ?? ''))
    || ['word/document.xml', ...mains].some((name) => hasDdeField(parts.text(name) ?? ''))
}

/** every name the local headers show; no file is started, so nothing is inflated */
function localNames(bytes: Uint8Array): string[] {
  const names: string[] = []
  new Unzip((file) => { names.push(file.name) }).push(bytes, true)
  return names
}

function admitZip(bytes: Uint8Array): Admission {
  const names: string[] = []
  try {
    // the central directory is read without inflating anything: the filter refuses every entry
    unzipSync(bytes, { filter: (file) => { names.push(file.name); return false } })
  } catch {
    return refused('unreadable')
  }
  if (new Set(names.map(foldCase)).size !== names.length) return refused('unreadable')
  const has = (name: string) => names.includes(name)
  const ooxml = has('[Content_Types].xml')
  const kind = ooxml && has('word/document.xml') ? 'docx' : ooxml && has('xl/workbook.xml') ? 'xlsx' : has('mimetype') && has('content.xml') ? 'odf' : null
  if (kind === null) return refused('type_not_allowed')

  try {
    const parts = zipParts(bytes)
    const usual = kind === 'docx' ? ['word/document.xml', 'word/_rels/settings.xml.rels'] : kind === 'odf' ? ['mimetype', 'content.xml'] : []
    // a part that is listed and could not be read is a broken ZIP
    for (const name of usual) if (parts.text(name) === undefined && names.includes(name)) return refused('unreadable')
    if (kind === 'odf' && !ODF_TYPES.has((parts.text('mimetype') ?? '').trim())) return refused('type_not_allowed')
    // a part named in the central directory or in a local header alike is a part
    const active = [...names, ...localNames(bytes)].some((name) => {
      const part = name.toLowerCase()
      return part.startsWith(ACTIVE_PREFIX) || ACTIVE_PARTS.some((marker) => part.includes(marker))
    })
    if (active) return refused('active_content')
    if (kind === 'docx' && holdsActiveWordContent(parts)) return refused('active_content')
    if (kind === 'odf' && /dde-connection|dde-source/i.test(parts.text('content.xml') ?? '')) return refused('active_content')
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
