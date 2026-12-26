/**
 * Task 1236 R1 (A4): the chat panel of the listing page mounts `useChatLive` again after each closing. realtime-js hands back an existing channel of the same
 * topic, and one that is still leaving is never joined again, so each mount takes a topic of its own and its live signal is not lost.
 */
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const realtime = vi.hoisted(() => ({ topics: [] as string[] }))
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    const channel = { on: () => channel, subscribe: () => channel }
    return { realtime: { setAuth: async () => {} }, channel: (topic: string) => { realtime.topics.push(topic); return channel }, removeChannel: vi.fn() }
  },
}))

import { useChatLive } from '../useChatLive'

afterEach(() => cleanup())

describe('useChatLive', () => {
  it('each mount joins a topic of its own, of the same person', async () => {
    const first = renderHook(() => useChatLive('person-1', () => {}))
    await waitFor(() => expect(realtime.topics).toHaveLength(1))
    first.unmount()
    renderHook(() => useChatLive('person-1', () => {}))
    await waitFor(() => expect(realtime.topics).toHaveLength(2))
    expect(new Set(realtime.topics).size).toBe(2)
    expect(realtime.topics.every((topic) => topic.startsWith('chat-live:user:person-1:'))).toBe(true)
  })
})
