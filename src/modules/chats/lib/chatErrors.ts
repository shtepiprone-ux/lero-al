import type { ChatError } from '../types'

/**
 * The message keys the chat triggers raise (`raise exception '<key>'`, code `P0001`, migration `*_task1234.sql`), each mapped to the one `ChatError` the caller gets.
 * A key is read only under that code: a database message that happens to equal a key under another code is not one.
 */
const TRIGGER_KEYS: Readonly<Record<string, ChatError>> = {
  chat_not_found: 'not_found',
  chat_own_listing: 'own_listing',
  chat_listing_closed: 'listing_closed',
  chat_read_only: 'read_only',
  chat_rate_limited: 'rate_limited',
  chat_forbidden: 'forbidden',
}

/**
 * The `ChatError` of a failed database call (Task 1234): a trigger's key, a row-level-security or privilege refusal (`42501`) as `forbidden`, a check violation (`23514`) as
 * `validation`, and everything else, an unknown key, an unknown code and no error at all, as `save_failed` (fail closed). The text of the database error is read for the key
 * only and is never returned: it can name tables, columns and policies.
 */
export function chatErrorOf(error: { code?: string | null; message?: string | null } | null | undefined): ChatError {
  const code = error?.code
  if (code === 'P0001') {
    const message = error?.message
    return typeof message === 'string' && Object.hasOwn(TRIGGER_KEYS, message) ? TRIGGER_KEYS[message] : 'save_failed'
  }
  if (code === '42501') return 'forbidden'
  if (code === '23514') return 'validation'
  return 'save_failed'
}
