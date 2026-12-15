// @vitest-environment node
/**
 * Task 1200 AC5: `isSupabaseSessionCookie` is the one rule of "this cookie is a Supabase session", shared by the Redis cache (`publicData.ts`) and the proxy's choice of
 * the guest page. It accepts `sb-<project>-auth-token` and its `.0`, `.1`, … parts and nothing else; an empty name is refused (the empty input).
 */
import { describe, expect, it } from 'vitest'
import { isSupabaseSessionCookie } from '../sessionCookie'

describe('isSupabaseSessionCookie (Task 1200 AC5)', () => {
  it.each([['sb-x-auth-token'], ['sb-x-auth-token.0'], ['sb-x-auth-token.12'], ['sb-abcdefgh-auth-token.3']])('accepts %s', (name) => {
    expect(isSupabaseSessionCookie(name)).toBe(true)
  })

  it.each([[''], ['sb--auth-token'], ['sb-x-auth-token.a'], ['lero_ui_locale'], ['xsb-x-auth-token'], ['sb-x-auth-token.'], ['sb-x-auth-token.0x'], ['sb-x-auth-tokens']])('refuses %j', (name) => {
    expect(isSupabaseSessionCookie(name)).toBe(false)
  })
})
