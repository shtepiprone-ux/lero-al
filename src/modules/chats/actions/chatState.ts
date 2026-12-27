'use server'

import { requireViewer } from '@/lib/auth/requireViewer'
import { isUuid } from '@/lib/security/inputs'
import { createClient } from '@/lib/supabase/server'
import { chatErrorOf } from '../lib/chatErrors'
import type { ChatError } from '../types'

type Answer = { ok: true } | { error: ChatError }
type Database = Awaited<ReturnType<typeof createClient>>
type ReadPatch = { last_read_at: string; marked_unread: false } | { marked_unread: true } | { archived_at: string | null }

/**
 * The viewer, the database client and the chat id of a state action, or the answer that refuses it. Every action here is a public POST endpoint: the session and the id are
 * checked before the database is reached, and the request then runs under the viewer's own session, so row-level security decides which chats the viewer is a side of.
 */
async function begin(chatId: unknown): Promise<{ userId: string; db: Database; chatId: string } | { refused: Answer }> {
  const viewer = await requireViewer()
  if (!viewer.ok) return { refused: { error: viewer.reason === 'unauthenticated' ? 'forbidden' : 'save_failed' } }
  if (!isUuid(chatId)) return { refused: { error: 'validation' } }
  return { userId: viewer.userId, db: await createClient(), chatId }
}

type Started = { userId: string; db: Database; chatId: string }

/**
 * Changes the viewer's own read row of a chat. The row is made when it is missing (an insert that ignores a duplicate, so a parallel call is no failure), then updated by the chat
 * AND the viewer: an upsert would also write the key columns, which the column grant does not allow. A chat the viewer is not a side of is refused by the policy of the insert
 * (`forbidden`); an update that changes no row is `forbidden` too, never a success.
 */
async function writeReadState({ db, userId, chatId }: Started, patch: ReadPatch): Promise<Answer> {
  const made = await db.from('chat_reads').upsert({ chat_id: chatId, user_id: userId }, { onConflict: 'chat_id,user_id', ignoreDuplicates: true })
  if (made.error) return { error: chatErrorOf(made.error) }
  const changed = await db.from('chat_reads').update(patch).eq('chat_id', chatId).eq('user_id', userId).select('chat_id')
  if (changed.error) return { error: chatErrorOf(changed.error) }
  return Array.isArray(changed.data) && changed.data.length > 0 ? { ok: true } : { error: 'forbidden' }
}

/**
 * Sets the block of a chat: `blocked_by` is the viewer (block) or null (unblock). The database sets `blocked_at` and holds the rest: only a side may update, a chat blocked by the
 * other side is not updated at all, and `blocked_by` may be nobody but the updating side (O1234-10: only the person who blocked unblocks). An update that changes no row is
 * `forbidden`; it reveals nothing about a chat the viewer is not a side of.
 */
async function writeBlock({ db, userId, chatId }: Started, block: boolean): Promise<Answer> {
  const update = db.from('chats').update({ blocked_by: block ? userId : null }).eq('id', chatId)
  const changed = await (block ? update : update.eq('blocked_by', userId)).select('id')
  if (changed.error) return { error: chatErrorOf(changed.error) }
  return Array.isArray(changed.data) && changed.data.length > 0 ? { ok: true } : { error: 'forbidden' }
}

/**
 * The time of the chat's newest message as the database wrote it (Task 1235 R3-2). A message is unread when it is later than `last_read_at`, and a chat stays archived while
 * `archived_at` is not earlier than its newest message, so both take the database's clock: this server's clock may run behind it, and a message read at once then stayed unread.
 * The database's string is passed on with its microseconds. A chat with no message, or one the viewer is not a side of (row-level security answers no row), has no such time: the
 * app's time is written then, and the policy of `chat_reads` refuses a viewer who is no side.
 */
async function newestMessageTime({ db, chatId }: Started): Promise<{ at: string } | { refused: Answer }> {
  const newest = await db.from('chat_messages').select('created_at').eq('chat_id', chatId).order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (newest.error) return { refused: { error: chatErrorOf(newest.error) } }
  const at = (newest.data as { created_at?: unknown } | null)?.created_at
  return { at: typeof at === 'string' ? at : new Date().toISOString() }
}

// Each action below calls `begin` itself, so the session check is visible in the action (the scanner of `serverEntryGuards.test.ts` reads one level of helper).

/** the chat is read up to its newest message, and a mark "unread" is cleared (O1234-10: the yellow dot goes when the chat is opened) */
export async function markChatRead(chatId: string): Promise<Answer> {
  const start = await begin(chatId)
  if ('refused' in start) return start.refused
  const newest = await newestMessageTime(start)
  if ('refused' in newest) return newest.refused
  return writeReadState(start, { last_read_at: newest.at, marked_unread: false })
}

/** the viewer marks the chat unread (O1234-10): the dot shows as for a new chat until it is opened */
export async function markChatUnread(chatId: string): Promise<Answer> {
  const start = await begin(chatId)
  if ('refused' in start) return start.refused
  return writeReadState(start, { marked_unread: true })
}

/** the viewer moves the chat to their archive by hand (O1234-10) */
export async function archiveChat(chatId: string): Promise<Answer> {
  const start = await begin(chatId)
  if ('refused' in start) return start.refused
  const newest = await newestMessageTime(start)
  if ('refused' in newest) return newest.refused
  return writeReadState(start, { archived_at: newest.at })
}

/** the viewer takes the chat out of their archive */
export async function unarchiveChat(chatId: string): Promise<Answer> {
  const start = await begin(chatId)
  if ('refused' in start) return start.refused
  return writeReadState(start, { archived_at: null })
}

/** the viewer blocks the chat: it is read only for both sides, and only the viewer unblocks it (O1234-10) */
export async function blockChat(chatId: string): Promise<Answer> {
  const start = await begin(chatId)
  if ('refused' in start) return start.refused
  return writeBlock(start, true)
}

/** the viewer unblocks a chat they blocked */
export async function unblockChat(chatId: string): Promise<Answer> {
  const start = await begin(chatId)
  if ('refused' in start) return start.refused
  return writeBlock(start, false)
}
