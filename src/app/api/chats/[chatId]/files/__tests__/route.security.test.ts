// @vitest-environment node
/**
 * Security (Task 1234 AC8): POST /api/chats/<chat id>/files stores one checked PDF or photo of a chat in the private bucket under `chat/<chat id>/` and adds it as a `file` message.
 *  - SEC-1234-FILE-DENY: anonymous 401; a failed identity lookup 500; a malformed chat id and a chat the database says is not writable 404, none of them reaches R2 or a write; above
 *    4 MiB by the `Content-Length` header and by the body 413; a DOCX, a text file, an executable and a GIF 415 (the file is read by its BYTES, not its name or declared type); a body
 *    that is not one `file` field 400; a failed upload 500 with no row; a failed row deletes the object, and a rate limit is 429;
 *  - SEC-1234-FILE-ALLOW: a PNG and a PDF are stored under `chat/<chat id>/<uuid>` with `attachment` and the RFC 6266 name, then the `file` message and its `chat_files` row of exactly
 *    the viewer, the chat, the key, the clean name, the checked type and the stored size are written through the session client; the answer is `{ messageId }`.
 *  - SEC-1245-PHOTO-REDRAW: a photo is drawn again by the server whoever sent it, so its metadata and any bytes hidden in it are never stored; a photo that cannot be drawn, or larger than the
 *    page ever sends, is 415 (owner decision 2026-12-23).
 * The route and the real file check (`admitAttachment`, the PDF rebuild included) run. The doubles are the session identity, the scripted database client and the bucket calls.
 * Every file is synthetic and built in the test; no log line holds a key or a file name.
 */
import { NextRequest } from 'next/server'
import { strToU8, zipSync } from 'fflate'
import { PDFDocument } from '@cantoo/pdf-lib'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  type Failure = { code?: string; message?: string } | null
  type Answer = { data: unknown; error: Failure }
  type Call = { table: string; op: 'select' | 'insert'; payload?: unknown; filters: [string, unknown][] } | { rpc: string; args: unknown }
  const state = {
    viewer: { ok: false, reason: 'unauthenticated' } as { ok: true; userId: string; role: string } | { ok: false; reason: 'unauthenticated' | 'lookup_failed' },
    /** how many times the route asked for the session */
    viewerCalls: 0,
    created: 0,
    calls: [] as Call[],
    /** the answer of `chat_writable` */
    writable: { data: true, error: null } as Answer,
    /** the answer of `chat_send_file`: the id of the new file message, or the database's refusal (both rows in one call, Task 1234 Revision 1 R1-2) */
    sendFile: { data: null, error: null } as Answer,
    /** the answer of `consume_rate_limit`, the one call the route makes with the service role */
    limit: { data: true, error: null } as Answer,
    puts: [] as { key: string; bytes: Uint8Array; contentType: string; contentDisposition: string }[],
    deleted: [] as string[][],
    failPut: false,
    /** only the put of a preview fails */
    failPreview: false,
    failDelete: false,
    /** the answers of the two reads a new chat's file makes: the viewer's chat of the listing, and the listing */
    rows: {} as Record<string, Answer>,
  }
  /** a direct read or write of a table: for an existing chat the route must make none; for a new one only the two reads above (the rows are written by one database function) */
  function from(table: string) {
    const call = { table, op: 'select' as 'select' | 'insert', payload: undefined as unknown, filters: [] as [string, unknown][] }
    const finish = () => {
      state.calls.push(call)
      return Promise.resolve(state.rows[table] ?? { data: null, error: null })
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
      return Promise.resolve(fn === 'chat_send_file' || fn === 'chat_start_file' ? state.sendFile : state.writable)
    },
  }
  return { state, client }
})

/** the notice of the other side (Task 1237): `after` of Next.js only keeps the callback here, so a case runs it as the server does after the answer */
const notice = vi.hoisted(() => ({ later: [] as (() => unknown)[], notified: [] as unknown[][] }))
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (task: () => unknown) => { notice.later.push(task) },
}))
vi.mock('@/modules/chats/lib/notifyChatMessage', () => ({
  notifyChatMessage: async (...args: unknown[]) => {
    notice.notified.push(args)
  },
}))

vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => { h.state.viewerCalls += 1; return h.state.viewer } }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => { h.state.created += 1; return h.client } }))
// the service role only counts an attempt: the double has no `from`, so no table of a chat is reachable with it, and any other function throws
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    rpc: async (fn: string, args: unknown) => {
      if (fn !== 'consume_rate_limit') throw new Error('the service role must not be used for a chat')
      h.state.calls.push({ rpc: fn, args })
      return h.state.limit
    },
  }),
}))
vi.mock('@/lib/media/r2', () => ({
  putMailObject: vi.fn(async (key: string, bytes: Uint8Array, options: { contentType: string; contentDisposition: string }) => {
    if (h.state.failPut || (h.state.failPreview && key.endsWith('.preview'))) throw new Error(`MARKER-PUT ${key}`)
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
/** real photos, because the server draws each one again: 3 px wide, 2 px high */
const drawn = (width = 3, height = 2) => sharp({ create: { width, height, channels: 3, background: '#c03020' } })
const PNG = await drawn().png().toBuffer()
const JPEG = await drawn().jpeg().toBuffer()
const WEBP = await drawn().webp().toBuffer()
/** a photo followed by zeros up to `size` bytes */
const png = (size = 0) => {
  const bytes = new Uint8Array(Math.max(size, PNG.length))
  bytes.set(PNG)
  return bytes
}
async function pdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  doc.addPage([100, 100])
  return doc.save()
}
const jpeg = () => new Uint8Array(JPEG)
const webp = () => new Uint8Array(WEBP)
const docx = () => zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'word/document.xml': strToU8('<w:document/>') })
const exe = () => Uint8Array.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00])
const gif = () => Uint8Array.from([...Buffer.from('GIF89a'), 1, 0, 1, 0, 0, 0, 0])

function form(file: Uint8Array | null, name = 'file.png', type = 'image/png', extra: [string, string][] = []): FormData {
  const data = new FormData()
  if (file) data.append('file', new File([file as BlobPart], name, { type }))
  for (const [key, value] of extra) data.append(key, value)
  return data
}
/** a request of this site's own page: Fetch Metadata says `same-origin`; a test of the origin check passes its own headers instead */
const SAME_ORIGIN = { 'sec-fetch-site': 'same-origin' }
const call = (id: string, body: BodyInit | null, headers: Record<string, string> = {}) =>
  POST(new NextRequest(`http://localhost/api/chats/${id}/files`, { method: 'POST', body, headers: { ...SAME_ORIGIN, ...headers } }), { params: Promise.resolve({ chatId: id }) })

let logs: ReturnType<typeof vi.spyOn>[] = []
beforeEach(() => {
  h.state.viewer = { ok: true, userId: VIEWER, role: 'user' }
  h.state.viewerCalls = 0
  h.state.created = 0
  h.state.calls.length = 0
  h.state.writable = { data: true, error: null }
  h.state.sendFile = { data: MESSAGE, error: null }
  h.state.limit = { data: true, error: null }
  h.state.puts.length = 0
  h.state.deleted.length = 0
  h.state.failPut = false
  h.state.failPreview = false
  h.state.failDelete = false
  h.state.rows = {}
  Object.assign(notice, { later: [], notified: [] })
  logs = (['log', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}))
})
afterEach(() => {
  const logged = JSON.stringify(logs.map((spy) => spy.mock.calls))
  for (const secret of ['chat/', 'MARKER-PUT', 'MARKER-DELETE', 'secret-name', CHAT]) expect(logged).not.toContain(secret)
  vi.restoreAllMocks()
})

/** the calls that write the file message and its row: one `chat_send_file` call is both rows (R1-2) */
const writes = () => h.state.calls.filter((entry) => 'rpc' in entry && entry.rpc === 'chat_send_file')
/** a direct read or write of a table, which the route must not make */
const tableCalls = () => h.state.calls.filter((entry) => 'table' in entry)
/** the `filename` the route sent to `chat_send_file` */
const storedName = () => String((writes()[0] as { args: Record<string, unknown> }).args.p_filename)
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
    const request = new NextRequest(new Request(`http://localhost/api/chats/${CHAT}/files`, { method: 'POST', body: stream, duplex: 'half', headers: { ...SAME_ORIGIN, 'content-type': 'multipart/form-data; boundary=x' } } as RequestInit))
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

  it('[SEC-1234-FILE-DENY] a failed chat_send_file call deletes the stored object, answers 500 with no database text, and the route makes no other write (R1-2)', async () => {
    h.state.sendFile = { data: null, error: { code: 'XX000', message: 'MARKER-DB-MESSAGE' } }
    const res = await call(CHAT, form(png()))
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('MARKER-DB-MESSAGE')
    expect(h.state.puts).toHaveLength(1)
    expect(h.state.deleted).toEqual([[h.state.puts[0].key]])
    expect(writes()).toHaveLength(1)
    expect(tableCalls(), 'the file message and its row are written by the one function only').toEqual([])
  })

  it('[SEC-1234-FILE-DENY] a rate limit of the file function is 429 and deletes the object; a failed delete is not a second answer', async () => {
    h.state.sendFile = { data: null, error: { code: 'P0001', message: 'chat_rate_limited' } }
    h.state.failDelete = true
    const res = await call(CHAT, form(png()))
    expect(res.status).toBe(429)
    expect(h.state.deleted).toHaveLength(1)
  })

  it('[SEC-1234-FILE-DENY] a policy refusal of the file function is 404 and deletes the object', async () => {
    h.state.sendFile = { data: null, error: { code: '42501', message: 'new row violates row-level security policy' } }
    const res = await call(CHAT, form(png()))
    expect(res.status).toBe(404)
    expect(h.state.deleted).toHaveLength(1)
  })

  it('[SEC-1234-FILE-DENY] an answer of the file function that is not an id is 500 and deletes the object (fail closed)', async () => {
    h.state.sendFile = { data: null, error: null }
    const res = await call(CHAT, form(png()))
    expect(res.status).toBe(500)
    expect(h.state.deleted).toHaveLength(1)
  })
})

// owner, 2026-12-24: a chat with no message is not stored; the first file of a listing makes the chat, the message and the file row in one database call
describe('SEC-1251-START: the first file of a listing', () => {
  const LISTING = '22222222-2222-4222-8222-222222222222'
  const listing = (row: Record<string, unknown> | null) => ({ data: row, error: null })
  const open = { user_id: '99999999-9999-4999-8999-999999999999', status: 'active' }
  const start = (query: string, body: FormData = form(png(), 'plan.png')) =>
    POST(new NextRequest(`http://localhost/api/chats/new/files${query}`, { method: 'POST', body, headers: SAME_ORIGIN }), { params: Promise.resolve({ chatId: 'new' }) })
  const started = () => h.state.calls.filter((entry) => 'rpc' in entry && entry.rpc === 'chat_start_file') as { rpc: string; args: Record<string, unknown> }[]

  it('[SEC-1251-FILE-ALLOW] with no chat yet the file is stored under a new chat id and the chat is made by the one function', async () => {
    h.state.rows = { listings: listing(open) }
    const res = await start(`?listing=${LISTING}`)
    expect(res.status).toBe(200)
    const answer = (await res.json()) as { messageId: string; chatId: string }
    expect(answer).toEqual({ messageId: MESSAGE, chatId: expect.stringMatching(/^[0-9a-f-]{36}$/) })
    expect(h.state.puts[0].key.startsWith(`chat/${answer.chatId}/`)).toBe(true)
    expect(started()).toEqual([{ rpc: 'chat_start_file', args: { p_listing_id: LISTING, p_chat_id: answer.chatId, p_r2_key: h.state.puts[0].key, p_filename: 'plan.png', p_content_type: 'image/png', p_size: h.state.puts[0].bytes.length } }])
    expect(writes()).toEqual([])
    expect(h.state.calls.filter((entry) => 'rpc' in entry && entry.rpc === 'chat_writable')).toEqual([])
  })

  it('[SEC-1251-FILE-ALLOW] when the viewer has the chat of the listing by now, the file goes into it', async () => {
    h.state.rows = { chats: listing({ id: CHAT }) }
    const res = await start(`?listing=${LISTING}`)
    expect(await res.json()).toEqual({ messageId: MESSAGE, chatId: CHAT })
    expect(writes()).toHaveLength(1)
    expect(started()).toEqual([])
  })

  it('[SEC-1251-FILE-DENY] the chat of the listing that is there by now and not writable (read only, blocked, closed) is 404 before the attempt is counted, and nothing is stored', async () => {
    h.state.rows = { chats: listing({ id: CHAT }) }
    h.state.writable = { data: false, error: null }
    expect((await start(`?listing=${LISTING}`)).status).toBe(404)
    expect(h.state.calls.filter((entry) => 'rpc' in entry)).toEqual([{ rpc: 'chat_writable', args: { p_chat: CHAT } }])
    expect(reachedBucket()).toBe(0)
  })

  it.each([['no listing', ''], ['a malformed listing', '?listing=x']])('[SEC-1251-FILE-DENY] %s is 404 before any call', async (_label, query) => {
    expect((await start(query)).status).toBe(404)
    expect(h.state.calls).toEqual([])
    expect(reachedBucket()).toBe(0)
  })

  it.each([
    ['a listing the viewer cannot read', null],
    ['a closed listing', { user_id: open.user_id, status: 'sold' }],
    ['the viewer\'s own listing', { user_id: VIEWER, status: 'active' }],
  ])('[SEC-1251-FILE-DENY] %s is 404 and nothing is stored', async (_label, row) => {
    h.state.rows = { listings: listing(row) }
    expect((await start(`?listing=${LISTING}`)).status).toBe(404)
    expect(reachedBucket()).toBe(0)
    expect(started()).toEqual([])
  })

  it.each([['chats'], ['listings']])('[SEC-1251-FILE-DENY] a failed read of %s is 500 and nothing is stored', async (table) => {
    h.state.rows = { listings: listing(open), [table]: { data: null, error: { code: 'XX000', message: 'MARKER-DB-MESSAGE' } } }
    const res = await start(`?listing=${LISTING}`)
    expect(res.status).toBe(500)
    expect(reachedBucket()).toBe(0)
  })

  it('[SEC-1251-FILE-DENY] a refused start deletes the stored object', async () => {
    h.state.rows = { listings: listing(open) }
    h.state.sendFile = { data: null, error: { code: 'P0001', message: 'chat_listing_closed' } }
    expect((await start(`?listing=${LISTING}`)).status).toBe(404)
    expect(h.state.deleted).toEqual([[h.state.puts[0].key]])
  })
})

describe('SEC-1234-FILE-CSRF-DENY (R1-3)', () => {
  it.each([['cross-site'], ['same-site'], ['none']])('[SEC-1234-FILE-CSRF-DENY] Sec-Fetch-Site %s is 403 before the session is read: no database, no bucket, no write', async (site) => {
    const res = await call(CHAT, form(png()), { 'sec-fetch-site': site })
    expect(res.status).toBe(403)
    expect(h.state.viewerCalls).toBe(0)
    expect(h.state.created).toBe(0)
    expect(h.state.calls).toEqual([])
    expect(reachedBucket()).toBe(0)
  })

  it('[SEC-1234-FILE-CSRF-DENY] no Fetch Metadata and a foreign Origin is 403 before the session is read', async () => {
    const res = await POST(
      new NextRequest(`http://localhost/api/chats/${CHAT}/files`, { method: 'POST', body: form(png()), headers: { origin: 'https://evil.example' } }),
      { params: Promise.resolve({ chatId: CHAT }) },
    )
    expect(res.status).toBe(403)
    expect(h.state.viewerCalls).toBe(0)
    expect(h.state.calls).toEqual([])
    expect(reachedBucket()).toBe(0)
  })

  it('[SEC-1234-FILE-CSRF-DENY] no Fetch Metadata and no Origin is 403', async () => {
    const res = await POST(
      new NextRequest(`http://localhost/api/chats/${CHAT}/files`, { method: 'POST', body: form(png()) }),
      { params: Promise.resolve({ chatId: CHAT }) },
    )
    expect(res.status).toBe(403)
    expect(h.state.viewerCalls).toBe(0)
  })

  it('[SEC-1234-FILE-CSRF-DENY] no origin is configured for this environment: 500 before the session is read', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview')
    try {
      const res = await call(CHAT, form(png()))
      expect(res.status).toBe(500)
      expect(h.state.viewerCalls).toBe(0)
      expect(h.state.calls).toEqual([])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('[SEC-1234-FILE-CSRF-ALLOW] Sec-Fetch-Site same-origin passes, and so does the site\'s own Origin when no Fetch Metadata is sent', async () => {
    const same = await call(CHAT, form(png()))
    expect(same.status).toBe(200)
    expect(h.state.viewerCalls).toBe(1)
    const own = await POST(
      new NextRequest(`http://localhost/api/chats/${CHAT}/files`, { method: 'POST', body: form(png()), headers: { origin: 'http://localhost:3000' } }),
      { params: Promise.resolve({ chatId: CHAT }) },
    )
    expect(own.status).toBe(200)
  })
})

describe('SEC-1234-FILE-ALLOW', () => {
  it('[SEC-1234-FILE-ALLOW] a PNG is stored under chat/<chat id>/<uuid> as an attachment, then the message and its file row are written for the viewer only', async () => {
    const res = await call(CHAT, form(png(200), 'plan.png', 'image/png'))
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
    expect(Array.from(put.bytes.subarray(0, 8))).toEqual(PNG_SIGNATURE)
    expect(await sharp(put.bytes).raw().toBuffer(), 'the same picture').toEqual(await sharp(PNG).raw().toBuffer())

    // the file message and its row are one call of the database function (R1-2); the sender is the function's own `auth.uid()`, so the route sends no sender
    expect(writes()).toEqual([{ rpc: 'chat_send_file', args: { p_chat_id: CHAT, p_r2_key: put.key, p_filename: 'plan.png', p_content_type: 'image/png', p_size: put.bytes.length } }])
    expect(tableCalls(), 'no direct write of a chat table').toEqual([])
    expect(h.state.deleted).toEqual([])
  })

  it('[SEC-1234-FILE-ALLOW] a PDF is rebuilt by the file check and the rebuilt bytes are stored with their own size', async () => {
    const original = await pdf()
    const res = await call(CHAT, form(original, 'contract.pdf', 'application/pdf'))
    expect(res.status).toBe(200)
    const put = h.state.puts[0]
    expect(h.state.puts.map((entry) => entry.key), 'the file and its preview').toEqual([put.key, `${put.key}.preview`])
    expect(put.key).toMatch(KEY)
    expect(put.contentType).toBe('application/pdf')
    expect(new TextDecoder().decode(put.bytes.subarray(0, 5))).toBe('%PDF-')
    const args = (writes()[0] as { args: Record<string, unknown> }).args
    expect(args.p_size).toBe(put.bytes.length)
    expect(args.p_content_type).toBe('application/pdf')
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
    const name = storedName()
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

  it('[SEC-1234-FILE-ALLOW] a file of exactly 4 MiB passes', async () => {
    const res = await call(CHAT, form(png(4 * MIB)))
    expect(res.status).toBe(200)
    expect(h.state.puts).toHaveLength(1)
  })
})

// Task 1237 AC5: a stored file asks for one notice of the other side, after the answer; a refused upload never does
describe('SEC-1237-SEND: the send of a file', () => {
  const LISTING = '22222222-2222-4222-8222-222222222222'
  const open = { data: { user_id: '99999999-9999-4999-8999-999999999999', status: 'active' }, error: null }
  const first = () => POST(new NextRequest(`http://localhost/api/chats/new/files?listing=${LISTING}`, { method: 'POST', body: form(png()), headers: SAME_ORIGIN }), { params: Promise.resolve({ chatId: 'new' }) })
  const runLater = () => Promise.all(notice.later.map((task) => task()))

  it('[SEC-1237-SEND-ALLOW] a file of a chat that is there asks once, after the answer, with the new message id', async () => {
    expect((await call(CHAT, form(png()))).status).toBe(200)
    expect([notice.later.length, notice.notified], 'the upload does not wait for the notice').toEqual([1, []])
    await runLater()
    expect(notice.notified).toEqual([[MESSAGE]])
  })

  it('[SEC-1237-SEND-ALLOW] the first file of a chat asks once, with the id the database answered', async () => {
    h.state.rows = { listings: open }
    expect((await first()).status).toBe(200)
    expect(h.state.calls.some((entry) => 'rpc' in entry && entry.rpc === 'chat_start_file')).toBe(true)
    await runLater()
    expect(notice.notified).toEqual([[MESSAGE]])
  })

  it.each([
    ['an anonymous caller', () => { h.state.viewer = { ok: false, reason: 'unauthenticated' } }, 401],
    ['a chat that is not writable', () => { h.state.writable = { data: false, error: null } }, 404],
    ['an attempt over the limit', () => { h.state.limit = { data: false, error: null } }, 429],
    ['a failed upload', () => { h.state.failPut = true }, 500],
    ['a refused row', () => { h.state.sendFile = { data: null, error: { code: 'P0001', message: 'chat_rate_limited' } } }, 429],
    ['an answer that is not an id', () => { h.state.sendFile = { data: null, error: null } }, 500],
  ])('[SEC-1237-SEND-DENY] %s asks for no notice', async (_label, arrange, status) => {
    arrange()
    expect((await call(CHAT, form(png()))).status).toBe(status)
    await runLater()
    expect(notice.notified).toEqual([])
  })

  it('[SEC-1237-SEND-DENY] a refused first file asks for no notice', async () => {
    h.state.rows = { listings: open }
    h.state.sendFile = { data: null, error: { code: 'P0001', message: 'chat_listing_closed' } }
    expect((await first()).status).toBe(404)
    await runLater()
    expect(notice.notified).toEqual([])
  })
})

// Task 1245 R1-12: a PDF opens in the browser (it is stored without its active content) and gets a picture of its first page beside it; a photo stays a download.
describe('the stored PDF and its preview', () => {
  const sendPdf = async () => call(CHAT, form(await pdf(), 'contract.pdf', 'application/pdf'))

  it('[FILE-PDF-INLINE] a PDF is stored to open in the browser under its name, a photo to download', async () => {
    expect((await sendPdf()).status).toBe(200)
    expect(h.state.puts[0].contentDisposition.startsWith('inline; filename="contract.pdf"')).toBe(true)
    h.state.puts.length = 0
    expect((await call(CHAT, form(png()))).status).toBe(200)
    expect(h.state.puts[0].contentDisposition.startsWith('attachment; ')).toBe(true)
    expect(h.state.puts, 'a photo has no second object').toHaveLength(1)
  })

  it('[FILE-PDF-PREVIEW] the preview is a WebP picture stored under <key>.preview as a download; the row holds the file alone', async () => {
    expect((await sendPdf()).status).toBe(200)
    const [file, preview] = h.state.puts
    expect([preview.key, preview.contentType, preview.contentDisposition]).toEqual([`${file.key}.preview`, 'image/webp', 'attachment'])
    expect((await sharp(preview.bytes).metadata()).format).toBe('webp')
    expect(writes()).toEqual([{ rpc: 'chat_send_file', args: { p_chat_id: CHAT, p_r2_key: file.key, p_filename: 'contract.pdf', p_content_type: 'application/pdf', p_size: file.bytes.length } }])
  })

  it('[FILE-PDF-PREVIEW] a preview that cannot be stored refuses nothing: the file is sent', async () => {
    h.state.failPreview = true
    expect((await sendPdf()).status).toBe(200)
    expect(h.state.puts).toHaveLength(1)
    expect(writes()).toHaveLength(1)
  })

  it('[FILE-PDF-PREVIEW] a refused row deletes the file and its preview', async () => {
    h.state.sendFile = { data: null, error: { code: '42501', message: 'new row violates row-level security policy' } }
    expect((await sendPdf()).status).toBe(404)
    const key = h.state.puts[0].key
    expect(h.state.deleted).toEqual([[key, `${key}.preview`]])
  })
})

// Task 1245 R1-1 (F1): reading, drawing and storing a file cost the server, so each person has a number of attempts an hour, counted before the body is read.
describe('SEC-1245-FILE-LIMIT', () => {
  const limited = () => h.state.calls.filter((entry) => 'rpc' in entry && entry.rpc === 'consume_rate_limit')
  const request = () => new NextRequest(`http://localhost/api/chats/${CHAT}/files`, { method: 'POST', body: form(png()), headers: SAME_ORIGIN })
  const send = (sent: NextRequest) => POST(sent, { params: Promise.resolve({ chatId: CHAT }) })

  it('[SEC-1245-FILE-LIMIT] under the limit the attempt is counted for the person, after the chat check, and the file passes', async () => {
    expect((await send(request())).status).toBe(200)
    expect(limited()).toEqual([{ rpc: 'consume_rate_limit', args: { bucket: 'chat-file-attempt', subject: VIEWER, window_seconds: 3600, max_hits: 60 } }])
    expect(h.state.calls.map((entry) => ('rpc' in entry ? entry.rpc : entry.table))).toEqual(['chat_writable', 'consume_rate_limit', 'chat_send_file'])
  })

  it('[SEC-1245-FILE-LIMIT] over the limit is 429 with Retry-After: the body is not read, nothing is stored or written', async () => {
    h.state.limit = { data: false, error: null }
    const sent = request()
    const res = await send(sent)
    expect(res.status).toBe(429)
    expect(res.headers.get('retry-after')).toBe('3600')
    expect(await res.json()).toEqual({ error: 'rate_limited' })
    expect(sent.bodyUsed).toBe(false)
    expect(reachedBucket()).toBe(0)
    expect(writes()).toEqual([])
  })

  it('[SEC-1245-FILE-LIMIT] a limit that cannot be read is 500 (fail closed): the body is not read, nothing is stored', async () => {
    h.state.limit = { data: null, error: { code: 'XX000', message: 'MARKER-DB-MESSAGE' } }
    const sent = request()
    const res = await send(sent)
    expect(res.status).toBe(500)
    expect(await res.json()).toEqual({ error: 'check_failed' })
    expect(sent.bodyUsed).toBe(false)
    expect(reachedBucket()).toBe(0)
  })

  it('[SEC-1245-FILE-LIMIT] a chat that is not writable counts no attempt', async () => {
    h.state.writable = { data: false, error: null }
    expect((await send(request())).status).toBe(404)
    expect(limited()).toEqual([])
  })
})

// Task 1245 (owner decision 2026-12-23): the page takes the metadata off a photo, but a person can post to the route without the page, so the server draws every photo again.
describe('SEC-1245-PHOTO-REDRAW', () => {
  const HIDDEN = '<script>alert(1)</script>'
  const formats = ['jpeg', 'png', 'webp'] as const

  it.each(formats)('[SEC-1245-PHOTO-REDRAW] a %s sent past the page with a GPS position, a phone and bytes after its end is stored as the picture alone, turned upright', async (format) => {
    const photo = await drawn(30, 20)
      .withExif({ IFD0: { Make: 'TestPhone' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '41/1 19/1 39/1' } })
      .withXmp('<x:xmpmeta xmlns:x="adobe:ns:meta/"><!-- TestPhone --></x:xmpmeta>')
      .withMetadata({ orientation: 6 })
      .toFormat(format).toBuffer()
    const before = await sharp(photo).metadata()
    expect([before.orientation, before.exif === undefined], 'the photo sent does carry metadata').toEqual([6, false])
    const res = await call(CHAT, form(new Uint8Array(Buffer.concat([photo, Buffer.from(HIDDEN)])), 'flat.jpg', `image/${format}`))
    expect(res.status).toBe(200)
    const put = h.state.puts[0]
    const after = await sharp(put.bytes).metadata()
    expect([after.format, after.width, after.height]).toEqual([format, 20, 30])
    expect([after.exif, after.xmp, after.iptc, after.icc, after.orientation]).toEqual([undefined, undefined, undefined, undefined, undefined])
    const stored = Buffer.from(put.bytes).toString('latin1')
    for (const trace of ['TestPhone', 'Exif', HIDDEN]) expect(stored).not.toContain(trace)
    expect(put.contentType).toBe(`image/${format}`)
    expect((writes()[0] as { args: Record<string, unknown> }).args.p_size).toBe(put.bytes.length)
  })

  it.each([
    ['only the first bytes of a PNG', () => Uint8Array.from([...PNG_SIGNATURE, 0, 0, 0, 0])],
    ['a JPEG cut in the middle', () => new Uint8Array(JPEG.subarray(0, JPEG.length - 40))],
  ])('[SEC-1245-PHOTO-REDRAW] %s cannot be drawn: 415, neither stored nor written', async (_label, make) => {
    const res = await call(CHAT, form(make(), 'photo.png', 'image/png'))
    expect(res.status).toBe(415)
    expect(await res.json()).toEqual({ error: 'unsupported_type' })
    expect(reachedBucket()).toBe(0)
    expect(writes()).toEqual([])
  })

  it('[SEC-1245-PHOTO-REDRAW] a photo of 1920 x 1920, the largest the page sends, passes; one row of pixels more is 415 and is not drawn', async () => {
    const largest = await drawn(1920, 1920).png().toBuffer()
    expect((await call(CHAT, form(new Uint8Array(largest)))).status).toBe(200)
    h.state.puts.length = 0
    const larger = await drawn(1920, 1921).png().toBuffer()
    expect((await call(CHAT, form(new Uint8Array(larger)))).status).toBe(415)
    expect(reachedBucket()).toBe(0)
  })
})

// Task 1234 Revision 1, R1-1 (F1): the stored name and the download name end in the extension of the DETECTED type, never the sender's, so an image cannot be saved as a program or a page.
describe('SEC-1234-FILE-NAME (R1-1)', () => {
  const RLO = String.fromCharCode(0x202e)
  const NEL = String.fromCharCode(0x85)

  it.each([
    ['a PNG sent as photo.exe', () => png(), 'photo.exe', 'photo.png'],
    ['a PNG sent as invoice.hta', () => png(), 'invoice.hta', 'invoice.png'],
    ['a PNG sent as setup.exe.png.exe: only the last extension is replaced', () => png(), 'setup.exe.png.exe', 'setup.exe.png.png'],
    ['a JPEG sent as holiday.html', () => jpeg(), 'holiday.html', 'holiday.jpg'],
    ['a WebP sent as page.js', () => webp(), 'page.js', 'page.webp'],
  ])('[SEC-1234-FILE-NAME] %s: the stored name and the download name end in the detected extension', async (_label, make, sent, stored) => {
    const res = await call(CHAT, form(make(), sent, 'text/plain'))
    expect(res.status).toBe(200)
    expect(storedName()).toBe(stored)
    const disposition = h.state.puts[0].contentDisposition
    expect(disposition).toContain(`filename="${stored}"`)
    expect(disposition).toContain(`filename*=UTF-8''${stored}`)
  })

  it('[SEC-1234-FILE-NAME] a PDF named page.html is stored as page.pdf', async () => {
    const res = await call(CHAT, form(await pdf(), 'page.html', 'text/html'))
    expect(res.status).toBe(200)
    expect(storedName()).toBe('page.pdf')
    expect(h.state.puts[0].contentDisposition).toContain('filename="page.pdf"')
  })

  it('[SEC-1234-FILE-NAME] a JPEG with no extension gets .jpg appended', async () => {
    const res = await call(CHAT, form(jpeg(), 'holiday photo', 'image/jpeg'))
    expect(res.status).toBe(200)
    expect(storedName()).toBe('holiday photo.jpg')
    expect(h.state.puts[0].contentDisposition).toContain('filename="holiday photo.jpg"')
  })

  it('[SEC-1234-FILE-NAME] a name of 400 characters is cut so that the name and its extension are 255 characters and it ends in .png', async () => {
    const res = await call(CHAT, form(png(), `${'a'.repeat(400)}.png`, 'image/png'))
    expect(res.status).toBe(200)
    const name = storedName()
    expect(Array.from(name)).toHaveLength(255)
    expect(name.endsWith('.png')).toBe(true)
  })

  it('[SEC-1234-FILE-NAME] a long name with a foreign extension also ends in the detected one, within 255 characters', async () => {
    const res = await call(CHAT, form(png(), `${'b'.repeat(300)}.exe`, 'image/png'))
    expect(res.status).toBe(200)
    const name = storedName()
    expect(Array.from(name).length).toBeLessThanOrEqual(255)
    expect(name.endsWith('.png')).toBe(true)
    expect(name).not.toContain('exe')
  })

  it('[SEC-1234-FILE-NAME] the 255 are counted in characters, as the table\'s check does: 300 letters outside the basic plane are cut to 255 with the extension', async () => {
    const astral = String.fromCodePoint(0x1d49c)
    const res = await call(CHAT, form(png(), `${astral.repeat(300)}.png`, 'image/png'))
    expect(res.status).toBe(200)
    const name = storedName()
    expect(Array.from(name)).toHaveLength(255)
    expect(name.endsWith('.png')).toBe(true)
    expect(Array.from(name).slice(0, 251).every((character) => character === astral)).toBe(true)
  })

  it('[SEC-1234-FILE-NAME] a bidirectional control and a C1 control are removed from the name', async () => {
    const res = await call(CHAT, form(png(), `photo${RLO}gpj${NEL}.exe`, 'image/png'))
    expect(res.status).toBe(200)
    const name = storedName()
    expect(name).toBe('photogpj.png')
    expect(name).not.toContain(RLO)
    expect(name).not.toContain(NEL)
    const disposition = h.state.puts[0].contentDisposition
    expect(disposition).not.toContain('%E2%80%AE')
    expect(disposition).not.toContain('%C2%85')
  })

  it.each([
    ['a name of removed characters only', () => `${RLO}${NEL}///\\\\.exe`],
    ['a name that is only an extension', () => '.exe'],
  ])('[SEC-1234-FILE-NAME] %s is file.png', async (_label, name) => {
    const res = await call(CHAT, form(png(), name(), 'image/png'))
    expect(res.status).toBe(200)
    expect(storedName()).toBe('file.png')
  })

  it('[SEC-1234-FILE-NAME] letters and digits of any script stay, written in the header as UTF-8, and a character outside the set is gone', async () => {
    const res = await call(CHAT, form(png(), 'šé 2024_план-1.exe', 'image/png'))
    expect(res.status).toBe(200)
    expect(storedName()).toBe('šé 2024_план-1.png')
    expect(h.state.puts[0].contentDisposition).toContain("filename*=UTF-8''%C5%A1%C3%A9%202024_%D0%BF%D0%BB%D0%B0%D0%BD-1.png")
    const symbols = await call(CHAT, form(png(), 'a<b>"c"|d;e.exe', 'image/png'))
    expect(symbols.status).toBe(200)
    expect(String((writes()[1] as { args: Record<string, unknown> }).args.p_filename)).toBe('abcde.png')
  })
})
