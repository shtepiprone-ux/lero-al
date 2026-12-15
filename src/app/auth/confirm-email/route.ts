import { NextResponse, type NextRequest } from 'next/server'
import { isSameOriginForm } from '@/lib/auth/sameOriginForm'
import { canonicalAppOrigin } from '@/lib/auth/trustedOrigin'
import { routing } from '@/i18n/routing'
import { consumeEmailChangeToken } from '@/modules/cabinet/actions'

// The button of the e-mail change page (`/<locale>/auth/confirm-email?token=…`) posts here, and only that spends the one-time token: a mail scanner that opens the
// link first spends nothing (Supabase, "Email prefetching": https://supabase.com/docs/guides/auth/auth-email-templates; owner, 2026-12-13). A route, not a Server
// Action: the page sends no Referer, so a native post of its form carries `Origin: null`, which Next.js refuses for an action (review of 2026-12-14, F2).
export async function POST(request: NextRequest) {
  // every redirect goes to the canonical origin of the configuration; none (a preview, an unknown configuration) fails closed (Task 984)
  const origin = canonicalAppOrigin()
  if (!origin) return new NextResponse(null, { status: 500 })
  // a form of another site may not spend a person's link (login CSRF): Sec-Fetch-Site, else the Origin header, names this site
  if (!isSameOriginForm(request, origin)) return new NextResponse(null, { status: 403 })
  const form = await request.formData().catch(() => null)
  const token = form?.get('token')
  const rawLocale = form?.get('locale')
  // only a locale of the site goes into the address (open redirect)
  const locale = routing.locales.find((l) => l === rawLocale) ?? routing.defaultLocale
  const result = typeof token === 'string' && token !== '' ? await consumeEmailChangeToken(token) : { success: false, errorCode: 'invalid' as const }
  const outcome = result.success ? 'confirmed=1' : `error=${result.errorCode ?? 'invalid'}`
  // 303: the browser follows a redirect of a POST with GET
  return NextResponse.redirect(`${origin}/${locale}/auth/confirm-email?${outcome}`, 303)
}
