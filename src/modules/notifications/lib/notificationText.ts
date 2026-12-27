import type { useTranslations } from 'next-intl'
import { formatDistance } from 'date-fns'
import { enUS, it, uk, sq } from 'date-fns/locale'
import type { Locale as DfLocale } from 'date-fns'
import { formatCount } from '@/lib/formatters'
import { getListingStatusLabel } from '@/lib/i18n/listingStatusLabel'
import type { Notification } from '@/types/database'

// Task 993: the one resolution of a notification's title, body and age, moved out of `NotificationItem.tsx` (the drawer item) so the drawer and the notifications page
// show the same text. Nothing in it changed.

type NotificationsT = ReturnType<typeof useTranslations<'notifications'>>
type ListingT = ReturnType<typeof useTranslations<'listing'>>

const DF_LOCALE_MAP: Record<string, DfLocale> = { sq, en: enUS, uk, it }

/**
 * "3 hours ago" in the reader's language. Counted from `now` when it is given: a text that the server renders and the browser hydrates must be counted from one time
 * (Task 1237 R1-4). Without it, from the reader's clock. An entry stored after the time counted from (read before it was written, or a clock ahead) counts as that time,
 * so no text names a future one (Task 1238, O1237-5).
 */
export function notificationAge(createdAt: string, locale: string, now?: string): string {
  const options = { addSuffix: true, locale: DF_LOCALE_MAP[locale] ?? enUS }
  const from = now ? new Date(now) : new Date()
  const created = new Date(createdAt)
  return formatDistance(created > from ? from : created, from, options)
}

/**
 * Safely resolve a `notifications.*` template key. Returns `null` (never a raw
 * key string) if the key is missing in the current locale or resolution throws —
 * callers fall back to the stored sq-fallback `title`/`body` column (Task 319).
 */
function safeT(
  t: NotificationsT,
  key: string,
  params?: Record<string, string | number>,
): string | null {
  try {
    if (!t.has(key as Parameters<typeof t.has>[0])) return null
    return t(key as Parameters<typeof t>[0], params as never)
  } catch {
    return null
  }
}

/** Title params for `template_id`-driven titles — only some templates take params. */
function resolveTitleParams(templateId: string, params: Record<string, unknown>): Record<string, string> | undefined {
  switch (templateId) {
    case 'saved_search_match':
      return { searchName: typeof params.searchName === 'string' ? params.searchName : '' }
    case 'company_added_active':
    case 'company_added_pending':
      return { companyName: typeof params.companyName === 'string' ? params.companyName : '' }
    case 'price_change':
    case 'listing_inquiry':
    case 'listing_inquiry_email_failed':
    case 'listing_report_filed':
    case 'listing_report_resolved_owner':
    case 'listing_report_dismissed_owner':
    case 'chat_message':
    case 'chat_arbitration_started':
    case 'chat_arbitration_in_review':
    case 'chat_arbitration_done': {
      const listingName = typeof params.listingName === 'string' && params.listingName
        ? params.listingName
        : typeof params.listingId === 'string' ? params.listingId : ''
      return { listingName }
    }
    default:
      return undefined
  }
}

/**
 * Resolve the `price_change` body: formats `oldPrice`/`newPrice` with the deterministic,
 * hydration-safe `formatCount(viewerLocale)` (Owner decision 3, Task 319; routed through
 * Task 563's ICU-independent formatter, not a raw `Intl.NumberFormat` call). Returns
 * `null` (→ sq-fallback body) if the numeric params are missing/malformed.
 */
function resolvePriceChangeBody(
  t: NotificationsT,
  params: Record<string, unknown>,
  locale: string,
): string | null {
  const { oldPrice, newPrice, currency } = params
  if (
    typeof oldPrice !== 'number' || !Number.isFinite(oldPrice) ||
    typeof newPrice !== 'number' || !Number.isFinite(newPrice) ||
    typeof currency !== 'string' || !currency
  ) {
    return null
  }
  return safeT(t, 'price_change_body', {
    oldPrice: `${formatCount(oldPrice, locale)} ${currency}`,
    newPrice: `${formatCount(newPrice, locale)} ${currency}`,
  })
}

/**
 * Resolve the `listing_inquiry_email_failed` body: interpolates the sender's name/email so
 * the owner can reply directly (D82-5). Returns `null` (→ sq-fallback body) when either
 * sender param is not a non-empty string — the same guard shape as `resolvePriceChangeBody`.
 */
function resolveInquiryEmailFailedBody(
  t: NotificationsT,
  params: Record<string, unknown>,
): string | null {
  const { senderName, senderEmail } = params
  if (typeof senderName !== 'string' || !senderName || typeof senderEmail !== 'string' || !senderEmail) {
    return null
  }
  return safeT(t, 'listing_inquiry_email_failed_body', { senderName, senderEmail })
}

/**
 * Resolve the display body for a notification, localizing structured payloads.
 *
 * `listing_status_change` stores two formats:
 *   NEW    — JSON `{"from":"pending","to":"active"}` (written by Task 288+)
 *   LEGACY — plain string `"pending → active"` (written before Task 288)
 * Both are resolved to localized labels at render time using the canonical
 * getListingStatusLabel() helper from src/lib/i18n/listingStatusLabel.ts.
 */
function resolveStatusBody(body: string, tl: ListingT): string {
  const label = (code: string) => getListingStatusLabel(code, s => tl(s as Parameters<typeof tl>[0]))

  // Try NEW JSON format: {"from":"X","to":"Y"}
  try {
    const parsed = JSON.parse(body) as { from?: string; to?: string }
    if (parsed && typeof parsed.from === 'string' && typeof parsed.to === 'string') {
      return `${label(parsed.from)} → ${label(parsed.to)}`
    }
  } catch {
    // not JSON — fall through to legacy parser
  }

  // Legacy format: "pending → active" (rows written before Task 288)
  const legacyMatch = body.match(/^(\w+)\s*→\s*(\w+)$/)
  if (legacyMatch) {
    return `${label(legacyMatch[1])} → ${label(legacyMatch[2])}`
  }

  // Unknown format — show as-is (safe fallback)
  return body
}

/**
 * The title and body of a notification in the reader's locale (Task 319: render-time locale binding).
 * `template_id` present → resolve `t(<template_id>_title/_body, params)` in the viewer's current locale. `template_id` NULL (legacy row) → verbatim title/body
 * + the two pre-existing special-cases. Missing-key/param resolution falls back to the stored sq-fallback `title`/`body` columns — never a wrong locale.
 */
export function resolveNotificationText(
  notification: Notification,
  t: NotificationsT,
  tl: ListingT,
  locale: string,
): { title: string; body: string } {
  const templateId = notification.template_id
  const templateParams = (notification.template_params ?? {}) as Record<string, unknown>

  let displayTitle: string
  let displayBody: string

  if (templateId) {
    displayTitle = safeT(t, `${templateId}_title`, resolveTitleParams(templateId, templateParams)) ?? notification.title

    if (notification.type === 'saved_search_match') {
      const count = typeof templateParams.count === 'number' ? templateParams.count : parseInt(notification.body) || 1
      displayBody = t('saved_search_match_body', { count })
    } else if (templateId === 'price_change') {
      displayBody = resolvePriceChangeBody(t, templateParams, locale) ?? notification.body
    } else if (templateId === 'listing_inquiry_email_failed') {
      displayBody = resolveInquiryEmailFailedBody(t, templateParams) ?? notification.body
    } else {
      displayBody = safeT(t, `${templateId}_body`) ?? notification.body
    }
  } else {
    displayTitle = notification.title
    displayBody = notification.type === 'saved_search_match'
      ? t('saved_search_match_body', { count: parseInt(notification.body) || 1 })
      : notification.type === 'listing_status_change'
        ? resolveStatusBody(notification.body, tl)
        : notification.body
  }

  return { title: displayTitle, body: displayBody }
}
