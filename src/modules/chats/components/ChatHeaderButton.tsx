'use client'

import { useLocale } from 'next-intl'
import { useChatUnread } from '../hooks/useChatUnread'
import { ChatHeaderButtonView } from './ChatHeaderButtonView'

/** The header's chat icon (Task 1235): the live count of unread chats of the signed-in person, passed to the view; `null` is signed out and counts nothing. */
export function ChatHeaderButton({ userId }: { userId: string | null }) {
  const locale = useLocale()
  const count = useChatUnread(userId)
  return <ChatHeaderButtonView count={count} href={`/${locale}/messages`} />
}
