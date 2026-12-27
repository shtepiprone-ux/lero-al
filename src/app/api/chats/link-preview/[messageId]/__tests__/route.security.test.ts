// @vitest-environment node
/**
 * Security: GET /api/chats/link-preview/<message id> gives a side of a chat the stored card of one message (Task 1242 Revision 1, R1-2). The page was opened by the send; a view opens nothing.
 *  - PREVIEW-DENY: an anonymous caller, a malformed id, a message row-level security does not return, a file message and a message without an address the server may open are the same 404,
 *    and none of them reads a card; a failed lookup or read is 500;
 *  - PREVIEW-ALLOW: the stored card, or `preview: null` for a row without a title, kept by the viewer's own browser only; without a row, a message younger than 30 seconds is `pending` and an
 *    older one has none, neither kept;
 *  - PREVIEW-NO-OUTBOUND: the route never opens an address and never takes the service role.
 * The route runs. The doubles are the identity and the session client; the page read and the service-role client record every call. Every value is synthetic.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  viewer: { ok: true, userId: 'viewer' } as { ok: true; userId: string } | { ok: false; reason: string },
  message: null as unknown,
  card: null as unknown,
  errors: {} as Record<string, unknown>,
  asked: [] as unknown[],
  opened: [] as string[],
  admin: 0,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => h.viewer }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: (table: string) => ({
      select: (columns: string) => ({
        eq: (column: string, value: string) => {
          h.asked.push([table, columns, column, value])
          return { maybeSingle: async () => (h.errors[table] ? { data: null, error: h.errors[table] } : { data: table === 'chat_messages' ? h.message : h.card, error: null }) }
        },
      }),
    }),
  }),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => { h.admin += 1; return { rpc: async () => ({ data: true, error: null }) } } }))
vi.mock('@/modules/chats/lib/linkPreview', () => ({ readLinkPreview: async (url: string) => { h.opened.push(url); return null } }))

import { GET } from '../route'

const MESSAGE = '66666666-6666-4666-8666-666666666666'
const NOW = Date.parse('2026-12-23T10:00:00.000Z')
const sentAgo = (ms: number, body = 'see https://a.example/1') => ({ kind: 'text', body, created_at: new Date(NOW - ms).toISOString() })
const call = (id = MESSAGE) => GET(new NextRequest(`http://localhost/api/chats/link-preview/${id}?url=https://other.example/`), { params: Promise.resolve({ messageId: id }) })
const answered = async (response: Response) => [response.status, await response.json(), response.headers.get('cache-control')]

let log: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  Object.assign(h, { viewer: { ok: true, userId: 'viewer' }, message: sentAgo(60_000), card: null, errors: {}, asked: [], opened: [], admin: 0 })
  vi.useFakeTimers({ now: NOW })
  log = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  expect([h.opened, h.admin], 'no address is opened and the service role is never taken').toEqual([[], 0])
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/a\.example|66666666|viewer/)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('[PREVIEW-DENY]', () => {
  it.each([
    ['anonymous', () => { h.viewer = { ok: false, reason: 'unauthenticated' } }, MESSAGE],
    ['a malformed id', () => {}, 'x'],
    ['a message of another chat', () => { h.message = null }, MESSAGE],
    ['a file message', () => { h.message = { kind: 'file', body: 'https://a.example/', created_at: new Date(NOW).toISOString() } }, MESSAGE],
    ['no address', () => { h.message = sentAgo(0, 'hello') }, MESSAGE],
    ['an internal address', () => { h.message = sentAgo(0, 'https://169.254.169.254/') }, MESSAGE],
  ])('%s is 404 and no card is read', async (_name, arrange, id) => {
    h.card = { title: 'T', description: null, image: null }
    arrange()
    expect(await answered(await call(id))).toEqual([404, { error: 'not_found' }, 'no-store'])
    expect(h.asked.filter((ask) => (ask as string[])[0] === 'chat_link_previews')).toEqual([])
  })

  it.each([
    ['a failed lookup of the viewer', () => { h.viewer = { ok: false, reason: 'lookup_failed' } }],
    ['a failed read of the message', () => { h.errors = { chat_messages: { code: 'X' } } }],
    ['a failed read of the card', () => { h.errors = { chat_link_previews: { code: 'X' } } }],
  ])('%s is 500', async (_name, arrange) => {
    arrange()
    expect((await call()).status).toBe(500)
  })
})

describe('[PREVIEW-ALLOW]', () => {
  it('gives the stored card of the message, read by its id in the viewer\'s session', async () => {
    h.card = { title: 'T', description: 'D', image: null }
    expect(await answered(await call())).toEqual([200, { preview: { title: 'T', description: 'D', image: null } }, 'private, max-age=3600'])
    expect(h.asked).toEqual([['chat_messages', 'kind, body, created_at', 'id', MESSAGE], ['chat_link_previews', 'title, description, image', 'message_id', MESSAGE]])
  })

  it('a stored row without a title is no card', async () => {
    h.card = { title: null, description: null, image: null }
    expect(await answered(await call())).toEqual([200, { preview: null }, 'private, max-age=3600'])
  })

  it('without a row, a message younger than 30 seconds is pending', async () => {
    h.message = sentAgo(29_999)
    expect(await answered(await call())).toEqual([200, { preview: null, pending: true }, 'no-store'])
  })

  it('without a row, a message of 30 seconds or more has no card', async () => {
    h.message = sentAgo(30_000)
    expect(await answered(await call())).toEqual([200, { preview: null }, 'no-store'])
  })
})
