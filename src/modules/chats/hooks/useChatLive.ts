'use client'

import { useEffect, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'

/**
 * Calls `onChange` when the chats of the signed-in person may have changed (Task 1235 S7, R3-11): one Realtime channel on the INSERT of `chat_messages` with no filter, so a message of
 * any chat counts and the list can put that chat first. Realtime sends an INSERT only to a subscriber whose role can read the row, so a person gets the events of their own chats only; the
 * event is a signal to read the data again, never the data. Delivery is not guaranteed, so `onChange` is also called when the server says it is listening (the first time, which covers
 * what arrived between the page's read and the subscription, and after a lost connection) and when the tab is shown again. The token is set before the channel is made (a channel joins
 * with the token held at that moment). A callback that changes on each render is read through a ref, so it never re-opens the channel.
 */
export function useChatLive(userId: string, onChange: () => void): void {
  const callback = useRef(onChange)
  useEffect(() => {
    callback.current = onChange
  }, [onChange])

  useEffect(() => {
    const supabase = createClient()
    let cancelled = false
    let channel: ReturnType<typeof supabase.channel> | null = null

    const join = async () => {
      await supabase.realtime.setAuth()
      if (cancelled) return
      channel = supabase
        .channel(`chat-live:user:${userId}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, () => { callback.current() })
        .on('system', {}, (payload: { extension?: unknown; status?: unknown }) => {
          if (payload?.extension === 'postgres_changes' && payload.status === 'ok') callback.current()
        })
        .subscribe()
    }
    void join()

    const onVisible = () => {
      if (document.visibilityState === 'visible') callback.current()
    }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      cancelled = true
      if (channel) void supabase.removeChannel(channel)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [userId])
}
