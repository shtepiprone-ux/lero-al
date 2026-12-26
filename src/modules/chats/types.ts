/**
 * The shapes of the chat tables (Task 1234), as the database holds them. The key of a stored file (`chat_files.r2_key`) never leaves the server, so `ChatFile` has none:
 * a file is opened through `/api/chats/files/<file id>`, which checks the row under the viewer's own session and signs the address.
 */

/** the answer of an action or a route when it refuses: a fixed code, never the text of a database error */
export type ChatError = 'not_found' | 'own_listing' | 'listing_closed' | 'read_only' | 'rate_limited' | 'forbidden' | 'validation' | 'save_failed'

export interface Chat {
  id: string
  /** null when the listing was deleted (O1234-12) */
  listing_id: string | null
  /** the listing's title at the time the chat was made, kept when the listing goes */
  listing_title: string
  /** null when the account was deleted (O1234-13) */
  owner_id: string | null
  visitor_id: string | null
  created_at: string
  last_activity_at: string
  /** null until the visitor's first message: the owner reads nothing before it (O1234-8) */
  first_message_at: string | null
  /** the person who blocked the chat; only that person unblocks (O1234-10) */
  blocked_by: string | null
  blocked_at: string | null
}

export interface ChatMessage {
  id: string
  chat_id: string
  /** null when the sender's account was deleted */
  sender_id: string | null
  kind: 'text' | 'file'
  /** the text of a `text` message; empty for a `file` message */
  body: string
  created_at: string
}

export interface ChatFile {
  id: string
  message_id: string
  chat_id: string
  filename: string
  content_type: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp'
  size: number
}
