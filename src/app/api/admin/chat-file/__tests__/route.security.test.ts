// @vitest-environment node
/**
 * Security (Task 1238 AC5): GET /api/admin/chat-file?file=<id> hands staff with `page.arbitration` one stored file of a chat through a signed address of the private bucket.
 *  - SEC-1238-FILE-DENY: anonymous 401; a plain user and a moderator without the key 403; a query that is not exactly one UUID 400; an unknown file, or a key outside the chat's own
 *    prefix, 404 — in that order, none of them signed; when the `file` event is not stored the answer is 500 and nothing is signed;
 *  - SEC-1238-FILE-ALLOW: an administrator, and a moderator with the key, get 302 to the signed address with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`, after
 *    the event is stored with the person, the chat and the file;
 *  - a failed read and a failed signature are 500; no log line holds a key, an id or an address.
 * The route, the staff guard (`checkStaff`) and the permission read are real; the doubles are the session (`requireViewer`), the database (in memory) and the signer. Every value is synthetic.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '@/tests/fakeSupabase'

type Viewer = { ok: true; userId: string; role: string } | { ok: false; reason: 'unauthenticated' | 'lookup_failed' }
const state = vi.hoisted(() => ({
  viewer: { ok: false, reason: 'unauthenticated' } as { ok: true; userId: string; role: string } | { ok: false; reason: 'unauthenticated' | 'lookup_failed' },
  failRead: null as string | null,
  failInsert: false,
  reads: [] as string[],
  presigned: [] as string[],
  failPresign: false,
}))

vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => state.viewer }))

let db = createFakeDb()
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      state.reads.push(table)
      if (state.failRead === table) {
        const failing: Record<string, unknown> = {}
        for (const key of ['select', 'eq']) failing[key] = () => failing
        failing.maybeSingle = async () => ({ data: null, error: { code: 'XX000', message: 'MARKER-READ' } })
        return failing
      }
      const chain = db.client.from(table) as Record<string, unknown>
      if (state.failInsert && table === 'chat_staff_events') chain.insert = () => ({ then: (resolve: (value: unknown) => void) => resolve({ data: null, error: { code: 'XX000', message: 'MARKER-INSERT' } }) })
      return chain
    },
  }),
}))

vi.mock('@/lib/media/r2', () => ({
  presignMailGet: vi.fn(async (key: string) => {
    state.presigned.push(key)
    if (state.failPresign) throw new Error(`MARKER-PRESIGN ${key}`)
    return `https://0123456789abcdef.r2.cloudflarestorage.com/lero-test-mail/${key}?X-Amz-Expires=300&X-Amz-Signature=deadbeef`
  }),
}))

import { GET } from '../route'

const CHAT = '33333333-3333-4333-8333-333333333333'
const OTHER_CHAT = '33333333-3333-4333-8333-333333333334'
const FILE = '44444444-4444-4444-8444-444444444444'
const FOREIGN = '44444444-4444-4444-8444-444444444445'
const KEY = `chat/${CHAT}/0f8e4c1a-2b3d-4e5f-9a6b-7c8d9e0f1a2b`

const ADMIN: Viewer = { ok: true, userId: 'u-admin', role: 'admin' }
const MODERATOR: Viewer = { ok: true, userId: 'u-mod', role: 'moderator' }

function seed(keys: string[] = ['page.arbitration']) {
  db = createFakeDb({
    chat_files: [
      { id: FILE, chat_id: CHAT, r2_key: KEY },
      { id: FOREIGN, chat_id: CHAT, r2_key: `chat/${OTHER_CHAT}/0f8e4c1a-2b3d-4e5f-9a6b-7c8d9e0f1a2b` },
    ],
    role_permissions: keys.map((key) => ({ role: 'moderator', permission_key: key, allowed: true })),
    chat_staff_events: [],
  })
}

const call = (query: string) => GET(new NextRequest(`http://localhost/api/admin/chat-file?${query}`))
const events = () => db.tables.chat_staff_events

let logs: ReturnType<typeof vi.spyOn>[] = []
const logged = () => JSON.stringify(logs.flatMap((spy) => spy.mock.calls))
beforeEach(() => {
  Object.assign(state, { viewer: MODERATOR, failRead: null, failInsert: false, reads: [], presigned: [], failPresign: false })
  seed()
  logs = (['log', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}))
})
afterEach(() => {
  logs.forEach((spy) => spy.mockRestore())
})

async function refused(query: string, status: number) {
  const response = await call(query)
  expect(response.status).toBe(status)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(response.headers.get('Location')).toBeNull()
  expect(state.presigned).toEqual([])
}

describe('SEC-1238-FILE-DENY', () => {
  it('[SEC-1238-FILE-DENY] anonymous: 401 before any read, also for a bad query', async () => {
    state.viewer = { ok: false, reason: 'unauthenticated' }
    await refused(`file=${FILE}`, 401)
    await refused('file=abc', 401)
    expect(state.reads).toEqual([])
  })

  it.each<[string, Viewer, string[]]>([
    ['a plain user', { ok: true, userId: 'u-user', role: 'user' }, ['page.arbitration']],
    ['a moderator without the key', MODERATOR, ['page.reports']],
    ['a failed identity lookup', { ok: false, reason: 'lookup_failed' }, ['page.arbitration']],
  ])('[SEC-1238-FILE-DENY] %s: 403, before the query is judged and before a read of the file', async (_label, viewer, keys) => {
    state.viewer = viewer
    seed(keys)
    await refused(`file=${FILE}`, 403)
    await refused('file=abc', 403)
    expect(state.reads).not.toContain('chat_files')
    expect(events()).toEqual([])
  })

  it.each(['', 'file=', 'file=abc', `file=${FILE}&file=${FILE}`, `file=${FILE}&download=1`, `id=${FILE}`, `file=${FILE}%27%20or%201=1`])('[SEC-1238-FILE-DENY] the query %j: 400, no read of the file', async (query) => {
    await refused(query, 400)
    expect(state.reads).not.toContain('chat_files')
  })

  it.each([['an unknown file', CHAT], ['a key under another chat', FOREIGN]])('[SEC-1238-FILE-DENY] %s: 404, no event', async (_label, id) => {
    await refused(`file=${id}`, 404)
    expect(events()).toEqual([])
  })

  it('[SEC-1238-FILE-DENY] the event is not stored: 500 and nothing is signed', async () => {
    state.failInsert = true
    await refused(`file=${FILE}`, 500)
  })

  it('a failed read of the file row is 500', async () => {
    state.failRead = 'chat_files'
    await refused(`file=${FILE}`, 500)
  })
})

describe('SEC-1238-FILE-ALLOW', () => {
  it.each([ADMIN, MODERATOR])('[SEC-1238-FILE-ALLOW] $role: the event first, then 302 to the signed address of the stored key', async (viewer) => {
    state.viewer = viewer
    const response = await call(`file=${FILE}`)
    expect(response.status).toBe(302)
    expect(response.headers.get('Location')).toContain(KEY)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer')
    expect(state.presigned).toEqual([KEY])
    expect(events()).toEqual([expect.objectContaining({ chat_id: CHAT, actor_id: viewer.ok ? viewer.userId : '', action: 'file', file_id: FILE })])
  })

  it('a failed signature is 500, and no log line holds a key, an id or an address', async () => {
    state.failPresign = true
    const response = await call(`file=${FILE}`)
    expect(response.status).toBe(500)
    for (const secret of [KEY, FILE, CHAT, 'cloudflarestorage', 'MARKER']) expect(logged()).not.toContain(secret)
  })
})
