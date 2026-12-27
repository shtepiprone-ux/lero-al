import { NextResponse, type NextRequest } from 'next/server'
import { requireViewer } from '@/lib/auth/requireViewer'
import { getMailObject, presignMailGet } from '@/lib/media/r2'
import { isUuid } from '@/lib/security/inputs'
import { createClient } from '@/lib/supabase/server'

// GET /api/chats/files/<file id> (Task 1234)
//
// Opens one stored file of a chat for a side of that chat: a redirect to a five-minute signed GET of the private bucket. The browser names the file row only. The row is read under the
// viewer's OWN session, so row-level security decides who may see it (a stranger, the owner before the first message and an anonymous caller get no row); the key comes from the row
// and must sit under `chat/<the row's chat>/`. In this order: the session (404 for anyone who is not signed in, 500 for a failed lookup), the id (404), the row (500, 404), the key
// (404, no R2 call), the signature (500). Every refusal of access is the same 404. The service role is not used. Log lines carry the outcome code only: never a key, a name or an id.
//
// GET /api/chats/files/<file id>?preview=1 (Task 1245 R1-11, R1-12): the picture the page shows for a file: the bytes of a photo, or for a PDF the drawing of its first page stored under
// `<key>.preview` (404 when there is none). The stored objects say `private, no-store`, so no browser cache keeps them; the page reads each once and holds it in memory. It comes from this
// origin, so the private bucket needs no rule for reading from a page. Same checks in the same order; only a stored photo or PDF type is answered, as a download (a browser opened on the
// address saves it and renders nothing) that no other origin can embed.

/** what the upload route stores as a photo */
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
/** the longest file the upload route stores */
const MAX_PREVIEW_BYTES = 4 * 1024 * 1024

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

function refuse(status: 404 | 500, error: string): NextResponse {
  if (status === 500) console.error('[chat-file-get]', { outcome: error })
  return NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } })
}

async function pictureBytes(key: string, contentType: unknown): Promise<NextResponse> {
  if (contentType === 'application/pdf') return imageResponse(`${key}.preview`, 'image/webp')
  if (typeof contentType !== 'string' || !PHOTO_TYPES.has(contentType)) return refuse(404, 'not_found')
  return imageResponse(key, contentType)
}

async function imageResponse(key: string, contentType: string): Promise<NextResponse> {
  let bytes: Uint8Array | null
  try {
    bytes = await getMailObject(key, MAX_PREVIEW_BYTES)
  } catch {
    return refuse(500, 'read_failed')
  }
  if (!bytes) return refuse(404, 'not_found')
  return new NextResponse(new Uint8Array(bytes), {
    status: 200,
    headers: { 'Content-Type': contentType, 'Content-Disposition': 'attachment', 'Cache-Control': 'private, no-store', 'Cross-Origin-Resource-Policy': 'same-origin' },
  })
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ fileId: string }> }) {
  const viewer = await requireViewer()
  if (!viewer.ok) return viewer.reason === 'unauthenticated' ? refuse(404, 'not_found') : refuse(500, 'lookup_failed')
  const { fileId } = await params
  if (!isUuid(fileId)) return refuse(404, 'not_found')

  const db = await createClient()
  const found = await db.from('chat_files').select('chat_id, r2_key, content_type').eq('id', fileId).maybeSingle()
  if (found.error) return refuse(500, 'read_failed')
  const row = found.data as { chat_id?: unknown; r2_key?: unknown; content_type?: unknown } | null
  if (!row || typeof row.chat_id !== 'string' || typeof row.r2_key !== 'string') return refuse(404, 'not_found')
  const prefix = `chat/${row.chat_id}/`
  if (!UUID.test(row.chat_id) || !row.r2_key.startsWith(prefix) || !UUID.test(row.r2_key.slice(prefix.length))) return refuse(404, 'not_found')
  if (request.nextUrl.searchParams.get('preview') === '1') return pictureBytes(row.r2_key, row.content_type)

  let location: string
  try {
    location = await presignMailGet(row.r2_key)
  } catch {
    return refuse(500, 'presign_failed')
  }
  return new NextResponse(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
}
