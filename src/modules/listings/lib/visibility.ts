import type { ListingStatus } from '@/types/database'
import { SYNTHETIC_LISTING_SLUG_LIKE } from './indexing'

// ── Canonical status→visibility policy ───────────────────────────────────────
// Single source of truth for "is this listing publicly visible?"
// Every public read and every visibility badge MUST derive from this policy.
// Adding a new public-eligible status = one edit here; all consumers follow.
//
// VISIBILITY_POLICY_ANCHOR — do not remove (LV.4 grep-gate keys on this)

export interface VisibilityRule {
  publicEligible: boolean
  requiresUnexpired: boolean
}

export const PUBLIC_VISIBLE_STATUSES: Record<ListingStatus, VisibilityRule> = {
  active:   { publicEligible: true,  requiresUnexpired: true },
  inactive: { publicEligible: false, requiresUnexpired: false },
  sold:     { publicEligible: false, requiresUnexpired: false },
  rented:   { publicEligible: false, requiresUnexpired: false },
  archived: { publicEligible: false, requiresUnexpired: false },
  pending:  { publicEligible: false, requiresUnexpired: false },
  expired:  { publicEligible: false, requiresUnexpired: false },
}

// ── The ONE rule for opening a listing by its address (Task 956 AC6, owner decision D72) ─────────────────────
// PUBLIC_VISIBLE_STATUSES above decides what is LISTED (search results, the sitemap): an active listing until its expiry. This table decides what a visitor may
// OPEN when they have the address: an active listing until its expiry, and a sold or rented listing whatever its expiry; archived, pending, inactive and expired
// listings stay closed. The database policy "Listings viewable by everyone" (supabase/sql_migrations/task956/v8b.sql) says the same in SQL, with the owner's own
// listing added; visibility.test.ts builds the SQL predicate from this table, so the two cannot drift apart. getListingAccessState, the recently-viewed queries and the view
// route (api/listings/[slug]/view/route.ts) read it through `isListingOpenableByAddress` and `OPEN_BY_ADDRESS_STATUSES`; the view counter `public.record_listing_view`
// (v8b.sql) asks the same rule in SQL, built from the same table in the same test.

export interface OpenByAddressRule {
  /** true: the listing is open only while `expires_at` is in the future (a missing expiry is closed) */
  requiresUnexpired: boolean
}

export const OPEN_BY_ADDRESS: Partial<Record<ListingStatus, OpenByAddressRule>> = {
  active: { requiresUnexpired: true },
  sold: { requiresUnexpired: false },
  rented: { requiresUnexpired: false },
}

/** the statuses a query asks the database for before the expiry is judged */
export const OPEN_BY_ADDRESS_STATUSES = Object.keys(OPEN_BY_ADDRESS) as ListingStatus[]

/**
 * May this listing be opened by its address? With `viewerId` the owner's own listing is always open to them (the same `auth.uid() = user_id` clause as the policy);
 * without it the listing is judged as any visitor sees it. A date that cannot be read is no expiry, so the listing is closed.
 */
export function isListingOpenableByAddress(
  listing: { status: ListingStatus; expires_at: string | null; user_id?: string | null },
  viewerId?: string | null,
): boolean {
  if (viewerId && listing.user_id && viewerId === listing.user_id) return true
  const rule = OPEN_BY_ADDRESS[listing.status]
  if (!rule) return false
  if (!rule.requiresUnexpired) return true
  if (!listing.expires_at) return false
  return new Date(listing.expires_at).getTime() > Date.now()
}

export type HiddenReason = 'status_not_public' | 'expired' | 'no_expiry'

export interface VisibilityResult {
  visible: boolean
  reason: HiddenReason | null
}

export function isListingPubliclyVisible(listing: {
  status: ListingStatus
  expires_at: string | null
}): VisibilityResult {
  const rule = PUBLIC_VISIBLE_STATUSES[listing.status]

  if (!rule.publicEligible) {
    return { visible: false, reason: 'status_not_public' }
  }

  if (rule.requiresUnexpired) {
    if (listing.expires_at === null) {
      return { visible: false, reason: 'no_expiry' }
    }
    if (new Date(listing.expires_at) < new Date()) {
      return { visible: false, reason: 'expired' }
    }
  }

  return { visible: true, reason: null }
}

// ── Shared visibility formatter (surface consumption proof) ─────────────────
// Every cabinet/admin badge MUST render through this formatter so tests can
// prove the surface consumes the canonical helper, not an inline re-spell.

export type VisibilityLabelKey =
  | 'visibility_visible'
  | 'visibility_hidden_expired'
  | 'visibility_hidden_no_expiry'
  | 'visibility_hidden_status_not_public'

export interface FormattedVisibility {
  visible: boolean
  reason: HiddenReason | null
  labelKey: VisibilityLabelKey
}

const REASON_LABEL_KEY: Record<HiddenReason, VisibilityLabelKey> = {
  expired: 'visibility_hidden_expired',
  no_expiry: 'visibility_hidden_no_expiry',
  status_not_public: 'visibility_hidden_status_not_public',
}

export function formatVisibility(listing: {
  status: ListingStatus
  expires_at: string | null
}): FormattedVisibility {
  const result = isListingPubliclyVisible(listing)
  if (result.visible) {
    return { visible: true, reason: null, labelKey: 'visibility_visible' }
  }
  return {
    visible: false,
    reason: result.reason,
    labelKey: REASON_LABEL_KEY[result.reason!],
  }
}

// ── Composable Supabase filter ───────────────────────────────────────────────
// Applies the public-visibility predicate to a Supabase query builder.
// Reproduces the exact filter chain that was previously inline at each call site:
//   .eq('status', 'active').gte('expires_at', new Date().toISOString())
// but derived from the policy so adding a public-eligible status changes only
// PUBLIC_VISIBLE_STATUSES above.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function applyPublicVisibility<Q extends { eq: any; in: any; gte: any; not: any }>(query: Q): Q {
  const eligibleStatuses = (Object.entries(PUBLIC_VISIBLE_STATUSES) as [ListingStatus, VisibilityRule][])
    .filter(([, rule]) => rule.publicEligible)
    .map(([status]) => status)

  const unexpiredSet = new Set(
    eligibleStatuses.filter(s => PUBLIC_VISIBLE_STATUSES[s].requiresUnexpired),
  )
  const allRequire = unexpiredSet.size === eligibleStatuses.length
  const noneRequire = unexpiredSet.size === 0

  if (!allRequire && !noneRequire) {
    throw new Error(
      'applyPublicVisibility: mixed requiresUnexpired policy is not supported. ' +
      'All public-eligible statuses must agree on requiresUnexpired. ' +
      'Implement OR-group filtering before adding a mixed policy.',
    )
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let q: any = query
  if (eligibleStatuses.length === 1) {
    q = q.eq('status', eligibleStatuses[0])
  } else {
    q = q.in('status', eligibleStatuses)
  }

  if (allRequire) {
    q = q.gte('expires_at', new Date().toISOString())
  }

  // Task 1035: a synthetic test listing (slug `zz_synth_…`) is never public, whatever its status: every public read, the sitemap included, leaves it out
  q = q.not('slug', 'like', SYNTHETIC_LISTING_SLUG_LIKE)

  return q as Q
}

// ── "Public-eligible but hidden" complement filter ──────────────────────────
// The inverse within the eligible set: status claims public-eligible, but the
// expiry condition hides it. Used by the admin audit panel and filter.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function applyPublicEligibleButHidden<Q extends { eq: any; in: any; or: any; lt: any; is: any; not: any }>(
  query: Q,
  opts?: { reason?: string },
): Q {
  const eligibleStatuses = (Object.entries(PUBLIC_VISIBLE_STATUSES) as [ListingStatus, VisibilityRule][])
    .filter(([, rule]) => rule.publicEligible)
    .map(([status]) => status)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let q: any = query
  if (eligibleStatuses.length === 1) {
    q = q.eq('status', eligibleStatuses[0])
  } else {
    q = q.in('status', eligibleStatuses)
  }

  const reason = opts?.reason
  if (reason === 'expired') {
    q = q.lt('expires_at', new Date().toISOString())
  } else if (reason === 'no_expiry') {
    q = q.is('expires_at', null)
  } else {
    const now = new Date().toISOString()
    q = q.or(`expires_at.lt.${now},expires_at.is.null`)
  }

  // Task 1238: a synthetic test listing is left out here as in `applyPublicVisibility`, so the public and the hidden count cover the same listings
  q = q.not('slug', 'like', SYNTHETIC_LISTING_SLUG_LIKE)

  return q as Q
}
