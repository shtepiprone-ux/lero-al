// @vitest-environment node
/**
 * Task 1238 AC7: `startArbitration({ chatId, reason })` opens an arbitration of a chat for the signed-in side.
 *  - SEC-1238-ACTION-DENY: an anonymous caller, a failed identity lookup, a malformed chat id, a reason that is not text, blank or longer than 2000 characters are refused
 *    BEFORE the database; each refusal of the database is one error of the action, with no database text in the answer, and no one is told;
 *  - SEC-1238-ACTION-ALLOW: the reason is trimmed, 2000 characters (also 2000 emoji) pass, the database gets the chat and the reason and nothing else the caller sent, with
 *    the person's own session; the other side alone is told, after the answer.
 * The real action runs. The doubles are the session identity, a scripted database client, the notice and `after`. Every value is synthetic.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Failure = { code?: string; message?: string } | null
const h = vi.hoisted(() => ({
  viewer: { ok: false, reason: 'unauthenticated' } as { ok: true; userId: string; role: string } | { ok: false; reason: 'unauthenticated' | 'lookup_failed' },
  rpcs: [] as unknown[][],
  reads: [] as string[],
  started: { data: null as unknown, error: null as { code?: string; message?: string } | null },
  chat: { data: null as unknown, error: null as { code?: string } | null },
  later: [] as (() => unknown)[],
  notified: [] as unknown[][],
  admin: 0,
}))
vi.mock('next/server', () => ({ after: (task: () => unknown) => { h.later.push(task) } }))
vi.mock('@/lib/auth/requireViewer', () => ({ requireViewer: async () => h.viewer }))
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => { h.admin += 1; return {} } }))
vi.mock('@/modules/chats/lib/notifyArbitration', () => ({ notifyArbitration: async (...args: unknown[]) => { h.notified.push(args) } }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    rpc: async (...args: unknown[]) => {
      h.rpcs.push(args)
      return h.started
    },
    from: (table: string) => {
      h.reads.push(table)
      const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => h.chat }
      return chain
    },
  }),
}))

import { startArbitration } from '../startArbitration'

const VIEWER = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const CHAT = '33333333-3333-4333-8333-333333333333'
const TICKET = '55555555-5555-4555-8555-555555555555'
const runLater = () => Promise.all(h.later.map((task) => task()))

beforeEach(() => {
  Object.assign(h, {
    viewer: { ok: true, userId: VIEWER, role: 'user' }, rpcs: [], reads: [], later: [], notified: [], admin: 0,
    started: { data: TICKET, error: null }, chat: { data: { listing_title: 'Vila', owner_id: OTHER, visitor_id: VIEWER }, error: null },
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('SEC-1238-ACTION-DENY', () => {
  it.each([
    ['anonymous', { ok: false, reason: 'unauthenticated' }, 'forbidden'],
    ['a failed identity lookup', { ok: false, reason: 'lookup_failed' }, 'save_failed'],
  ] as const)('[SEC-1238-ACTION-DENY] %s is refused before the database', async (_label, viewer, error) => {
    h.viewer = viewer
    expect(await startArbitration({ chatId: CHAT, reason: 'why' })).toEqual({ error })
    expect(h.rpcs).toEqual([])
  })

  it.each([
    ['no input', undefined],
    ['a malformed chat id', { chatId: 'abc', reason: 'why' }],
    ['a reason that is not text', { chatId: CHAT, reason: 12 }],
    ['a blank reason', { chatId: CHAT, reason: ' \n\t ' }],
    ['2001 characters', { chatId: CHAT, reason: 'a'.repeat(2001) }],
    ['2001 emoji', { chatId: CHAT, reason: '😀'.repeat(2001) }],
  ])('[SEC-1238-ACTION-DENY] %s is refused before the database', async (_label, input) => {
    expect(await startArbitration(input as never)).toEqual({ error: 'validation' })
    expect(h.rpcs).toEqual([])
  })

  it.each<[Failure, string]>([
    [{ code: '23505', message: 'duplicate key value violates unique constraint "chat_arbitrations_one_unfinished_idx"' }, 'already_open'],
    [{ code: 'P0001', message: 'chat_not_found' }, 'not_found'],
    [{ code: 'P0001', message: 'chat_rate_limited' }, 'rate_limited'],
    [{ code: '42501', message: 'MARKER permission denied' }, 'forbidden'],
    [{ code: '23514', message: 'MARKER check' }, 'validation'],
    [{ code: 'XX000', message: 'MARKER other' }, 'save_failed'],
  ])('[SEC-1238-ACTION-DENY] the database refusal %o is %s, and no one is told', async (error, answer) => {
    h.started = { data: null, error }
    expect(await startArbitration({ chatId: CHAT, reason: 'why' })).toStrictEqual({ error: answer })
    await runLater()
    expect(h.notified).toEqual([])
  })
})

describe('SEC-1238-ACTION-ALLOW', () => {
  it('[SEC-1238-ACTION-ALLOW] the trimmed reason and the chat go to the database with the person\'s own session, and the other side alone is told after the answer', async () => {
    expect(await startArbitration({ chatId: CHAT, reason: '  money back  ', status: 'done', startedBy: OTHER } as never)).toEqual({ ok: true })
    expect(h.rpcs).toStrictEqual([['chat_start_arbitration', { p_chat: CHAT, p_reason: 'money back' }]])
    expect(h.admin).toBe(0)
    expect(h.notified).toEqual([])
    await runLater()
    expect(h.notified).toStrictEqual([[{ chatId: CHAT, listingTitle: 'Vila', userIds: [OTHER] }, 'started']])
  })

  it.each(['a'.repeat(2000), '😀'.repeat(2000)])('[SEC-1238-ACTION-ALLOW] 2000 characters pass', async (reason) => {
    expect(await startArbitration({ chatId: CHAT, reason })).toEqual({ ok: true })
  })

  it('the owner starts: the visitor is told', async () => {
    h.chat = { data: { listing_title: 'Vila', owner_id: VIEWER, visitor_id: OTHER }, error: null }
    await startArbitration({ chatId: CHAT, reason: 'why' })
    await runLater()
    expect(h.notified[0][0]).toMatchObject({ userIds: [OTHER] })
  })

  it('a failed read of the chat for the notice leaves the start done and logs a code', async () => {
    h.chat = { data: null, error: { code: 'XX000' } }
    expect(await startArbitration({ chatId: CHAT, reason: 'why' })).toEqual({ ok: true })
    await runLater()
    expect(h.notified).toEqual([])
    expect(console.error).toHaveBeenCalledWith('[arbitration]', { outcome: 'notice_read_failed' })
  })
})
