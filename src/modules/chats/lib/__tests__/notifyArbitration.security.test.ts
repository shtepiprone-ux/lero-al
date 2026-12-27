// @vitest-environment node
/**
 * Task 1238 AC6: `notifyArbitration(notice, event)` writes the bell entries of an arbitration.
 *  - SEC-1238-NOTICE-ALLOW: one entry for each person given, of type `support_reply`, with the template of the event, the listing's title and the link of the chat;
 *  - SEC-1238-NOTICE-DENY: the entry holds no reason and no decision, a side that is gone (null) gets none, and a write that throws ends in one log line with an outcome
 *    code, no id and no text, while the other person is still told.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ created: [] as Record<string, unknown>[], failFor: null as string | null }))
vi.mock('@/modules/notifications/lib/createNotification', () => ({
  createNotification: async (input: Record<string, unknown>) => {
    // only a named person fails: `null` must not match "nobody fails", or a call for a gone side would hide in the catch
    if (h.failFor !== null && h.failFor === input.userId) throw new Error(`MARKER ${String(input.userId)}`)
    h.created.push(input)
  },
}))

import { notifyArbitration, type ArbitrationEvent } from '../notifyArbitration'

const CHAT = '33333333-3333-4333-8333-333333333333'
const VISITOR = '11111111-1111-4111-8111-111111111111'
const OWNER = '22222222-2222-4222-8222-222222222222'
let logs: ReturnType<typeof vi.spyOn>[]
const logged = () => logs.flatMap((spy) => spy.mock.calls)

beforeEach(() => {
  Object.assign(h, { created: [], failFor: null })
  logs = (['log', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}))
})
afterEach(() => {
  logs.forEach((spy) => spy.mockRestore())
})

describe('SEC-1238-NOTICE: the bell entries of an arbitration', () => {
  it.each(['started', 'in_review', 'done'] as ArbitrationEvent[])('[SEC-1238-NOTICE-ALLOW] %s: one entry for each person, the listing\'s title and the chat\'s link, and nothing else', async (event) => {
    await notifyArbitration({ chatId: CHAT, listingTitle: 'Vila', userIds: [VISITOR, OWNER] }, event)
    expect(h.created).toEqual([VISITOR, OWNER].map((userId) => ({
      userId,
      type: 'support_reply',
      title: expect.stringContaining('Vila'),
      body: expect.any(String),
      link: `/messages?chat=${CHAT}`,
      templateId: `chat_arbitration_${event}`,
      templateParams: { listingName: 'Vila' },
    })))
    expect(logged()).toEqual([])
  })

  it('[SEC-1238-NOTICE-DENY] a side that is gone gets no entry', async () => {
    await notifyArbitration({ chatId: CHAT, listingTitle: 'Vila', userIds: [null, OWNER] }, 'done')
    expect(h.created.map((entry) => entry.userId)).toEqual([OWNER])
    expect(logged(), 'no write was tried for the gone side').toEqual([])
  })

  it('[SEC-1238-NOTICE-DENY] a write that throws is one line with a code, the other person is still told, and the call does not throw', async () => {
    h.failFor = VISITOR
    await expect(notifyArbitration({ chatId: CHAT, listingTitle: 'Vila', userIds: [VISITOR, OWNER] }, 'in_review')).resolves.toBeUndefined()
    expect(h.created.map((entry) => entry.userId)).toEqual([OWNER])
    expect(logged()).toStrictEqual([['[arbitration-notice]', { outcome: 'notice_failed' }]])
  })
})
