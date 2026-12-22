import { isUuid } from '@/lib/security/inputs'

/** the longest file, 4 MiB: the route `/api/chats/<id>/files` and the table `chat_files` say the same, so a larger file is refused before it is sent */
export const MAX_CHAT_FILE_BYTES = 4 * 1024 * 1024

/** the fixed message key of a refused file (`chats.error_<key>`): the text of the server's answer is never shown */
export type ChatFileError = 'forbidden' | 'not_found' | 'too_large' | 'unsupported_type' | 'rate_limited' | 'save_failed'

const STATUS_KEYS: Readonly<Record<number, ChatFileError>> = {
  401: 'forbidden',
  403: 'forbidden',
  404: 'not_found',
  413: 'too_large',
  415: 'unsupported_type',
  429: 'rate_limited',
}

/**
 * Posts one file to the chat (Task 1235): one same-origin `fetch` of a `FormData` with the one field `file` to the route of Task 1234. The size and the chat id are checked first, so a file that
 * the route would refuse costs no request. The route decides the side, the state, the type (by its bytes) and the limits; each status comes back as one fixed key and a network failure is `save_failed`.
 */
export async function sendChatFile(chatId: string, file: File): Promise<{ ok: true } | { error: ChatFileError }> {
  if (file.size > MAX_CHAT_FILE_BYTES) return { error: 'too_large' }
  if (file.size === 0 || !isUuid(chatId)) return { error: 'save_failed' }
  const body = new FormData()
  body.append('file', file)
  try {
    const response = await fetch(`/api/chats/${chatId}/files`, { method: 'POST', body, credentials: 'same-origin' })
    if (response.status === 200) return { ok: true }
    return { error: STATUS_KEYS[response.status] ?? 'save_failed' }
  } catch {
    return { error: 'save_failed' }
  }
}
