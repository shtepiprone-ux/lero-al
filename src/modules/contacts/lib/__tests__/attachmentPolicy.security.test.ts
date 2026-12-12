// @vitest-environment node
/**
 * Security (Task 1193): a file of a received mail is kept only when its BYTES are an allowed type; every PDF is rebuilt without active content;
 * a refused file leaves a reason code. Every file here is synthetic and built in the test.
 *  - AC1 [SEC-1193-PDF-DISARM]: JavaScript, launch actions, embedded files, annotations with actions and form fields do not survive the rebuild.
 *  - AC2 [SEC-1193-PDF-HEADER]: `%PDF-` within the first 1024 bytes routes any file, under any name, to the rebuild.
 *  - AC3 [SEC-1193-BOMB]: a Flate bomb in a PDF is refused before `PDFDocument.load` runs; a bomb in a DOCX is refused outside any library.
 *  - Task 1204 [SEC-1204-NAMES], [SEC-1204-BUDGET]: the library decodes every filter under one budget; a filter's name alone refuses nothing, a bomb passes the budget.
 *  - AC4 [SEC-1193-TYPES]: the allowlist by bytes, and its kept type and disposition.
 *  - AC5 [SEC-1193-OFFICE]: a DOCX, XLSX, ODT or ODS with macros, embedded objects, links that run code or DDE is `active_content`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PDFArray, PDFContext, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef, PDFStream, PDFString, decodePDFRawStream } from '@cantoo/pdf-lib'
import { strToU8, zipSync } from 'fflate'
import { crc32, deflateRawSync, deflateSync } from 'node:zlib'
import { admitAttachment } from '../attachmentPolicy'
import { disarmRuntime } from '../pdfDisarm'

const MIB = 1024 * 1024
const text = (value: string) => new TextEncoder().encode(value)
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const part of parts) { out.set(part, at); at += part.length }
  return out
}
const refused = (code: string) => ({ kept: false, refused: code })

afterEach(() => { vi.restoreAllMocks() })

// ── PDF builders ────────────────────────────────────────────────────────────

/** the hex string pdf-lib writes for `drawText('HELLO-DRAWN-TEXT')` */
const DRAWN = '48454C4C4F2D445241574E2D54455854'

type Built = { doc: PDFDocument; page: ReturnType<PDFDocument['addPage']> }

/** a two-page PDF whose first page draws the text; `mutate` adds the dangerous parts */
async function pdf(mutate?: (built: Built) => Promise<void> | void): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const page = doc.addPage([200, 200])
  doc.addPage([200, 200])
  page.drawText('HELLO-DRAWN-TEXT', { x: 20, y: 100 })
  await mutate?.({ doc, page })
  return doc.save()
}

const js = (code: string) => ({ Type: 'Action', S: 'JavaScript', JS: PDFString.of(code) })

/** every dangerous name, read from the objects of the output (its object streams are expanded by the parser) */
const FORBIDDEN = /\/(JS|JavaScript|Launch|OpenAction|AA|AF|EmbeddedFile|EmbeddedFiles|AcroForm|XFA|RichMedia|Movie|Sound|Screen|FileAttachment|Widget)(?![^\s/<>[\]()%])/g

async function inspect(bytes: Uint8Array) {
  const loaded = await PDFDocument.load(bytes)
  const names = new Set<string>()
  for (const [, object] of loaded.context.enumerateIndirectObjects()) {
    const written = object instanceof PDFStream ? object.dict.toString() : object.toString()
    for (const match of written.matchAll(FORBIDDEN)) names.add(match[1])
  }
  const contents = loaded.getPage(0).node.Contents()
  const refs = contents instanceof PDFArray ? contents.asArray() : contents ? [contents] : []
  const drawn = refs
    .map((ref) => loaded.context.lookup(ref))
    .filter((stream): stream is PDFRawStream => stream instanceof PDFRawStream)
    .map((stream) => Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1'))
    .join('\n')
  return { pages: loaded.getPageCount(), names: [...names], drawn }
}

async function kept(bytes: Uint8Array, filename = 'file.pdf') {
  const result = await admitAttachment(bytes, filename)
  expect(result).toMatchObject({ kept: true, contentType: 'application/pdf', inline: true })
  if (!result.kept) throw new Error('not kept')
  return result.bytes
}

describe('AC1 a PDF is rebuilt without active content', () => {
  it('[SEC-1193-PDF-DISARM] JavaScript, launch actions, embedded files, annotations with actions and a form with /AA are gone; pages and drawn text stay', async () => {
    const built = await pdf(async ({ doc, page }) => {
      const ctx = doc.context
      doc.catalog.set(PDFName.of('OpenAction'), ctx.obj(js('app.alert(1)')))
      doc.addJavaScript('names-js', 'app.alert(2)')
      page.node.set(PDFName.of('AA'), ctx.obj({ O: { Type: 'Action', S: 'Launch', F: PDFString.of('calc.exe') } }))
      await doc.attach(new Uint8Array([1, 2, 3]), 'evil.exe', { mimeType: 'application/octet-stream' })
      page.node.addAnnot(ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [10, 10, 50, 30], Border: [0, 0, 0], A: js('app.alert(3)') })))
      const embedded = ctx.register(ctx.flateStream(new Uint8Array([9, 9, 9]), { Type: 'EmbeddedFile' }))
      const spec = ctx.register(ctx.obj({ Type: 'Filespec', F: PDFString.of('x.bin'), UF: PDFString.of('x.bin'), EF: { F: embedded } }))
      page.node.addAnnot(ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'FileAttachment', Rect: [60, 10, 80, 30], FS: spec, Name: 'Paperclip' })))
      const field = doc.getForm().createTextField('name')
      field.setText('FILLED-VALUE')
      field.addToPage(page, { x: 20, y: 20, width: 100, height: 20 })
      field.acroField.dict.set(PDFName.of('AA'), ctx.obj({ K: js('app.alert(4)') }))
    })
    // pdf-lib drops /XFA from a form it saves, so it is added to the saved file, which is loaded with `preserveXFA`
    const withXfa = await PDFDocument.load(built, { preserveXFA: true })
    withXfa.catalog.lookup(PDFName.of('AcroForm'), PDFDict).set(PDFName.of('XFA'), withXfa.context.obj([PDFString.of('xfa'), PDFString.of('<xdp/>')]))
    const hostile = await withXfa.save()
    // the input really holds them (the control: the check below is not blind)
    const before = await inspect(hostile)
    expect(before.names.sort()).toEqual(expect.arrayContaining(['AA', 'AcroForm', 'EmbeddedFile', 'EmbeddedFiles', 'JS', 'JavaScript', 'Launch', 'OpenAction', 'XFA']))

    const stored = await kept(hostile)
    expect([...stored.subarray(0, 5)]).toEqual([...text('%PDF-')])
    const after = await inspect(stored)
    expect(after.names).toEqual([])
    expect(after.pages).toBe(2)
    expect(after.drawn).toContain(DRAWN)
  })

  it('[SEC-1193-PDF-DISARM] a file attached to a page or an annotation by /AF is not carried over', async () => {
    const hostile = await pdf(async ({ doc, page }) => {
      const ctx = doc.context
      const embedded = ctx.register(ctx.flateStream(new Uint8Array([9, 9, 9]), { Type: 'EmbeddedFile' }))
      const spec = ctx.register(ctx.obj({ Type: 'Filespec', F: PDFString.of('x.bin'), EF: { F: embedded } }))
      page.node.set(PDFName.of('AF'), ctx.obj([spec]))
      page.node.addAnnot(ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [10, 10, 50, 30], AF: [spec] })))
    })
    expect((await inspect(hostile)).names).toEqual(expect.arrayContaining(['AF', 'EmbeddedFile']))
    expect((await inspect(await kept(hostile))).names).toEqual([])
  })

  it('[SEC-1193-PDF-DISARM] a PDF with no active content is rebuilt too: same pages and text', async () => {
    const plain = await pdf()
    const stored = await kept(plain)
    expect(stored).not.toBe(plain)
    expect(await inspect(stored)).toMatchObject({ pages: 2, names: [] })
    expect((await inspect(stored)).drawn).toContain(DRAWN)
  })

  it('[SEC-1193-PDF-DISARM] a password-protected PDF is refused pdf_protected', async () => {
    const protectedPdf = await pdf(({ doc }) => { doc.encrypt({ userPassword: 'user-secret', ownerPassword: 'owner-secret' }) })
    expect(await admitAttachment(protectedPdf, 'locked.pdf')).toEqual(refused('pdf_protected'))
  })

  it('[SEC-1193-PDF-DISARM] a PDF that cannot be parsed, one of zero pages and empty bytes are refused, never kept', async () => {
    expect(await admitAttachment(text('%PDF-1.7\nsynthetic'), 'a.pdf')).toEqual(refused('unreadable'))
    const zero = await (await PDFDocument.create()).save({ addDefaultPage: false })
    expect(await admitAttachment(zero, 'zero.pdf')).toEqual(refused('unreadable'))
    expect(await admitAttachment(new Uint8Array(0), 'empty.pdf')).toEqual(refused('type_not_allowed'))
  })
})

describe('AC2 the PDF header decides, not the name or the declared type', () => {
  it('[SEC-1193-PDF-HEADER] a PDF after 500 bytes of junk, named notes.txt, is rebuilt and stored as a PDF', async () => {
    const junked = concat(text('j'.repeat(500)), await pdf())
    const stored = await kept(junked, 'notes.txt')
    expect(await inspect(stored)).toMatchObject({ pages: 2, names: [] })
  })

  it('[SEC-1193-PDF-HEADER] `%PDF-` must lie fully inside the first 1024 bytes: at 1019 it is rebuilt, at 1020 it is not', async () => {
    const body = await pdf()
    await kept(concat(text('j'.repeat(1019)), body), 'x.bin')
    expect(await admitAttachment(concat(text('j'.repeat(1020)), body), 'x.bin')).toEqual(refused('type_not_allowed'))
  })

  it('[SEC-1193-PDF-HEADER] the same PDF with no `%PDF-` in its first 1024 bytes is not routed to the rebuild', async () => {
    const body = await pdf()
    expect(await admitAttachment(concat(text('j'.repeat(2000)), body), 'notes.bin')).toEqual(refused('type_not_allowed'))
  })
})

describe('AC3 decompression bombs are stopped', () => {
  /** a one-object PDF whose only stream holds `data`, filtered by `filter` */
  const rawPdf = (data: Uint8Array, filter = '/FlateDecode') =>
    concat(text(`%PDF-1.4\n1 0 obj\n<< /Length ${data.length} /Filter ${filter} >>\nstream\n`), data, text('\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n'))
  const zeros = (mib: number) => Buffer.alloc(mib * MIB)

  it('[SEC-1193-BOMB] a Flate stream that inflates past 64 MiB is unreadable and PDFDocument.load never runs', async () => {
    const run = vi.spyOn(disarmRuntime, 'runWorker')
    expect(await admitAttachment(rawPdf(deflateSync(zeros(70))), 'bomb.pdf')).toEqual(refused('unreadable'))
    expect(run).not.toHaveBeenCalled()
  })

  it('[SEC-1193-BOMB] the same bomb wrapped in a second Flate layer is unreadable too', async () => {
    const run = vi.spyOn(disarmRuntime, 'runWorker')
    expect(await admitAttachment(rawPdf(deflateSync(deflateSync(zeros(70)))), 'bomb2.pdf')).toEqual(refused('unreadable'))
    expect(run).not.toHaveBeenCalled()
  })

  it('[SEC-1193-BOMB] the budget is shared: several streams of 30 MiB pass 64 MiB together', async () => {
    const run = vi.spyOn(disarmRuntime, 'runWorker')
    const one = deflateSync(zeros(30))
    const many = concat(...[0, 1, 2].map(() => rawPdf(one)))
    expect(await admitAttachment(many, 'shared.pdf')).toEqual(refused('unreadable'))
    expect(run).not.toHaveBeenCalled()
  })

  /** a one-page PDF whose page content is a stream filtered by `filter`, which the library does not decode on the way through */
  const filteredPdf = (filter: string) =>
    concat(
      text('%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'),
      text('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 4 0 R >>\nendobj\n'),
      text(`4 0 obj\n<< /Length 3 /Filter ${filter} >>\nstream\n`), new Uint8Array([1, 2, 3]),
      text('\nendstream\nendobj\ntrailer\n<< /Root 1 0 R /Size 5 >>\n%%EOF\n'),
    )

  /** the file reaches the library once and is kept */
  async function readAndKept(bytes: Uint8Array) {
    const run = vi.spyOn(disarmRuntime, 'runWorker')
    await kept(bytes)
    expect(run).toHaveBeenCalledTimes(1)
  }

  it.each([
    ['/LZW#44ecode (a #xx escape of the name)', '/LZW#44ecode'],
    ['/LZWDecode', '/LZWDecode'],
    ['/RL', '[/RL]'],
    ['/RunLengthDecode', '/RunLengthDecode'],
    ['/A85', '[/FlateDecode /A85]'],
    ['/ASCII85Decode', '/ASCII85Decode'],
    ['/AHx', '/AHx'],
    ['/ASCIIHexDecode', '/ASCIIHexDecode'],
    ['/#41#48x (every letter escaped)', '/#41#48#78'],
  ])('[SEC-1204-NAMES] a PDF naming %s is read by the library and kept', async (_label, filter) => {
    await readAndKept(filteredPdf(filter))
  })

  it('[SEC-1193-BOMB] the guard is not blind: a PDF with ordinary Flate streams reaches PDFDocument.load', async () => {
    const run = vi.spyOn(disarmRuntime, 'runWorker')
    await kept(await pdf())
    expect(run).toHaveBeenCalledTimes(1)
  })

  /** a one-page PDF whose object 4 is an object stream, which the library decodes while it loads; `keyword` is `stream` with its line end, `before` comes ahead of object 4 */
  const objStmPdf = (streamDict: string, keyword: string, data: Uint8Array, before: Uint8Array = new Uint8Array(0)) =>
    concat(
      text('%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'),
      text('3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>\nendobj\n'),
      before,
      text(`4 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Length ${data.length} ${streamDict} >>\n${keyword}`),
      data,
      text('\nendstream\nendobj\ntrailer\n<< /Root 1 0 R /Size 7 >>\n%%EOF\n'),
    )
  const flateBomb = () => deflateSync(zeros(100))
  /** RunLength: 0x81 repeats the next byte 128 times, 73 MiB in all */
  const runLength = () => {
    const data = new Uint8Array(1_200_000)
    for (let i = 0; i < data.length; i += 2) data[i] = 0x81
    return data
  }
  /** object 5 is the name `/RunLengthDecode`, inside an earlier Flate object stream; `first` is where the object starts in what it inflates to */
  const hiddenName = (objects = '5 0 /RunLengthDecode', first = 4) => {
    const data = deflateSync(text(objects))
    return concat(text(`6 0 obj\n<< /Type /ObjStm /N 1 /First ${first} /Length ${data.length} /Filter /FlateDecode >>\nstream\n`), data, text('\nendstream\nendobj\n'))
  }
  /** an empty stored block whose NLEN is wrong: `node:zlib` rejects it, the library's FlateStream skips it (FlateStream.js, "issue 1277") and inflates the bomb */
  const badStoredBlock = () => concat(new Uint8Array([0x78, 0x9c, 0, 0, 0, 0, 0]), deflateRawSync(zeros(100)), new Uint8Array(4))

  it.each<[string, () => Uint8Array]>([
    ['a Flate bomb after `stream` with no end of line', () => objStmPdf('/Filter /FlateDecode', 'stream', flateBomb())],
    ['a Flate bomb after `stream \\r\\n`', () => objStmPdf('/Filter /FlateDecode', 'stream \r\n', flateBomb())],
    // CINFO 8 (a 64 KiB window) with a valid FCHECK: the library accepts the header, `node:zlib` does not
    ['a Flate bomb behind the zlib header 88 1c', () => objStmPdf('/Filter /FlateDecode', 'stream\n', concat(new Uint8Array([0x88, 0x1c]), deflateRawSync(zeros(100)), new Uint8Array(4)))],
    ['a Flate bomb behind a block that zlib rejects and the library skips', () => objStmPdf('/Filter /FlateDecode', 'stream\n', badStoredBlock())],
  ])('[SEC-1193-BOMB] %s is unreadable and PDFDocument.load never runs', async (_label, build) => {
    const run = vi.spyOn(disarmRuntime, 'runWorker')
    expect(await admitAttachment(build(), 'bomb.pdf')).toEqual(refused('unreadable'))
    expect(run).not.toHaveBeenCalled()
  })

  it('[SEC-1193-BOMB] the control: the same PDF with an ordinary Flate object stream reaches PDFDocument.load and is kept', async () => {
    const run = vi.spyOn(disarmRuntime, 'runWorker')
    await kept(objStmPdf('/Filter /FlateDecode', 'stream\n', deflateSync(text('5 0 (ordinary)'))))
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('[SEC-1193-BOMB] an encrypted PDF with a segment zlib rejects is refused pdf_protected, still before the parser', async () => {
    const run = vi.spyOn(disarmRuntime, 'runWorker')
    const encrypted = concat(rawPdf(badStoredBlock()), text('trailer\n<< /Encrypt 9 0 R >>\n%%EOF\n'))
    expect(await admitAttachment(encrypted, 'locked.pdf')).toEqual(refused('pdf_protected'))
    expect(run).not.toHaveBeenCalled()
  })

  it('[SEC-1193-BOMB] a PDF with more than 100 000 `stream` keywords is unreadable before the parser', async () => {
    const run = vi.spyOn(disarmRuntime, 'runWorker')
    // each keyword is followed by a whole, empty zlib stream, so it is the count alone that refuses the file
    const marker = concat(text('stream\n'), new Uint8Array([0x78, 0x9c, 0x03, 0x00]))
    const many = new Uint8Array(9 + 100_001 * marker.length)
    many.set(text('%PDF-1.4\n'))
    for (let i = 0; i < 100_001; i++) many.set(marker, 9 + i * marker.length)
    expect(await admitAttachment(many, 'streams.pdf')).toEqual(refused('unreadable'))
    expect(run).not.toHaveBeenCalled()
  })

  // ── every filter the library decodes, wherever its name stands, is decoded under the budget (Task 1204) ──

  /** object 6, an object stream with no `/Filter`, whose `/Length` covers all of `data`, whatever it holds; object 5 starts at `first` of it */
  const plainObjStm = (data: string, first: number, type = '/ObjStm') =>
    text(`6 0 obj\n<< /Type ${type} /N 1 /First ${first} /Length ${data.length} >>\nstream\n${data}\nendstream\nendobj\n`)
  /** object 5 is the name `/RunLengthDecode`, inside that stream, with `opening` ahead of its object number */
  const plainHiddenName = (opening = '', type?: string) => plainObjStm(`${opening}5 0 /RunLengthDecode`, opening.length + 4, type)
  /** the numbers of the object stream, then a comment that fakes the end of its data and the start of other data */
  const fakeEnd = '5 0 % endstream >> stream x\n'
  /** object 7, a stream that `/Length` takes past its first `endstream`; what follows that word opens a string nothing in the stream closes */
  const tail = 'x endstream ('
  const openTail = `7 0 obj\n<< /Length ${tail.length} >>\nstream\n${tail}\nendstream\nendobj\n`
  /** the numbers of the object stream, then the `)` that closes that string and a fake start of stream data ahead of object 5 */
  const closeAndFake = '5 0 ) >> stream x\n'
  const behindOpenTail = () => concat(text(openTail), plainObjStm(`${closeAndFake}/RunLengthDecode`, closeAndFake.length))

  /** `value` as one literal run of the RunLength filter, with its end mark: a few bytes, no bomb */
  const literalRun = (value: string) => concat(new Uint8Array([value.length - 1]), text(value), new Uint8Array([128]))
  const plain = () => deflateSync(text('9 0 (ok)'))
  /** `/Filter 5 0 R` on object 4, whose data is `data`; `before` defines object 5 */
  const named = (before: string) => (data: Uint8Array) => objStmPdf('/Filter 5 0 R', 'stream\n', data, text(before))
  /** an object stream whose own dictionary names RunLength, written after `opening` */
  const ownFilter = (opening: string) => (data: Uint8Array) =>
    objStmPdf('/Filter /FlateDecode', 'stream\n', plain(), concat(
      text(`${opening} /Type /ObjStm /N 1 /First 4 /Length ${data.length} /Filter /RunLengthDecode >>\nstream\n`),
      data,
      text('\nendstream\nendobj\n'),
    ))

  const HIDDEN: Array<[string, (data: Uint8Array) => Uint8Array]> = [
    ['as a name inside a Flate object stream', (data) => objStmPdf('/Filter 5 0 R', 'stream\n', data, hiddenName())],
    ['as a name inside an object stream that opens with a comment', (data) => objStmPdf('/Filter 5 0 R', 'stream\n', data, hiddenName('% c\n5 0 /RunLengthDecode', 8))],
    ['behind a string that holds `>> stream`', named('8 0 obj\n(>> stream\n)\nendobj\n5 0 obj\n/RunLengthDecode\nendobj\n')],
    ['behind a comment that holds `>> stream`', named('% >> stream\n5 0 obj\n/RunLengthDecode\nendobj\n')],
    // the dictionary of object 7 is broken, so the parser resumes at the next `endobj`, inside what looks like its stream data
    ['in what looks like stream data, after a broken dictionary', named('7 0 obj\n<< /Bad >> stream\nendobj\n5 0 obj\n/RunLengthDecode\nendobj\nendstream\n')],
    // `x` is junk between objects: the parser reads on byte by byte and finds the header inside the comment
    ['in a dictionary that starts inside a comment', ownFilter('x % 6 0 obj << /K (\n>> stream\n)')],
    ['after a string value that holds `>> stream`', ownFilter('6 0 obj\n<< /K (>> stream\n)')],
    ['after a comment that holds `>> stream`, inside a dictionary', ownFilter('6 0 obj\n<< % >> stream\n')],
    ['after the name `/stream`', ownFilter('6 0 obj\n<< /S /stream\n')],
    ['after a string value whose escaped `)` stands ahead of `>> stream`', ownFilter('6 0 obj\n<< /K (\\) >> stream\n)')],
    // the parser reads the data of an object stream as objects, with a filter or without one (Review 3, F6)
    ['as a name inside an object stream with no filter', (data) => objStmPdf('/Filter 5 0 R', 'stream\n', data, plainHiddenName())],
    ['as a name inside an object stream with no filter that opens with a comment', (data) => objStmPdf('/Filter 5 0 R', 'stream\n', data, plainHiddenName('% c\n'))],
    ['as a name inside an object stream with no filter whose type is written /Obj#53tm', (data) => objStmPdf('/Filter 5 0 R', 'stream\n', data, plainHiddenName('', '/Obj#53tm'))],
    // its data ends where `/Length` says, not at the first `endstream` it holds
    ['behind an `endstream` that the data of an object stream holds', (data) => objStmPdf('/Filter 5 0 R', 'stream\n', data, plainObjStm(`${fakeEnd}/RunLengthDecode`, fakeEnd.length))],
    ['behind an `endstream` in the comment that opens the data of an object stream', (data) => objStmPdf('/Filter 5 0 R', 'stream\n', data, plainHiddenName('% endstream >> stream x\n'))],
    // the `stream` word of the object stream stands inside a string left open in the tail of the stream before it
    ['in an object stream whose `stream` word stands in a string left open by the stream before it', (data) => objStmPdf('/Filter 5 0 R', 'stream\n', data, behindOpenTail())],
  ]

  it.each(HIDDEN)('[SEC-1204-NAMES] a RunLength filter hidden %s, with a few bytes of data, is read by the library and kept', async (_label, build) => {
    // the control: the parser reads the name exactly there
    const safe = build(literalRun('9 0 (ok)'))
    const parsed = await PDFDocument.load(safe)
    const written = parsed.context.enumerateIndirectObjects().map(([, object]) => (object instanceof PDFStream ? object.dict : object).toString())
    expect(written.join('\n')).toContain('/RunLengthDecode')
    await readAndKept(safe)
  })

  it.each(HIDDEN)('[SEC-1204-BUDGET] a RunLength bomb whose filter is hidden %s is unreadable: the library decodes it under the budget', async (_label, build) => {
    const bytes = build(runLength())
    const run = vi.spyOn(disarmRuntime, 'runWorker')
    expect(await admitAttachment(bytes, 'bomb.pdf')).toEqual(refused('unreadable'))
    expect(run).toHaveBeenCalledTimes(1)
    await expect(run.mock.results[0].value).resolves.toMatchObject({ stage: 'budget' })
  })

  /** LZW codes of the given widths, most significant bit first, as the library's `LZWStream` reads them */
  function lzwBytes(codes: Array<[code: number, width: number]>): Uint8Array {
    const out: number[] = []
    let held = 0
    let bits = 0
    for (const [code, width] of codes) {
      held = (held << width) | code
      bits += width
      while (bits >= 8) { bits -= 8; out.push((held >> bits) & 0xff) }
      held &= (1 << bits) - 1
    }
    if (bits) out.push((held << (8 - bits)) & 0xff)
    return new Uint8Array(out)
  }
  /** a few literal bytes between the clear code (256) and the end code (257) */
  const lzwLiteral = (value: string) => lzwBytes([256, ...text(value), 257].map((code): [number, number] => [code, 9]))
  /** spaces, 7 MiB a round: every code after the first literal is the one about to be defined, so each run is one byte longer than the last */
  function lzwSpaces(rounds: number) {
    const codes: Array<[number, number]> = []
    let width = 9
    for (let round = 0; round < rounds; round++) {
      codes.push([256, width], [0x20, 9])
      width = 9
      for (let next = 258; next < 4096;) {
        codes.push([next, width])
        next++
        if ((next & (next + 1)) === 0) width = Math.min(Math.log2(next + 1) + 1, 12)
      }
    }
    codes.push([257, width])
    return lzwBytes(codes)
  }

  it.each<[string, string, Uint8Array]>([
    ['RunLength', '/RunLengthDecode', literalRun('5 0 (ordinary)')],
    ['LZW', '/LZWDecode', lzwLiteral('5 0 (ordinary)')],
  ])('[SEC-1204-NAMES] a PDF whose object stream is %s-encoded is read by the library and kept', async (_label, filter, data) => {
    const bytes = objStmPdf(`/Filter ${filter}`, 'stream\n', data)
    // the control: the library reads the object the stream holds
    expect((await PDFDocument.load(bytes)).context.lookup(PDFRef.of(5))?.toString()).toBe('(ordinary)')
    await readAndKept(bytes)
  })

  it('[SEC-1204-BUDGET] an LZW bomb in an object stream is unreadable: the library decodes it under the budget', async () => {
    // the builder is not blind: one round decodes to what its codes spell
    expect(decodePDFRawStream(PDFRawStream.of(PDFContext.create().obj({ Filter: 'LZWDecode' }), lzwSpaces(1))).decode()).toHaveLength(7_370_880)
    const run = vi.spyOn(disarmRuntime, 'runWorker')
    expect(await admitAttachment(objStmPdf('/Filter /LZWDecode', 'stream\n', lzwSpaces(10)), 'bomb.pdf')).toEqual(refused('unreadable'))
    expect(run).toHaveBeenCalledTimes(1)
    await expect(run.mock.results[0].value).resolves.toMatchObject({ stage: 'budget' })
  })

  /** RunLength of `head` and then `mib` MiB of spaces: an object stream as large as asked once it is decoded */
  const runLengthSpaces = (head: string, mib: number) => {
    const runs = new Uint8Array((mib * MIB / 128) * 2)
    for (let i = 0; i < runs.length; i += 2) { runs[i] = 0x81; runs[i + 1] = 0x20 }
    return concat(literalRun(head).slice(0, -1), runs, new Uint8Array([128]))
  }
  /** object 6, a second RunLength object stream, of 40 MiB */
  const secondStm = () => {
    const data = runLengthSpaces('7 0 (x)', 40)
    return concat(text(`6 0 obj\n<< /Type /ObjStm /N 1 /First 4 /Length ${data.length} /Filter /RunLengthDecode >>\nstream\n`), data, text('\nendstream\nendobj\n'))
  }

  it('[SEC-1204-BUDGET] one RunLength object stream of 40 MiB is within the budget and kept', async () => {
    await readAndKept(objStmPdf('/Filter /RunLengthDecode', 'stream\n', runLengthSpaces('5 0 (x)', 40)))
  })

  it('[SEC-1204-BUDGET] two RunLength object streams of 40 MiB each pass the one budget of the document and are unreadable', async () => {
    const bytes = objStmPdf('/Filter /RunLengthDecode', 'stream\n', runLengthSpaces('5 0 (x)', 40), secondStm())
    const run = vi.spyOn(disarmRuntime, 'runWorker')
    expect(await admitAttachment(bytes, 'bomb.pdf')).toEqual(refused('unreadable'))
    expect(run).toHaveBeenCalledTimes(1)
    await expect(run.mock.results[0].value).resolves.toMatchObject({ stage: 'budget' })
  })

  /** a one-page PDF with `before` ahead of a stream whose data, which no parser reads, names a filter */
  const namedData = (before: string) => text(
    '%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n'
    + `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >>\nendobj\n${before}`
    + '8 0 obj\n<< /Length 4 >>\nstream\n/RL \nendstream\nendobj\ntrailer\n<< /Root 1 0 R /Size 9 >>\n%%EOF\n',
  )

  it('[SEC-1193-BOMB] the control: the name in stream data alone is not read, and the PDF is kept', async () => {
    const run = vi.spyOn(disarmRuntime, 'runWorker')
    await kept(namedData(''))
    expect(run).toHaveBeenCalledTimes(1)
  })

  /** the words the parser resumes at after an error, each in a place where the guard reads no token */
  const RESUME_WORDS = ['5 0 obj', 'xref', 'trailer', 'startxref']
  it.each<[string, string]>([
    ...RESUME_WORDS.map((word): [string, string] => [`\`${word}\` in a comment`, `% ${word}\n`]),
    ...RESUME_WORDS.map((word): [string, string] => [`\`${word}\` in a string`, `7 0 obj\n(${word})\nendobj\n`]),
    ...RESUME_WORDS.map((word): [string, string] => [`\`${word}\` in stream data`, `7 0 obj\n<< /Length ${word.length} >>\nstream\n${word}\nendstream\nendobj\n`]),
    ['`trailer` in a hex string', '7 0 obj\n<trailer>\nendobj\n'],
    // `parseIndirectObjectHeader` takes a comment between the numbers and nothing before `obj`
    ['a header with a comment and no space before `obj` in a string', '7 0 obj\n(5 % c\n0obj)\nendobj\n'],
  ])('[SEC-1204-NAMES] with %s, a filter name in stream data is read by the library and kept', async (_label, before) => {
    await readAndKept(namedData(before))
  })

  /** a PDF of one image whose data is `data`, as it is or through Flate */
  const imagePdf = (data: Uint8Array, flate: boolean) => pdf(({ doc, page }) => {
    const dict = { Type: 'XObject', Subtype: 'Image', Width: data.length, Height: 1, ColorSpace: 'DeviceGray', BitsPerComponent: 8 }
    const image = flate ? doc.context.flateStream(data, dict) : doc.context.stream(data, dict)
    page.node.setXObject(PDFName.of('Im1'), doc.context.register(image))
  })

  it.each<[string, boolean]>([
    ['whose unfiltered image data holds `/RL `', false],
    ['whose image inflates to bytes that hold `/RL ` and start with no digit', true],
  ])('[SEC-1193-BOMB] a PDF %s is kept', async (_label, flate) => {
    const built = await imagePdf(concat(new Uint8Array([0xff]), text('/RL ')), flate)
    const run = vi.spyOn(disarmRuntime, 'runWorker')
    await kept(built)
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('[SEC-1193-BOMB] a DOCX whose word/document.xml declares 1 KB and inflates past 32 MiB is unreadable', async () => {
    const honest = zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'word/document.xml': new Uint8Array(40 * MIB) })
    const lying = declareSize(honest, 'word/document.xml', 1024)
    expect(await admitAttachment(lying, 'bomb.docx')).toEqual(refused('unreadable'))
  })

  it('[SEC-1193-BOMB] the DOCX control: a document.xml of 1 MiB is kept', async () => {
    const docx = zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'word/document.xml': new Uint8Array(MIB) })
    expect(await admitAttachment(docx, 'big.docx')).toMatchObject({ kept: true, inline: false })
  })

  it('[SEC-1193-BOMB] a broken ZIP is unreadable', async () => {
    expect(await admitAttachment(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6, 7, 8]), 'broken.docx')).toEqual(refused('unreadable'))
  })
})

/** the declared (uncompressed) size of an entry, in its local header and in its central directory record */
function declareSize(zip: Uint8Array, entry: string, size: number): Uint8Array {
  const out = zip.slice()
  const view = new DataView(out.buffer)
  const name = text(entry)
  const named = (at: number, length: number) => length === name.length && name.every((byte, i) => out[at + i] === byte)
  for (let i = 0; i + 46 < out.length; i++) {
    const signature = view.getUint32(i, true)
    if (signature === 0x04034b50 && named(i + 30, view.getUint16(i + 26, true))) view.setUint32(i + 22, size, true)
    if (signature === 0x02014b50 && named(i + 46, view.getUint16(i + 28, true))) view.setUint32(i + 24, size, true)
  }
  return out
}

describe('AC4 only the allowlist is kept, by bytes', () => {
  const header = (...b: number[]) => new Uint8Array([...b, 1, 2, 3, 4, 5, 6, 7, 8])
  const JPEG = header(0xff, 0xd8, 0xff, 0xe0)
  const PNG = header(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
  const WEBP = header(0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50)
  const ftyp = (brand: string) => concat(new Uint8Array([0, 0, 0, 0x18]), text(`ftyp${brand}`), new Uint8Array(12))
  const docx = () => zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'word/document.xml': strToU8('<w:document/>') })
  const xlsx = () => zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'xl/workbook.xml': strToU8('<workbook/>') })
  const odf = (mime: string) => zipSync({ mimetype: [strToU8(mime), { level: 0 }], 'content.xml': strToU8('<office:document-content/>') })

  it.each([
    ['JPEG', JPEG, 'photo.jpg', 'image/jpeg'],
    ['PNG', PNG, 'photo.png', 'image/png'],
    ['WebP', WEBP, 'photo.webp', 'image/webp'],
    ['a JPEG named .txt', JPEG, 'photo.txt', 'image/jpeg'],
  ])('[SEC-1193-TYPES] %s is kept with its real type, inline', async (_label, bytes, name, type) => {
    const result = await admitAttachment(bytes, name)
    expect(result).toMatchObject({ kept: true, contentType: type, inline: true })
    if (result.kept) expect([...result.bytes]).toEqual([...bytes])
  })

  it.each<[string, Uint8Array, string]>([
    ...['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'avif', 'avis'].map((brand): [string, Uint8Array, string] => [`HEIF family brand ${brand}`, ftyp(brand), `photo.${brand}`]),
    ['TIFF little endian', header(0x49, 0x49, 0x2a, 0x00), 'scan.tif'],
    ['TIFF big endian', header(0x4d, 0x4d, 0x00, 0x2a), 'scan.tiff'],
    ['BMP', header(0x42, 0x4d), 'scan.bmp'],
    ['DOCX', docx(), 'letter.docx'],
    ['XLSX', xlsx(), 'sheet.xlsx'],
    ['ODT', odf('application/vnd.oasis.opendocument.text'), 'letter.odt'],
    ['ODS', odf('application/vnd.oasis.opendocument.spreadsheet'), 'sheet.ods'],
    ['a TXT (upper-case extension)', text('plain words'), 'a.TXT'],
    ['a CSV', text('a,b\n1,2\n'), 'b.csv'],
    ['an HTML page named .txt (text by its name; it is downloaded as octet-stream, never rendered)', text('<html><body><script>alert(1)</script></body></html>'), 'page.txt'],
  ])('[SEC-1193-TYPES] %s is kept as application/octet-stream and attachment', async (_label, bytes, name) => {
    const result = await admitAttachment(bytes, name)
    expect(result).toMatchObject({ kept: true, contentType: 'application/octet-stream', inline: false })
    if (result.kept) expect([...result.bytes]).toEqual([...bytes])
  })

  it.each([
    ['a GIF', text('GIF89a\u0001\u0000'), 'anim.gif'],
    ['an SVG named .svg', text('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'a.svg'],
    ['an SVG named .png', text('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), 'a.png'],
    ['an HTML page', text('<html><body><script>alert(1)</script></body></html>'), 'page.html'],
    ['an EXE', new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 3, 0, 0, 0]), 'setup.exe'],
    ['a plain ZIP', zipSync({ 'a.txt': strToU8('hello') }), 'archive.zip'],
    ['an empty ZIP', zipSync({}), 'empty.zip'],
    ['a fake DOCX (a ZIP without word/document.xml)', zipSync({ '[Content_Types].xml': strToU8('<Types/>') }), 'fake.docx'],
    ['an ODT with another mimetype', zipSync({ mimetype: [strToU8('application/zip'), { level: 0 }], 'content.xml': strToU8('<x/>') }), 'fake.odt'],
    ['a .txt that holds a NUL', new Uint8Array([0x61, 0x00, 0x62]), 'x.txt'],
    ['text named .png', text('plain words'), 'file.png'],
    ['an ISO media file (MP4)', ftyp('isom'), 'clip.mp4'],
    ['an empty file', new Uint8Array(0), 'empty.txt'],
    ['unknown bytes', new Uint8Array([1, 2, 3, 4, 5]), 'x.dat'],
  ])('[SEC-1193-TYPES] %s is refused type_not_allowed', async (_label, bytes, name) => {
    expect(await admitAttachment(bytes, name)).toEqual(refused('type_not_allowed'))
  })

  it.each([
    ['a DOC or XLS (OLE2)', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), 'old.doc'],
    ['a password-protected DOCX (OLE2 under a .docx name)', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]), 'locked.docx'],
    ['an RTF', text('{\\rtf1\\ansi hello}'), 'letter.rtf'],
    ['an RTF named .txt', text('{\\rtf1\\ansi hello}'), 'letter.txt'],
  ])('[SEC-1193-TYPES] %s is refused office_legacy_or_protected', async (_label, bytes, name) => {
    expect(await admitAttachment(bytes, name)).toEqual(refused('office_legacy_or_protected'))
  })
})

describe('AC5 an Office file with active content is refused', () => {
  const U = (value: string) => strToU8(value)
  const docx = (extra: Record<string, Uint8Array> = {}, documentXml = '<w:document/>') =>
    zipSync({ '[Content_Types].xml': U('<Types/>'), 'word/document.xml': U(documentXml), ...extra })
  const xlsx = (extra: Record<string, Uint8Array> = {}) => zipSync({ '[Content_Types].xml': U('<Types/>'), 'xl/workbook.xml': U('<workbook/>'), ...extra })
  const odf = (mime: string, extra: Record<string, Uint8Array> = {}, contentXml = '<office:document-content/>') =>
    zipSync({ mimetype: [U(mime), { level: 0 }], 'content.xml': U(contentXml), ...extra })
  const ODT = 'application/vnd.oasis.opendocument.text'
  const ODS = 'application/vnd.oasis.opendocument.spreadsheet'
  const RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const template = (target: string, mode = ' TargetMode="External"') =>
    docx({ 'word/_rels/settings.xml.rels': U(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELS}/attachedTemplate" Target="${target}"${mode}/></Relationships>`) })
  const field = (instruction: string) =>
    `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve">${instruction}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`

  it.each([
    ['a DOCX with word/vbaProject.bin', () => docx({ 'word/vbaProject.bin': U('x') })],
    ['a DOCX with word/vbaData.xml', () => docx({ 'word/vbaData.xml': U('x') })],
    ['a DOCX with the part name in other letter case', () => docx({ 'word/VBAProject.BIN': U('x') })],
    ['an XLSX with xl/macrosheets/', () => xlsx({ 'xl/macrosheets/sheet1.xml': U('x') })],
    ['an XLSX with xl/externalLinks/', () => xlsx({ 'xl/externalLinks/externalLink1.xml': U('x') })],
    ['a DOCX with word/embeddings/oleObject1.bin', () => docx({ 'word/embeddings/oleObject1.bin': U('x') })],
    ['a DOCX with word/activeX/', () => docx({ 'word/activeX/activeX1.xml': U('x') })],
    ['a DOCX whose attachedTemplate is an https: target', () => template('https://example.invalid/t.dotm')],
    ['a DOCX whose attachedTemplate is an http: target', () => template('http://example.invalid/t.dotm')],
    ['a DOCX whose attachedTemplate is a UNC target', () => template('\\\\host\\share\\t.dotm')],
    ['a DOCX whose attachedTemplate target is written with character references', () => template('&#104;ttps://example.invalid/t.dotm')],
    ['a DOCX with a DDEAUTO field', () => docx({}, field(' DDEAUTO c:\\\\windows\\\\system32\\\\cmd.exe "/k calc.exe" '))],
    ['a DOCX with a DDE field', () => docx({}, field(' DDE "cmd" "/c calc" '))],
    ['a DOCX with a DDEAUTO field split over two runs', () => docx({}, `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> DD</w:instrText></w:r><w:r><w:instrText>EAUTO cmd</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`)],
    ['a DOCX with a DDEAUTO fldSimple', () => docx({}, '<w:p><w:fldSimple w:instr=" DDEAUTO cmd "><w:r><w:t>x</w:t></w:r></w:fldSimple></w:p>')],
    ['a DOCX with a DDEAUTO field under another namespace prefix', () => docx({}, '<p><r><fldChar fldCharType="begin"/></r><r><x:instrText xmlns:x="http://schemas.openxmlformats.org/wordprocessingml/2006/main"> DDEAUTO cmd </x:instrText></r><r><fldChar fldCharType="end"/></r></p>')],
    ['an ODT with Basic/', () => odf(ODT, { 'Basic/Standard/Module1.xml': U('x') })],
    ['an ODT with Scripts/', () => odf(ODT, { 'Scripts/python/a.py': U('x') })],
    ['an ODS with Object 1/', () => odf(ODS, { 'Object 1/content.xml': U('x') })],
    ['an ODT whose content.xml holds dde-connection', () => odf(ODT, {}, '<office:document-content><text:dde-connection-decl text:name="x"/><text:dde-connection/></office:document-content>')],
    ['an ODS whose content.xml holds dde-source', () => odf(ODS, {}, '<office:document-content><table:dde-source table:name="x"/></office:document-content>')],
  ])('[SEC-1193-OFFICE] %s is refused active_content', async (_label, build) => {
    expect(await admitAttachment(build(), 'file.bin')).toEqual(refused('active_content'))
  })

  it.each([
    ['a DOCX with a file:/// template', () => template('file:///C:/templates/normal.dotm')],
    ['a DOCX whose external template is relative', () => template('normal.dotm')],
    ['a DOCX with an http: target that is not external', () => template('https://example.invalid/t.dotm', '')],
    ['a DOCX with a hyperlink field whose text holds the letters "dde"', () => docx({}, field(' HYPERLINK "https://example.invalid/hidden-address" '))],
    ['a DOCX whose body text mentions DDE outside a field', () => docx({}, '<w:p><w:r><w:t>DDEAUTO is a feature of old Word versions</w:t></w:r></w:p>')],
    ['a plain XLSX', () => xlsx()],
    ['a plain ODT', () => odf(ODT)],
    ['a plain ODS', () => odf(ODS)],
  ])('[SEC-1193-OFFICE] %s is kept', async (_label, build) => {
    expect(await admitAttachment(build(), 'file.bin')).toMatchObject({ kept: true, contentType: 'application/octet-stream', inline: false })
  })

  // ── the parts are read as Office reads them: through the central directory ──

  interface Entry { name: string; data: Uint8Array; method?: 0 | 8; body?: Uint8Array; descriptor?: boolean; utf8?: boolean }

  /** a ZIP written by hand: every entry of `local` gets a local header; the central directory lists those at the indices of `central` */
  function rawZip(local: Entry[], central: number[] = local.map((_, i) => i)): Uint8Array {
    const record = (length: number, fields: Array<[at: number, width: 2 | 4, value: number]>) => {
      const bytes = new Uint8Array(length)
      const view = new DataView(bytes.buffer)
      for (const [at, width, value] of fields) {
        if (width === 2) view.setUint16(at, value, true)
        else view.setUint32(at, value, true)
      }
      return bytes
    }
    const parts: Uint8Array[] = []
    const records: Array<{ offset: number; name: Uint8Array; method: number; flags: number; crc: number; packed: number; size: number }> = []
    let at = 0
    for (const entry of local) {
      const name = text(entry.name)
      const method = entry.method ?? 0
      const body = entry.body ?? (method === 8 ? deflateRawSync(entry.data) : entry.data)
      const flags = (entry.descriptor ? 0x08 : 0) | (entry.utf8 ? 0x800 : 0)
      const crc = crc32(entry.data)
      const sizes = entry.descriptor ? [0, 0, 0] : [crc, body.length, entry.data.length]
      const header = record(30, [[0, 4, 0x04034b50], [4, 2, 20], [6, 2, flags], [8, 2, method], [14, 4, sizes[0]], [18, 4, sizes[1]], [22, 4, sizes[2]], [26, 2, name.length]])
      const descriptor = entry.descriptor ? record(16, [[0, 4, 0x08074b50], [4, 4, crc], [8, 4, body.length], [12, 4, entry.data.length]]) : new Uint8Array(0)
      const written = concat(header, name, body, descriptor)
      records.push({ offset: at, name, method, flags, crc, packed: body.length, size: entry.data.length })
      parts.push(written)
      at += written.length
    }
    const directory = concat(...central.map((i) => {
      const r = records[i]
      return concat(record(46, [[0, 4, 0x02014b50], [4, 2, 20], [6, 2, 20], [8, 2, r.flags], [10, 2, r.method], [16, 4, r.crc], [20, 4, r.packed], [24, 4, r.size], [28, 2, r.name.length], [42, 4, r.offset]]), r.name)
    }))
    const end = record(22, [[0, 4, 0x06054b50], [8, 2, central.length], [10, 2, central.length], [12, 4, directory.length], [16, 4, at]])
    return concat(...parts, directory, end)
  }

  const contentTypes: Entry = { name: '[Content_Types].xml', data: U('<Types/>') }
  const documentEntry = (xml: string, more: Partial<Entry> = {}): Entry => ({ name: 'word/document.xml', data: U(xml), ...more })
  const BENIGN = '<w:document><w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p></w:body></w:document>'
  const DDE = '<w:document><w:body><w:p><w:fldSimple w:instr=" DDEAUTO cmd "/></w:p></w:body></w:document>'

  /** one fixed-Huffman deflate block that writes every byte as a literal */
  function literalBlock(data: Uint8Array): Uint8Array {
    const out: number[] = []
    let byte = 0
    let used = 0
    const bit = (b: number) => {
      byte |= b << used++
      if (used === 8) { out.push(byte); byte = 0; used = 0 }
    }
    const code = (value: number, length: number) => { for (let i = length - 1; i >= 0; i--) bit((value >> i) & 1) }
    bit(1); bit(1); bit(0)   // the last block, fixed codes
    for (const b of data) {
      if (b < 144) code(0x30 + b, 8)
      else code(0x190 + b - 144, 9)
    }
    code(0, 7)               // end of block
    if (used) out.push(byte)
    return new Uint8Array(out)
  }

  it('[SEC-1193-OFFICE] the document.xml the central directory names is the one read, not an earlier local entry of the same name', async () => {
    const two = rawZip([contentTypes, documentEntry(BENIGN), documentEntry(DDE)], [0, 2])
    expect(await admitAttachment(two, 'file.docx')).toEqual(refused('active_content'))
  })

  it('[SEC-1193-OFFICE] a DDEAUTO field after 140 000 literal bytes of one deflate block is read', async () => {
    const xml = `<w:document><w:body><w:p>${' '.repeat(140_000)}<w:fldSimple w:instr=" DDEAUTO cmd "/></w:p></w:body></w:document>`
    const docx = rawZip([contentTypes, documentEntry(xml, { method: 8, body: literalBlock(text(xml)) })])
    expect(await admitAttachment(docx, 'file.docx')).toEqual(refused('active_content'))
  })

  it.each<[string, 0 | 8]>([['stored', 0], ['deflated', 8]])('[SEC-1193-OFFICE] a DOCX with data-descriptor entries, %s, is kept', async (_label, method) => {
    const docx = rawZip([{ ...contentTypes, method, descriptor: true }, documentEntry(BENIGN, { method, descriptor: true })])
    expect(await admitAttachment(docx, 'file.docx')).toMatchObject({ kept: true, inline: false })
  })

  /** a benign DOCX of three entries, then `change` on its bytes: `local` and `central` are where the header and the record of word/document.xml start, `end` where the end record does */
  function changed(change: (view: DataView, at: { local: number; central: number; end: number }) => void): Uint8Array {
    const zip = rawZip([contentTypes, documentEntry(BENIGN), { name: 'docProps/app.xml', data: U('<Properties/>') }])
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
    const end = zip.length - 22
    const local = 30 + view.getUint16(26, true) + view.getUint32(18, true)
    let central = view.getUint32(end + 16, true)
    central += 46 + view.getUint16(central + 28, true)
    change(view, { local, central, end })
    return zip
  }

  it('[SEC-1193-OFFICE] the control: the unchanged hand-written DOCX is kept', async () => {
    expect(await admitAttachment(changed(() => {}), 'file.docx')).toMatchObject({ kept: true, inline: false })
  })

  it.each<[string, () => Uint8Array]>([
    ['a local header that names another file than the central directory', () => changed((v, at) => v.setUint8(at.local + 30, 'x'.charCodeAt(0)))],
    ['an offset that holds no local header', () => changed((v, at) => v.setUint8(at.local, 0))],
    ['a directory record without its signature', () => changed((v, at) => v.setUint8(at.central, 0))],
    ['a local header with another method than the central directory', () => changed((v, at) => v.setUint16(at.local + 8, 8, true))],
    ['a Zip64 size in the central directory', () => changed((v, at) => v.setUint32(at.central + 24, 0xffffffff, true))],
    ['the encryption bit', () => changed((v, at) => v.setUint16(at.central + 8, 1, true))],
    // on a part that is never read, so it is the method alone that refuses the file
    ['a method other than stored and deflate', () => changed((v, at) => v.setUint16(at.end - 46 - 'docProps/app.xml'.length + 10, 12, true))],
    ['an end record that counts fewer entries than the directory holds', () => changed((v, at) => { v.setUint16(at.end + 8, 2, true); v.setUint16(at.end + 10, 2, true) })],
    ['an end record whose two entry counts differ', () => changed((v, at) => v.setUint16(at.end + 8, 2, true))],
    ['a directory size that does not reach the end record', () => changed((v, at) => v.setUint32(at.end + 12, v.getUint32(at.end + 12, true) - 1, true))],
    ['a Zip64 locator ahead of the end record (in the comment of the last entry), which another reader would follow', () => {
      const zip = rawZip([contentTypes, documentEntry(BENIGN)])
      const end = zip.length - 22
      const locator = new Uint8Array(20)
      new DataView(locator.buffer).setUint32(0, 0x07064b50, true)
      const out = concat(zip.subarray(0, end), locator, zip.subarray(end))
      const view = new DataView(out.buffer)
      const moved = end + locator.length
      // the last record of the central directory gets a comment of 20 bytes
      const lastRecord = end - 46 - 'word/document.xml'.length
      view.setUint16(lastRecord + 32, locator.length, true)
      view.setUint32(moved + 12, view.getUint32(moved + 12, true) + locator.length, true)
      return out
    }],
    // fflate decodes the same name bytes by the flag of each record, so its list shows two names
    ['two records of the same name bytes, one of them marked UTF-8', () => rawZip([contentTypes, documentEntry(BENIGN), { name: 'word/é.xml', data: U(DDE) }, { name: 'word/é.xml', data: U(BENIGN), utf8: true }])],
    ['a document.xml whose deflate data is broken',() => rawZip([contentTypes, documentEntry(BENIGN, { method: 8, body: new Uint8Array([0x07, 0, 0, 0]) })])],
    ['two parts that pass 32 MiB together', () => zipSync({ '[Content_Types].xml': U('<Types/>'), 'word/document.xml': new Uint8Array(20 * MIB), 'word/_rels/settings.xml.rels': new Uint8Array(20 * MIB) })],
    ['a UTF-16 (le) part without its byte order mark', () => zipSync({ '[Content_Types].xml': U('<Types/>'), 'word/document.xml': new Uint8Array(Buffer.from(DDE, 'utf16le')) })],
    ['a UTF-16 (be) part without its byte order mark', () => zipSync({ '[Content_Types].xml': U('<Types/>'), 'word/document.xml': new Uint8Array(Buffer.from(DDE, 'utf16le').swap16()) })],
  ])('[SEC-1193-OFFICE] %s is unreadable', async (_label, build) => {
    expect(await admitAttachment(build(), 'file.docx')).toEqual(refused('unreadable'))
  })

  /** XML 1.0: every XML processor reads UTF-16, told by its byte order mark */
  const utf16 = (xml: string, order: 'le' | 'be') => {
    // FF FE is the little-endian mark; swapped with the text it reads FE FF
    const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')])
    return new Uint8Array(order === 'be' ? bytes.swap16() : bytes)
  }
  const utf16Docx = (xml: string, order: 'le' | 'be') => zipSync({ '[Content_Types].xml': U('<Types/>'), 'word/document.xml': utf16(xml, order) })

  it.each(['le', 'be'] as const)('[SEC-1193-OFFICE] a DDEAUTO field in a UTF-16 (%s) document.xml is read', async (order) => {
    expect(await admitAttachment(utf16Docx(DDE, order), 'file.docx')).toEqual(refused('active_content'))
  })

  it.each(['le', 'be'] as const)('[SEC-1193-OFFICE] the control: a benign UTF-16 (%s) document.xml is kept', async (order) => {
    expect(await admitAttachment(utf16Docx(BENIGN, order), 'file.docx')).toMatchObject({ kept: true, inline: false })
  })

  // ── the parts are found as the format finds them: by relationship, names without case (Review 2, F4) ──

  const PACKAGE_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships'
  const relationships = (type: string, target: string, mode = '') =>
    U(`<Relationships xmlns="${PACKAGE_RELS}"><Relationship Id="rId1" Type="${RELS}/${type}" Target="${target}"${mode}/></Relationships>`)
  const mainAt = (target: string) => docx({ '_rels/.rels': relationships('officeDocument', target), 'word/main.xml': U(DDE) }, BENIGN)

  it.each<[string, () => Uint8Array]>([
    ['a main part named word/main.xml that holds DDEAUTO, beside a benign word/document.xml', () => mainAt('word/main.xml')],
    ['the same main part named from the root', () => mainAt('/word/main.xml')],
    ['the same main part named in another case than it is stored under', () => mainAt('Word/Main.xml')],
    ['a remote template on the settings part the main part names', () => docx({
      '_rels/.rels': relationships('officeDocument', 'word/document.xml'),
      'word/_rels/document.xml.rels': relationships('settings', 's.xml'),
      'word/s.xml': U('<w:settings/>'),
      'word/_rels/s.xml.rels': relationships('attachedTemplate', 'https://example.invalid/t.dotm', ' TargetMode="External"'),
    })],
  ])('[SEC-1193-OFFICE] %s is refused active_content', async (_label, build) => {
    expect(await admitAttachment(build(), 'file.docx')).toEqual(refused('active_content'))
  })

  it.each<[string, () => Uint8Array]>([
    ['two names equal but for their case (word/document.xml and WORD/DOCUMENT.XML)', () => docx({ 'WORD/DOCUMENT.XML': U(DDE) }, BENIGN)],
    ['an officeDocument target that is not in the file', () => docx({ '_rels/.rels': relationships('officeDocument', 'word/missing.xml') }, BENIGN)],
  ])('[SEC-1193-OFFICE] %s is unreadable', async (_label, build) => {
    expect(await admitAttachment(build(), 'file.docx')).toEqual(refused('unreadable'))
  })

  /** a part is stored under the very name of the target, so the form of the target alone refuses the file */
  const mainNamed = (target: string, mode = '') => docx({ '_rels/.rels': relationships('officeDocument', target, mode), [target]: U(BENIGN) }, BENIGN)

  it.each<[string, () => Uint8Array]>([
    ['marked External', () => mainNamed('word/document.xml', ' TargetMode="External"')],
    ['with a `.` segment', () => mainNamed('word/./document.xml')],
    ['with a `..` segment', () => mainNamed('../word/document.xml')],
    ['with a `%` escape', () => mainNamed('word/%64ocument.xml')],
    ['with a backslash', () => mainNamed('word\\document.xml')],
  ])('[SEC-1193-OFFICE] an officeDocument target %s is unreadable', async (_label, build) => {
    expect(await admitAttachment(build(), 'file.docx')).toEqual(refused('unreadable'))
  })

  it('[SEC-1193-OFFICE] the control: a DOCX that names its usual main part and a benign settings part is kept', async () => {
    const usual = docx({
      '_rels/.rels': relationships('officeDocument', 'word/document.xml'),
      'word/_rels/document.xml.rels': relationships('settings', 'settings.xml'),
      'word/settings.xml': U('<w:settings/>'),
    }, BENIGN)
    expect(await admitAttachment(usual, 'file.docx')).toMatchObject({ kept: true, inline: false })
  })

  // ── two attributes that differ only by prefix or case are two readings of one value (owner, 2026-12-12) ──

  const REMOTE = 'https://example.invalid/t.dotm'
  const LOCAL = 'file:///C:/templates/normal.dotm'
  const templated = (attributes: string) => docx({ 'word/_rels/settings.xml.rels': U(`<Relationships xmlns="${PACKAGE_RELS}" xmlns:x="urn:x"><Relationship Id="rId1" Type="${RELS}/attachedTemplate" TargetMode="External" ${attributes}/></Relationships>`) })
  const simple = (attributes: string) => docx({}, `<w:p><w:fldSimple ${attributes}><w:r><w:t>x</w:t></w:r></w:fldSimple></w:p>`)

  it.each<[string, () => Uint8Array]>([
    ['Target (remote), then x:Target (local)', () => templated(`Target="${REMOTE}" x:Target="${LOCAL}"`)],
    ['x:Target (local), then Target (remote)', () => templated(`x:Target="${LOCAL}" Target="${REMOTE}"`)],
    ['Target (remote), then target (local)', () => templated(`Target="${REMOTE}" target="${LOCAL}"`)],
    ['target (local), then Target (remote)', () => templated(`target="${LOCAL}" Target="${REMOTE}"`)],
    ['w:instr (DDEAUTO), then x:instr', () => simple('w:instr=" DDEAUTO cmd " x:instr="PAGE"')],
    ['x:instr, then w:instr (DDEAUTO)', () => simple('x:instr="PAGE" w:instr=" DDEAUTO cmd "')],
  ])('[SEC-1193-OFFICE] two values of one attribute, %s, are unreadable', async (_label, build) => {
    expect(await admitAttachment(build(), 'file.docx')).toEqual(refused('unreadable'))
  })

  it('[SEC-1193-OFFICE] the control: the same value twice reads as the value alone', async () => {
    expect(await admitAttachment(templated(`Target="${REMOTE}" x:Target="${REMOTE}"`), 'file.docx')).toEqual(refused('active_content'))
    expect(await admitAttachment(templated(`Target="${LOCAL}" target="${LOCAL}"`), 'file.docx')).toMatchObject({ kept: true, inline: false })
    expect(await admitAttachment(simple('w:instr="PAGE" x:instr="PAGE"'), 'file.docx')).toMatchObject({ kept: true, inline: false })
  })
})
