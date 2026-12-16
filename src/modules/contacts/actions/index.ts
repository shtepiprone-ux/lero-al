'use server'

import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { createAdminClient } from '@/lib/supabase/admin'
import { checkStaff } from '@/lib/auth/staff'
import { deleteMailFolder } from '@/lib/media/r2'
import { isPlainEmail } from '@/lib/security/inputs'
import { sendContactInquiryReply } from '@/modules/notifications/lib/emails/contactInquiry'
import { getSentMessageId, type ThreadingHeaders } from '@/modules/notifications/lib/emails/send'
import type { ContactStatus } from '@/types/database'

// ── Topic → mailbox routing ───────────────────────────────────────────────────
//
// Env: CONTACT_SUPPORT_EMAIL, CONTACT_SALES_EMAIL
// Both fall back to CONTACT_SUPPORT_EMAIL if unset.

type MailboxKey = 'support' | 'sales'

const TOPIC_MAILBOX: Record<string, MailboxKey> = {
  general:     'support',
  sales:       'sales',
  support:     'support',
  partnership: 'sales',
  press:       'sales',
  other:       'support',
}

const VALID_TOPICS = new Set(Object.keys(TOPIC_MAILBOX))

function resolveMailbox(mailboxKey: MailboxKey): string | null {
  const supportEmail = process.env.CONTACT_SUPPORT_EMAIL
  const salesEmail   = process.env.CONTACT_SALES_EMAIL ?? supportEmail
  if (mailboxKey === 'sales') return salesEmail ?? null
  return supportEmail ?? null
}

// ── Rate limit ────────────────────────────────────────────────────────────────

const RATE_LIMIT_MAX = 5
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000

// Task 923 R67 (b): the limit never fails open. A request with no address at all used to skip the check ("never limited") and a failed count read as zero, so an
// attacker who hid the address, or a database hiccup, removed the limit. Requests without an address now share ONE bucket (the rows stored with no address) with the
// same limit, and a count that cannot be read refuses the request.
// Task 1044: only form rows count. Mail received at support@ / sales@ is stored with no address too, and must never fill the bucket of the visitors whose address is unknown.
async function isRateLimited(ip: string): Promise<boolean> {
  const db = createAdminClient()
  const since = new Date(Date.now() - RATE_LIMIT_WINDOW_MS).toISOString()
  const base = db
    .from('contact_inquiries')
    .select('id', { count: 'exact', head: true })
    .eq('source', 'form')
  const scoped = ip === 'unknown' ? base.is('requester_ip', null) : base.eq('requester_ip', ip)
  const { count, error } = await scoped.gte('created_at', since)
  if (error || count === null || count === undefined) {
    console.error('[contact-inquiry] rate limit count failed: refusing', { code: error?.code })
    return true
  }
  return count >= RATE_LIMIT_MAX
}

// ── Action ────────────────────────────────────────────────────────────────────

export interface SubmitContactInquiryInput {
  topic: string
  customSubject?: string
  name: string
  email: string
  message: string
}

export async function submitContactInquiry(
  input: SubmitContactInquiryInput,
): Promise<{ error?: 'rate_limited' | 'validation' | 'save_failed' | 'no_mailbox' | 'mailbox_unverified' | 'email_transient' }> {
  // Validate. The types are erased at runtime: a caller can send a number, an object or nothing (Task 923 Revision 7), and that must be "validation", not a crash.
  if (!input || [input.topic, input.name, input.email, input.message].some((v) => typeof v !== 'string')) return { error: 'validation' }
  if (input.customSubject !== undefined && input.customSubject !== null && typeof input.customSubject !== 'string') return { error: 'validation' }

  const topic = input.topic.trim()
  if (!VALID_TOPICS.has(topic)) return { error: 'validation' }

  const name    = input.name.trim().slice(0, 200)
  const email   = input.email.trim().toLowerCase()
  const message = input.message.trim().slice(0, 5000)
  const customSubject = input.customSubject?.trim().slice(0, 200) ?? null

  if (!name || !email || !message || message.length < 20) return { error: 'validation' }
  // One plain address: it becomes the Reply-To of a message to our staff, and must not carry a second recipient or a header (it used to be cut at 200
  // characters, which could turn a long address into a different, valid one; now a too-long address is refused).
  if (!isPlainEmail(email)) return { error: 'validation' }
  if (topic === 'other' && !customSubject) return { error: 'validation' }

  // Rate limit by IP
  const hdrs = await headers()
  const ip = hdrs.get('x-forwarded-for')?.split(',')[0]?.trim()
           ?? hdrs.get('x-real-ip')
           ?? 'unknown'

  if (await isRateLimited(ip)) return { error: 'rate_limited' }

  // Derive target mailbox
  const mailboxKey   = TOPIC_MAILBOX[topic] ?? 'support'
  const targetMailbox = resolveMailbox(mailboxKey)
  if (!targetMailbox) {
    console.error('[contact-inquiry] target mailbox env var not set', { mailboxKey })
    return { error: 'no_mailbox' }
  }

  const db = createAdminClient()

  const { error: insertError } = await db.from('contact_inquiries').insert({
    source: 'form',
    topic,
    custom_subject: customSubject,
    name,
    email,
    message,
    target_mailbox: targetMailbox,
    requester_ip: ip === 'unknown' ? null : ip,
    status: 'new',
  })

  if (insertError) {
    console.error('[contact-inquiry] insert failed', insertError)
    return { error: 'save_failed' }
  }

  // Task 1044 (Task 1045, O1044-1): no staff e-mail. Staff read every message in the admin panel, so a saved message is a success.
  return {}
}

// ── Admin actions ─────────────────────────────────────────────────────────────

const VALID_STATUSES: ContactStatus[] = ['new', 'in_progress', 'closed']

async function assertAdminOrModerator(): Promise<string | null> {
  // one guard for every staff action (Task 923 R71 (k)): a blocked, deactivated, deleted or missing account, or a failed lookup, is not staff
  // Task 923 R75: a moderator needs the `inquiries.manage` key; an administrator holds every key
  const staff = await checkStaff({ permission: 'inquiries.manage' })
  return staff.ok ? staff.userId : null
}

export async function updateInquiryStatus(
  inquiryId: string,
  status: string,
): Promise<{ error?: string }> {
  const actorId = await assertAdminOrModerator()
  if (!actorId) return { error: 'forbidden' }
  if (!VALID_STATUSES.includes(status as ContactStatus)) return { error: 'invalid_status' }

  const db = createAdminClient()
  const { error } = await db
    .from('contact_inquiries')
    .update({
      status,
      handled_by: actorId,
      handled_at: new Date().toISOString(),
    })
    .eq('id', inquiryId)

  if (error) {
    console.error('[contact-inquiry] status update failed', error)
    return { error: 'save_failed' }
  }
  return {}
}

export async function sendInquiryReply(
  inquiryId: string,
  body: string,
): Promise<{
  error?: 'forbidden' | 'validation' | 'not_found' | 'save_failed' | 'reply_email_failed'
  reply?: {
    id: string
    inquiry_id: string
    body: string
    created_at: string
    replied_by: string
    replier: { name: string | null } | null
  }
}> {
  const actorId = await assertAdminOrModerator()
  if (!actorId) return { error: 'forbidden' }

  const trimmedBody = body.trim()
  if (!trimmedBody || trimmedBody.length < 5) return { error: 'validation' }

  const db = createAdminClient()

  // Load inquiry to get target_mailbox, email, topic, custom_subject
  const { data: inquiry, error: fetchError } = await db
    .from('contact_inquiries')
    .select('id, email, topic, custom_subject, target_mailbox, source, message_id')
    .eq('id', inquiryId)
    .single()

  if (fetchError || !inquiry) return { error: 'not_found' }

  // Task 1044 AC11: the thread's stored message ids, oldest first (the inquiry's own, then its replies' of both directions), so the customer's mail program groups
  // this reply with the conversation and the customer's answer names an id we know. A failed read sends the reply without threading headers.
  const { data: threadRows } = await db
    .from('contact_inquiry_replies')
    .select('message_id, created_at')
    .eq('inquiry_id', inquiryId)
    .order('created_at', { ascending: true })
  const threadIds = [inquiry.message_id, ...(threadRows ?? []).map((r) => r.message_id)].filter((id): id is string => typeof id === 'string' && id.length > 0)
  const headers: ThreadingHeaders | undefined = threadIds.length > 0
    ? { 'In-Reply-To': threadIds[threadIds.length - 1], References: threadIds.slice(-20).join(' ') }
    : undefined

  // Insert reply record and return the inserted row
  const { data: insertedRows, error: insertError } = await db
    .from('contact_inquiry_replies')
    .insert({
      inquiry_id: inquiryId,
      replied_by: actorId,
      body: trimmedBody,
    })
    .select('id, inquiry_id, body, created_at, replied_by')

  if (insertError || !insertedRows?.[0]) {
    console.error('[contact-inquiry] reply insert failed', insertError)
    return { error: 'save_failed' }
  }

  const insertedRow = insertedRows[0]

  // Update inquiry: increment reply_count, set handled_by/handled_at, move to in_progress if still new
  const { data: current } = await db
    .from('contact_inquiries')
    .select('status, reply_count')
    .eq('id', inquiryId)
    .single()

  await db.from('contact_inquiries').update({
    reply_count: (current?.reply_count ?? 0) + 1,
    handled_by: actorId,
    handled_at: new Date().toISOString(),
    ...(current?.status === 'new' ? { status: 'in_progress' } : {}),
  }).eq('id', inquiryId)

  // Fetch replier name for the returned reply shape
  const { data: actor } = await db.from('users').select('name').eq('id', actorId).single()

  const newReply = {
    id: insertedRow.id,
    inquiry_id: insertedRow.inquiry_id,
    body: insertedRow.body,
    created_at: insertedRow.created_at,
    replied_by: insertedRow.replied_by,
    replier: { name: actor?.name ?? null },
  }

  // Send reply email — DB write succeeded; email failure surfaces to caller
  const displaySubject =
    inquiry.topic === 'other' && inquiry.custom_subject
      ? inquiry.custom_subject
      : inquiry.topic

  const replyEmailResult = await sendContactInquiryReply({
    to: inquiry.email,
    fromMailbox: inquiry.target_mailbox,
    displaySubject,
    replyBody: trimmedBody,
    locale: 'sq', // Albanian-only policy (Task 251)
    // Task 1044 AC11: an inquiry that came by mail is answered as "Re: <its subject>"; a form inquiry keeps the template's subject
    ...(inquiry.source === 'email' && inquiry.custom_subject ? { subject: `Re: ${inquiry.custom_subject}` } : {}),
    ...(headers ? { headers } : {}),
  })

  if (!replyEmailResult.ok) {
    console.error('[contact-inquiry] reply email failed after DB write', {
      inquiryId,
      reason: replyEmailResult.reason,
    })
    return { error: 'reply_email_failed', reply: newReply }
  }

  // Task 1044 AC11: the id Resend gave the sent reply is stored, so the customer's answer can join this inquiry; a failed read leaves it empty and the reply stays sent
  if (replyEmailResult.id) {
    const sentMessageId = await getSentMessageId(replyEmailResult.id)
    if (sentMessageId) {
      const { error: idError } = await db.from('contact_inquiry_replies').update({ message_id: sentMessageId }).eq('id', insertedRow.id)
      if (idError) console.error('[contact-inquiry] the sent message id was not stored', { code: idError.code })
    }
  }

  return { reply: newReply }
}

const CONVERSATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** a name that says what failed and never what it held: a storage error may carry a key or an address in its text */
function failureCode(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown'
}

/**
 * Task 1048 (O1048-1, O1048-2): an administrator deletes a conversation of the Support or Sales page with every reply and every file under its folder of the mail bucket.
 * The order matters: the role first (a Server Action is a public POST entry point; only an active administrator passes, a moderator with `inquiries.manage` does not), then the
 * id, then the folder (a failure leaves the row, so a second try finishes), then the row (its replies go with it, `ON DELETE CASCADE`), then the folder once more (an answer received
 * meanwhile put its files before its row); a failure of that last step is logged and does not change the answer, the row is gone and Task 1049's daily job deletes a folder without
 * a conversation. No log line holds a key, an address, a name or a text.
 */
export async function deleteInquiry(
  inquiryId: string,
): Promise<{ error?: 'forbidden' | 'validation' | 'not_found' | 'delete_failed' }> {
  const staff = await checkStaff({ adminOnly: true })
  if (!staff.ok) return { error: 'forbidden' }
  if (typeof inquiryId !== 'string' || !CONVERSATION_ID.test(inquiryId)) return { error: 'validation' }

  try {
    await deleteMailFolder(inquiryId)
  } catch (error) {
    console.error('[contact-inquiry] conversation delete failed', { step: 'folder', code: failureCode(error) })
    return { error: 'delete_failed' }
  }

  const { data: deleted, error: rowError } = await createAdminClient()
    .from('contact_inquiries')
    .delete()
    .eq('id', inquiryId)
    .select('id')
  if (rowError) {
    console.error('[contact-inquiry] conversation delete failed', { step: 'row', code: rowError.code })
    return { error: 'delete_failed' }
  }
  if (deleted && deleted.length > 0) {
    console.info('[contact-inquiry] conversation deleted', { inquiryId, actorId: staff.userId })
  }

  try {
    await deleteMailFolder(inquiryId)
  } catch (error) {
    console.error('[contact-inquiry] conversation folder left after the row was deleted', { step: 'folder_after_row', code: failureCode(error) })
  }

  revalidatePath('/[locale]/admin/inquiries/support', 'page')
  revalidatePath('/[locale]/admin/inquiries/sales', 'page')
  return deleted && deleted.length > 0 ? {} : { error: 'not_found' }
}
