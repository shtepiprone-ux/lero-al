import { isUuid } from '@/lib/security/inputs'
import { sniffImageType } from '@/lib/uploads/imageSniff'

/** the longest file, 4 MiB: the route `/api/chats/<id>/files` and the table `chat_files` say the same, so a larger file is refused before it is sent */
export const MAX_CHAT_FILE_BYTES = 4 * 1024 * 1024

/** the fixed message key of a refused file (`chats.error_<key>`): the text of the server's answer is never shown */
export type ChatFileError = 'forbidden' | 'not_found' | 'too_large' | 'unsupported_type' | 'rate_limited' | 'file_failed'

const STATUS_KEYS: Readonly<Record<number, ChatFileError>> = {
  401: 'forbidden',
  403: 'forbidden',
  404: 'not_found',
  413: 'too_large',
  415: 'unsupported_type',
  429: 'rate_limited',
}

/** the first bytes that tell a photo type (`sniffImageType`) */
const SIGNATURE_BYTES = 12

/**
 * A photo is made again as the large version of a listing photo (1920 px, 0.5 MB, WebP, else JPEG), so the GPS position a phone writes into it never reaches the other side (Task 1245, owner
 * decision 2026-12-23); any other file is sent as it was chosen. The BYTES tell a photo: `file.type` follows the name, and a photo named `plan.pdf` would leave with its metadata. A photo that
 * cannot be made again throws. The library is loaded when the first photo is sent.
 */
async function withoutMetadata(file: File): Promise<File> {
  const type = sniffImageType(await file.slice(0, SIGNATURE_BYTES).arrayBuffer())
  if (!type) return file
  const { compressPhoto, FULL_MAX_SIDE, FULL_MAX_SIZE_MB } = await import('@/lib/uploads/compressPhoto')
  // the library refuses a file whose declared type is not an image
  const photo = new File([file], file.name, { type })
  let sent = await compressPhoto(photo, 'image/webp', FULL_MAX_SIDE, FULL_MAX_SIZE_MB)
  if (sent.type !== 'image/webp') sent = await compressPhoto(photo, 'image/jpeg', FULL_MAX_SIDE, FULL_MAX_SIZE_MB)
  if (sent.size === 0) throw new Error('empty photo')
  return sent
}

/**
 * Posts one file to the chat (Task 1235): one same-origin `fetch` of a `FormData` with the one field `file` to the route of Task 1234. A photo is made again first; the size of what
 * is sent and the id are checked before the request, so a file that the route would refuse costs none. The route decides the side, the state, the type (by its bytes) and the limits; each status comes back as one fixed key; any other status and a network failure are `file_failed`,
 * which asks for the file again: unlike the text of a message, a file is not kept in the composer.
 * With `{ listingId }` it is the first file about a listing with no chat yet (owner, 2026-12-24): the route makes the chat with it and answers its id.
 */
export async function sendChatFile(target: string | { listingId: string }, file: File): Promise<{ ok: true; chatId?: string } | { error: ChatFileError }> {
  const starts = typeof target !== 'string'
  const id = typeof target === 'string' ? target : target.listingId
  if (file.size === 0 || !isUuid(id)) return { error: 'file_failed' }
  try {
    const sent = await withoutMetadata(file)
    if (sent.size > MAX_CHAT_FILE_BYTES) return { error: 'too_large' }
    const body = new FormData()
    // the library may answer a blob: the name is given here
    body.append('file', sent, file.name)
    const response = await fetch(starts ? `/api/chats/new/files?listing=${id}` : `/api/chats/${id}/files`, { method: 'POST', body, credentials: 'same-origin' })
    if (response.status !== 200) return { error: STATUS_KEYS[response.status] ?? 'file_failed' }
    if (!starts) return { ok: true }
    const { chatId } = (await response.json()) as { chatId?: unknown }
    return isUuid(chatId) ? { ok: true, chatId } : { error: 'file_failed' }
  } catch {
    return { error: 'file_failed' }
  }
}
