import { isUuid } from '@/lib/security/inputs'
import { createClient } from '@/lib/supabase/server'
import { chatNotice, type ChatNoticeKey } from './chatNotice'
import { MESSAGE_COLUMNS, MESSAGES_PER_READ, messageItemOf, type ChatMessageItem, type MessageRow } from './chatMessages'

export type { ChatMessageItem } from './chatMessages'

/** the rows of one page of the list, as the page shows them */
export const CHATS_PER_PAGE = 30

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

export interface SelectedChat {
  chat: ChatListItem
  notice: ChatNoticeKey | null
  messages: ChatMessageItem[]
  hasEarlier: boolean
  /** the signed-in person, for the picture beside their own messages (owner, 2026-12-23) */
  viewer: ChatPerson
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

interface InboxRow {
  id: string
  listing_id: string | null
  listing_title: string
  listing_slug: string | null
  listing_status: string | null
  last_activity_at: string
  blocked: boolean
  blocked_by_me: boolean
  writable: boolean
  partner_name: string | null
  partner_company_name: string | null
  partner_avatar_url: string | null
  partner_account_deleted: boolean
  last_message_at: string | null
  unread: boolean
  box: string
  total: number | string
}

/** the photo of each listing: its cover, else its first one. Read with the viewer's own session, so a listing that is not theirs to see gives none; a failed read gives none too. */
async function photosOf(db: Awaited<ReturnType<typeof createClient>>, rows: InboxRow[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.flatMap((row) => row.listing_id ?? []))]
  if (ids.length === 0) return new Map()
  const { data, error } = await db.from('listings').select('id, listing_images(url)').in('id', ids)
    .order('is_cover', { referencedTable: 'listing_images', ascending: false, nullsFirst: false })
    .order('order', { referencedTable: 'listing_images' })
    .limit(1, { referencedTable: 'listing_images' })
  if (error || !Array.isArray(data)) return new Map()
  return new Map((data as { id: string; listing_images: { url: string }[] }[]).flatMap((listing) => (listing.listing_images[0] ? [[listing.id, listing.listing_images[0].url] as const] : [])))
}

function chatItemOf(row: InboxRow): ChatListItem {
  return {
    id: row.id,
    title: row.listing_title,
    listingSlug: row.listing_slug,
    listingStatus: row.listing_status,
    hasListing: row.listing_id !== null,
    partnerName: row.partner_name,
    partnerCompany: row.partner_company_name,
    partnerAvatarUrl: row.partner_avatar_url,
    accountDeleted: row.partner_account_deleted,
    lastMessageAt: row.last_message_at,
    lastActivityAt: row.last_activity_at,
    unread: row.unread,
    blocked: row.blocked,
    blockedByMe: row.blocked_by_me,
    writable: row.writable,
    box: row.box === 'archive' ? 'archive' : 'active',
  }
}

/** the value of a search parameter when it is one string (a list, or none, is not) */
const one = (value: unknown): string | null => (typeof value === 'string' ? value : null)

/** `?page=`: a safe integer of at least 1 whose first row index is a safe integer too; anything else is the first page */
function pageOf(raw: unknown): number {
  const text = one(raw)
  const parsed = text !== null && /^\d+$/.test(text) ? parseInt(text, 10) : 1
  return Number.isSafeInteger(parsed * CHATS_PER_PAGE) ? Math.max(1, parsed) : 1
}

/** `?q=`: trimmed, 2-100 characters, else no search (the database checks the same and raises) */
function searchOf(raw: unknown): string {
  const text = one(raw)?.trim() ?? ''
  const length = Array.from(text).length
  return length >= 2 && length <= 100 ? text : ''
}

/**
 * Reads what `/<locale>/messages` and `/<locale>/messages/archive` show (Task 1235), with the viewer's own session only, so row-level security decides every row (OWASP Multi_Tenant_Security: no
 * RLS-bypassing role on a request path of one person's data). The list is one call of `chat_inbox` for the box (30 rows a page); `chat` is sent only when it is a UUID, and then that chat alone is read,
 * from any box, with its newest messages and their files. A malformed or unknown chat is "given but not found", never a row. A failed read of the list, the chat or the messages is the error state.
 * The photos of the listed chats' listings are one more read with the same session. On the messages page `chat_unread_archive_count` gives the number of unread chats of the archive (R3-3).
 */
export async function loadMessagesPage(input: { box: 'active' | 'archive'; chat?: unknown; q?: unknown; page?: unknown; viewerId: string }): Promise<MessagesPageData> {
  const page = pageOf(input.page)
  const search = searchOf(input.q)
  const chatId = isUuid(input.chat) ? input.chat : null
  const chatGiven = input.chat !== undefined
  const db = await createClient()

  const listRead = await db.rpc('chat_inbox', { p_box: input.box, p_search: search || null, p_chat: null, p_limit: CHATS_PER_PAGE, p_offset: (page - 1) * CHATS_PER_PAGE })
  if (listRead.error || !Array.isArray(listRead.data)) return { failed: true }
  const rows = listRead.data as InboxRow[]

  // the number only decorates a button, so a failed read shows none and leaves the page as it is
  const [countRead, photos] = await Promise.all([input.box === 'active' ? db.rpc('chat_unread_archive_count') : null, photosOf(db, rows)])
  const archiveUnread = countRead && !countRead.error && typeof countRead.data === 'number' ? countRead.data : 0

  let selected: SelectedChat | null = null
  if (chatId) {
    const chatRead = await db.rpc('chat_inbox', { p_box: null, p_search: null, p_chat: chatId, p_limit: 1, p_offset: 0 })
    if (chatRead.error || !Array.isArray(chatRead.data)) return { failed: true }
    const row = (chatRead.data as InboxRow[])[0]
    if (row) {
      const [messageRead, viewerRead] = await Promise.all([
        db.from('chat_messages').select(MESSAGE_COLUMNS).eq('chat_id', chatId).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(MESSAGES_PER_READ + 1),
        // the person's own row and nobody else's: the id is the session's, and row security gives no other row
        db.from('users').select('name, avatar_url').eq('id', input.viewerId).maybeSingle(),
      ])
      if (messageRead.error || !Array.isArray(messageRead.data)) return { failed: true }
      // the picture only marks a message, so a failed read shows none and leaves the chat as it is
      const viewer = viewerRead.error ? null : viewerRead.data
      // the client has no generated types, so it guesses a list for the embedded file; the database gives one object (`MessageRow`)
      const newestFirst = messageRead.data as unknown as MessageRow[]
      const chat = chatItemOf(row)
      selected = {
        chat,
        notice: chatNotice({ writable: chat.writable, blocked: chat.blocked, blockedByMe: chat.blockedByMe, hasListing: chat.hasListing, listingStatus: chat.listingStatus, accountDeleted: chat.accountDeleted }),
        messages: newestFirst.slice(0, MESSAGES_PER_READ).reverse().map((message) => messageItemOf(message, input.viewerId)),
        hasEarlier: newestFirst.length > MESSAGES_PER_READ,
        viewer: { name: viewer?.name ?? null, avatarUrl: viewer?.avatar_url ?? null },
      }
    }
  }

  const chats = rows.map((row) => ({ ...chatItemOf(row), listingPhotoUrl: photos.get(row.listing_id ?? '') ?? null }))
  const shown = [...chats.map((chat) => chat.lastActivityAt), ...(selected?.messages.map((message) => message.createdAt) ?? [])]

  return {
    failed: false,
    box: input.box,
    chats,
    readAt: new Date(Math.max(Date.now(), ...shown.map((time) => Date.parse(time)))).toISOString(),
    total: rows.length > 0 ? Number(rows[0].total) : 0,
    page,
    perPage: CHATS_PER_PAGE,
    search,
    chatGiven,
    selected,
    archiveUnread,
  }
}
