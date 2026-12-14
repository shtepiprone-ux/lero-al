import { getTranslations } from 'next-intl/server'
import { VerifiedCard } from '../verified/VerifiedCard'

interface Props {
  params: Promise<{ locale: string }>
  searchParams: Promise<Record<string, string | undefined>>
}

const ERROR_CODES = ['expired', 'consumed', 'invalid'] as const
type ErrorCode = (typeof ERROR_CODES)[number]

export async function generateMetadata({ params }: Props) {
  const { locale } = await params
  const t = await getTranslations({ locale, namespace: 'auth' })
  return { title: `${t('confirm_email_success_title')} | Lero.al` }
}

// The link of the e-mail change (`?token=…`) opens the confirmation step, and only its button spends the one-time token, through POST /auth/confirm-email (which
// takes only a form of this site); a mail scanner that opens the link first spends nothing (Supabase, "Email prefetching":
// https://supabase.com/docs/guides/auth/auth-email-templates; owner, 2026-12-13). The route sends the result back to this page (`?confirmed=1`, `?error=<code>`).
export default async function ConfirmEmailPage({ params, searchParams }: Props) {
  const { locale } = await params
  const sp = await searchParams
  const t = await getTranslations({ locale, namespace: 'auth' })

  if (sp.token) {
    return (
      <VerifiedCard
        variant="confirm"
        title={t('link_confirm_title')}
        body={t('link_confirm_body')}
        ctaLabel={t('link_confirm_button')}
        form={{ action: '/auth/confirm-email', fields: { token: sp.token, locale } }}
      />
    )
  }

  if (sp.confirmed === '1') {
    return (
      <VerifiedCard
        variant="success"
        title={t('confirm_email_success_title')}
        body={t('confirm_email_success_body')}
        ctaLabel={t('confirm_email_go_login')}
        ctaHref={`/${locale}/auth/login`}
      />
    )
  }

  const errorCode: ErrorCode = ERROR_CODES.includes(sp.error as ErrorCode) ? (sp.error as ErrorCode) : 'invalid'
  return (
    <VerifiedCard
      variant="error"
      title={t('confirm_email_error_title')}
      body={t(`confirm_email_error_${errorCode}`)}
      ctaLabel={t('confirm_email_go_login')}
      ctaHref={`/${locale}/cabinet?tab=profile`}
      ctaVariant="outline"
    />
  )
}
