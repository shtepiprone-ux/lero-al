// @vitest-environment node
/**
 * Security (Task 1234 AC7): GET /api/chats/files/<file id> hands one side of a chat a five-minute signed address of a stored file.
 *  - SEC-1234-FILEGET-DENY: an anonymous caller, a malformed id, and a file row the session's row-level security does not return (a stranger, the owner before the first message, a
 *    deleted file) are 404 with the same body, and none of them reaches the signer; a row whose key is not `chat/<its chat>/<uuid>` is 404 as well (defence in depth); a failed read
 *    or a failed signature is 500; the service role is never used;
 *  - SEC-1234-FILEGET-ALLOW: a side gets 302 to the signed address with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.
 * The route runs. The doubles are the session identity, the scripted session client (it answers what row-level security would) and the signer. Every value is synthetic.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  type Answer = { data: unknown; error: { code?: string; message?: string } | null }
  const state = {
    viewer: { ok: false, reason: 'unauthenticated' } as { ok: true; userId: string; role: string } | { ok: false; reason: 'unauthenticated' | 'lookup_failed' },
    created: 0,
    reads: [] as { table: string; columns: string; filters: [string, unknown][] }[],
    /** what the session client returns for the file row; null is "row-level security returns no row" */
    row: null as Answer['data'],
    readError: null as Answer['error'],
    presigned: [] as string[],
    failPresign: false,
    /** the keys whose bytes were read, and what the store answers: bytes, null (no such object) or a failure */
    fetched: [] as [string, number][],
    object: null as Uint8Array | null,
    failGet: false,
  }
  const client = {
    from: (table: string) => {
      const read = { table, columns: '', filters: [] as [string, unknown][] }
      const chain: Record<string, unknown> = {
        select: (columns: string) => { read.columns = columns; return chain },
        eq: (column: string, value: unknown) => { read.filters.push([column, value]); return chain },
        maybeSingle: async () => { state.reads.push(read); return { data: state.readError ? null : state.row, error: state.readError } },
      }
      return chain
    },
  }
  return { state, client }
})

vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => h.state.viewer }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => { h.state.created += 1; return h.client } }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => { throw new Error('the service role must not be used for a chat') } }))
vi.mock('@/lib/media/r2', () => ({
  getMailObject: vi.fn(async (key: string, maxBytes: number) => {
    h.state.fetched.push([key, maxBytes])
    if (h.state.failGet) throw new Error(`MARKER-GET ${key}`)
    return h.state.object
  }),
  presignMailGet: vi.fn(async (key: string) => {
    h.state.presigned.push(key)
    if (h.state.failPresign) throw new Error(`MARKER-PRESIGN ${key}`)
    return `https://0123456789abcdef.r2.cloudflarestorage.com/lero-test-mail/${key}?X-Amz-Expires=300&X-Amz-Signature=deadbeef`
  }),
}))

import { GET } from '../route'

const VIEWER = '11111111-1111-4111-8111-111111111111'
const FILE = '66666666-6666-4666-8666-666666666666'
const CHAT = '33333333-3333-4333-8333-333333333333'
const OTHER_CHAT = '77777777-7777-4777-8777-777777777777'
const KEY = `chat/${CHAT}/0f8e4c1a-2b3d-4e5f-9a6b-7c8d9e0f1a2b`

const call = (id: string) => GET(new NextRequest(`http://localhost/api/chats/files/${id}`), { params: Promise.resolve({ fileId: id }) })

let logs: ReturnType<typeof vi.spyOn>[] = []
beforeEach(() => {
  h.state.viewer = { ok: true, userId: VIEWER, role: 'user' }
  h.state.created = 0
  h.state.reads.length = 0
  h.state.row = { chat_id: CHAT, r2_key: KEY }
  h.state.readError = null
  h.state.presigned.length = 0
  h.state.failPresign = false
  h.state.fetched.length = 0
  h.state.object = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])
  h.state.failGet = false
  logs =(['log', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}))
})
afterEach(() => {
  const logged = JSON.stringify(logs.map((spy) => spy.mock.calls))
  for (const secret of ['chat/', 'http', 'r2.cloudflarestorage', 'X-Amz', 'MARKER-PRESIGN', 'MARKER-GET', CHAT, FILE]) expect(logged).not.toContain(secret)
  vi.restoreAllMocks()
})

describe('SEC-1234-FILEGET-DENY', () => {
  it('[SEC-1234-FILEGET-DENY] an anonymous caller gets 404 before any read', async () => {
    h.state.viewer = { ok: false, reason: 'unauthenticated' }
    const res = await call(FILE)
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'not_found' })
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(h.state.created).toBe(0)
    expect(h.state.reads).toEqual([])
    expect(h.state.presigned).toEqual([])
  })

  it('[SEC-1234-FILEGET-DENY] a failed identity lookup is 500 and reads nothing', async () => {
    h.state.viewer = { ok: false, reason: 'lookup_failed' }
    const res = await call(FILE)
    expect(res.status).toBe(500)
    expect(h.state.reads).toEqual([])
  })

  it.each([['text', 'x'], ['a path', '..%2Fsecret'], ['an injection', `${FILE}'--`]])('[SEC-1234-FILEGET-DENY] file id %s is 404 before any read', async (_label, id) => {
    const res = await call(id)
    expect(res.status).toBe(404)
    expect(h.state.reads).toEqual([])
    expect(h.state.presigned).toEqual([])
  })

  it('[SEC-1234-FILEGET-DENY] a row that row-level security does not return is 404, the same answer as for an anonymous caller, and nothing is signed', async () => {
    h.state.row = null
    const anonymous = await (async () => { h.state.viewer = { ok: false, reason: 'unauthenticated' }; return call(FILE) })()
    h.state.viewer = { ok: true, userId: VIEWER, role: 'user' }
    const stranger = await call(FILE)
    expect(stranger.status).toBe(404)
    expect(await stranger.json()).toEqual(await anonymous.json())
    expect(h.state.presigned).toEqual([])
  })

  it('[SEC-1234-FILEGET-DENY] a row whose key is not chat/<its own chat>/<uuid> is 404 and nothing is signed', async () => {
    for (const key of [`chat/${OTHER_CHAT}/0f8e4c1a-2b3d-4e5f-9a6b-7c8d9e0f1a2b`, `mail/${CHAT}/0f8e4c1a-2b3d-4e5f-9a6b-7c8d9e0f1a2b`, `chat/${CHAT}/plan.pdf`, `chat/${CHAT}/../x`, `chat/${CHAT}/0f8e4c1a-2b3d-4e5f-9a6b-7c8d9e0f1a2b/extra`, '', null, 7]) {
      h.state.row = { chat_id: CHAT, r2_key: key }
      const res = await call(FILE)
      expect(res.status, String(key)).toBe(404)
    }
    expect(h.state.presigned).toEqual([])
  })

  it('[SEC-1234-FILEGET-DENY] a failed read is 500 and the database text is not answered', async () => {
    h.state.readError = { code: 'XX000', message: 'MARKER-DB-MESSAGE' }
    const res = await call(FILE)
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('MARKER-DB-MESSAGE')
    expect(h.state.presigned).toEqual([])
  })

  it('[SEC-1234-FILEGET-DENY] a failed signature is 500 and holds no key', async () => {
    h.state.failPresign = true
    const res = await call(FILE)
    expect(res.status).toBe(500)
    const text = JSON.stringify(await res.json())
    expect(text).not.toContain('chat/')
    expect(text).not.toContain('MARKER-PRESIGN')
  })
})

describe('SEC-1234-FILEGET-ALLOW', () => {
  it('[SEC-1234-FILEGET-ALLOW] a side gets 302 to the signed address with no-store and no-referrer; the row is read under the session by its id', async () => {
    const res = await call(FILE)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe(`https://0123456789abcdef.r2.cloudflarestorage.com/lero-test-mail/${KEY}?X-Amz-Expires=300&X-Amz-Signature=deadbeef`)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    expect(h.state.presigned).toEqual([KEY])
    expect(h.state.created).toBe(1)
    expect(h.state.reads).toHaveLength(1)
    expect(h.state.reads[0].table).toBe('chat_files')
    expect(h.state.reads[0].filters).toEqual([['id', FILE]])
  })
})

// Task 1245 R1-11: the page shows a photo by reading its bytes once. The store keeps no browser copy, so the bytes come through this route, after the same row check.
const preview = (id: string) => GET(new NextRequest(`http://localhost/api/chats/files/${id}?preview=1`), { params: Promise.resolve({ fileId: id }) })

describe('the preview of a chat photo', () => {
  it.each(['image/jpeg', 'image/png', 'image/webp'])('[FILE-THUMB] a side gets the bytes of a %s photo, kept by no cache and never rendered as a page', async (type) => {
    h.state.row = { chat_id: CHAT, r2_key: KEY, content_type: type }
    const res = await preview(FILE)
    expect(res.status).toBe(200)
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([0xff, 0xd8, 0xff, 0xd9])
    expect(res.headers.get('content-type')).toBe(type)
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('content-disposition')).toBe('attachment')
    expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin')
    expect(h.state.fetched).toEqual([[KEY, 4 * 1024 * 1024]])
    expect(h.state.presigned).toEqual([])
  })

  it('[FILE-PDF-PREVIEW] a side gets the drawing of a PDF\'s first page, stored beside it, and 404 when there is none', async () => {
    h.state.row = { chat_id: CHAT, r2_key: KEY, content_type: 'application/pdf' }
    const res = await preview(FILE)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/webp')
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(res.headers.get('content-disposition')).toBe('attachment')
    expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin')
    expect(h.state.fetched).toEqual([[`${KEY}.preview`, 4 * 1024 * 1024]])
    h.state.object = null
    expect((await preview(FILE)).status).toBe(404)
  })

  it('[FILE-PREVIEW-DENY] without the row, the session or a photo type nothing is read from the store', async () => {
    h.state.row = null
    expect((await preview(FILE)).status).toBe(404)
    h.state.row = { chat_id: CHAT, r2_key: KEY, content_type: 'text/html' }
    expect((await preview(FILE)).status).toBe(404)
    h.state.row = { chat_id: CHAT, r2_key: `chat/${OTHER_CHAT}/0f8e4c1a-2b3d-4e5f-9a6b-7c8d9e0f1a2b`, content_type: 'image/jpeg' }
    expect((await preview(FILE)).status).toBe(404)
    h.state.row = { chat_id: CHAT, r2_key: KEY, content_type: 'image/jpeg' }
    h.state.viewer = { ok: false, reason: 'unauthenticated' }
    expect((await preview(FILE)).status).toBe(404)
    expect(h.state.fetched).toEqual([])
  })

  it('[FILE-PREVIEW-DENY] a missing object is 404 and a failed read of the store is 500 with no key in the answer', async () => {
    h.state.row = { chat_id: CHAT, r2_key: KEY, content_type: 'image/jpeg' }
    h.state.object = null
    expect((await preview(FILE)).status).toBe(404)
    h.state.failGet = true
    const res = await preview(FILE)
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('MARKER-GET')
  })
})
