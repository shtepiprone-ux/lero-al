import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { safeNextPath } from '@/lib/auth/safeRedirect'
import { isSameOriginForm } from '@/lib/auth/sameOriginForm'
import { canonicalAppOrigin } from '@/lib/auth/trustedOrigin'
import { sessionCookieOptions } from '@/lib/auth/sessionCookie'
import { createAdminClient } from '@/lib/supabase/admin'

// Handles token-hash email confirmation for signup, recovery, and magic-link flows: GET opens the confirmation page, POST of its form verifies.
// Supabase's Send Email Hook (Task 122) builds confirmation links pointing here
// so they work cross-device (no PKCE code_verifier cookie needed).
// OAuth (Google) PKCE code exchange continues to use /auth/callback.

const VALID_OTP_TYPES = ['signup', 'invite', 'recovery', 'magiclink', 'email_change', 'email'] as const
type OtpType = (typeof VALID_OTP_TYPES)[number]

const LOCALE_RE = /^\/(sq|en|uk|it)\//

function deriveLocale(next: string): string {
  return LOCALE_RE.exec(next)?.[1] ?? 'sq'
}

// The link of the e-mail (GET) spends no token: it opens the confirmation page (`/<locale>/auth/verified?token_hash=…`), whose button posts the token here (POST), and only
// that spends it. A mail scanner that opens links first (Microsoft Safe Links) would otherwise use the one-time token up, and the person would see an invalid link
// (Supabase, "Email prefetching": https://supabase.com/docs/guides/auth/auth-email-templates, "Confirm with a button on your own page"; owner, 2026-12-13).
export async function GET(request: NextRequest) {
  // every redirect goes to the canonical origin of the configuration, never the request's host; none (a preview, an unknown configuration) fails closed (Task 984)
  const origin = canonicalAppOrigin()
  if (!origin) return new NextResponse(null, { status: 500 })
  const { searchParams } = new URL(request.url)
  const link = checkLink(origin, searchParams.get('token_hash'), searchParams.get('type'), searchParams.get('next'))
  if (!link.ok) return NextResponse.redirect(link.loginRedirect)
  const page = new URLSearchParams({ token_hash: link.token_hash, type: link.type, next: link.next })
  return NextResponse.redirect(`${origin}/${link.locale}/auth/verified?${page.toString()}`)
}

export async function POST(request: NextRequest) {
  const origin = canonicalAppOrigin()
  if (!origin) return new NextResponse(null, { status: 500 })
  // A form of another site may not sign a person in with its own token (login CSRF): Sec-Fetch-Site, else the Origin header, must name this site; the confirmation
  // page sends no Referer, so its form carries `Origin: null` and is taken by `Sec-Fetch-Site: same-origin` (review of 2026-12-14, F1).
  if (!isSameOriginForm(request, origin)) return new NextResponse(null, { status: 403 })
  const form = await request.formData().catch(() => null)
  const field = (name: string) => {
    const value = form?.get(name)
    return typeof value === 'string' ? value : null
  }
  const link = checkLink(origin, field('token_hash'), field('type'), field('next'))
  // 303: the browser follows a redirect of a POST with GET
  if (!link.ok) return NextResponse.redirect(link.loginRedirect, 303)
  return verify(request, origin, link)
}

type Link = { ok: true; token_hash: string; type: OtpType; next: string; locale: string } | { ok: false; loginRedirect: string }

function checkLink(origin: string, token_hash: string | null, rawType: string | null, rawNext: string | null): Link {
  // only a path of THIS site may come out of `next` (open redirect, Task 923 Revision 7, S5)
  const next = safeNextPath(rawNext, origin, '/sq/auth/verified')
  const locale = deriveLocale(next)
  if (!token_hash || !rawType || !VALID_OTP_TYPES.includes(rawType as OtpType)) {
    return { ok: false, loginRedirect: `${origin}/${locale}/auth/login?error=auth_callback_failed` }
  }
  return { ok: true, token_hash, type: rawType as OtpType, next, locale }
}

async function verify(request: NextRequest, origin: string, { token_hash, type, next, locale }: Extract<Link, { ok: true }>) {
  const failureRedirect = `${origin}/${locale}/auth/verified?error=confirm_failed`

  // Build the success redirect response FIRST, then write session cookies directly onto
  // it inside setAll(). This mirrors the middleware pattern and guarantees the Set-Cookie
  // headers are present on the 303 redirect that the browser follows.
  //
  // Using cookies().set() from next/headers and then returning NextResponse.redirect()
  // does not reliably propagate cookie mutations in Next.js 15: the redirect response is
  // a new Response object that does not inherit pending cookie mutations from the
  // next/headers cookie store (the same root cause as the header/auth mismatch on the
  // /auth/verified page — Task 446 Branch C diagnosis).
  const successRedirect = NextResponse.redirect(`${origin}${next}`, 303)

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookieOptions: sessionCookieOptions(process.env.NEXT_PUBLIC_SUPABASE_URL!),
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          // Write into request.cookies so in-process reads within this same handler
          // can see the new session tokens via request.cookies.getAll().
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          // Write onto the redirect response so the browser receives Set-Cookie headers
          // and carries the session to the subsequent /{locale}/auth/verified request.
          cookiesToSet.forEach(({ name, value, options }) =>
            successRedirect.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { error, data } = await supabase.auth.verifyOtp({ token_hash, type })
  if (error || !data.user) {
    return NextResponse.redirect(failureRedirect, 303)
  }

  // The route inserts nothing into `users` (Task 956 AC15): the table has no permissive INSERT policy, so the session upsert that stood here never wrote a row, and the profile row is made by the
  // sign-up trigger public.handle_new_user() (trigger on_auth_user_created on auth.users). What is left is the company of a new agent, below.
  try {
    const authUser = data.user
    const meta = authUser.user_metadata ?? {}

    // `users.company_id` is a server-only column (Task 956, hardening v8b): a session cannot write it, so the server does, on the person's own row and only while it is empty
    const companyId = meta.company_id as string | undefined
    if (companyId) {
      const admin = createAdminClient()
      // Task 949 Revision 1: the browser chose this id in the sign-up call, so the person joins only a listed company (Active or Verified); a hidden or unknown one, or a failed read, writes nothing
      const { data: company, error: companyError } = await admin.from('companies').select('id').eq('id', companyId).in('status', ['active', 'verified']).maybeSingle()
      if (!companyError && company) {
        await admin
          .from('users')
          .update({ company_id: companyId })
          .eq('id', authUser.id)
          .is('company_id', null)
      }
    }
  } catch {}

  return successRedirect
}
