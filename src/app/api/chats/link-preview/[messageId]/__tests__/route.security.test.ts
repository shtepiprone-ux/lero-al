// @vitest-environment node
/**
 * Security: GET /api/chats/link-preview/<message id> opens the first web address of a message for a side of its chat.
 *  - PREVIEW-DENY: an anonymous caller, a malformed id, a message row-level security does not return, a file message and a message without an address the server may open are the same 404, and
 *    none of them reaches the limiter or the other site; a failed read is 500;
 *  - PREVIEW-LIMIT: over the limit is 429 and a limiter that cannot answer is 503, both with no outbound call;
 *  - PREVIEW-ALLOW: a side gets the card, kept by its own browser only; the address comes from the message, never from the request.
 * The route runs. The doubles are the identity, the session client, the limiter and the outbound read. Every value is synthetic.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  viewer: { ok: true, userId: 'viewer' } as { ok: true; userId: string } | { ok: false; reason: string },
  row: null as unknown,
  readError: null as unknown,
  filters: [] as unknown[],
  limit: { data: true as unknown, error: null as unknown },
  limited: [] as unknown[],
  opened: [] as string[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => h.viewer }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: (table: string) => ({ select: () => ({ eq: (column: string, value: string) => { h.filters.push([table, column, value]); return { maybeSingle: async () => ({ data: h.readError ? null : h.row, error: h.readError }) } } }) }),
  }),
}))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ rpc: async (name: string, args: unknown) => { h.limited.push([name, args]); return h.limit } }) }))
vi.mock('@/modules/chats/lib/linkPreview', () => ({ readLinkPreview: async (url: string) => { h.opened.push(url); return { title: 'T', description: null, image: null } } }))

import { GET } from '../route'

const MESSAGE = '66666666-6666-4666-8666-666666666666'
const call = (id = MESSAGE) => GET(new NextRequest(`http://localhost/api/chats/link-preview/${id}?url=https://other.example/`), { params: Promise.resolve({ messageId: id }) })

let log: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  Object.assign(h, { viewer: { ok: true, userId: 'viewer' }, row: { kind: 'text', body: 'see https://a.example/1' }, readError: null, filters: [], limit: { data: true, error: null }, limited: [], opened: [] })
  log = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/a\.example|66666666|viewer/)
  vi.restoreAllMocks()
})

describe('[PREVIEW-DENY]', () => {
  it.each([
    ['anonymous', () => { h.viewer = { ok: false, reason: 'unauthenticated' } }, MESSAGE],
    ['a malformed id', () => {}, 'x'],
    ['a message of another chat', () => { h.row = null }, MESSAGE],
    ['a file message', () => { h.row = { kind: 'file', body: 'https://a.example/' } }, MESSAGE],
    ['no address', () => { h.row = { kind: 'text', body: 'hello' } }, MESSAGE],
    ['an internal address', () => { h.row = { kind: 'text', body: 'https://169.254.169.254/' } }, MESSAGE],
  ])('%s is 404 and nothing is opened', async (_name, arrange, id) => {
    arrange()
    const answer = await call(id)
    expect([answer.status, await answer.json()]).toEqual([404, { error: 'not_found' }])
    expect([h.limited, h.opened]).toEqual([[], []])
  })

  it('a failed lookup or read is 500', async () => {
    h.readError = { code: 'X' }
    expect((await call()).status).toBe(500)
    h.viewer = { ok: false, reason: 'lookup_failed' }
    expect((await call()).status).toBe(500)
    expect(h.opened).toEqual([])
  })
})

describe('[PREVIEW-LIMIT]', () => {
  it.each([[{ data: false, error: null }, 429], [{ data: null, error: { code: 'X' } }, 503]])('%j is %i and nothing is opened', async (limit, status) => {
    h.limit = limit
    expect((await call()).status).toBe(status)
    expect(h.opened).toEqual([])
  })
})

describe('[PREVIEW-ALLOW]', () => {
  it('reads the message by its id, counts the person and opens the address of the message only', async () => {
    const answer = await call()
    expect(await answer.json()).toEqual({ preview: { title: 'T', description: null, image: null } })
    expect(answer.headers.get('cache-control')).toBe('private, max-age=3600')
    expect(h.filters).toEqual([['chat_messages', 'id', MESSAGE]])
    expect(h.limited).toEqual([['consume_rate_limit', { bucket: 'chat-link-preview-10m', window_seconds: 600, max_hits: 120, subject: 'viewer' }]])
    expect(h.opened).toEqual(['https://a.example/1'])
  })
})
