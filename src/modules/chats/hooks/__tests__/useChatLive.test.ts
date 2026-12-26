/**
 * useChatLive (Task 1235 S7, R3-11) — the messages page reads its data again when a message is added to any chat of the person, so the chat with the newest one stands first.
 *  - one channel, joined after `setAuth`, on the INSERT of `chat_messages` with no filter: row security decides which rows reach this person;
 *  - also when the server confirms it is listening (the first time and after a lost connection) and when the tab is shown again, so a missed event does not leave the list old;
 *  - nothing for another system message or for a hidden tab; the channel is removed on unmount;
 *  - R5-1 (AC21): also on the window event `lero:chats-read-elsewhere`, which `useChatUnread` dispatches when a chat was read on another device of the person; not on this tab's
 *    own `lero:chats-changed`, whose page reads its data itself.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

type Listener = { type: string; filter: unknown; handler: (payload?: unknown) => void }
const calls = vi.hoisted(() => ({ order: [] as string[], channels: [] as { name: string; listeners: Listener[]; removed: boolean }[] }))

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    realtime: { setAuth: async () => { calls.order.push('setAuth') } },
    channel: (name: string) => {
      calls.order.push('channel')
      const entry = { name, listeners: [] as Listener[], removed: false }
      calls.channels.push(entry)
      const chain = {
        on: (type: string, filter: unknown, handler: (payload?: unknown) => void) => { entry.listeners.push({ type, filter, handler }); return chain },
        subscribe: () => chain,
      }
      return chain
    },
    removeChannel: () => { const last = calls.channels[calls.channels.length - 1]; if (last) last.removed = true },
  }),
}))

import { useChatLive } from '../useChatLive'

const USER = '11111111-1111-4111-8111-111111111111'
const listener = (type: string) => {
  const found = calls.channels[0].listeners.find((each) => each.type === type)
  if (!found) throw new Error(`no ${type} listener`)
  return found
}
function shown(state: 'visible' | 'hidden') {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  calls.order = []
  calls.channels = []
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('useChatLive', () => {
  it('[1235-LIST-LIVE] joins one channel after setAuth for the messages of every chat of the person, and removes it on unmount', async () => {
    const { unmount } = renderHook(() => useChatLive(USER, () => {}))
    await waitFor(() => expect(calls.channels).toHaveLength(1))
    expect(calls.order).toEqual(['setAuth', 'channel'])
    expect(listener('postgres_changes').filter).toEqual({ event: 'INSERT', schema: 'public', table: 'chat_messages' })
    unmount()
    expect(calls.channels[0].removed).toBe(true)
  })

  it('[1235-LIST-REREAD] calls back on a new message, when the server starts listening and when the tab is shown again, and not otherwise', async () => {
    const changed = vi.fn()
    const { unmount } = renderHook(() => useChatLive(USER, changed))
    await waitFor(() => expect(calls.channels).toHaveLength(1))
    act(() => listener('postgres_changes').handler({ new: { chat_id: 'any' } }))
    expect(changed).toHaveBeenCalledTimes(1)
    act(() => listener('system').handler({ extension: 'postgres_changes', status: 'ok' }))
    expect(changed).toHaveBeenCalledTimes(2)
    act(() => listener('system').handler({ extension: 'postgres_changes', status: 'error' }))
    act(() => listener('system').handler({ extension: 'broadcast', status: 'ok' }))
    act(() => shown('hidden'))
    expect(changed).toHaveBeenCalledTimes(2)
    act(() => shown('visible'))
    expect(changed).toHaveBeenCalledTimes(3)
    unmount()
    act(() => shown('visible'))
    expect(changed).toHaveBeenCalledTimes(3)
  })

  it('[1235-READ-ELSEWHERE] calls back once when a chat was read on another device, and not after unmount', async () => {
    const changed = vi.fn()
    const read = () => window.dispatchEvent(new Event('lero:chats-read-elsewhere'))
    const { rerender, unmount } = renderHook(({ id }: { id: string }) => useChatLive(id, changed), { initialProps: { id: USER } })
    await waitFor(() => expect(calls.channels).toHaveLength(1))
    act(() => { read() })
    expect(changed).toHaveBeenCalledTimes(1)
    act(() => { window.dispatchEvent(new Event('lero:chats-changed')) })
    expect(changed).toHaveBeenCalledTimes(1)
    // another person: the listener of the one before is gone, so one event is one call
    rerender({ id: '22222222-2222-4222-8222-222222222222' })
    act(() => { read() })
    expect(changed).toHaveBeenCalledTimes(2)
    unmount()
    act(() => { read() })
    expect(changed).toHaveBeenCalledTimes(2)
  })
})
