/**
 * sendTemplatedEmail — DB-driven email sending helper (Epic D.2 / Task 123).
 *
 * Loads an email_templates row by key + recipient locale (via resolveUserLocale),
 * falls back to 'sq' if no row exists for the resolved locale, interpolates
 * {{variable}} placeholders, wraps the inner HTML in the brand frame, and
 * sends via the canonical sendEmail() helper.
 *
 * Admin-edited templates store the INNER HTML only. This function wraps it in
 * a branded frame consistent with BaseEmail so every admin email has the same
 * header, footer, and colour strip as code-first transactional emails.
 *
 * Usage (future tasks E.4, F.3, C.4):
 *   await sendTemplatedEmail({
 *     key: 'saved_search_alert',
 *     to: 'user@example.com',
 *     userId: user.id,
 *     variables: { userName: 'Ana', listingTitle: 'Apartment in Tirana' },
 *   })
 */

import { createAdminClient } from '@/lib/supabase/admin'
import { BRAND_PRIMARY } from '@/design-system/brand'
import { escapeHtml } from '@/lib/security/escapeHtml'
import { getLetterLogoUrl } from './emails/letterLogo'
import { LETTER_MUTED, letterFooterHtml, letterLogoHtml } from './emails/letterParts'
import { sendEmail } from './emails/send'
import type { EmailTemplate } from '@/types/database'

const BRAND_ACCENT = BRAND_PRIMARY

function brandEmailLayout(innerHtml: string, locale: string, logoUrl: string | null): string {
  return `<!DOCTYPE html>
<html lang="${locale}">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Lero.al</title>
</head>
<body style="margin:0;padding:32px 16px;background:#f4f4f5;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0">
    <tr><td align="center">
      <table width="100%" style="max-width:600px;background:#ffffff;border:1px solid #ececec;border-radius:14px;overflow:hidden;">
        <!-- coral strip -->
        <tr><td style="height:3px;background:${BRAND_ACCENT};padding:0;font-size:0;line-height:0;"></td></tr>
        <!-- logo -->
        <tr><td style="padding:38px 48px 0;">
          ${letterLogoHtml(logoUrl)}
        </td></tr>
        <!-- inner content (admin-edited) -->
        <tr><td style="padding:32px 48px;">
          ${innerHtml}
        </td></tr>
        <!-- footer -->
        <tr><td style="border-top:1px solid #f0f0f0;padding:24px 48px 36px;background:#fafafa;">
          <p style="font-size:13px;font-weight:500;color:#3f3f46;margin:0;">Lero<span style="color:${BRAND_ACCENT}">.al</span></p>
          <p style="font-size:12px;color:${LETTER_MUTED};margin:4px 0 0;">Tregu kryesor i pasurive të paluajtshme në Shqipëri</p>
          <p style="font-size:12px;color:${LETTER_MUTED};margin:14px 0 0;">${letterFooterHtml()}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`
}

function interpolate(template: string, variables: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => variables[key] ?? `{{${key}}}`)
}

interface SendTemplatedEmailOptions {
  key: string
  to: string
  userId: string
  variables?: Record<string, string>
}

export async function sendTemplatedEmail({
  key,
  to,
  variables = {},
}: SendTemplatedEmailOptions): Promise<{ error?: string }> {
  const db = createAdminClient()
  // Albanian-only policy (Task 251, 2026-05-25): always send in sq regardless of user preference.
  // If the sq row is missing the caller receives template_not_found — do NOT silently fall back
  // to another locale, as that would defeat the policy.
  const { data } = await db
    .from('email_templates')
    .select('*')
    .eq('key', key)
    .eq('locale', 'sq')
    .eq('is_active', true)
    .single()
  const template = data as EmailTemplate | null

  if (!template) {
    console.warn(`[sendTemplatedEmail] No active sq template found: key="${key}"`)
    return { error: 'template_not_found' }
  }

  // Task 923 Revision 7, finding S33: the variables carry text a STRANGER wrote (the title of a listing someone favourited). The template is trusted HTML written by
  // an administrator, the variables are not, so they are escaped before they are put into it. The subject is plain text, not HTML, so it takes the raw value
  // (sendEmail makes it one line).
  const htmlVariables = Object.fromEntries(Object.entries(variables).map(([name, value]) => [name, escapeHtml(value)]))
  const subject = interpolate(template.subject, variables)
  const innerHtml = interpolate(template.html_body, htmlVariables)
  const html = brandEmailLayout(innerHtml, template.locale, await getLetterLogoUrl())

  return sendEmail({ to, subject, html })
}
