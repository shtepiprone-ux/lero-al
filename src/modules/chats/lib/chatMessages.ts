/**
 * The message shapes and the one mapping from a database row to what the view shows (Task 1235). No server-only import is here, so the page's server read and the browser read of earlier
 * messages use the same columns and the same mapping, and no sender id, owner id or storage key leaves either path.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { quoteFilterValue } from '@/lib/postgrest/escape'

/** the newest messages the open chat starts with, and the size of each read of earlier ones (owner, 2026-12-22: they load by themselves, 20 at a time); one more is read to know whether earlier messages exist */
export const MESSAGES_PER_READ = 20

/** the columns of a message read and of its file row; the storage key is not among them */
export const MESSAGE_COLUMNS = 'id, chat_id, sender_id, kind, body, created_at, chat_files(id, filename, content_type, size)'

export interface ChatMessageItem {
  id: string
  kind: 'text' | 'file'
  body: string
  mine: boolean
  createdAt: string
  file: { id: string; filename: string; contentType: string; size: number } | null
}

export interface MessageRow {
  id: string
  sender_id: string | null
  kind: string
  body: string
  created_at: string
  /** one object or none, not a list: `chat_files.message_id` is unique, so the database embeds the file as a to-one row */
  chat_files: { id: string; filename: string; content_type: string; size: number } | null
}

/**
 * The read of the messages before `oldest`, newest first, one more than a read shows, so it is known whether still earlier ones exist. The time alone is no cursor: `created_at` is the start
 * of the database transaction, so the messages of one request share it, and `created_at <` would leave out those at the edge of a read. The id decides between them, here and in the page's
 * first read, which orders by both.
 */
export function earlierMessages(db: Pick<SupabaseClient, 'from'>, chatId: string, oldest: Pick<ChatMessageItem, 'id' | 'createdAt'>) {
  return db
    .from('chat_messages')
    .select(MESSAGE_COLUMNS)
    .eq('chat_id', chatId)
    .or(`created_at.lt.${quoteFilterValue(oldest.createdAt)},and(created_at.eq.${quoteFilterValue(oldest.createdAt)},id.lt.${quoteFilterValue(oldest.id)})`)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(MESSAGES_PER_READ + 1)
}

/** one message row of the database as the view shows it; `mine` is decided here, so no sender id leaves */
export function messageItemOf(row: MessageRow, viewerId: string): ChatMessageItem {
  const file = row.chat_files
  return {
    id: row.id,
    kind: row.kind === 'file' ? 'file' : 'text',
    body: row.body,
    mine: row.sender_id === viewerId,
    createdAt: row.created_at,
    file: file ? { id: file.id, filename: file.filename, contentType: file.content_type, size: file.size } : null,
  }
}
