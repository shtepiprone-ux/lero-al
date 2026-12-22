import { NextResponse, type NextRequest } from 'next/server'
import { requireViewer } from '@/lib/auth/requireViewer'
import { isUuid } from '@/lib/security/inputs'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import { readLinkPreview } from '@/modules/chats/lib/linkPreview'
import { previewUrlOf } from '@/modules/chats/lib/messageLinks'

// GET /api/chats/link-preview/<message id>
//
// The card (title, description, picture) of the first web address of one chat message. The browser names the message only, never an address: the message is read under the viewer's OWN session,
// so row-level security decides who may see it, and the address comes from its text. In this order: the session (404 for anyone who is not signed in, 500 for a failed lookup), the id (404),
// the message (500, 404), its address (404), the limit per person (503 when it cannot answer, 429), the page. A page that cannot be read is `preview: null`. The service role is used for the
// limiter only (`consume_rate_limit` is granted to nobody else). Log lines carry the outcome code only: never an address, a text or an id.

const LIMIT = { bucket: 'chat-link-preview-10m', window_seconds: 600, max_hits: 120 }

function refuse(status: 404 | 429 | 500 | 503, error: string): NextResponse {
  if (status >= 500) console.error('[chat-link-preview]', { outcome: error })
  return NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } })
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ messageId: string }> }) {
  const viewer = await requireViewer()
  if (!viewer.ok) return viewer.reason === 'unauthenticated' ? refuse(404, 'not_found') : refuse(500, 'lookup_failed')
  const { messageId } = await params
  if (!isUuid(messageId)) return refuse(404, 'not_found')

  const db = await createClient()
  const found = await db.from('chat_messages').select('kind, body').eq('id', messageId).maybeSingle()
  if (found.error) return refuse(500, 'read_failed')
  const row = found.data as { kind?: unknown; body?: unknown } | null
  const url = row?.kind === 'text' && typeof row.body === 'string' ? previewUrlOf(row.body) : null
  if (!url) return refuse(404, 'not_found')

  const limit = await createAdminClient().rpc('consume_rate_limit', { ...LIMIT, subject: viewer.userId })
  if (limit.error) return refuse(503, 'limiter_failed')
  if (limit.data !== true) return refuse(429, 'rate_limited')

  return NextResponse.json({ preview: await readLinkPreview(url) }, { headers: { 'Cache-Control': 'private, max-age=3600' } })
}
