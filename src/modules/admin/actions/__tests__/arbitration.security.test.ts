// @vitest-environment node
/**
 * Task 1238 AC4: the two staff actions of the arbitrations, `openArbitrationChat` and `setArbitrationStatus`.
 *  - SEC-1238-STAFF-DENY: an anonymous caller, a plain user, a blocked staff account and a moderator without `page.arbitration` get nothing, and nothing of a chat is read or written;
 *    a bad chat id, arbitration id, status or decision is refused before a read of the chat;
 *  - SEC-1238-STAFF-ALLOW: a moderator with the key and an administrator read a chat and move its arbitration on; the database function gets the id of the CHECKED person, and both sides are told;
 *  - SEC-1238-LOG-FIRST-DENY: the content of a chat is returned only after its `read` event is stored; when the event is not stored nothing else is read.
 * The real actions, staff check and permission helpers run; the database is in memory and every value is synthetic.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeDb } from '@/tests/fakeSupabase'

const h = vi.hoisted(() => ({
  currentUser: null as { id: string } | null,
  rpcs: [] as unknown[][],
  rpcResult: { data: [] as unknown, error: null as { code?: string; message?: string } | null },
  fail: null as { table: string; op: 'select' | 'insert' } | null,
  notified: [] as unknown[][],
  paths: [] as unknown[][],
  later: [] as (() => unknown)[],
}))

let db = createFakeDb()

/** the in-memory database with a `rpc` double and one table and operation that fails */
const client = {
  from: (table: string) => {
    const chain = db.client.from(table) as Record<string, unknown>
    if (h.fail?.table !== table) return chain
    const failed: unknown = new Proxy(function () {}, { get: (_t, key) => (key === 'then' ? (resolve: (v: unknown) => void) => resolve({ data: null, error: { code: 'XX000', message: 'MARKER' } }) : failed), apply: () => failed })
    chain[h.fail.op] = () => failed
    return chain
  },
  rpc: async (...args: unknown[]) => {
    h.rpcs.push(args)
    return h.rpcResult
  },
}

vi.mock('@/lib/supabase/server', () => ({ createClient: async () => client }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => client }))
vi.mock('@/lib/auth/server', () => ({ getUser: async () => h.currentUser }))
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => { h.paths.push(args) }, unstable_cache: (fn: unknown) => fn }))
vi.mock('next/server', () => ({ after: (task: () => unknown) => { h.later.push(task) } }))
vi.mock('@/modules/chats/lib/notifyArbitration', () => ({ notifyArbitration: async (...args: unknown[]) => { h.notified.push(args) } }))

import { openArbitrationChat, setArbitrationStatus } from '../arbitration'

const ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const MOD = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const BLOCKED = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const VISITOR = '11111111-1111-4111-8111-111111111111'
const OWNER = '22222222-2222-4222-8222-222222222222'
const CHAT = '33333333-3333-4333-8333-333333333333'
const FILE = '44444444-4444-4444-8444-444444444444'
const TICKET = '55555555-5555-4555-8555-555555555555'

const seed = (keys: string[] = ['page.arbitration']) => createFakeDb({
  users: [
    { id: ADMIN, role: 'admin', name: 'Admin', status: 'active' },
    { id: MOD, role: 'moderator', name: 'Mod', status: 'active' },
    { id: BLOCKED, role: 'moderator', name: 'Blocked', status: 'blocked' },
    { id: VISITOR, role: 'user', name: 'Vera', status: 'active' },
    { id: OWNER, role: 'user', name: 'Olti', status: 'active' },
  ],
  role_permissions: keys.map((permission_key) => ({ role: 'moderator', permission_key, allowed: true })),
  chats: [{ id: CHAT, listing_title: 'Vila', owner_id: OWNER, visitor_id: VISITOR }],
  chat_arbitrations: [{ id: TICKET, chat_id: CHAT, started_by: VISITOR, reason: 'money back', status: 'open', decision: null, created_at: '2026-12-21T10:00:00.000Z' }],
  chat_messages: [
    { id: 'm2', chat_id: CHAT, sender_id: OWNER, kind: 'file', body: '', created_at: '2026-12-20T10:01:00.000Z', chat_files: { id: FILE, filename: 'plan.pdf', content_type: 'application/pdf', size: 9 } },
    { id: 'm1', chat_id: CHAT, sender_id: VISITOR, kind: 'text', body: 'hello', created_at: '2026-12-20T10:00:00.000Z', chat_files: null },
  ],
  chat_staff_events: [],
})

/** what was read or written of the chat itself: everything but the caller's own account and key */
const chatLog = () => db.log.filter((entry) => !(entry.table === 'role_permissions' || (entry.table === 'users' && entry.filters.every(([column, kind]) => column === 'id' && kind === 'eq'))))
const events = () => db.tables.chat_staff_events ?? []

beforeEach(() => {
  db = seed()
  Object.assign(h, { currentUser: { id: MOD }, rpcs: [], rpcResult: { data: [{ chat_id: CHAT, listing_title: 'Vila', owner_id: OWNER, visitor_id: VISITOR }], error: null }, fail: null, notified: [], paths: [], later: [] })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

const REFUSED = [
  ['an anonymous caller', null, ['page.arbitration']],
  ['a plain user who is the chat\'s own visitor', VISITOR, ['page.arbitration']],
  ['a blocked moderator', BLOCKED, ['page.arbitration']],
  ['a moderator without the key', MOD, ['page.reports', 'page.support']],
] as const

describe('SEC-1238-STAFF-DENY', () => {
  it.each(REFUSED)('[SEC-1238-STAFF-DENY] %s opens no chat and moves no arbitration', async (_label, userId, keys) => {
    db = seed([...keys])
    h.currentUser = userId ? { id: userId } : null
    expect(await openArbitrationChat({ chatId: CHAT })).toStrictEqual({ error: 'forbidden' })
    expect(await setArbitrationStatus({ arbitrationId: TICKET, status: 'in_review' })).toStrictEqual({ error: 'forbidden' })
    expect(chatLog()).toEqual([])
    expect(h.rpcs).toEqual([])
    expect(events()).toEqual([])
  })

  it.each([
    ['no input', undefined],
    ['a chat id that is not a UUID', { chatId: `${CHAT}' or '1'='1` }],
    ['a list of ids', { chatId: [CHAT] }],
    ['an earlier mark that is not a message', { chatId: CHAT, before: { id: 'x', createdAt: '2026-12-20T10:00:00.000Z' } }],
    ['an earlier mark with a time that is not a time', { chatId: CHAT, before: { id: TICKET, createdAt: 'now),id.neq.(' } }],
  ])('[SEC-1238-STAFF-DENY] %s is refused before a read of the chat', async (_label, input) => {
    expect(await openArbitrationChat(input as never)).toStrictEqual({ error: 'validation' })
    expect(chatLog()).toEqual([])
  })

  it.each([
    ['no input', undefined],
    ['an arbitration id that is not a UUID', { arbitrationId: 'abc', status: 'in_review' }],
    ['the status open', { arbitrationId: TICKET, status: 'open' }],
    ['an unknown status', { arbitrationId: TICKET, status: 'closed' }],
    ['a finish without a decision', { arbitrationId: TICKET, status: 'done' }],
    ['a blank decision', { arbitrationId: TICKET, status: 'done', decision: '  \n ' }],
    ['a decision of 2001 characters', { arbitrationId: TICKET, status: 'done', decision: 'a'.repeat(2001) }],
    ['a decision that is not text', { arbitrationId: TICKET, status: 'done', decision: 1 }],
  ])('[SEC-1238-STAFF-DENY] %s is refused before the database is asked', async (_label, input) => {
    expect(await setArbitrationStatus(input as never)).toStrictEqual({ error: 'validation' })
    expect(h.rpcs).toEqual([])
  })

  it.each([
    [{ code: 'P0001', message: 'arbitration_own_chat' }, 'own_chat'],
    [{ code: '23514', message: 'MARKER check' }, 'validation'],
    [{ code: 'XX000', message: 'MARKER other' }, 'failed'],
  ])('[SEC-1238-STAFF-DENY] the database refusal %o is %s, with no database text, and no one is told', async (error, answer) => {
    h.rpcResult = { data: null, error }
    expect(await setArbitrationStatus({ arbitrationId: TICKET, status: 'in_review' })).toStrictEqual({ error: answer })
    await Promise.all(h.later.map((task) => task()))
    expect(h.notified).toEqual([])
  })

  it('a step that moved nothing says so and tells no one', async () => {
    h.rpcResult = { data: [], error: null }
    expect(await setArbitrationStatus({ arbitrationId: TICKET, status: 'in_review' })).toStrictEqual({ error: 'moved' })
    await Promise.all(h.later.map((task) => task()))
    expect(h.notified).toEqual([])
  })
})

describe('SEC-1238-STAFF-ALLOW', () => {
  it.each([MOD, ADMIN])('[SEC-1238-STAFF-ALLOW] %s reads the chat: its sides\' names, its arbitrations and its messages, oldest first, with no id of a person', async (userId) => {
    if (userId === ADMIN) db = seed([])
    h.currentUser = { id: userId }
    const answer = await openArbitrationChat({ chatId: CHAT })
    expect(answer).toStrictEqual({
      ok: true,
      chat: { id: CHAT, listingTitle: 'Vila', visitorName: 'Vera', ownerName: 'Olti' },
      tickets: [{ id: TICKET, status: 'open', reason: 'money back', decision: null, startedBy: 'visitor', createdAt: '2026-12-21T10:00:00.000Z' }],
      messages: [
        { id: 'm1', kind: 'text', body: 'hello', side: 'visitor', createdAt: '2026-12-20T10:00:00.000Z', file: null },
        { id: 'm2', kind: 'file', body: '', side: 'owner', createdAt: '2026-12-20T10:01:00.000Z', file: { id: FILE, filename: 'plan.pdf' } },
      ],
      hasEarlier: false,
    })
    expect(events()).toEqual([expect.objectContaining({ chat_id: CHAT, actor_id: userId, action: 'read' })])
  })

  it('a side whose account is gone has no side and no name on a message of no sender', async () => {
    db.tables.chats = [{ id: CHAT, listing_title: 'Vila', owner_id: OWNER, visitor_id: null }]
    db.tables.chat_messages = [{ id: 'm1', chat_id: CHAT, sender_id: null, kind: 'text', body: 'hi', created_at: '2026-12-20T10:00:00.000Z', chat_files: null }]
    expect(await openArbitrationChat({ chatId: CHAT })).toMatchObject({ chat: { visitorName: null }, messages: [{ side: null }] })
  })

  it('[SEC-1238-STAFF-ALLOW] a step goes to the database with the id of the checked person, both sides are told and the page is read again', async () => {
    expect(await setArbitrationStatus({ arbitrationId: TICKET, status: 'done', decision: '  refunded  ', actorId: ADMIN } as never)).toStrictEqual({ ok: true })
    expect(h.rpcs).toStrictEqual([['chat_arbitration_set', { p_arbitration: TICKET, p_actor: MOD, p_status: 'done', p_decision: 'refunded' }]])
    expect(h.paths).toEqual([['/[locale]/admin/arbitration', 'page']])
    await Promise.all(h.later.map((task) => task()))
    expect(h.notified).toStrictEqual([[{ chatId: CHAT, listingTitle: 'Vila', userIds: [VISITOR, OWNER] }, 'done']])
  })

  it('a review step carries no decision, whatever was sent', async () => {
    await setArbitrationStatus({ arbitrationId: TICKET, status: 'in_review', decision: 'not yet' })
    expect(h.rpcs).toStrictEqual([['chat_arbitration_set', { p_arbitration: TICKET, p_actor: MOD, p_status: 'in_review', p_decision: null }]])
  })
})

describe('SEC-1238-LOG-FIRST-DENY', () => {
  it('[SEC-1238-LOG-FIRST-DENY] the read event is stored before the first read of the chat\'s content', async () => {
    await openArbitrationChat({ chatId: CHAT })
    const order = chatLog().map((entry) => `${entry.op} ${entry.table}`)
    const written = order.indexOf('insert chat_staff_events')
    expect(written).toBeGreaterThanOrEqual(0)
    for (const read of ['select chat_messages', 'select chat_arbitrations', 'select users']) expect(order.indexOf(read), read).toBeGreaterThan(written)
  })

  it('[SEC-1238-LOG-FIRST-DENY] when the event is not stored, nothing of the chat is read and nothing is returned', async () => {
    h.fail = { table: 'chat_staff_events', op: 'insert' }
    expect(await openArbitrationChat({ chatId: CHAT })).toStrictEqual({ error: 'failed' })
    expect(chatLog().map((entry) => entry.table)).not.toContain('chat_messages')
    expect(chatLog().map((entry) => entry.table)).not.toContain('chat_arbitrations')
  })

  it.each(['chat_messages', 'chat_arbitrations'])('a failed read of %s is no half answer', async (table) => {
    h.fail = { table, op: 'select' }
    expect(await openArbitrationChat({ chatId: CHAT })).toStrictEqual({ error: 'failed' })
  })

  it('an unknown chat id is not found, and no event is written for it', async () => {
    expect(await openArbitrationChat({ chatId: FILE })).toStrictEqual({ error: 'not_found' })
    expect(events()).toEqual([])
  })

  it('earlier messages are asked from the given message on, after an event of their own', async () => {
    await openArbitrationChat({ chatId: CHAT, before: { id: TICKET, createdAt: '2026-12-20T10:00:00.000Z' } })
    expect(events()).toHaveLength(1)
    expect(chatLog().find((entry) => entry.table === 'chat_messages')?.filters.some(([, kind]) => kind === 'or')).toBe(true)
  })
})
