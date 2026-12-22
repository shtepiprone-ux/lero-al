/**
 * useChatUnread (Task 1235 AC8) — the number of unread chats of the header icon.
 *  - signed out (no user id): 0, no query, no channel (T6; the count of a person never stays after sign-out);
 *  - signed in: one `rpc('chat_unread_count')` through the BROWSER client, then again on an INSERT of `chat_messages` (Realtime; `setAuth` runs before the channel is made, as `useNotifications`),
 *    on the window event the pages dispatch after a mark, archive or block, and when the tab is shown again;
 *  - a failed or malformed answer keeps the number shown; a sign-out empties it at once; the channel is removed on unmount and when the person changes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

const calls = vi.hoisted(() => ({
  rpc: [] as string[],
  order: [] as string[],
  channels: [] as { name: string; handler: ((payload?: unknown) => void) | null; filter: unknown; removed: boolean }[],
}))
const answer = vi.hoisted(() => ({ value: { data: 3, error: null } as { data: unknown; error: { message: string } | null } }))

vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    rpc: (name: string) => {
      calls.rpc.push(name)
      calls.order.push(`rpc:${name}`)
      return Promise.resolve(answer.value)
    },
    realtime: { setAuth: async () => { calls.order.push('setAuth') } },
    channel: (name: string) => {
      calls.order.push('channel')
      const entry = { name, handler: null as ((payload?: unknown) => void) | null, filter: null as unknown, removed: false }
      calls.channels.push(entry)
      const chain = {
        on: (_type: string, filter: unknown, handler: (payload?: unknown) => void) => { entry.filter = filter; entry.handler = handler; return chain },
        subscribe: () => chain,
      }
      return chain
    },
    removeChannel: (channel: unknown) => { void channel; const last = calls.channels[calls.channels.length - 1]; if (last) last.removed = true },
  }),
}))

import { useChatUnread } from '../useChatUnread'
import { CHATS_CHANGED_EVENT, dispatchChatsChanged, holdOpenChat } from '../../lib/chatsChanged'

const USER = '11111111-1111-4111-8111-111111111111'
const CHAT = '33333333-3333-4333-8333-333333333333'
const OTHER_CHAT = '44444444-4444-4444-8444-444444444444'

beforeEach(() => {
  calls.rpc = []
  calls.order = []
  calls.channels = []
  answer.value = { data: 3, error: null }
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('useChatUnread — signed out', () => {
  it('is 0 and reads nothing: no query, no channel', async () => {
    const { result } = renderHook(() => useChatUnread(null))
    expect(result.current).toBe(0)
    await act(async () => { window.dispatchEvent(new Event(CHATS_CHANGED_EVENT)) })
    expect(calls.rpc).toEqual([])
    expect(calls.channels).toEqual([])
  })

  it('a sign-out empties the number at once and removes the channel', async () => {
    const { result, rerender, unmount } = renderHook(({ id }: { id: string | null }) => useChatUnread(id), { initialProps: { id: USER as string | null } })
    await waitFor(() => expect(result.current).toBe(3))
    await waitFor(() => expect(calls.channels).toHaveLength(1))
    rerender({ id: null })
    expect(result.current).toBe(0)
    await waitFor(() => expect(calls.channels[0].removed).toBe(true))
    unmount()
  })
})

describe('useChatUnread — signed in', () => {
  it('reads the count once with chat_unread_count and shows it', async () => {
    const { result } = renderHook(() => useChatUnread(USER))
    await waitFor(() => expect(result.current).toBe(3))
    expect(calls.rpc).toEqual(['chat_unread_count'])
  })

  it('sets the token before it makes the channel, and listens to INSERT on chat_messages only', async () => {
    renderHook(() => useChatUnread(USER))
    await waitFor(() => expect(calls.channels).toHaveLength(1))
    expect(calls.order.indexOf('setAuth')).toBeGreaterThanOrEqual(0)
    expect(calls.order.indexOf('setAuth')).toBeLessThan(calls.order.indexOf('channel'))
    expect(calls.channels[0].filter).toMatchObject({ event: 'INSERT', schema: 'public', table: 'chat_messages' })
  })

  it('reads again on an INSERT, on the window event and when the tab is shown again', async () => {
    const { result } = renderHook(() => useChatUnread(USER))
    await waitFor(() => expect(result.current).toBe(3))
    answer.value = { data: 4, error: null }
    await act(async () => { calls.channels[0].handler?.() })
    await waitFor(() => expect(result.current).toBe(4))
    answer.value = { data: 5, error: null }
    await act(async () => { dispatchChatsChanged() })
    await waitFor(() => expect(result.current).toBe(5))
    answer.value = { data: 6, error: null }
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    await waitFor(() => expect(result.current).toBe(6))
    expect(calls.rpc).toHaveLength(4)
  })

  it('a message of the chat that is open on the screen reads no count: the page marks it read and asks then', async () => {
    const { result } = renderHook(() => useChatUnread(USER))
    await waitFor(() => expect(result.current).toBe(3))
    await waitFor(() => expect(calls.channels).toHaveLength(1))
    const release = holdOpenChat(CHAT)
    await act(async () => { calls.channels[0].handler?.({ new: { chat_id: CHAT } }) })
    expect(calls.rpc).toHaveLength(1)
    await act(async () => { calls.channels[0].handler?.({ new: { chat_id: OTHER_CHAT } }) })
    expect(calls.rpc).toHaveLength(2)
    release()
    await act(async () => { calls.channels[0].handler?.({ new: { chat_id: CHAT } }) })
    expect(calls.rpc).toHaveLength(3)
  })

  it('does not read when the tab is hidden', async () => {
    const { result } = renderHook(() => useChatUnread(USER))
    await waitFor(() => expect(result.current).toBe(3))
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')) })
    expect(calls.rpc).toHaveLength(1)
  })

  it('a failed read keeps the number shown; a malformed answer is not a number', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result } = renderHook(() => useChatUnread(USER))
    await waitFor(() => expect(result.current).toBe(3))
    answer.value = { data: null, error: { message: 'down' } }
    await act(async () => { dispatchChatsChanged() })
    expect(result.current).toBe(3)
    answer.value = { data: 'many', error: null }
    await act(async () => { dispatchChatsChanged() })
    expect(result.current).toBe(3)
    answer.value = { data: -2, error: null }
    await act(async () => { dispatchChatsChanged() })
    expect(result.current).toBe(3)
    expect(error).toHaveBeenCalled()
  })

  it('removes the channel and the listeners on unmount', async () => {
    const { unmount } = renderHook(() => useChatUnread(USER))
    await waitFor(() => expect(calls.channels).toHaveLength(1))
    unmount()
    expect(calls.channels[0].removed).toBe(true)
    const before = calls.rpc.length
    await act(async () => { dispatchChatsChanged() })
    expect(calls.rpc).toHaveLength(before)
  })
})
