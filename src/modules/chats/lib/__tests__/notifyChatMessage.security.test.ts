// @vitest-environment node
/**
 * Task 1237 AC4, without the letter (the owner's decision of 2026-12-24): `notifyChatMessage(messageId)`
 *  - SEC-1237-NOTICE-ALLOW: after 15 seconds it asks the database once, with the message id alone, and logs nothing when the database answers;
 *  - SEC-1237-NOTICE-DENY: it asks nothing before the 15 seconds (a person who reads the chat then gets no entry), never throws, and a database error or a thrown call ends
 *    in one log line that holds an outcome code and, for a database error, the database's error code; no id and no text of the error.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  calls: [] as unknown[][],
  answer: (async () => ({ data: true, error: null })) as () => Promise<{ data: unknown; error: unknown }>,
  adminFails: false,
}))
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => {
    if (h.adminFails) throw new Error('MARKER-ADMIN')
    return {
      rpc: (...args: unknown[]) => {
        h.calls.push(args)
        return h.answer()
      },
    }
  },
}))

import { notifyChatMessage } from '../notifyChatMessage'

const MESSAGE = '44444444-4444-4444-8444-444444444444'
let logs: ReturnType<typeof vi.spyOn>[]
const logged = () => logs.flatMap((spy) => spy.mock.calls)

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(h, { calls: [], answer: async () => ({ data: true, error: null }), adminFails: false })
  logs = (['log', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}))
})
afterEach(() => {
  vi.useRealTimers()
  logs.forEach((spy) => spy.mockRestore())
})

/** the call of the module, run to its end */
async function run() {
  const done = notifyChatMessage(MESSAGE)
  await vi.advanceTimersByTimeAsync(15_000)
  await done
}

describe('SEC-1237-NOTICE: the call of the notice', () => {
  it('[SEC-1237-NOTICE-DENY] asks nothing before 15 seconds have passed', async () => {
    const done = notifyChatMessage(MESSAGE)
    await vi.advanceTimersByTimeAsync(14_999)
    expect(h.calls).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    await done
    expect(h.calls).toHaveLength(1)
  })

  it.each([true, false])('[SEC-1237-NOTICE-ALLOW] asks once with the message id alone and logs nothing (answer %s)', async (answer) => {
    h.answer = async () => ({ data: answer, error: null })
    await run()
    expect(h.calls).toEqual([['chat_message_notice', { p_message: MESSAGE }]])
    expect(logged()).toEqual([])
  })

  it.each([
    ['a database error', () => { h.answer = async () => ({ data: null, error: { code: '42501', message: `MARKER ${MESSAGE}`, details: 'MARKER-DETAILS', hint: 'MARKER-HINT' } }) }, { outcome: 'claim_failed', code: '42501' }],
    ['a call that rejects', () => { h.answer = async () => { throw new Error(`MARKER ${MESSAGE}`) } }, { outcome: 'notice_failed' }],
    ['a client that cannot be made', () => { h.adminFails = true }, { outcome: 'notice_failed' }],
  ])('[SEC-1237-NOTICE-DENY] %s ends in one line with codes and nothing else', async (_label, arrange, line) => {
    arrange()
    await expect(run()).resolves.toBeUndefined()
    expect(logged()).toStrictEqual([['[chat-notice]', line]])
  })
})
