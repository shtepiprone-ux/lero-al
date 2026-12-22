/**
 * The message shapes and the one mapping from a database row to what the view shows (Task 1235). No server-only import is here, so the page's server read and the browser read of earlier
 * messages use the same columns and the same mapping, and no sender id, owner id or storage key leaves either path.
 */

/** the newest messages the open chat starts with, and the size of each read of earlier ones; one more is read to know whether earlier messages exist */
export const MESSAGES_PER_READ = 50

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
