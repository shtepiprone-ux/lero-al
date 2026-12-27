'use server'

import { revalidatePath } from 'next/cache'
import { after } from 'next/server'
import { checkStaff } from '@/lib/auth/staff'
import { isUuid } from '@/lib/security/inputs'
import { createAdminClient } from '@/lib/supabase/admin'
import { earlierMessages, MESSAGE_COLUMNS, MESSAGES_PER_READ, type MessageRow } from '@/modules/chats/lib/chatMessages'
import { notifyArbitration } from '@/modules/chats/lib/notifyArbitration'
import type { ArbitrationStatusValue } from '@/design-system/mantine/badgeTones'

/** the longest decision, in characters; the table's check says the same */
const MAX_DECISION = 2000
/** the newest arbitrations of one chat the staff dialog shows */
const TICKETS_PER_CHAT = 50
/** a stored time as the database writes it; it goes into a filter, so nothing else is accepted */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/

export type ChatSide = 'visitor' | 'owner'

export interface ArbitrationTicket {
  id: string
  status: ArbitrationStatusValue
  reason: string
  decision: string | null
  startedBy: ChatSide | null
  createdAt: string
}

export interface ArbitrationChatMessage {
  id: string
  kind: 'text' | 'file'
  body: string
  side: ChatSide | null
  createdAt: string
  file: { id: string; filename: string } | null
}

export interface ArbitrationChatData {
  chat: { id: string; listingTitle: string; visitorName: string | null; ownerName: string | null }
  /** oldest first */
  tickets: ArbitrationTicket[]
  /** oldest first */
  messages: ArbitrationChatMessage[]
  hasEarlier: boolean
}

export type OpenArbitrationChatResult = ({ ok: true } & ArbitrationChatData) | { error: 'forbidden' | 'validation' | 'not_found' | 'failed' }
export type SetArbitrationStatusResult = { ok: true } | { error: 'forbidden' | 'validation' | 'own_chat' | 'moved' | 'failed' }

/** the side a person's id is of this chat; an id that is gone is of no side */
function sideOf(chat: { visitor_id: string | null; owner_id: string | null }, personId: string | null): ChatSide | null {
  if (personId === null) return null
  if (personId === chat.visitor_id) return 'visitor'
  return personId === chat.owner_id ? 'owner' : null
}

function logOutcome(outcome: string) {
  console.error('[admin-arbitration]', { outcome })
}

/** the refusals of `chat_arbitration_set` as fixed codes; no database text is returned */
function stepErrorOf({ code, message }: { code?: string | null; message?: string | null }): 'own_chat' | 'validation' | 'failed' {
  if (code === 'P0001' && message === 'arbitration_own_chat') return 'own_chat'
  return code === '23514' ? 'validation' : 'failed'
}

/**
 * A chat as staff with `page.arbitration` see it (Task 1238): its sides' names, its arbitrations and a read of its messages. The staff check and the input come first, then the chat
 * row, then the `read` event in `chat_staff_events`; only after the event is stored is any content of the chat read, and without the event there is no answer. The service role reads,
 * because staff are no side of the chat. No id of a person is returned.
 */
export async function openArbitrationChat(input: { chatId: string; before?: { id: string; createdAt: string } }): Promise<OpenArbitrationChatResult> {
  const staff = await checkStaff({ permission: 'page.arbitration' })
  if (!staff.ok) return { error: 'forbidden' }
  const fields = input as { chatId?: unknown; before?: unknown } | null | undefined
  const chatId = fields?.chatId
  if (!isUuid(chatId)) return { error: 'validation' }
  let before: { id: string; createdAt: string } | null = null
  if (fields?.before !== undefined) {
    const mark = fields.before as { id?: unknown; createdAt?: unknown } | null
    if (!isUuid(mark?.id) || typeof mark?.createdAt !== 'string' || !TIMESTAMP.test(mark.createdAt)) return { error: 'validation' }
    before = { id: mark.id, createdAt: mark.createdAt }
  }

  const db = createAdminClient()
  const found = await db.from('chats').select('id, listing_title, owner_id, visitor_id').eq('id', chatId).maybeSingle()
  if (found.error) {
    logOutcome('chat_read_failed')
    return { error: 'failed' }
  }
  const chat = found.data as { id: string; listing_title: string; owner_id: string | null; visitor_id: string | null } | null
  if (!chat) return { error: 'not_found' }

  const event = await db.from('chat_staff_events').insert({ chat_id: chatId, actor_id: staff.userId, action: 'read' })
  if (event.error) {
    logOutcome('event_failed')
    return { error: 'failed' }
  }

  const sideIds = [chat.owner_id, chat.visitor_id].filter((id): id is string => id !== null)
  const [messageRead, ticketRead, nameRead] = await Promise.all([
    before
      ? earlierMessages(db, chatId, before)
      : db.from('chat_messages').select(MESSAGE_COLUMNS).eq('chat_id', chatId).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(MESSAGES_PER_READ + 1),
    db.from('chat_arbitrations').select('id, started_by, reason, status, decision, created_at').eq('chat_id', chatId).order('created_at', { ascending: false }).limit(TICKETS_PER_CHAT),
    db.from('users').select('id, name').in('id', sideIds),
  ])
  if (messageRead.error || !messageRead.data || ticketRead.error || !ticketRead.data || nameRead.error || !nameRead.data) {
    logOutcome('content_read_failed')
    return { error: 'failed' }
  }

  const names = new Map((nameRead.data as { id: string; name: string | null }[]).map((person) => [person.id, person.name]))
  const nameOf = (id: string | null) => (id === null ? null : names.get(id) ?? null)
  const rows = messageRead.data as unknown as MessageRow[]
  const tickets = ticketRead.data as { id: string; started_by: string | null; reason: string; status: ArbitrationStatusValue; decision: string | null; created_at: string }[]
  return {
    ok: true,
    chat: { id: chat.id, listingTitle: chat.listing_title, visitorName: nameOf(chat.visitor_id), ownerName: nameOf(chat.owner_id) },
    tickets: tickets.map((item) => ({ id: item.id, status: item.status, reason: item.reason, decision: item.decision, startedBy: sideOf(chat, item.started_by), createdAt: item.created_at })).reverse(),
    messages: rows.slice(0, MESSAGES_PER_READ).map((row) => ({
      id: row.id,
      kind: row.kind === 'file' ? 'file' as const : 'text' as const,
      body: row.body,
      side: sideOf(chat, row.sender_id),
      createdAt: row.created_at,
      file: row.chat_files ? { id: row.chat_files.id, filename: row.chat_files.filename } : null,
    })).reverse(),
    hasEarlier: rows.length > MESSAGES_PER_READ,
  }
}

/**
 * Moves an arbitration on (Task 1238): taken for review, or finished with a decision. `chat_arbitration_set` gets the id of the person this call checked, never one the browser
 * sent; it refuses a staff member who is a side of the chat and moves nothing that is not at the step before. Both sides are told by the bell after the answer.
 */
export async function setArbitrationStatus(input: { arbitrationId: string; status: 'in_review' | 'done'; decision?: string }): Promise<SetArbitrationStatusResult> {
  const staff = await checkStaff({ permission: 'page.arbitration' })
  if (!staff.ok) return { error: 'forbidden' }
  const fields = input as { arbitrationId?: unknown; status?: unknown; decision?: unknown } | null | undefined
  const arbitrationId = fields?.arbitrationId
  const status = fields?.status
  if (!isUuid(arbitrationId) || (status !== 'in_review' && status !== 'done')) return { error: 'validation' }
  let decision: string | null = null
  if (status === 'done') {
    decision = typeof fields?.decision === 'string' ? fields.decision.trim() : ''
    // more than 2 UTF-16 units for each allowed character is over the limit whatever it holds, so only a text up to that is split into characters and counted
    if (decision.length === 0 || decision.length > 2 * MAX_DECISION || Array.from(decision).length > MAX_DECISION) return { error: 'validation' }
  }

  const db = createAdminClient()
  const moved = await db.rpc('chat_arbitration_set', { p_arbitration: arbitrationId, p_actor: staff.userId, p_status: status, p_decision: decision })
  if (moved.error) {
    const refusal = stepErrorOf(moved.error)
    if (refusal === 'failed') logOutcome('set_failed')
    return { error: refusal }
  }
  const row = (moved.data as { chat_id: string; listing_title: string; owner_id: string | null; visitor_id: string | null }[] | null)?.[0]
  if (!row) return { error: 'moved' }

  revalidatePath('/[locale]/admin/arbitration', 'page')
  after(() => notifyArbitration({ chatId: row.chat_id, listingTitle: row.listing_title, userIds: [row.visitor_id, row.owner_id] }, status))
  return { ok: true }
}
