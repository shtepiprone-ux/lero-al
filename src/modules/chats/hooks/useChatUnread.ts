'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useResetOnChange } from '@/hooks/useStateFromProp'
import { CHATS_CHANGED_EVENT, isOpenChat } from '../lib/chatsChanged'

/**
 * The number of the person's unread chats, for the header icon (Task 1235). `userId` is the live session's id, passed by the caller (`null` is signed out: 0, no query, no channel).
 * The count is one call of `chat_unread_count` through the browser client, so row-level security decides which chats it counts. It is read again on an INSERT of `chat_messages`
 * (Realtime delivers it only to a reader the policy allows), on the window event the pages dispatch after a mark, archive or block, and when the tab is shown again.
 * A failed or malformed answer keeps the number shown; an answer for a person who has since signed out is dropped.
 */
export function useChatUnread(userId: string | null): number {
  const [count, setCount] = useState(0)

  // Signing out empties the number in the render that sees it: a later sign-in never shows the previous person's count.
  useResetOnChange(userId, () => {
    if (userId === null) setCount(0)
  })

  const userIdRef = useRef(userId)
  useEffect(() => {
    userIdRef.current = userId
  }, [userId])

  // Applies the answer after the read, never synchronously, so an effect can start it.
  const read = useCallback((forUser: string): Promise<void> => (
    Promise.resolve(createClient().rpc('chat_unread_count')).then(({ data, error }) => {
      if (forUser !== userIdRef.current) return
      if (error || typeof data !== 'number' || !Number.isInteger(data) || data < 0) {
        console.error('[chats] unread count failed')
        return
      }
      setCount(data)
    })
  ), [])

  useEffect(() => {
    if (!userId) return
    void read(userId)

    const supabase = createClient()
    let cancelled = false
    let channel: ReturnType<typeof supabase.channel> | null = null

    // A channel joins with the token the Realtime client holds at that moment, and the policy of `chat_messages` is checked with the role in it: the token is set first (as `useNotifications`).
    const join = async () => {
      await supabase.realtime.setAuth()
      if (cancelled) return
      channel = supabase
        .channel(`chat-unread:user:${userId}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, (payload: { new?: { chat_id?: unknown } }) => {
          // a message of the chat on the screen is being read: counting it here would light the icon until the page's mark lands
          if (!isOpenChat(payload?.new?.chat_id)) void read(userId)
        })
        .subscribe()
    }
    void join()

    const onChanged = () => { void read(userId) }
    const onVisible = () => {
      if (document.visibilityState === 'visible') void read(userId)
    }
    window.addEventListener(CHATS_CHANGED_EVENT, onChanged)
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      cancelled = true
      if (channel) void supabase.removeChannel(channel)
      window.removeEventListener(CHATS_CHANGED_EVENT, onChanged)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [userId, read])

  return count
}
