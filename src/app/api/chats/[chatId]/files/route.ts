import { randomUUID } from 'node:crypto'
import { after, NextResponse, type NextRequest } from 'next/server'
import { isSameOriginForm } from '@/lib/auth/sameOriginForm'
import { canonicalAppOrigin } from '@/lib/auth/trustedOrigin'
import { requireViewer } from '@/lib/auth/requireViewer'
import { deleteMailObjects, putMailObject } from '@/lib/media/r2'
import { isUuid } from '@/lib/security/inputs'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { chatErrorOf } from '@/modules/chats/lib/chatErrors'
import { drawPdfPreview } from '@/modules/chats/lib/drawPdfPreview'
import { notifyChatMessage } from '@/modules/chats/lib/notifyChatMessage'
import { redrawPhoto } from '@/modules/chats/lib/redrawPhoto'
import { admitAttachment } from '@/modules/contacts/lib/attachmentPolicy'
import { isListingVisible } from '@/modules/listings/domain/listingSemanticHelpers'
import type { ListingStatus } from '@/types/database'

// POST /api/chats/<chat id>/files (Task 1234), one multipart field `file`: one PDF or photo of a chat, stored in the private bucket under `chat/<chat id>/<uuid>`, then added to the chat
// as a `file` message with its `chat_files` row. A Route Handler and not a Server Action: the body of a Server Action is capped at 1 MB for every action of the site.
// In this order: the origin of the request (500 when the configuration has none, 403 for another site's), the session (401, 500), the chat id (404), whether the chat is writable for the viewer, asked
// of the database (404, 500), the person's attempts of the hour (429, 500; Task 1245), the size by the header (413) and by the body as it is read (413), the form (400), the file's size (413), the file check by its BYTES (415), a photo drawn again without its metadata (415, Task 1245), the bucket (500), the
// file message and its row in ONE database call under the viewer's own session (a refused call deletes the object). The name keeps a safe base and the extension of the detected type.
// A rebuilt PDF is stored `inline`, so it opens in the browser; the top of its first page is drawn and stored beside it under `<key>.preview` (Task 1245 R1-12). No drawing is no preview, never a refusal.
// In the route the service role does one thing, counting the attempt (`consume_rate_limit` is its alone); no table of a chat is read or written with it: the database's policies and triggers decide the side, the state and the limits.
// After the answer of a stored file `notifyChatMessage` asks the database for the other side's bell entry, with the message id alone (Task 1237).
// Log lines carry the outcome code only: never a key, a name or an id.
//
// POST /api/chats/new/files?listing=<listing id> is the first file about a listing (owner, 2026-12-24: a chat with no message is not stored). With the viewer's chat of the listing there by
// now it is the call above; with none, the listing is checked here (readable, active, not the viewer's own, so nothing is stored for a refused one), the route chooses the new chat's id for
// the key, and `chat_start_file` makes the chat, the message and the file row in one call, or none of them. The answer also holds `chatId`.

/** the path segment of a chat that does not exist yet */
const NEW_CHAT = 'new'
/** the longest file, 4 MiB: the check of the table `chat_files` says the same, and with the envelope it stays under the platform's 4.5 MB request limit */
const MAX_FILE_BYTES = 4 * 1024 * 1024
/** the file and the multipart envelope (boundaries and field headers) around it */
const MAX_BODY_BYTES = MAX_FILE_BYTES + 64 * 1024
/** the types `chat_files` holds: a kept file of any other type (a document, a text file, an HEIC picture) is refused */
const ALLOWED_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
/** the longest ASCII fallback name of the `Content-Disposition` header */
const MAX_FALLBACK_NAME = 100
const MAX_NAME_CHARACTERS = 255
/** attempts per person: reading, drawing and storing cost the server, and the database's limit of 20 files an hour counts only what was stored (a refused file costs as much) */
const ATTEMPTS = { bucket: 'chat-file-attempt', windowSeconds: 3600, maxHits: 60 } as const

function refuse(status: 400 | 401 | 404 | 413 | 415 | 429 | 500, error: string): NextResponse {
  return NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } })
}

/** the body of the request, or null as soon as it holds more than `limit` bytes: no more than `limit` bytes are ever kept */
async function readCapped(request: NextRequest, limit: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!request.body) return new Uint8Array(0)
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    total += read.value.byteLength
    if (total > limit) {
      await reader.cancel()
      return null
    }
    chunks.push(read.value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/** the extension of each stored type: the download name ends in it, whatever extension the sender chose (Task 1234 R1-1) */
const EXTENSION_OF_TYPE: Record<string, string> = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' }
/** a character a name keeps: a letter or a number of any script (a bidirectional or a C1 control is neither), a space, a hyphen, an underscore or a period */
const KEPT_CHARACTER = /^[\p{L}\p{N} _.-]$/u

/**
 * the name the row keeps and the download carries: a base of letters, numbers, space, hyphen, underscore and period (no separator, no control, no bidirectional character), then the extension of
 * the DETECTED type, which replaces the sender's last extension or is added when there is none; the two together are at most 255 characters (as the table counts them) and never empty
 */
function cleanName(raw: string, contentType: string): string {
  const extension = EXTENSION_OF_TYPE[contentType] ?? ''
  const kept = Array.from(raw).filter((character) => KEPT_CHARACTER.test(character)).join('').trim()
  const dot = kept.lastIndexOf('.')
  const base = (dot >= 0 ? kept.slice(0, dot) : kept).trim()
  return `${Array.from(base || 'file').slice(0, MAX_NAME_CHARACTERS - extension.length).join('')}${extension}`
}

/**
 * The disposition with the name twice (RFC 6266): `filename` an ASCII fallback (letters, digits, `.`, `_`, `-`, space; any other character `_`; at most 100; empty is `attachment`),
 * `filename*` the UTF-8 bytes percent-encoded except letters, digits and `- _ . ! ~`. `attachment`: a browser downloads the object and never renders it. `inline`: the browser opens it;
 * only for a PDF, which is stored rebuilt without its active content.
 */
function contentDisposition(name: string, kind: 'attachment' | 'inline'): string {
  const fallback = Array.from(name, (character) => (/^[A-Za-z0-9._ -]$/.test(character) ? character : '_')).join('').slice(0, MAX_FALLBACK_NAME) || 'attachment'
  let encoded = ''
  for (const byte of new TextEncoder().encode(name)) {
    const character = String.fromCharCode(byte)
    encoded += /^[A-Za-z0-9\-_.!~]$/.test(character) ? character : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`
  }
  return `${kind}; filename="${fallback}"; filename*=UTF-8''${encoded}`
}

/** deletes the objects a failed row left without one; a failed delete is logged by its outcome only */
async function discard(keys: readonly string[]): Promise<void> {
  try {
    await deleteMailObjects(keys)
  } catch {
    console.error('[chat-file]', { outcome: 'discard_failed' })
  }
}

/** draws and stores the preview of a rebuilt PDF; true when its key may now hold an object. A failure leaves the file without a preview. */
async function storePreview(key: string, pdf: Uint8Array): Promise<boolean> {
  const picture = await drawPdfPreview(pdf)
  if (!picture) return false
  try {
    await putMailObject(key, picture, { contentType: 'image/webp', contentDisposition: 'attachment' })
  } catch {
    console.error('[chat-file]', { outcome: 'preview_failed' })
  }
  return true
}

/** the answer for a database refusal of a row, after the object was discarded */
function refusedRow(error: { code?: string | null; message?: string | null }): NextResponse {
  const code = chatErrorOf(error)
  if (code === 'rate_limited') return refuse(429, code)
  if (code === 'forbidden' || code === 'not_found' || code === 'read_only' || code === 'listing_closed' || code === 'own_listing') return refuse(404, 'not_found')
  if (code === 'validation') return refuse(400, code)
  console.error('[chat-file]', { outcome: 'row_failed' })
  return refuse(500, 'save_failed')
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ chatId: string }> }) {
  // a request of another site may not post a file as the viewer: the canonical origin of the configuration (none: fail closed), then Sec-Fetch-Site, else the Origin header (Task 1234 R1-3),
  // before the session is read, as `src/app/auth/confirm-email/route.ts`
  const origin = canonicalAppOrigin()
  if (!origin) return new NextResponse(null, { status: 500 })
  if (!isSameOriginForm(request, origin)) return new NextResponse(null, { status: 403 })
  const viewer = await requireViewer()
  if (!viewer.ok) return viewer.reason === 'unauthenticated' ? refuse(401, 'unauthenticated') : refuse(500, 'lookup_failed')
  const { chatId: rawChatId } = await params
  const isNew = rawChatId === NEW_CHAT
  const listingId = isNew ? request.nextUrl.searchParams.get('listing') : null
  if (isNew ? !isUuid(listingId) : !isUuid(rawChatId)) return refuse(404, 'not_found')

  const db = await createClient()
  // the table's check compares the key with `chat_id::text`, which is lower case
  let chatId = rawChatId.toLowerCase()
  /** the listing whose chat this file makes; null when the chat is there */
  let startsFor: string | null = null
  if (isNew) {
    const found = await db.from('chats').select('id').eq('listing_id', listingId).eq('visitor_id', viewer.userId).maybeSingle()
    if (found.error) return refuse(500, 'check_failed')
    if (found.data) chatId = (found.data as { id: string }).id
    else {
      const read = await db.from('listings').select('user_id, status').eq('id', listingId).maybeSingle()
      if (read.error) return refuse(500, 'check_failed')
      const listing = read.data as { user_id: string; status: ListingStatus } | null
      if (!listing || !isListingVisible(listing.status) || listing.user_id === viewer.userId) return refuse(404, 'not_found')
      startsFor = listingId
      chatId = randomUUID()
    }
  }
  if (!startsFor) {
    const writable = await db.rpc('chat_writable', { p_chat: chatId })
    if (writable.error) return refuse(500, 'check_failed')
    if (writable.data !== true) return refuse(404, 'not_found')
  }

  // counted before the body is read; a limiter that cannot answer refuses (fail closed)
  const attempt = await createAdminClient().rpc('consume_rate_limit', { bucket: ATTEMPTS.bucket, subject: viewer.userId, window_seconds: ATTEMPTS.windowSeconds, max_hits: ATTEMPTS.maxHits })
  if (attempt.error) {
    console.error('[chat-file]', { outcome: 'limit_failed' })
    return refuse(500, 'check_failed')
  }
  if (attempt.data !== true) return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': String(ATTEMPTS.windowSeconds) } })

  const declared = request.headers.get('content-length')
  if (declared !== null) {
    const length = Number(declared)
    if (!Number.isFinite(length) || length < 0) return refuse(400, 'invalid_length')
    if (length > MAX_BODY_BYTES) return refuse(413, 'too_large')
  }
  const body = await readCapped(request, MAX_BODY_BYTES)
  if (body === null) return refuse(413, 'too_large')

  let form: FormData
  try {
    form = await new Response(body, { headers: { 'content-type': request.headers.get('content-type') ?? '' } }).formData()
  } catch {
    return refuse(400, 'invalid_body')
  }
  const names = [...form.keys()]
  const file = form.get('file')
  if (names.length !== 1 || names[0] !== 'file' || !(file instanceof File)) return refuse(400, 'invalid_body')
  if (file.size > MAX_FILE_BYTES) return refuse(413, 'too_large')

  let admission: Awaited<ReturnType<typeof admitAttachment>>
  try {
    admission = await admitAttachment(new Uint8Array(await file.arrayBuffer()), file.name)
  } catch {
    console.error('[chat-file]', { outcome: 'check_failed' })
    return refuse(500, 'check_failed')
  }
  if (!admission.kept || !ALLOWED_TYPES.has(admission.contentType)) return refuse(415, 'unsupported_type')
  // a PDF comes rebuilt from the file check; a photo is drawn again here, whoever sent it
  const bytes = admission.contentType === 'application/pdf' ? admission.bytes : await redrawPhoto(admission.bytes, admission.contentType)
  if (!bytes) return refuse(415, 'unsupported_type')
  if (bytes.length > MAX_FILE_BYTES) return refuse(413, 'too_large')

  const name = cleanName(file.name, admission.contentType)
  const key = `chat/${chatId}/${randomUUID()}`
  const isPdf = admission.contentType === 'application/pdf'
  try {
    await putMailObject(key, bytes, { contentType: admission.contentType, contentDisposition: contentDisposition(name, isPdf ? 'inline' : 'attachment') })
  } catch {
    console.error('[chat-file]', { outcome: 'upload_failed' })
    return refuse(500, 'upload_failed')
  }
  const previewKey = `${key}.preview`
  const stored = isPdf && (await storePreview(previewKey, bytes)) ? [key, previewKey] : [key]

  // the file message and its `chat_files` row are ONE call of the database function `chat_send_file`, one transaction: a refused row rolls the message back with it (Task 1234 R1-2).
  // For a new chat `chat_start_file` makes the chat in that same transaction. Each function runs with the viewer's own rights and takes the sender from `auth.uid()`: the route sends none.
  const row = { p_r2_key: key, p_filename: name, p_content_type: admission.contentType, p_size: bytes.length }
  const sent = startsFor
    ? await db.rpc('chat_start_file', { p_listing_id: startsFor, p_chat_id: chatId, ...row })
    : await db.rpc('chat_send_file', { p_chat_id: chatId, ...row })
  if (sent.error) {
    await discard(stored)
    return refusedRow(sent.error)
  }
  if (typeof sent.data !== 'string' || !isUuid(sent.data)) {
    await discard(stored)
    console.error('[chat-file]', { outcome: 'row_failed' })
    return refuse(500, 'save_failed')
  }
  const messageId = sent.data
  after(() => notifyChatMessage(messageId))
  return NextResponse.json({ messageId, ...(isNew && { chatId }) }, { headers: { 'Cache-Control': 'no-store' } })
}
