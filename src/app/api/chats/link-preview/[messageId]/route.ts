import { NextResponse, type NextRequest } from 'next/server'
import { requireViewer } from '@/lib/auth/requireViewer'
import { isUuid } from '@/lib/security/inputs'
import { createClient } from '@/lib/supabase/server'
import { previewUrlOf, type LinkPreview } from '@/modules/chats/lib/messageLinks'

// GET /api/chats/link-preview/<message id>
//
// The stored card (title, description, picture) of the first web address of one chat message. The page was opened once, by the send (`storeLinkPreview`): this route opens no address, counts
// nothing and never takes the service role, so a view tells the owner of the linked site nothing. The browser names the message only: the message and its card are read under the viewer's OWN
// session, so row-level security decides who may see them. In this order: the session (404 for anyone who is not signed in, 500 for a failed lookup), the id (404), the message (500, 404),
// its address (404), the stored row (500). A row is its card, or `preview: null` when the page gave none, kept by the viewer's own browser; without a row, a message younger than 30 seconds
// is `pending` and an older one has no card, neither kept. Log lines carry the outcome code only: never an address, a text or an id.

/** how long after a message its card may still be on the way: the read has a deadline of 6 seconds after the send */
const PENDING_MS = 30_000

function refuse(status: 404 | 500, error: string): NextResponse {
  if (status >= 500) console.error('[chat-link-preview]', { outcome: error })
  return NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } })
}

function answer(body: { preview: LinkPreview | null; pending?: true }, cache: 'private, max-age=3600' | 'no-store'): NextResponse {
  return NextResponse.json(body, { headers: { 'Cache-Control': cache } })
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ messageId: string }> }) {
  const viewer = await requireViewer()
  if (!viewer.ok) return viewer.reason === 'unauthenticated' ? refuse(404, 'not_found') : refuse(500, 'lookup_failed')
  const { messageId } = await params
  if (!isUuid(messageId)) return refuse(404, 'not_found')

  const db = await createClient()
  const found = await db.from('chat_messages').select('kind, body, created_at').eq('id', messageId).maybeSingle()
  if (found.error) return refuse(500, 'read_failed')
  const message = found.data as { kind?: unknown; body?: unknown; created_at?: unknown } | null
  if (message?.kind !== 'text' || typeof message.body !== 'string' || !previewUrlOf(message.body)) return refuse(404, 'not_found')

  const stored = await db.from('chat_link_previews').select('title, description, image').eq('message_id', messageId).maybeSingle()
  if (stored.error) return refuse(500, 'read_failed')
  const card = stored.data as { title: string | null; description: string | null; image: string | null } | null
  if (card) return answer({ preview: card.title === null ? null : { title: card.title, description: card.description, image: card.image } }, 'private, max-age=3600')
  if (Date.now() - Date.parse(String(message.created_at)) < PENDING_MS) return answer({ preview: null, pending: true }, 'no-store')
  return answer({ preview: null }, 'no-store')
}
