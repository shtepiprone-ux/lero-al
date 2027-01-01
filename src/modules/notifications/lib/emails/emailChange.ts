/**
 * Email templates and sender for the email-change flow.
 *
 * Sends two emails: verification link to the new address + security notice
 * to the old address. Both are plain-text-fallback-friendly and mobile-responsive.
 *
 * Locale strings are inline (sq/en/uk/it) — emails render server-side outside
 * the next-intl context. This is the canonical pattern for all code-first
 * transactional emails (see docs/integrations.md § Email Template Architecture).
 *
 * NOTE: HTML is hand-crafted here (not a React Email component) because the
 * email-change flow predates the React Email foundation. Converting it to a
 * BaseEmail-wrapped component is deferred to a future cleanup task — the
 * required outcome is routing through the shared send helper, which is done.
 */
import { BRAND_PRIMARY } from '@/design-system/brand'
import { TIRANE_TZ } from '@/lib/dashboard/period'
import { formatDateTimeInZone } from '@/lib/formatters'
import { escapeHtml } from '@/lib/security/escapeHtml'
import { getLetterLogoUrl } from './letterLogo'
import { LETTER_MUTED, letterFooterHtml, letterLogoHtml } from './letterParts'
import { sendEmail } from './send'

// ── Locale strings ────────────────────────────────────────────────────────────

const STRINGS: Record<string, {
  verifySubject: string
  verifyButton: string
  verifyGreeting: string
  verifyBody: string
  verifyExpiry: string
  verifyIgnore: string
  securitySubject: string
  securityGreeting: string
  securityBody: string
  securityAdvice: string
  labelCurrentEmail: string
  labelNewEmail: string
  labelTime: string
  labelDevice: string
}> = {
  sq: {
    verifySubject: 'Konfirmoni adresën tuaj të re të emailit',
    verifyButton: 'Konfirmo emailin e ri',
    verifyGreeting: 'Përshëndetje,',
    verifyBody: 'Keni kërkuar ndryshimin e adresës tuaj të emailit. Klikoni butonin më poshtë për ta konfirmuar adresën tuaj të re.',
    verifyExpiry: 'Ky link është i vlefshëm për 24 orë.',
    verifyIgnore: 'Nëse nuk keni kërkuar këtë ndryshim, mund ta injoroni këtë email.',
    securitySubject: 'Njoftim sigurie: Email po ndryshohet',
    securityGreeting: 'Përshëndetje,',
    securityBody: 'Dikush ka kërkuar ndryshimin e adresës së emailit të lidhur me llogarinë tuaj.',
    securityAdvice: 'Nëse nuk e keni bërë ju këtë ndryshim, ju rekomandojmë të ndryshoni fjalëkalimin tuaj menjëherë.',
    labelCurrentEmail: 'Email aktual:',
    labelNewEmail: 'Email i ri:',
    labelTime: 'Koha:',
    labelDevice: 'Pajisja:',
  },
  en: {
    verifySubject: 'Confirm your new email address',
    verifyButton: 'Confirm new email',
    verifyGreeting: 'Hello,',
    verifyBody: 'You requested to change your email address. Click the button below to confirm your new email address.',
    verifyExpiry: 'This link is valid for 24 hours.',
    verifyIgnore: 'If you did not request this change, you can safely ignore this email.',
    securitySubject: 'Security notice: Email change requested',
    securityGreeting: 'Hello,',
    securityBody: 'Someone has requested to change the email address associated with your account.',
    securityAdvice: 'If this was not you, we recommend changing your password immediately.',
    labelCurrentEmail: 'Current email:',
    labelNewEmail: 'New email:',
    labelTime: 'Time:',
    labelDevice: 'Device:',
  },
  uk: {
    verifySubject: 'Підтвердіть нову електронну адресу',
    verifyButton: 'Підтвердити новий email',
    verifyGreeting: 'Вітаємо,',
    verifyBody: 'Ви надіслали запит на зміну вашої електронної адреси. Натисніть кнопку нижче, щоб підтвердити нову адресу.',
    verifyExpiry: 'Це посилання дійсне протягом 24 годин.',
    verifyIgnore: 'Якщо ви не надсилали цей запит, просто проігноруйте цей лист.',
    securitySubject: 'Сповіщення безпеки: запит на зміну email',
    securityGreeting: 'Вітаємо,',
    securityBody: 'Хтось надіслав запит на зміну електронної адреси вашого облікового запису.',
    securityAdvice: 'Якщо це були не ви, рекомендуємо негайно змінити пароль.',
    labelCurrentEmail: 'Поточний email:',
    labelNewEmail: 'Новий email:',
    labelTime: 'Час:',
    labelDevice: 'Пристрій:',
  },
  it: {
    verifySubject: 'Conferma il tuo nuovo indirizzo email',
    verifyButton: 'Conferma nuovo email',
    verifyGreeting: 'Ciao,',
    verifyBody: 'Hai richiesto di cambiare il tuo indirizzo email. Clicca il pulsante qui sotto per confermare il tuo nuovo indirizzo.',
    verifyExpiry: 'Questo link è valido per 24 ore.',
    verifyIgnore: 'Se non hai richiesto questa modifica, puoi ignorare questa email.',
    securitySubject: 'Avviso di sicurezza: richiesta cambio email',
    securityGreeting: 'Ciao,',
    securityBody: 'Qualcuno ha richiesto di modificare l\'indirizzo email associato al tuo account.',
    securityAdvice: 'Se non sei stato tu, ti consigliamo di cambiare immediatamente la password.',
    labelCurrentEmail: 'Email attuale:',
    labelNewEmail: 'Nuovo email:',
    labelTime: 'Orario:',
    labelDevice: 'Dispositivo:',
  },
}

function getStrings(locale: string) {
  return STRINGS[locale] ?? STRINGS.en
}

// ── HTML template ─────────────────────────────────────────────────────────────

function emailLayout(content: string, logoUrl: string | null): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Lero.al</title>
</head>
<body style="margin:0;padding:0;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:32px 16px;">
    <tr><td align="center">
      <table width="100%" style="max-width:560px;background:#ffffff;border-radius:12px;padding:40px 32px;border:1px solid #e4e4e7;">
        <tr><td>
          <div style="margin-bottom:24px;">${letterLogoHtml(logoUrl)}</div>
          ${content}
          <div style="margin-top:32px;padding-top:24px;border-top:1px solid #e4e4e7;font-size:12px;color:${LETTER_MUTED};">
            ${letterFooterHtml()}
          </div>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
}

function verificationHtml(s: ReturnType<typeof getStrings>, verificationUrl: string, logoUrl: string | null): string {
  return emailLayout(`
    <p style="font-size:16px;color:#18181b;margin:0 0 16px;">${s.verifyGreeting}</p>
    <p style="font-size:15px;color:#3f3f46;margin:0 0 24px;line-height:1.6;">${s.verifyBody}</p>
    <div style="text-align:center;margin:32px 0;">
      <a href="${escapeHtml(verificationUrl)}" style="display:inline-block;background:${BRAND_PRIMARY};color:#ffffff;font-size:15px;font-weight:600;padding:14px 32px;border-radius:8px;text-decoration:none;">${s.verifyButton}</a>
    </div>
    <p style="font-size:13px;color:#71717a;margin:0 0 8px;">${s.verifyExpiry}</p>
    <p style="font-size:13px;color:#71717a;margin:0;">${s.verifyIgnore}</p>
    <p style="font-size:12px;color:${LETTER_MUTED};margin:16px 0 0;word-break:break-all;">
      ${escapeHtml(verificationUrl)}
    </p>
  `, logoUrl)
}

function securityHtml(s: ReturnType<typeof getStrings>, oldEmail: string, newEmail: string, timestamp: string, deviceHint: string, logoUrl: string | null): string {
  return emailLayout(`
    <p style="font-size:16px;color:#18181b;margin:0 0 16px;">${s.securityGreeting}</p>
    <p style="font-size:15px;color:#3f3f46;margin:0 0 24px;line-height:1.6;">${s.securityBody}</p>
    <table style="background:#f4f4f5;border-radius:8px;padding:16px;width:100%;border-collapse:collapse;margin-bottom:24px;">
      <tr><td style="font-size:13px;color:#71717a;padding:4px 0;">${s.labelCurrentEmail}</td><td style="font-size:13px;color:#18181b;font-weight:500;">${escapeHtml(oldEmail)}</td></tr>
      <tr><td style="font-size:13px;color:#71717a;padding:4px 0;">${s.labelNewEmail}</td><td style="font-size:13px;color:#18181b;font-weight:500;">${escapeHtml(newEmail)}</td></tr>
      <tr><td style="font-size:13px;color:#71717a;padding:4px 0;">${s.labelTime}</td><td style="font-size:13px;color:#18181b;">${timestamp}</td></tr>
      ${deviceHint ? `<tr><td style="font-size:13px;color:#71717a;padding:4px 0;">${s.labelDevice}</td><td style="font-size:13px;color:#18181b;">${escapeHtml(deviceHint)}</td></tr>` : ''}
    </table>
    <p style="font-size:14px;color:#ef4444;font-weight:500;margin:0;">${s.securityAdvice}</p>
  `, logoUrl)
}

// ── Sender ────────────────────────────────────────────────────────────────────

export async function sendEmailChangeEmails(opts: {
  userId: string
  oldEmail: string
  newEmail: string
  verificationUrl: string
  locale: string  // ignored — Albanian-only policy (Task 251). Caller may pass any locale.
  ip?: string
  userAgent?: string
}): Promise<void> {
  // Albanian-only policy (Task 251, 2026-05-25): always send in sq regardless of opts.locale.
  const s = getStrings('sq')
  const timestamp = formatDateTimeInZone(new Date().toISOString(), 'sq', TIRANE_TZ)

  let deviceHint = ''
  if (opts.ip) deviceHint += opts.ip
  if (opts.userAgent) {
    const ua = opts.userAgent
    if (/mobile/i.test(ua)) deviceHint += (deviceHint ? ' · ' : '') + 'Mobile'
    else if (/tablet/i.test(ua)) deviceHint += (deviceHint ? ' · ' : '') + 'Tablet'
    else deviceHint += (deviceHint ? ' · ' : '') + 'Desktop'
  }

  const logoUrl = await getLetterLogoUrl()
  const [verifyResult, securityResult] = await Promise.all([
    sendEmail({
      to: opts.newEmail,
      subject: s.verifySubject,
      html: verificationHtml(s, opts.verificationUrl, logoUrl),
    }),
    sendEmail({
      to: opts.oldEmail,
      subject: s.securitySubject,
      html: securityHtml(s, opts.oldEmail, opts.newEmail, timestamp, deviceHint, logoUrl),
    }),
  ])

  if (verifyResult.error) {
    console.error('[email-change] Failed to send verification email')
  }
  if (securityResult.error) {
    console.error('[email-change] Failed to send security email')
  }
}
