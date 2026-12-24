/** the key of the one notice a read-only chat shows (`chats.notice_<key>`) */
export type ChatNoticeKey = 'blocked_by_me' | 'blocked_by_other' | 'listing_deleted' | 'account_deleted' | 'listing_closed' | 'read_only'

export interface ChatNoticeInput {
  /** the database's answer (`chat_writable`): a writable chat has no notice, whatever the other fields say */
  writable: boolean
  blocked: boolean
  blockedByMe: boolean
  /** false when the listing was deleted (O1234-12) */
  hasListing: boolean
  /** the listing's status; null when the listing is gone or the person cannot read it */
  listingStatus: string | null
  /** the other side's account was deleted (O1234-13) */
  accountDeleted: boolean
}

/** the statuses of a listing that no longer takes messages: the same four the database's `chat_writable` refuses */
const CLOSED_STATUSES: ReadonlySet<string> = new Set(['sold', 'rented', 'archived', 'expired'])

export const isClosedForChat = (listingStatus: string): boolean => CLOSED_STATUSES.has(listingStatus)

/**
 * The one reason a chat is read only, in a fixed order (Task 1235): blocked by the person, blocked by the other side, the listing deleted, the other account deleted, the listing
 * closed or unreadable, and `read_only` when the database says "not writable" and nothing above names why. The first reason that holds wins, so two reasons at once show the earlier one.
 */
export function chatNotice(chat: ChatNoticeInput): ChatNoticeKey | null {
  if (chat.writable) return null
  if (chat.blocked && chat.blockedByMe) return 'blocked_by_me'
  if (chat.blocked) return 'blocked_by_other'
  if (!chat.hasListing) return 'listing_deleted'
  if (chat.accountDeleted) return 'account_deleted'
  if (chat.listingStatus === null || isClosedForChat(chat.listingStatus)) return 'listing_closed'
  return 'read_only'
}
