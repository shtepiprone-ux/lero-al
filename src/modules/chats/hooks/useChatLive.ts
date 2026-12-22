'use client'

import { useEffect, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'

/**
 * Calls `onInsert` when a message is added to the open chat (Task 1235): one Realtime channel on `chat_messages` with `chat_id=eq.<id>`. Realtime sends an INSERT only to a subscriber
 * whose role can read the row, so a person who is no side of the chat gets none. The token is set before the channel is made (a channel joins with the token held at that moment).
 * `null` listens to nothing. A callback that changes on each render is read through a ref, so it never re-opens the channel.
 */
export function useChatLive(chatId: string | null, onInsert: () => void): void {
  const callback = useRef(onInsert)
  useEffect(() => {
    callback.current = onInsert
  }, [onInsert])

  useEffect(() => {
    if (!chatId) return
    const supabase = createClient()
    let cancelled = false
    let channel: ReturnType<typeof supabase.channel> | null = null

    const join = async () => {
      await supabase.realtime.setAuth()
      if (cancelled) return
      channel = supabase
        .channel(`chat-live:${chatId}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `chat_id=eq.${chatId}` }, () => { callback.current() })
        .subscribe()
    }
    void join()

    return () => {
      cancelled = true
      if (channel) void supabase.removeChannel(channel)
    }
  }, [chatId])
}
