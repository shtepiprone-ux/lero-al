// @vitest-environment node
/**
 * Security (Task 1242 Revision 1, R1-2): the card of a message is read once, by the send, and stored (`storeLinkPreview`).
 *  - PREVIEW-STORE-NONE: a body without an address the server may open reads nothing, counts nothing and stores nothing;
 *  - PREVIEW-STORE-LIMIT: a sender over the limit, or a limiter that cannot answer, opens nothing and stores an empty card (AC5);
 *  - PREVIEW-STORE-ALLOW: the card of the first address is stored once with the service role; a page without a card stores an empty card; a picture over the table's limit is left out;
 *  - PREVIEW-STORE-FAIL: a failure is logged by its outcome code only and never thrown.
 * The doubles are the service-role client and the page read. Every value is synthetic.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  limit: { data: true as unknown, error: null as unknown },
  insertError: null as unknown,
  card: null as unknown,
  readFails: false,
  limited: [] as unknown[],
  opened: [] as string[],
  inserted: [] as unknown[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({
    rpc: async (name: string, args: unknown) => { h.limited.push([name, args]); return h.limit },
    from: (table: string) => ({ insert: async (row: unknown) => { h.inserted.push([table, row]); return { error: h.insertError } } }),
  }),
}))
vi.mock('@/modules/chats/lib/linkPreview', () => ({
  readLinkPreview: async (url: string) => {
    h.opened.push(url)
    if (h.readFails) throw new Error('MARKER https://a.example/1')
    return h.card
  },
}))

import { storeLinkPreview } from '../storeLinkPreview'

const MESSAGE = '66666666-6666-4666-8666-666666666666'
const SENDER = '11111111-1111-4111-8111-111111111111'
const BODY = 'see https://a.example/1 and https://b.example/2'
const IMAGE = 'data:image/webp;base64,'
const EMPTY = { message_id: MESSAGE, title: null, description: null, image: null }

let log: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  Object.assign(h, { limit: { data: true, error: null }, insertError: null, card: { title: 'T', description: 'D', image: `${IMAGE}AAAA` }, readFails: false, limited: [], opened: [], inserted: [] })
  log = vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/a\.example|MARKER|66666666|11111111/)
  vi.restoreAllMocks()
})

const run = (body = BODY) => storeLinkPreview(MESSAGE, SENDER, body)

describe('[PREVIEW-STORE-NONE]', () => {
  it.each(['', 'hello', 'http://a.example/1', 'https://169.254.169.254/'])('%j reads, counts and stores nothing', async (body) => {
    await run(body)
    expect([h.limited, h.opened, h.inserted]).toEqual([[], [], []])
  })
})

describe('[PREVIEW-STORE-LIMIT]', () => {
  it.each([
    ['over the limit', { data: false, error: null }, []],
    ['a limiter that cannot answer', { data: null, error: { code: 'X' } }, [['[chat-link-preview]', { outcome: 'limiter_failed' }]]],
  ])('%s opens nothing and stores an empty card', async (_name, limit, logged) => {
    h.limit = limit
    await run()
    expect(h.opened).toEqual([])
    expect(h.inserted).toEqual([['chat_link_previews', EMPTY]])
    expect(log.mock.calls).toEqual(logged)
  })
})

describe('[PREVIEW-STORE-ALLOW]', () => {
  it('counts the sender, opens the first address once and stores its card', async () => {
    await run()
    expect(h.limited).toEqual([['consume_rate_limit', { bucket: 'chat-link-preview-day', window_seconds: 86400, max_hits: 100, subject: SENDER }]])
    expect(h.opened).toEqual(['https://a.example/1'])
    expect(h.inserted).toEqual([['chat_link_previews', { message_id: MESSAGE, title: 'T', description: 'D', image: `${IMAGE}AAAA` }]])
  })

  it('a page without a card stores an empty card', async () => {
    h.card = null
    await run()
    expect(h.inserted).toEqual([['chat_link_previews', EMPTY]])
  })

  it.each([
    ['of 400 000 bytes is kept', 400_000, true],
    ['of 400 001 bytes is left out', 400_001, false],
  ])('a picture %s', async (_name, length, kept) => {
    const image = IMAGE + 'A'.repeat(length - IMAGE.length)
    h.card = { title: 'T', description: null, image }
    await run()
    expect(h.inserted).toEqual([['chat_link_previews', { message_id: MESSAGE, title: 'T', description: null, image: kept ? image : null }]])
  })
})

describe('[PREVIEW-STORE-FAIL]', () => {
  it('a row that cannot be stored is logged by its outcome only', async () => {
    h.insertError = { code: '23505', message: 'MARKER duplicate' }
    await run()
    expect(log.mock.calls).toEqual([['[chat-link-preview]', { outcome: 'store_failed' }]])
  })

  it('a read that throws is logged by its outcome only and not thrown', async () => {
    h.readFails = true
    await expect(run()).resolves.toBeUndefined()
    expect(log.mock.calls).toEqual([['[chat-link-preview]', { outcome: 'preview_failed' }]])
  })
})
