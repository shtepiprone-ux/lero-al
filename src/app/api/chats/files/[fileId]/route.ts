import { NextResponse, type NextRequest } from 'next/server'
import { requireViewer } from '@/lib/auth/requireViewer'
import { presignMailGet } from '@/lib/media/r2'
import { isUuid } from '@/lib/security/inputs'
import { createClient } from '@/lib/supabase/server'

// GET /api/chats/files/<file id> (Task 1234)
//
// Opens one stored file of a chat for a side of that chat: a redirect to a five-minute signed GET of the private bucket. The browser names the file row only. The row is read under the
// viewer's OWN session, so row-level security decides who may see it (a stranger, the owner before the first message and an anonymous caller get no row); the key comes from the row
// and must sit under `chat/<the row's chat>/`. In this order: the session (404 for anyone who is not signed in, 500 for a failed lookup), the id (404), the row (500, 404), the key
// (404, no R2 call), the signature (500). Every refusal of access is the same 404. The service role is not used. Log lines carry the outcome code only: never a key, a name or an id.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function refuse(status: 404 | 500, error: string): NextResponse {
  if (status === 500) console.error('[chat-file-get]', { outcome: error })
  return NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } })
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ fileId: string }> }) {
  const viewer = await requireViewer()
  if (!viewer.ok) return viewer.reason === 'unauthenticated' ? refuse(404, 'not_found') : refuse(500, 'lookup_failed')
  const { fileId } = await params
  if (!isUuid(fileId)) return refuse(404, 'not_found')

  const db = await createClient()
  const found = await db.from('chat_files').select('chat_id, r2_key').eq('id', fileId).maybeSingle()
  if (found.error) return refuse(500, 'read_failed')
  const row = found.data as { chat_id?: unknown; r2_key?: unknown } | null
  if (!row || typeof row.chat_id !== 'string' || typeof row.r2_key !== 'string') return refuse(404, 'not_found')
  const prefix = `chat/${row.chat_id}/`
  if (!UUID.test(row.chat_id) || !row.r2_key.startsWith(prefix) || !UUID.test(row.r2_key.slice(prefix.length))) return refuse(404, 'not_found')

  let location: string
  try {
    location = await presignMailGet(row.r2_key)
  } catch {
    return refuse(500, 'presign_failed')
  }
  return new NextResponse(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
}
