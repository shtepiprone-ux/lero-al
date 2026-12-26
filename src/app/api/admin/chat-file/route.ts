import { NextResponse, type NextRequest } from 'next/server'
import { checkStaff } from '@/lib/auth/staff'
import { presignMailGet } from '@/lib/media/r2'
import { isUuid } from '@/lib/security/inputs'
import { createAdminClient } from '@/lib/supabase/admin'

// GET /api/admin/chat-file?file=<id> (Task 1238)
//
// Opens one stored file of a chat for staff with `page.arbitration`: a redirect to a five-minute signed GET of the private bucket. The browser names the file row only; the key comes
// from the row and must sit under `chat/<the row's chat>/`. In this order: the staff check (401, 403), the query (400), the row (500, 404), the key (404), the `file` event in
// `chat_staff_events` (500, nothing is signed without it), the signature (500). The sides of a chat use `/api/chats/files/<id>`, under their own session. Log lines carry the outcome
// code only: never a key, a name or an id.

function refuse(status: 400 | 401 | 403 | 404 | 500, error: string): NextResponse {
  if (status === 500) console.error('[admin-chat-file]', { outcome: error })
  return NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } })
}

export async function GET(request: NextRequest) {
  const staff = await checkStaff({ permission: 'page.arbitration' })
  if (!staff.ok) return refuse(staff.reason === 'unauthenticated' ? 401 : 403, staff.reason)

  const params = request.nextUrl.searchParams
  const fileId = params.get('file')
  if ([...params.keys()].length !== 1 || !isUuid(fileId)) return refuse(400, 'invalid_query')

  const db = createAdminClient()
  const found = await db.from('chat_files').select('chat_id, r2_key').eq('id', fileId).maybeSingle()
  if (found.error) return refuse(500, 'read_failed')
  const row = found.data as { chat_id?: unknown; r2_key?: unknown } | null
  if (!row || !isUuid(row.chat_id) || typeof row.r2_key !== 'string') return refuse(404, 'not_found')
  const prefix = `chat/${row.chat_id}/`
  if (!row.r2_key.startsWith(prefix) || !isUuid(row.r2_key.slice(prefix.length))) return refuse(404, 'not_found')

  const event = await db.from('chat_staff_events').insert({ chat_id: row.chat_id, actor_id: staff.userId, action: 'file', file_id: fileId })
  if (event.error) return refuse(500, 'event_failed')

  let location: string
  try {
    location = await presignMailGet(row.r2_key)
  } catch {
    return refuse(500, 'presign_failed')
  }
  return new NextResponse(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
}
