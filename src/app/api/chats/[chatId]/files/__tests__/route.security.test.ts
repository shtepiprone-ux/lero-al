// @vitest-environment node
/**
 * Security (Task 1234 AC8): POST /api/chats/<chat id>/files stores one checked PDF or photo of a chat in the private bucket under `chat/<chat id>/` and adds it as a `file` message.
 *  - SEC-1234-FILE-DENY: anonymous 401; a failed identity lookup 500; a malformed chat id and a chat the database says is not writable 404, none of them reaches R2 or a write; above
 *    4 MiB by the `Content-Length` header and by the body 413; a DOCX, a text file, an executable and a GIF 415 (the file is read by its BYTES, not its name or declared type); a body
 *    that is not one `file` field 400; a failed upload 500 with no row; a failed row deletes the object, and a rate limit is 429;
 *  - SEC-1234-FILE-ALLOW: a PNG and a PDF are stored under `chat/<chat id>/<uuid>` with `attachment` and the RFC 6266 name, then the `file` message and its `chat_files` row of exactly
 *    the viewer, the chat, the key, the clean name, the checked type and the stored size are written through the session client; the answer is `{ messageId }`.
 * The route and the real file check (`admitAttachment`, the PDF rebuild included) run. The doubles are the session identity, the scripted database client and the bucket calls.
 * Every file is synthetic and built in the test; no log line holds a key or a file name.
 */
import { NextRequest } from 'next/server'
import { strToU8, zipSync } from 'fflate'
import { PDFDocument } from '@cantoo/pdf-lib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  type Failure = { code?: string; message?: string } | null
  type Answer = { data: unknown; error: Failure }
  type Call = { table: string; op: 'select' | 'insert'; payload?: unknown; filters: [string, unknown][] } | { rpc: string; args: unknown }
  const state = {
    viewer: { ok: false, reason: 'unauthenticated' } as { ok: true; userId: string; role: string } | { ok: false; reason: 'unauthenticated' | 'lookup_failed' },
    created: 0,
    calls: [] as Call[],
    /** the answer of `chat_writable` */
    writable: { data: true, error: null } as Answer,
    /** the answer of an insert into a table */
    inserts: {} as Record<string, Answer>,
    puts: [] as { key: string; bytes: Uint8Array; contentType: string; contentDisposition: string }[],
    deleted: [] as string[][],
    failPut: false,
    failDelete: false,
  }
  function from(table: string) {
    const call = { table, op: 'select' as 'select' | 'insert', payload: undefined as unknown, filters: [] as [string, unknown][] }
    const finish = () => {
      state.calls.push(call)
      return Promise.resolve(state.inserts[table] ?? { data: null, error: null })
    }
    const chain: Record<string, unknown> = {
      select: () => chain,
      insert: (payload: unknown) => { call.op = 'insert'; call.payload = payload; return chain },
      eq: (column: string, value: unknown) => { call.filters.push([column, value]); return chain },
      single: finish,
      maybeSingle: finish,
      then: (resolve: (value: Answer) => unknown, reject: (reason: unknown) => unknown) => finish().then(resolve, reject),
    }
    return chain
  }
  const client = {
    from,
    rpc: (fn: string, args: unknown) => {
      state.calls.push({ rpc: fn, args })
      return Promise.resolve(state.writable)
    },
  }
  return { state, client }
})

vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => h.state.viewer }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => { h.state.created += 1; return h.client } }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => { throw new Error('the service role must not be used for a chat') } }))
vi.mock('@/lib/media/r2', () => ({
  putMailObject: vi.fn(async (key: string, bytes: Uint8Array, options: { contentType: string; contentDisposition: string }) => {
    if (h.state.failPut) throw new Error(`MARKER-PUT ${key}`)
    h.state.puts.push({ key, bytes, ...options })
  }),
  deleteMailObjects: vi.fn(async (keys: string[]) => {
    h.state.deleted.push([...keys])
    if (h.state.failDelete) throw new Error(`MARKER-DELETE ${keys.join(',')}`)
  }),
}))

import { POST } from '../route'

const VIEWER = '11111111-1111-4111-8111-111111111111'
const CHAT = '33333333-3333-4333-8333-333333333333'
const MESSAGE = '55555555-5555-4555-8555-555555555555'
const MIB = 1024 * 1024
const KEY = /^chat\/33333333-3333-4333-8333-333333333333\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const png = (size = 64) => {
  const bytes = new Uint8Array(size)
  bytes.set(PNG_SIGNATURE)
  return bytes
}
async function pdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.addPage([100, 100])
  return doc.save()
}
const docx = () => zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'word/document.xml': strToU8('<w:document/>') })
const exe = () => Uint8Array.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00])
const gif = () => Uint8Array.from([...Buffer.from('GIF89a'), 1, 0, 1, 0, 0, 0, 0])

function form(file: Uint8Array | null, name = 'file.png', type = 'image/png', extra: [string, string][] = []): FormData {
  const data = new FormData()
  if (file) data.append('file', new File([file as BlobPart], name, { type }))
  for (const [key, value] of extra) data.append(key, value)
  return data
}
const call = (id: string, body: BodyInit | null, headers: Record<string, string> = {}) =>
  POST(new NextRequest(`http://localhost/api/chats/${id}/files`, { method: 'POST', body, headers }), { params: Promise.resolve({ chatId: id }) })

let logs: ReturnType<typeof vi.spyOn>[] = []
beforeEach(() => {
  h.state.viewer = { ok: true, userId: VIEWER, role: 'user' }
  h.state.created = 0
  h.state.calls.length = 0
  h.state.writable = { data: true, error: null }
  h.state.inserts = { chat_messages: { data: { id: MESSAGE }, error: null }, chat_files: { data: null, error: null } }
  h.state.puts.length = 0
  h.state.deleted.length = 0
  h.state.failPut = false
  h.state.failDelete = false
  logs = (['log', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}))
})
afterEach(() => {
  const logged = JSON.stringify(logs.map((spy) => spy.mock.calls))
  for (const secret of ['chat/', 'MARKER-PUT', 'MARKER-DELETE', 'secret-name', CHAT]) expect(logged).not.toContain(secret)
  vi.restoreAllMocks()
})

const writes = () => h.state.calls.filter((entry) => 'op' in entry && entry.op === 'insert')
const reachedBucket = () => h.state.puts.length + h.state.deleted.length

describe('SEC-1234-FILE-DENY', () => {
  it('[SEC-1234-FILE-DENY] an anonymous caller gets 401 before any database or bucket call', async () => {
    h.state.viewer = { ok: false, reason: 'unauthenticated' }
    const res = await call(CHAT, form(png()))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthenticated' })
    expect(h.state.created).toBe(0)
    expect(h.state.calls).toEqual([])
    expect(reachedBucket()).toBe(0)
  })

  it('[SEC-1234-FILE-DENY] a failed identity lookup is 500, not "sign in", and calls nothing', async () => {
    h.state.viewer = { ok: false, reason: 'lookup_failed' }
    const res = await call(CHAT, form(png()))
    expect(res.status).toBe(500)
    expect(h.state.calls).toEqual([])
  })

  it.each([['text', 'x'], ['a path', '..%2F..%2Fetc'], ['an injection', `${CHAT}'--`]])('[SEC-1234-FILE-DENY] chat id %s is 404 before any call', async (_label, id) => {
    const res = await call(id, form(png()))
    expect(res.status).toBe(404)
    expect(h.state.created).toBe(0)
    expect(h.state.calls).toEqual([])
    expect(reachedBucket()).toBe(0)
  })

  it('[SEC-1234-FILE-DENY] a chat that is not writable (not a side, read only, blocked, closed) is 404, asked of the database with the chat id only, and reaches no bucket', async () => {
    h.state.writable = { data: false, error: null }
    const res = await call(CHAT, form(png()))
    expect(res.status).toBe(404)
    expect(h.state.calls).toEqual([{ rpc: 'chat_writable', args: { p_chat: CHAT } }])
    expect(reachedBucket()).toBe(0)
  })

  it('[SEC-1234-FILE-DENY] a failed writable check is 500 (fail closed) and reaches no bucket', async () => {
    h.state.writable = { data: null, error: { code: 'XX000', message: 'MARKER-DB-MESSAGE' } }
    const res = await call(CHAT, form(png()))
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('MARKER-DB-MESSAGE')
    expect(reachedBucket()).toBe(0)
    expect(writes()).toEqual([])
  })

  it('[SEC-1234-FILE-DENY] a Content-Length above 4 MiB is 413 before the body is read, whatever the body holds', async () => {
    const res = await call(CHAT, form(png()), { 'content-length': String(5 * MIB) })
    expect(res.status).toBe(413)
    expect(reachedBucket()).toBe(0)
    expect(writes()).toEqual([])
  })

  it('[SEC-1234-FILE-DENY] a body above 4 MiB with no Content-Length is 413 as soon as it grows past the limit', async () => {
    const res = await call(CHAT, form(png(5 * MIB)))
    expect(res.status).toBe(413)
    expect(reachedBucket()).toBe(0)
    expect(writes()).toEqual([])
  })

  it('[SEC-1234-FILE-DENY] a stream with no Content-Length stops being read once it passes the limit: no more than the limit and a few chunks are ever pulled', async () => {
    const CHUNK = 64 * 1024
    const CHUNKS = 400
    let pulled = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulled >= CHUNKS) return controller.close()
        pulled += 1
        controller.enqueue(new Uint8Array(CHUNK))
      },
    })
    const request = new NextRequest(new Request(`http://localhost/api/chats/${CHAT}/files`, { method: 'POST', body: stream, duplex: 'half', headers: { 'content-type': 'multipart/form-data; boundary=x' } } as RequestInit))
    const res = await POST(request, { params: Promise.resolve({ chatId: CHAT }) })
    expect(res.status).toBe(413)
    // the limit is 4 MiB + 64 KiB = 65 chunks; the stream's own queue may read a few more ahead, never the 400 of the whole body
    expect(pulled).toBeLessThan(100)
    expect(reachedBucket()).toBe(0)
    expect(writes()).toEqual([])
  })

  it('[SEC-1234-FILE-DENY] a file of 4 MiB + 1 byte is 413 although the whole body is under the body limit', async () => {
    const res = await call(CHAT, form(png(4 * MIB + 1)))
    expect(res.status).toBe(413)
    expect(reachedBucket()).toBe(0)
  })

  it.each([
    ['a DOCX', () => docx(), 'offer.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    ['a text file', () => new TextEncoder().encode('hello'), 'notes.txt', 'text/plain'],
    ['an executable declared as a PNG', () => exe(), 'photo.png', 'image/png'],
    ['a GIF declared as a PNG', () => gif(), 'photo.png', 'image/png'],
    ['an empty file', () => new Uint8Array(0), 'empty.png', 'image/png'],
  ])('[SEC-1234-FILE-DENY] %s is 415 and is neither stored nor written', async (_label, make, name, type) => {
    const res = await call(CHAT, form(make(), name, type))
    expect(res.status).toBe(415)
    expect(reachedBucket()).toBe(0)
    expect(writes()).toEqual([])
  })

  it.each([
    ['no file field', () => form(null)],
    ['two file fields', () => { const data = form(png()); data.append('file', new File([png() as BlobPart], 'b.png')); return data }],
    ['an extra field', () => form(png(), 'a.png', 'image/png', [['chat_id', '44444444-4444-4444-8444-444444444444']])],
    ['a field that is text, not a file', () => { const data = new FormData(); data.append('file', 'not a file'); return data }],
  ])('[SEC-1234-FILE-DENY] %s is 400', async (_label, make) => {
    const res = await call(CHAT, make())
    expect(res.status).toBe(400)
    expect(reachedBucket()).toBe(0)
    expect(writes()).toEqual([])
  })

  it('[SEC-1234-FILE-DENY] a body that is not multipart is 400', async () => {
    const res = await call(CHAT, JSON.stringify({ file: 'x' }), { 'content-type': 'application/json' })
    expect(res.status).toBe(400)
    expect(reachedBucket()).toBe(0)
  })

  it('[SEC-1234-FILE-DENY] a failed upload is 500 and no row is written', async () => {
    h.state.failPut = true
    const res = await call(CHAT, form(png()))
    expect(res.status).toBe(500)
    expect(writes()).toEqual([])
  })

  it('[SEC-1234-FILE-DENY] a failed message row deletes the stored object and writes no file row', async () => {
    h.state.inserts.chat_messages = { data: null, error: { code: 'XX000', message: 'MARKER-DB-MESSAGE' } }
    const res = await call(CHAT, form(png()))
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('MARKER-DB-MESSAGE')
    expect(h.state.puts).toHaveLength(1)
    expect(h.state.deleted).toEqual([[h.state.puts[0].key]])
    expect(h.state.calls.filter((entry) => 'table' in entry && entry.table === 'chat_files')).toEqual([])
  })

  it('[SEC-1234-FILE-DENY] a failed file row deletes the stored object', async () => {
    h.state.inserts.chat_files = { data: null, error: { code: 'XX000', message: 'MARKER-DB-MESSAGE' } }
    const res = await call(CHAT, form(png()))
    expect(res.status).toBe(500)
    expect(h.state.puts).toHaveLength(1)
    expect(h.state.deleted).toEqual([[h.state.puts[0].key]])
  })

  it('[SEC-1234-FILE-DENY] a rate limit of the file row is 429 and deletes the object; a failed delete is not a second answer', async () => {
    h.state.inserts.chat_files = { data: null, error: { code: 'P0001', message: 'chat_rate_limited' } }
    h.state.failDelete = true
    const res = await call(CHAT, form(png()))
    expect(res.status).toBe(429)
    expect(h.state.deleted).toHaveLength(1)
  })

  it('[SEC-1234-FILE-DENY] a policy refusal of the message row is 404', async () => {
    h.state.inserts.chat_messages = { data: null, error: { code: '42501', message: 'new row violates row-level security policy' } }
    const res = await call(CHAT, form(png()))
    expect(res.status).toBe(404)
    expect(h.state.deleted).toHaveLength(1)
  })
})

describe('SEC-1234-FILE-ALLOW', () => {
  it('[SEC-1234-FILE-ALLOW] a PNG is stored under chat/<chat id>/<uuid> as an attachment, then the message and its file row are written for the viewer only', async () => {
    const bytes = png(200)
    const res = await call(CHAT, form(bytes, 'plan.png', 'image/png'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ messageId: MESSAGE })
    expect(res.headers.get('cache-control')).toBe('no-store')

    expect(h.state.puts).toHaveLength(1)
    const put = h.state.puts[0]
    expect(put.key).toMatch(KEY)
    expect(put.contentType).toBe('image/png')
    expect(put.contentDisposition.startsWith('attachment;')).toBe(true)
    expect(put.contentDisposition).toContain('filename="plan.png"')
    expect(put.contentDisposition).toContain("filename*=UTF-8''plan.png")
    expect(Array.from(put.bytes)).toEqual(Array.from(bytes))

    const inserts = writes() as { table: string; payload: unknown }[]
    expect(inserts.map((entry) => entry.table)).toEqual(['chat_messages', 'chat_files'])
    expect(inserts[0].payload).toEqual({ chat_id: CHAT, sender_id: VIEWER, kind: 'file', body: '' })
    expect(inserts[1].payload).toEqual({ message_id: MESSAGE, chat_id: CHAT, r2_key: put.key, filename: 'plan.png', content_type: 'image/png', size: 200 })
    expect(h.state.deleted).toEqual([])
  })

  it('[SEC-1234-FILE-ALLOW] a PDF is rebuilt by the file check and the rebuilt bytes are stored with their own size', async () => {
    const original = await pdf()
    const res = await call(CHAT, form(original, 'contract.pdf', 'application/pdf'))
    expect(res.status).toBe(200)
    expect(h.state.puts).toHaveLength(1)
    const put = h.state.puts[0]
    expect(put.key).toMatch(KEY)
    expect(put.contentType).toBe('application/pdf')
    expect(new TextDecoder().decode(put.bytes.subarray(0, 5))).toBe('%PDF-')
    const row = (writes() as { table: string; payload: Record<string, unknown> }[]).find((entry) => entry.table === 'chat_files')!
    expect(row.payload.size).toBe(put.bytes.length)
    expect(row.payload.content_type).toBe('application/pdf')
  })

  it('[SEC-1234-FILE-ALLOW] the type comes from the bytes: a PNG sent as photo.exe with the type text/plain is a PNG', async () => {
    const res = await call(CHAT, form(png(), 'photo.exe', 'text/plain'))
    expect(res.status).toBe(200)
    expect(h.state.puts[0].contentType).toBe('image/png')
  })

  it('[SEC-1234-FILE-ALLOW] a name with path parts, control characters and non-ASCII letters is cleaned for the row and written twice in the header (RFC 6266)', async () => {
    const dirty = `..\\..\\secret-name/${String.fromCharCode(1)}šé"quote".png`
    const res = await call(CHAT, form(png(), dirty, 'image/png'))
    expect(res.status).toBe(200)
    const row = (writes() as { table: string; payload: Record<string, unknown> }[]).find((entry) => entry.table === 'chat_files')!
    const name = String(row.payload.filename)
    expect(name.length).toBeGreaterThanOrEqual(1)
    expect(name.length).toBeLessThanOrEqual(255)
    expect(name).not.toMatch(/[\\/]/)
    expect(Array.from(name).some((c) => c.charCodeAt(0) < 0x20)).toBe(false)
    const disposition = h.state.puts[0].contentDisposition
    expect(disposition.startsWith('attachment; filename="')).toBe(true)
    expect(disposition).toContain("filename*=UTF-8''")
    expect(disposition).not.toMatch(/[\r\n]/)
    expect(disposition).not.toContain('secret-name/')
  })

  it('[SEC-1234-FILE-ALLOW] a file whose name is longer than 255 characters is stored under a name of at most 255', async () => {
    const res = await call(CHAT, form(png(), `${'a'.repeat(400)}.png`, 'image/png'))
    expect(res.status).toBe(200)
    const row = (writes() as { table: string; payload: Record<string, unknown> }[]).find((entry) => entry.table === 'chat_files')!
    expect(String(row.payload.filename).length).toBeLessThanOrEqual(255)
  })

  it('[SEC-1234-FILE-ALLOW] a file of exactly 4 MiB passes', async () => {
    const res = await call(CHAT, form(png(4 * MIB)))
    expect(res.status).toBe(200)
    expect(h.state.puts).toHaveLength(1)
  })
})
