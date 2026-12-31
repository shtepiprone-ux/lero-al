import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { sessionCookieOptions } from '@/lib/auth/sessionCookie'

/**
 * `writeCookies: false` is for a Server Action that starts no session (sign-up, the password reset): the library would keep the flow's code verifier in a cookie, which our e-mailed
 * `token_hash` links never read, and a cookie set by a Server Action makes Next.js render the page again, so a guest's cached page lost its header with the open sign-in sheet.
 */
export async function createClient({ writeCookies = true }: { writeCookies?: boolean } = {}) {
  const cookieStore = await cookies()

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookieOptions: sessionCookieOptions(process.env.NEXT_PUBLIC_SUPABASE_URL!),
      cookies: {
        getAll() {
          return cookieStore.getAll()
        },
        setAll(cookiesToSet) {
          if (!writeCookies) return
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            )
          } catch {}
        },
      },
    }
  )
}