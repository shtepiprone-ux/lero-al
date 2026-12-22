/**
 * useChatUnread (Task 1235 AC8) — the number of unread chats of the header icon.
 *  - signed out (no user id): 0, no query, no channel (T6; the count of a person never stays after sign-out);
 *  - signed in: one `rpc('chat_unread_count')` through the BROWSER client, then again on an INSERT of `chat_messages` (Realtime; `setAuth` runs before the channel is made, as `useNotifications`),
 *    on the window event the pages dispatch after a mark, archive or block, and when the tab is shown again;
 *  - a failed or malformed answer keeps the number shown; a sign-out empties it at once; the channels are removed on unmount and when the person changes;
 *  - R5-1 (AC21): a second, PRIVATE channel `chat-reads:user:<id>` hears the database's signal that the person read a chat elsewhere: the count is read again and the window event
 *    `lero:chats-read-elsewhere` is dispatched, on the broadcast `read` and on every `SUBSCRIBED` after the first (a signal lost with the connection), never on the first.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

type Listener = { type: string; filter: unknown; handler: (payload?: unknown) => void }
type Channel = { name: string; options: unknown; listeners: Listener[]; status: ((status: string) => void) | null; removed: boolean; chain: unknown }

const calls = vi.hoisted(() => ({
  rpc: [] as string[],
  order: [] as string[],
  channels: [] as Channel[],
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
    channel: (name: string, options?: unknown) => {
      calls.order.push(`channel:${name}`)
      const entry: Channel = { name, options, listeners: [], status: null, removed: false, chain: null }
      calls.channels.push(entry)
      const chain = {
        on: (type: string, filter: unknown, handler: (payload?: unknown) => void) => { entry.listeners.push({ type, filter, handler }); return chain },
        subscribe: (status?: (status: string) => void) => { entry.status = status ?? null; return chain },
      }
      entry.chain = chain
      return chain
    },
    removeChannel: (channel: unknown) => { for (const entry of calls.channels) if (entry.chain === channel) entry.removed = true },
  }),
}))

import { useChatUnread } from '../useChatUnread'
import { CHATS_CHANGED_EVENT, dispatchChatsChanged, holdOpenChat } from '../../lib/chatsChanged'

const USER = '11111111-1111-4111-8111-111111111111'
const CHAT = '33333333-3333-4333-8333-333333333333'
const OTHER_CHAT = '44444444-4444-4444-8444-444444444444'
const OTHER_USER = '22222222-2222-4222-8222-222222222222'
const COUNT = `chat-unread:user:${USER}`
const SIGNAL = `chat-reads:user:${USER}`

/** the channels made with this topic, oldest first */
const named = (name: string) => calls.channels.filter((channel) => channel.name === name)
/** the one channel of the topic, or a failure */
function only(name: string): Channel {
  const found = named(name)
  expect(found, `one channel ${name}`).toHaveLength(1)
  return found[0]
}
/** a new message, as the channel of `chat_messages` reports it */
const inserted = (payload?: unknown) => only(COUNT).listeners[0].handler(payload)
/** the window event the pages of this tab hear for a chat read on another device */
function heardElsewhere() {
  const heard = vi.fn()
  window.addEventListener('lero:chats-read-elsewhere', heard)
  return { heard, stop: () => window.removeEventListener('lero:chats-read-elsewhere', heard) }
}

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
    await waitFor(() => expect(named(COUNT)).toHaveLength(1))
    rerender({ id: null })
    expect(result.current).toBe(0)
    await waitFor(() => expect(only(COUNT).removed).toBe(true))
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
    await waitFor(() => expect(named(COUNT)).toHaveLength(1))
    expect(calls.order.indexOf('setAuth')).toBeGreaterThanOrEqual(0)
    expect(calls.order.indexOf('setAuth')).toBeLessThan(calls.order.indexOf(`channel:${COUNT}`))
    // one listener of the changes, and one of the server's word that it listens to the database
    expect(only(COUNT).listeners.map(({ type }) => type)).toEqual(['postgres_changes', 'system'])
    expect(only(COUNT).listeners[0].filter).toMatchObject({ event: 'INSERT', schema: 'public', table: 'chat_messages' })
  })

  it('[1235-UNREAD-READY] reads the count again when the server says it listens to the database, and for no other system message', async () => {
    const { result } = renderHook(() => useChatUnread(USER))
    await waitFor(() => expect(result.current).toBe(3))
    await waitFor(() => expect(named(COUNT)).toHaveLength(1))
    const system = only(COUNT).listeners.find(({ type }) => type === 'system')
    expect(system, 'a system listener').toBeDefined()
    await act(async () => {
      system!.handler({ extension: 'postgres_changes', status: 'error' })
      system!.handler({ extension: 'broadcast', status: 'ok' })
    })
    expect(calls.rpc).toHaveLength(1)
    // a message of the moment between SUBSCRIBED and this word is never delivered: the read finds it
    answer.value = { data: 4, error: null }
    await act(async () => { system!.handler({ extension: 'postgres_changes', status: 'ok' }) })
    await waitFor(() => expect(result.current).toBe(4))
    expect(calls.rpc).toHaveLength(2)
  })

  it('reads again on an INSERT, on the window event and when the tab is shown again', async () => {
    const { result } = renderHook(() => useChatUnread(USER))
    await waitFor(() => expect(result.current).toBe(3))
    answer.value = { data: 4, error: null }
    await act(async () => { inserted() })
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
    await waitFor(() => expect(named(COUNT)).toHaveLength(1))
    const release = holdOpenChat(CHAT)
    await act(async () => { inserted({ new: { chat_id: CHAT } }) })
    expect(calls.rpc).toHaveLength(1)
    await act(async () => { inserted({ new: { chat_id: OTHER_CHAT } }) })
    expect(calls.rpc).toHaveLength(2)
    release()
    await act(async () => { inserted({ new: { chat_id: CHAT } }) })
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
    await waitFor(() => expect(named(COUNT)).toHaveLength(1))
    unmount()
    expect(only(COUNT).removed).toBe(true)
    const before = calls.rpc.length
    await act(async () => { dispatchChatsChanged() })
    expect(calls.rpc).toHaveLength(before)
  })
})

describe('useChatUnread — a chat read on another device (R5-1, AC21)', () => {
  it('[1235-READ-SIGNAL-JOIN] joins the person\'s own private topic after setAuth, for the broadcast `read` only', async () => {
    renderHook(() => useChatUnread(USER))
    await waitFor(() => expect(named(SIGNAL)).toHaveLength(1))
    expect(calls.order.indexOf('setAuth')).toBeGreaterThanOrEqual(0)
    expect(calls.order.indexOf('setAuth')).toBeLessThan(calls.order.indexOf(`channel:${SIGNAL}`))
    expect(only(SIGNAL).options).toEqual({ config: { private: true } })
    expect(only(SIGNAL).listeners.map(({ type, filter }) => ({ type, filter }))).toEqual([{ type: 'broadcast', filter: { event: 'read' } }])
  })

  it('[1235-READ-SIGNAL-COUNT] the signal reads the count again and tells the pages of the tab, the open chat held or not', async () => {
    const { result } = renderHook(() => useChatUnread(USER))
    await waitFor(() => expect(result.current).toBe(3))
    await waitFor(() => expect(named(SIGNAL)).toHaveLength(1))
    const { heard, stop } = heardElsewhere()
    const release = holdOpenChat(CHAT)
    answer.value = { data: 2, error: null }
    await act(async () => { only(SIGNAL).listeners[0].handler({ event: 'read', payload: { id: 'signal' } }) })
    await waitFor(() => expect(result.current).toBe(2))
    expect(calls.rpc).toHaveLength(2)
    expect(heard).toHaveBeenCalledTimes(1)
    release()
    stop()
  })

  it('[1235-READ-SIGNAL-REJOIN] reads again on each SUBSCRIBED after the first, never on the first or on another status', async () => {
    renderHook(() => useChatUnread(USER))
    await waitFor(() => expect(named(SIGNAL)).toHaveLength(1))
    const { heard, stop } = heardElsewhere()
    const status = only(SIGNAL).status
    expect(status, 'the channel is subscribed with a status callback').not.toBeNull()
    await act(async () => { status?.('SUBSCRIBED') })
    expect(calls.rpc).toHaveLength(1)
    expect(heard).not.toHaveBeenCalled()
    await act(async () => { status?.('CHANNEL_ERROR') })
    await act(async () => { status?.('TIMED_OUT') })
    await act(async () => { status?.('CLOSED') })
    expect(calls.rpc).toHaveLength(1)
    await act(async () => { status?.('SUBSCRIBED') })
    expect(calls.rpc).toHaveLength(2)
    expect(heard).toHaveBeenCalledTimes(1)
    await act(async () => { status?.('SUBSCRIBED') })
    expect(calls.rpc).toHaveLength(3)
    expect(heard).toHaveBeenCalledTimes(2)
    stop()
  })

  it('[1235-READ-SIGNAL-CLOSE] removes the private channel when the person changes, signs out or the hook leaves', async () => {
    const { rerender, unmount } = renderHook(({ id }: { id: string | null }) => useChatUnread(id), { initialProps: { id: USER as string | null } })
    await waitFor(() => expect(named(SIGNAL)).toHaveLength(1))
    rerender({ id: OTHER_USER })
    expect(only(SIGNAL).removed).toBe(true)
    await waitFor(() => expect(named(`chat-reads:user:${OTHER_USER}`)).toHaveLength(1))
    expect(only(`chat-reads:user:${OTHER_USER}`).removed).toBe(false)
    rerender({ id: null })
    expect(only(`chat-reads:user:${OTHER_USER}`).removed).toBe(true)
    rerender({ id: USER })
    await waitFor(() => expect(named(SIGNAL)).toHaveLength(2))
    unmount()
    expect(named(SIGNAL)[1].removed).toBe(true)
  })
})
