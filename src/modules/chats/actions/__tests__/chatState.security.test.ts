// @vitest-environment node
/**
 * Task 1234 AC6: the six state actions (`markChatRead`, `markChatUnread`, `archiveChat`, `unarchiveChat`, `blockChat`, `unblockChat`) change the viewer's own state of one chat.
 *  - SEC-1234-STATE-DENY: an anonymous caller, a failed identity lookup and a malformed chat id are refused BEFORE the database; a policy refusal or a row the policy hides (no row
 *    changed) is `forbidden`; no database text is answered;
 *  - SEC-1234-STATE-ALLOW: a read-state action writes only the viewer's own `chat_reads` row (the row is made if it is missing, then updated by chat AND viewer) and only its own columns;
 *    block and unblock write only `blocked_by` of the one chat, the viewer or null; nothing the caller adds is sent, and no id of another person is ever in a call.
 * The real actions run. The doubles are the session identity and a scripted database client. Every value is synthetic.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => {
  type Failure = { code?: string; message?: string } | null
  type Answer = { data: unknown; error: Failure }
  type Call = { table: string; op: 'select' | 'insert' | 'update' | 'upsert'; payload?: unknown; options?: unknown; filters: [string, unknown][]; columns?: unknown; order?: unknown[]; limit?: number }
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
      select: (columns: unknown) => { if (call.op === 'select') call.columns = columns; return chain },
      order: (column: string, options: unknown) => { call.order = [column, options]; return chain },
      limit: (count: number) => { call.limit = count; return chain },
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
  return { state, client: { from } }
})

vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => h.state.viewer }))
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => { h.state.created += 1; return h.client } }))

import { archiveChat, blockChat, markChatRead, markChatUnread, unarchiveChat, unblockChat } from '../chatState'

const VIEWER = '11111111-1111-4111-8111-111111111111'
const OTHER = '44444444-4444-4444-8444-444444444444'
const CHAT = '33333333-3333-4333-8333-333333333333'

const ACTIONS = { markChatRead, markChatUnread, archiveChat, unarchiveChat, blockChat, unblockChat } as const
type Name = keyof typeof ACTIONS
const NAMES = Object.keys(ACTIONS) as Name[]
/** an action called with one more argument than it declares, as a hostile caller may */
const withExtra = (action: unknown, ...args: unknown[]) => (action as (...all: unknown[]) => Promise<unknown>)(...args)
const READ_STATE: Name[] = ['markChatRead', 'markChatUnread', 'archiveChat', 'unarchiveChat']

/** the database answers every statement, an update with the one row it changed */
const changes = (call: { op: string }) => ({ data: call.op === 'update' ? [{ chat_id: CHAT, id: CHAT }] : null, error: null })

beforeEach(() => {
  h.state.viewer = { ok: true, userId: VIEWER, role: 'user' }
  h.state.created = 0
  h.state.calls.length = 0
  h.state.answer = changes
})

describe('SEC-1234-STATE-DENY', () => {
  it.each(NAMES)('[SEC-1234-STATE-DENY] %s: an anonymous caller is forbidden before any database call', async (name) => {
    h.state.viewer = { ok: false, reason: 'unauthenticated' }
    expect(await ACTIONS[name](CHAT)).toEqual({ error: 'forbidden' })
    expect(h.state.created).toBe(0)
    expect(h.state.calls).toEqual([])
  })

  it.each(NAMES)('[SEC-1234-STATE-DENY] %s: a failed identity lookup is save_failed and calls nothing', async (name) => {
    h.state.viewer = { ok: false, reason: 'lookup_failed' }
    expect(await ACTIONS[name](CHAT)).toEqual({ error: 'save_failed' })
    expect(h.state.calls).toEqual([])
  })

  it.each(NAMES)('[SEC-1234-STATE-DENY] %s: a malformed chat id is validation before the database', async (name) => {
    for (const bad of ['', 'x', 7, undefined, null, {}, `${CHAT}' or '1'='1`]) {
      expect(await ACTIONS[name](bad as never)).toEqual({ error: 'validation' })
    }
    expect(h.state.created).toBe(0)
    expect(h.state.calls).toEqual([])
  })

  it.each(READ_STATE)('[SEC-1234-STATE-DENY] %s: a chat the viewer is not a side of (the policy refuses the read row) is forbidden and nothing is updated', async (name) => {
    h.state.answer = (call) => (call.op === 'upsert' ? { data: null, error: { code: '42501', message: 'new row violates row-level security policy for table "chat_reads"' } } : changes(call))
    expect(await ACTIONS[name](CHAT)).toEqual({ error: 'forbidden' })
    expect(h.state.calls.filter((call) => call.op === 'update')).toEqual([])
  })

  it.each(READ_STATE)('[SEC-1234-STATE-DENY] %s: an update that changes no row is forbidden', async (name) => {
    h.state.answer = (call) => ({ data: call.op === 'update' ? [] : null, error: null })
    expect(await ACTIONS[name](CHAT)).toEqual({ error: 'forbidden' })
  })

  it.each(['blockChat', 'unblockChat'] as const)('[SEC-1234-STATE-DENY] %s: a chat the policy hides, or blocked by the other side, changes no row and is forbidden', async (name) => {
    h.state.answer = () => ({ data: [], error: null })
    expect(await ACTIONS[name](CHAT)).toEqual({ error: 'forbidden' })
  })

  it.each(NAMES)('[SEC-1234-STATE-DENY] %s: an unknown database failure is save_failed with no database text', async (name) => {
    h.state.answer = () => ({ data: null, error: { code: 'XX000', message: 'MARKER-DB-MESSAGE relation "secret_table"' } })
    const answer = await ACTIONS[name](CHAT)
    expect(answer).toEqual({ error: 'save_failed' })
    expect(JSON.stringify(answer)).not.toContain('MARKER-DB-MESSAGE')
  })
})

describe('SEC-1234-STATE-ALLOW', () => {
  it.each(READ_STATE)('[SEC-1234-STATE-ALLOW] %s: makes the viewer\'s read row, then updates it by chat and viewer', async (name) => {
    expect(await withExtra(ACTIONS[name], CHAT, OTHER)).toEqual({ ok: true })
    // `markChatRead` and `archiveChat` first read the time of the chat's newest message (Task 1235 R3-2); `markChatUnread` and `unarchiveChat` read nothing
    const reads = h.state.calls.filter((call) => call.table === 'chat_messages')
    expect(reads.map((call) => [call.op, call.filters])).toEqual(name === 'markChatRead' || name === 'archiveChat' ? [['select', [['chat_id', CHAT]]]] : [])
    const written = h.state.calls.filter((call) => call.table !== 'chat_messages')
    const [made, changed] = written
    expect(written).toHaveLength(2)
    expect(made).toMatchObject({ table: 'chat_reads', op: 'upsert', payload: { chat_id: CHAT, user_id: VIEWER } })
    expect(made.options).toMatchObject({ onConflict: 'chat_id,user_id', ignoreDuplicates: true })
    expect(changed).toMatchObject({ table: 'chat_reads', op: 'update' })
    expect(changed.filters).toEqual([['chat_id', CHAT], ['user_id', VIEWER]])
    expect(JSON.stringify(h.state.calls)).not.toContain(OTHER)
  })

  it('[SEC-1234-STATE-ALLOW] each read-state action writes only its own columns', async () => {
    const written = async (name: Name) => {
      h.state.calls.length = 0
      await ACTIONS[name](CHAT)
      return h.state.calls.find((call) => call.op === 'update')!.payload as Record<string, unknown>
    }
    const read = await written('markChatRead')
    expect(Object.keys(read).sort()).toEqual(['last_read_at', 'marked_unread'])
    expect(read.marked_unread).toBe(false)
    expect(Number.isNaN(Date.parse(String(read.last_read_at)))).toBe(false)
    expect(await written('markChatUnread')).toEqual({ marked_unread: true })
    const archived = await written('archiveChat')
    expect(Object.keys(archived)).toEqual(['archived_at'])
    expect(Number.isNaN(Date.parse(String(archived.archived_at)))).toBe(false)
    expect(await written('unarchiveChat')).toEqual({ archived_at: null })
  })

  // Task 1235 R3-2: a message is unread when it is later than `last_read_at`, a chat is archived when `archived_at` is not earlier than its newest message; both are the database's clock.
  // The value written is the database's own string with its microseconds, so this server's clock, behind or ahead, decides nothing.
  const NEWEST = '2026-12-22T10:22:05.797123+00:00'
  const hasMessage = (call: { table: string; op: string }) => (call.table === 'chat_messages' ? { data: { created_at: NEWEST }, error: null } : changes(call))

  it.each([['markChatRead', 'last_read_at'], ['archiveChat', 'archived_at']] as const)('[1235-READ-CLOCK-ALLOW] %s writes the time of the chat\'s newest message as the database gave it', async (name, column) => {
    h.state.answer = hasMessage
    expect(await ACTIONS[name](CHAT)).toEqual({ ok: true })
    expect((h.state.calls.find((call) => call.op === 'update')!.payload as Record<string, unknown>)[column]).toBe(NEWEST)
    expect(h.state.calls[0]).toMatchObject({ table: 'chat_messages', op: 'select', columns: 'created_at', filters: [['chat_id', CHAT]], order: ['created_at', { ascending: false }], limit: 1 })
  })

  it.each(['markChatRead', 'archiveChat'] as const)('[1235-READ-CLOCK-DENY] %s: a newest message that cannot be read writes nothing', async (name) => {
    h.state.answer = (call) => (call.table === 'chat_messages' ? { data: null, error: { code: 'XX000', message: 'MARKER-DB-MESSAGE' } } : changes(call))
    expect(await ACTIONS[name](CHAT)).toEqual({ error: 'save_failed' })
    expect(h.state.calls.filter((call) => call.table === 'chat_reads')).toEqual([])
  })

  it('[SEC-1234-STATE-ALLOW] blockChat writes only blocked_by = the viewer of the one chat, and touches no read row', async () => {
    expect(await withExtra(blockChat, CHAT, OTHER)).toEqual({ ok: true })
    expect(h.state.calls).toHaveLength(1)
    expect(h.state.calls[0]).toMatchObject({ table: 'chats', op: 'update', payload: { blocked_by: VIEWER } })
    expect(h.state.calls[0].filters).toEqual([['id', CHAT]])
    expect(JSON.stringify(h.state.calls)).not.toContain(OTHER)
  })

  it('[SEC-1234-STATE-ALLOW] unblockChat writes blocked_by = null only on a chat the viewer blocked', async () => {
    expect(await withExtra(unblockChat, CHAT, OTHER)).toEqual({ ok: true })
    expect(h.state.calls).toHaveLength(1)
    expect(h.state.calls[0]).toMatchObject({ table: 'chats', op: 'update', payload: { blocked_by: null } })
    expect(h.state.calls[0].filters).toEqual([['id', CHAT], ['blocked_by', VIEWER]])
  })
})
