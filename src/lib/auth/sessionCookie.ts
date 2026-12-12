/**
 * Task 1200: the one rule of "this cookie holds a Supabase session": `sb-<project>-auth-token`, or one of its `.0`, `.1`, … parts (the SDK splits a long session over
 * several cookies; the rule of `src/lib/auth/controller.ts`). `publicData.ts` uses it to keep a signed-in request off the Redis cache, and `src/proxy.ts` to keep it off
 * the cached guest page. Only the name is read, never the value.
 */
const SESSION_COOKIE = /^sb-.+-auth-token(\.\d+)?$/

export function isSupabaseSessionCookie(name: string): boolean {
  return SESSION_COOKIE.test(name)
}
