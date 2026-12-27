// @vitest-environment node
/**
 * Task 1234 AC5: the message keys the chat triggers raise, and the Postgres codes the policies and checks raise, map to one `ChatError`.
 * No database text reaches the caller: an unknown key, an unknown code, a key under the wrong code and a missing error are `save_failed` (OWASP Authorization Decisions and Output
 * Handling: "Fail closed").
 */
import { describe, expect, it } from 'vitest'
import { chatErrorOf } from '../chatErrors'

describe('chatErrorOf', () => {
  it.each([
    ['chat_not_found', 'not_found'],
    ['chat_own_listing', 'own_listing'],
    ['chat_listing_closed', 'listing_closed'],
    ['chat_read_only', 'read_only'],
    ['chat_rate_limited', 'rate_limited'],
    ['chat_forbidden', 'forbidden'],
  ])('maps the trigger key %s to %s', (message, expected) => {
    expect(chatErrorOf({ code: 'P0001', message })).toBe(expected)
  })

  it('maps a row-level-security refusal (42501) to forbidden and a check violation (23514) to validation', () => {
    expect(chatErrorOf({ code: '42501', message: 'new row violates row-level security policy for table "chat_messages"' })).toBe('forbidden')
    expect(chatErrorOf({ code: '23514', message: 'new row for relation "chat_messages" violates check constraint "chat_messages_check"' })).toBe('validation')
  })

  it('maps an unknown key, an unknown code and a missing error to save_failed', () => {
    expect(chatErrorOf({ code: 'P0001', message: 'chat_something_new' })).toBe('save_failed')
    expect(chatErrorOf({ code: 'XX000', message: 'MARKER-DB-MESSAGE relation "secret_table"' })).toBe('save_failed')
    expect(chatErrorOf({ message: 'MARKER-DB-MESSAGE' })).toBe('save_failed')
    expect(chatErrorOf({})).toBe('save_failed')
    expect(chatErrorOf(null)).toBe('save_failed')
    expect(chatErrorOf(undefined)).toBe('save_failed')
  })

  it('does not read a known key under a code the trigger never raises it with', () => {
    expect(chatErrorOf({ code: 'XX000', message: 'chat_read_only' })).toBe('save_failed')
    expect(chatErrorOf({ message: 'chat_read_only' })).toBe('save_failed')
  })

  it('answers a fixed value, never the text of the error', () => {
    const answers = [
      chatErrorOf({ code: 'P0001', message: 'chat_read_only' }),
      chatErrorOf({ code: '42501', message: 'MARKER-DB-MESSAGE' }),
      chatErrorOf({ code: '23514', message: 'MARKER-DB-MESSAGE' }),
      chatErrorOf({ code: 'XX000', message: 'MARKER-DB-MESSAGE' }),
    ]
    expect(JSON.stringify(answers)).not.toContain('MARKER-DB-MESSAGE')
  })
})
