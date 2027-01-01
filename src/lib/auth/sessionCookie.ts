/**
 * Task 1200: the one rule of "this cookie holds a Supabase session": `sb-<project>-auth-token`, or one of its `.0`, `.1`, … parts (the SDK splits a long session over
 * several cookies), in production with the `__Host-` prefix (Task 1119 AC7). `publicData.ts` uses it to keep a signed-in request off the Redis cache, `src/proxy.ts` to
 * keep it off the cached guest page, `refreshSession` and the sign-out fallback to find the cookies they remove. Only the name is read, never the value.
 *
 * No import here: the scripts of the CI browser jobs load this file as it is.
 */
const SESSION_COOKIE = /^(?:__Host-)?sb-.+-auth-token(\.\d+)?$/

export function isSupabaseSessionCookie(name: string): boolean {
  return SESSION_COOKIE.test(name)
}

/**
 * Task 1119 AC7 (OWASP Session Management, "Cookies"): the `cookieOptions` of every client that writes the session. In production the name takes the `__Host-` prefix,
 * which a browser accepts only with `Secure`, `Path=/` and no `Domain`; the rest of the name is the library's own (`sb-<first label of the host>-auth-token`). A
 * development server answers over plain HTTP, so outside production the cookie is not `Secure` and keeps the library's name.
 */
export function sessionCookieOptions(supabaseUrl: string, production = process.env.NODE_ENV === 'production'): { name?: string; secure: boolean } {
  if (!production) return { secure: false }
  return { name: `__Host-sb-${new URL(supabaseUrl).hostname.split('.')[0]}-auth-token`, secure: true }
}
