import type { ArbitrationStatusValue } from '@/design-system/mantine/badgeTones'
import { createClient } from '@/lib/supabase/server'
import type { ChatNoticeKey } from './chatNotice'
import type { ChatMessageItem } from './chatMessages'
import { readMessagesData, type ChatsRead } from './readChats'

export type { ChatMessageItem } from './chatMessages'
export { CHATS_PER_PAGE } from './readChats'

/** one chat of the list or the open chat: only what the view shows, never an id of another person or a storage key (OWASP Nextjs_Security: only authorized result fields) */
export interface ChatListItem {
  id: string
  title: string
  listingSlug: string | null
  listingStatus: string | null
  hasListing: boolean
  /** the photo of the listing, read for the rows of the list only; none when the person may not read the listing or it has no photo */
  listingPhotoUrl?: string | null
  partnerName: string | null
  partnerCompany: string | null
  partnerAvatarUrl: string | null
  accountDeleted: boolean
  /** when the newest message was written; its text is not sent: the list shows none (owner, 2026-12-23) */
  lastMessageAt: string | null
  lastActivityAt: string
  unread: boolean
  blocked: boolean
  blockedByMe: boolean
  writable: boolean
  box: 'active' | 'archive'
}

/** who wrote a message, as the picture beside it shows them: the name and the stored picture, never an id */
export interface ChatPerson {
  name: string | null
  avatarUrl: string | null
}

/** one arbitration of the open chat (Task 1238) as a side may see it: the reason only of the person's own, never an id of a person */
export interface ArbitrationItem {
  id: string
  status: ArbitrationStatusValue
  mine: boolean
  reason: string | null
  decision: string | null
  createdAt: string
  /** when the decision was given; null until the arbitration is finished */
  decidedAt: string | null
}

export interface SelectedChat {
  chat: ChatListItem
  notice: ChatNoticeKey | null
  messages: ChatMessageItem[]
  hasEarlier: boolean
  /** the signed-in person, for the picture beside their own messages (owner, 2026-12-23) */
  viewer: ChatPerson
  /** oldest first; at most the 10 newest (`chat_arbitration`) */
  arbitrations: ArbitrationItem[]
}

export type MessagesPageData =
  | { failed: true }
  | {
      failed: false
      box: 'active' | 'archive'
      chats: ChatListItem[]
      total: number
      page: number
      perPage: number
      /** the valid, trimmed search the list was filtered by, or '' */
      search: string
      /** `?chat=` was given, valid or not: below 640px the pane shows, and with no `selected` it says "not found" */
      chatGiven: boolean
      selected: SelectedChat | null
      /** the unread chats of the archive, for the `Archive` button of the messages page; 0 on the archive page and when the count cannot be read */
      archiveUnread: number
      /** the instant the page's "… ago" times are counted from, by the server and the browser alike: the server's now, or the newest time shown when the database's clock runs ahead */
      readAt: string
    }

/**
 * Reads what `/<locale>/messages` and `/<locale>/messages/archive` show (Task 1235), with the viewer's own session only, so row-level security decides every row. The read itself is
 * `readMessagesData` (`readChats.ts`), which the chat panel of the listing page shares (Task 1236).
 */
export async function loadMessagesPage(input: ChatsRead): Promise<MessagesPageData> {
  return readMessagesData(await createClient(), input)
}
