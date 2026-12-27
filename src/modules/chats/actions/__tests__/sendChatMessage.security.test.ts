// @vitest-environment node
/**
 * Task 1234 AC5: `sendChatMessage({ chatId, body })` stores one text message of the viewer.
 *  - SEC-1234-SEND-DENY: an anonymous caller, a failed identity lookup, a malformed chat id, a body that is not text, empty, blank or longer than 4000 characters are refused BEFORE
 *    the database; each refusal of the database is mapped to its `ChatError`, with no database text in the answer;
 *  - SEC-1234-SEND-ALLOW: the body is trimmed, 4000 characters (also 4000 emoji, counted as the table's `char_length` counts them) pass, the row holds exactly the chat, the viewer
 *    as sender, kind `text` and the body, whatever else the caller sends; the viewer's own read row is then touched, and a failure of that step does not fail the send.
 * The real action runs. The doubles are the session identity and a scripted database client. Every value is synthetic.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  type Failure = { code?: string; message?: string } | null
  type Answer = { data: unknown; error: Failure }
  type Call = { table: string; op: 'select' | 'insert' | 'update' | 'upsert'; payload?: unknown; options?: unknown; filters: [string, unknown][] }
  const state = {
    viewer: { ok: false, reason: 'unauthenticated' } as { ok: true; userId: string; role: string } | { ok: false; reason: 'unauthenticated' | 'lookup_failed' },
    created: 0,
    calls: [] as Call[],
    answer: ((): Answer => ({ data: null, error: null })) as (call: Call) => Answer,
  }
  function from(table: string) {
    const call: Call = { table, op: 'select', filters: [] }
    const finish = () => {
      state.calls.push(call)
      return Promise.resolve(state.answer(call))
    }
    const chain: Record<string, unknown> = {
      select: () => chain,
      order: () => chain,
      limit: () => chain,
      insert: (payload: unknown) => { call.op = 'insert'; call.payload = payload; return chain },
      update: (payload: unknown) => { call.op = 'update'; call.payload = payload; return chain },
      upsert: (payload: unknown, options: unknown) => { call.op = 'upsert'; call.payload = payload; call.options = options; return chain },
      eq: (column: string, value: unknown) => { call.filters.push([column, value]); return chain },
      single: finish,
      maybeSingle: finish,
      then: (resolve: (value: Answer) => unknown, reject: (reason: unknown) => unknown) => finish().then(resolve, reject),
    }
    return chain
  }
  const rpc = (fn: string, args: unknown) => {
    const call: Call = { table: `rpc:${fn}`, op: 'insert', payload: args, filters: [] }
    state.calls.push(call)
    return Promise.resolve(state.answer(call))
  }
  return { state, client: { from, rpc } }
})

/** the card read of the message (Task 1242) and the notice of the other side (Task 1237): `after` of Next.js only keeps the callbacks here, in the order of their calls, so a case runs them as the server does after the answer */
const preview = vi.hoisted(() => ({ later: [] as (() => unknown)[], stored: [] as unknown[][], fails: false, notified: [] as unknown[][] }))
vi.mock('next/server', () => ({ after: (task: () => unknown) => { preview.later.push(task) } }))
vi.mock('@/modules/chats/lib/storeLinkPreview', () => ({
  storeLinkPreview: async (...args: unknown[]) => {
    preview.stored.push(args)
    if (preview.fails) throw new Error('MARKER-PREVIEW')
  },
}))
vi.mock('@/modules/chats/lib/notifyChatMessage', () => ({
  notifyChatMessage: async (...args: unknown[]) => {
    preview.notified.push(args)
  },
}))

/** runs every callback kept by `after` */
const runLater = () => Promise.all(preview.later.map((task) => task()))

vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => h.state.viewer }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => { h.state.created += 1; return h.client } }))

import { sendChatMessage } from '../sendChatMessage'

const VIEWER = '11111111-1111-4111-8111-111111111111'
const OTHER = '44444444-4444-4444-8444-444444444444'
const CHAT = '33333333-3333-4333-8333-333333333333'
const MESSAGE = '55555555-5555-4555-8555-555555555555'

/** the answer of a database that stores the message and the read row */
const stores = (call: { table: string; op: string }) => (call.table === 'chat_messages' ? { data: { id: MESSAGE }, error: null } : { data: [{ chat_id: CHAT }], error: null })

beforeEach(() => {
  h.state.viewer = { ok: true, userId: VIEWER, role: 'user' }
  h.state.created = 0
  h.state.calls.length = 0
  h.state.answer = stores
  Object.assign(preview, { later: [], stored: [], fails: false, notified: [] })
})

describe('1242-PREVIEW-SEND', () => {
  const BODY = 'see https://a.example/1'

  it('[1242-PREVIEW-SEND] reads the card after the answer, once, with the stored message, its sender and the stored body', async () => {
    expect(await sendChatMessage({ chatId: CHAT, body: `  ${BODY}  ` })).toEqual({ messageId: MESSAGE })
    expect(h.state.calls[0]).toMatchObject({ table: 'chat_messages', op: 'insert' })
    // the card read and the notice (Task 1237), neither run before the answer
    expect([preview.later.length, preview.stored.length], 'the send does not wait for the read').toEqual([2, 0])
    await preview.later[0]()
    expect(preview.stored).toEqual([[MESSAGE, VIEWER, BODY]])
  })

  it.each([
    ['a refused send', () => { h.state.answer = (call) => (call.table === 'chat_messages' ? { data: null, error: { code: '42501' } } : { data: null, error: null }) }, BODY],
    ['an anonymous caller', () => { h.state.viewer = { ok: false, reason: 'unauthenticated' } }, BODY],
    ['an empty body', () => {}, '   '],
  ])('[1242-PREVIEW-SEND] %s reads no card', async (_name, arrange, body) => {
    arrange()
    await sendChatMessage({ chatId: CHAT, body })
    expect(preview.later).toEqual([])
  })

  it('[1242-PREVIEW-SEND] a failed read of the card does not fail the send', async () => {
    preview.fails = true
    expect(await sendChatMessage({ chatId: CHAT, body: BODY })).toEqual({ messageId: MESSAGE })
    expect(preview.later).toHaveLength(2)
  })
})

// Task 1237 AC5: a stored text message asks for one notice of the other side, after the answer; a refused send never does
describe('SEC-1237-SEND: the send of a text message', () => {
  const LISTING = '22222222-2222-4222-8222-222222222222'

  it('[SEC-1237-SEND-ALLOW] a message of a chat that is there asks once, after the answer, with its new id', async () => {
    expect(await sendChatMessage({ chatId: CHAT, body: 'hello' })).toEqual({ messageId: MESSAGE })
    expect(preview.notified, 'the send does not wait for the notice').toEqual([])
    await runLater()
    expect(preview.notified).toEqual([[MESSAGE]])
  })

  it('[SEC-1237-SEND-ALLOW] the first message of a chat asks once, with the id the database answered', async () => {
    const STARTED = '66666666-6666-4666-8666-666666666666'
    h.state.answer = (call) => (call.table === 'rpc:chat_start_text'
      ? { data: [{ started_chat_id: CHAT, started_message_id: STARTED }], error: null }
      : { data: [{ chat_id: CHAT }], error: null })
    expect(await sendChatMessage({ listingId: LISTING, body: 'hello' })).toEqual({ messageId: STARTED, chatId: CHAT })
    expect(preview.notified).toEqual([])
    await runLater()
    expect(preview.notified).toEqual([[STARTED]])
  })

  it.each([
    ['a refused message', { chatId: CHAT, body: 'hello' }, () => { h.state.answer = () => ({ data: null, error: { code: 'P0001', message: 'chat_read_only' } }) }],
    ['a refused first message', { listingId: LISTING, body: 'hello' }, () => { h.state.answer = () => ({ data: null, error: { code: 'P0001', message: 'chat_listing_closed' } }) }],
    ['a first message with no ids in the answer', { listingId: LISTING, body: 'hello' }, () => { h.state.answer = () => ({ data: [], error: null }) }],
    ['an anonymous caller', { chatId: CHAT, body: 'hello' }, () => { h.state.viewer = { ok: false, reason: 'unauthenticated' } }],
    ['a blank body', { chatId: CHAT, body: '   ' }, () => {}],
  ])('[SEC-1237-SEND-DENY] %s asks for no notice', async (_label, input, arrange) => {
    arrange()
    await sendChatMessage(input)
    await runLater()
    expect(preview.notified).toEqual([])
  })
})

describe('SEC-1234-SEND-DENY', () => {
  it('[SEC-1234-SEND-DENY] an anonymous caller is forbidden before any database call', async () => {
    h.state.viewer = { ok: false, reason: 'unauthenticated' }
    expect(await sendChatMessage({ chatId: CHAT, body: 'hello' })).toEqual({ error: 'forbidden' })
    expect(h.state.created).toBe(0)
    expect(h.state.calls).toEqual([])
  })

  it('[SEC-1234-SEND-DENY] a failed identity lookup is save_failed and calls nothing', async () => {
    h.state.viewer = { ok: false, reason: 'lookup_failed' }
    expect(await sendChatMessage({ chatId: CHAT, body: 'hello' })).toEqual({ error: 'save_failed' })
    expect(h.state.calls).toEqual([])
  })

  it.each([['text', 'x'], ['empty', ''], ['a number', 7], ['undefined', undefined]])('[SEC-1234-SEND-DENY] chat id %s is validation before the database', async (_label, chatId) => {
    expect(await sendChatMessage({ chatId, body: 'hello' } as never)).toEqual({ error: 'validation' })
    expect(await sendChatMessage(null as never)).toEqual({ error: 'validation' })
    expect(h.state.created).toBe(0)
    expect(h.state.calls).toEqual([])
  })

  it.each([
    ['empty', ''],
    ['blank', ' \n\t  '],
    ['a number', 12],
    ['null', null],
    ['an object', { text: 'hi' }],
    ['4001 characters', 'a'.repeat(4001)],
    ['4001 characters after the trim', `   ${'a'.repeat(4001)}   `],
    ['4001 emoji (8002 UTF-16 units)', '\u{1F600}'.repeat(4001)],
    ['a body far over any limit', 'a'.repeat(2_000_000)],
  ])('[SEC-1234-SEND-DENY] a body that is %s is validation before the database', async (_label, body) => {
    expect(await sendChatMessage({ chatId: CHAT, body } as never)).toEqual({ error: 'validation' })
    expect(h.state.created).toBe(0)
    expect(h.state.calls).toEqual([])
  })

  it.each([
    ['a read-only chat', { code: 'P0001', message: 'chat_read_only' }, 'read_only'],
    ['a rate limit', { code: 'P0001', message: 'chat_rate_limited' }, 'rate_limited'],
    ['a chat that is not the viewer\'s', { code: 'P0001', message: 'chat_not_found' }, 'not_found'],
    ['a policy refusal', { code: '42501', message: 'new row violates row-level security policy for table "chat_messages"' }, 'forbidden'],
    ['a check violation', { code: '23514', message: 'new row for relation "chat_messages" violates check constraint' }, 'validation'],
    ['an unknown failure', { code: 'XX000', message: 'MARKER-DB-MESSAGE relation "secret_table"' }, 'save_failed'],
  ])('[SEC-1234-SEND-DENY] %s is answered as %s, with no database text', async (_label, failure, expected) => {
    h.state.answer = (call) => (call.table === 'chat_messages' ? { data: null, error: failure } : { data: null, error: null })
    const answer = await sendChatMessage({ chatId: CHAT, body: 'hello' })
    expect(answer).toEqual({ error: expected })
    expect(JSON.stringify(answer)).not.toContain('MARKER-DB-MESSAGE')
    expect(h.state.calls.filter((call) => call.table === 'chat_reads')).toEqual([])
  })
})

// owner, 2026-12-24: a chat with no message is not stored; the first message of a listing makes the chat and the message in one database call
describe('SEC-1251-START', () => {
  const LISTING = '22222222-2222-4222-8222-222222222222'
  const starts = (call: { table: string; op: string }) => (call.table === 'rpc:chat_start_text'
    ? { data: [{ started_chat_id: CHAT, started_message_id: MESSAGE }], error: null }
    : { data: [{ chat_id: CHAT }], error: null })

  it('[SEC-1251-START-ALLOW] one call with the listing and the trimmed body, no direct insert, then the read row and the card of that chat', async () => {
    h.state.answer = starts
    expect(await sendChatMessage({ listingId: LISTING, body: '  hello  ', sender_id: OTHER } as never)).toEqual({ messageId: MESSAGE, chatId: CHAT })
    expect(h.state.calls[0]).toMatchObject({ table: 'rpc:chat_start_text', payload: { p_listing_id: LISTING, p_body: 'hello' } })
    expect(h.state.calls.filter((call) => (call.table === 'chat_messages' || call.table === 'chats') && call.op === 'insert')).toEqual([])
    expect(h.state.calls.some((call) => call.table === 'chat_reads')).toBe(true)
    await preview.later[0]()
    expect(preview.stored).toEqual([[MESSAGE, VIEWER, 'hello']])
  })

  it.each([
    ['a malformed listing id', { listingId: 'x', body: 'hello' }],
    ['both a chat and a listing', { chatId: CHAT, listingId: LISTING, body: 'hello' }],
    ['neither', { body: 'hello' }],
    ['a blank body', { listingId: LISTING, body: '   ' }],
    ['4001 characters', { listingId: LISTING, body: 'a'.repeat(4001) }],
  ])('[SEC-1251-START-DENY] %s is validation before the database', async (_label, input) => {
    expect(await sendChatMessage(input as never)).toEqual({ error: 'validation' })
    expect(h.state.calls).toEqual([])
  })

  it.each([
    ['a closed listing', { code: 'P0001', message: 'chat_listing_closed' }, 'listing_closed'],
    ['the viewer\'s own listing', { code: 'P0001', message: 'chat_own_listing' }, 'own_listing'],
    ['a rate limit', { code: 'P0001', message: 'chat_rate_limited' }, 'rate_limited'],
    ['a read-only chat', { code: 'P0001', message: 'chat_read_only' }, 'read_only'],
    ['an unknown failure', { code: 'XX000', message: 'MARKER-DB-MESSAGE' }, 'save_failed'],
  ])('[SEC-1251-START-DENY] %s is answered as its error, with no database text', async (_label, failure, expected) => {
    h.state.answer = () => ({ data: null, error: failure })
    const answer = await sendChatMessage({ listingId: LISTING, body: 'hello' })
    expect(answer).toEqual({ error: expected })
    expect(h.state.calls).toHaveLength(1)
    expect(preview.later).toEqual([])
  })

  it('[SEC-1251-START-DENY] an answer with no ids is save_failed (fail closed)', async () => {
    h.state.answer = () => ({ data: [], error: null })
    expect(await sendChatMessage({ listingId: LISTING, body: 'hello' })).toEqual({ error: 'save_failed' })
  })
})

describe('SEC-1234-SEND-ALLOW', () => {
  it('[SEC-1234-SEND-ALLOW] stores the trimmed body as the viewer\'s text message and nothing the caller adds', async () => {
    const forged = { chatId: CHAT, body: '  hello  ', senderId: OTHER, sender_id: OTHER, kind: 'file', created_at: '2020-01-01T00:00:00Z' }
    expect(await sendChatMessage(forged as never)).toEqual({ messageId: MESSAGE })
    const inserts = h.state.calls.filter((call) => call.op === 'insert')
    expect(inserts).toHaveLength(1)
    expect(inserts[0].table).toBe('chat_messages')
    expect(inserts[0].payload).toEqual({ chat_id: CHAT, sender_id: VIEWER, kind: 'text', body: 'hello' })
  })

  it('[SEC-1234-SEND-ALLOW] 4000 characters and 4000 emoji pass, as the table\'s check counts characters', async () => {
    expect(await sendChatMessage({ chatId: CHAT, body: 'a'.repeat(4000) })).toEqual({ messageId: MESSAGE })
    expect(await sendChatMessage({ chatId: CHAT, body: '\u{1F600}'.repeat(4000) })).toEqual({ messageId: MESSAGE })
  })

  it('[SEC-1234-SEND-ALLOW] touches only the viewer\'s own read row after the message', async () => {
    await sendChatMessage({ chatId: CHAT, body: 'hello' })
    const reads = h.state.calls.filter((call) => call.table === 'chat_reads')
    expect(reads.length).toBeGreaterThan(0)
    expect(h.state.calls.findIndex((call) => call.table === 'chat_reads')).toBeGreaterThan(h.state.calls.findIndex((call) => call.table === 'chat_messages'))
    expect(JSON.stringify(reads)).not.toContain(OTHER)
    for (const call of reads) {
      if (call.op === 'upsert') expect(call.payload).toEqual({ chat_id: CHAT, user_id: VIEWER })
      if (call.op === 'update') {
        expect(call.filters).toEqual([['chat_id', CHAT], ['user_id', VIEWER]])
        expect(Object.keys(call.payload as object).sort()).toEqual(['last_read_at', 'marked_unread'])
      }
    }
  })

  it('[SEC-1234-SEND-ALLOW] a failed read-row step does not fail the send', async () => {
    h.state.answer = (call) => (call.table === 'chat_messages' ? { data: { id: MESSAGE }, error: null } : { data: null, error: { code: 'XX000', message: 'MARKER-DB-MESSAGE' } })
    const answer = await sendChatMessage({ chatId: CHAT, body: 'hello' })
    expect(answer).toEqual({ messageId: MESSAGE })
  })
})
