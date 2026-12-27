/**
 * The agent's portfolio by status — Task 891 (855 R4), eight disjoint counts since Task 1258 (D78-36,
 * the admin's list). Pure, no I/O.
 *
 * The counts sum to the owner's whole listing count. `active` is split in two, by the same
 * `active = visible + hidden` identity the canonical visibility predicates guarantee (`active` is the
 * only public-eligible status and `hidden` is its exact "eligible but hidden" complement):
 * - `visible`       — publicly visible now (AGT-02's own `visible` count);
 * - `active_hidden` — active but hidden (AGT-01's `hidden`, e.g. expired or no expiry date).
 */
import type { ListingStatus } from '@/types/database'

export type PortfolioSegments = Record<Exclude<ListingStatus, 'active'> | 'visible' | 'active_hidden', number>

export function portfolioSegments(statusCounts: Record<ListingStatus, number>, hidden: number): PortfolioSegments {
  return {
    pending: statusCounts.pending,
    visible: statusCounts.active - hidden,
    active_hidden: hidden,
    inactive: statusCounts.inactive,
    sold: statusCounts.sold,
    rented: statusCounts.rented,
    archived: statusCounts.archived,
    expired: statusCounts.expired,
  }
}
