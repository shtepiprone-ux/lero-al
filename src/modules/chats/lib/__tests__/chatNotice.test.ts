/**
 * Task 1235 AC6 (notice order): `chatNotice` gives the one read-only notice of a chat, in this order: `blocked_by_me`, `blocked_by_other`, `listing_deleted` (no listing),
 * `account_deleted`, `listing_closed` (a closed status, or a listing the person cannot read), `read_only` (the database says "not writable" and nothing above names why).
 * A writable chat has none. The first reason that holds wins, so two reasons at once show the earlier one.
 */
import { describe, expect, it } from 'vitest'
import { chatNotice, type ChatNoticeInput } from '../chatNotice'

const OPEN: ChatNoticeInput = { writable: true, blocked: false, blockedByMe: false, hasListing: true, listingStatus: 'active', accountDeleted: false }
const closed = (overrides: Partial<ChatNoticeInput>): ChatNoticeInput => ({ ...OPEN, writable: false, ...overrides })

describe('chatNotice', () => {
  it('a writable chat has no notice', () => {
    expect(chatNotice(OPEN)).toBeNull()
  })

  it.each([
    ['blocked by the person', { blocked: true, blockedByMe: true }, 'blocked_by_me'],
    ['blocked by the other side', { blocked: true, blockedByMe: false }, 'blocked_by_other'],
    ['the listing was deleted', { hasListing: false, listingStatus: null }, 'listing_deleted'],
    ['the other account was deleted', { accountDeleted: true }, 'account_deleted'],
    ['the listing is sold', { listingStatus: 'sold' }, 'listing_closed'],
    ['the listing is rented', { listingStatus: 'rented' }, 'listing_closed'],
    ['the listing is archived', { listingStatus: 'archived' }, 'listing_closed'],
    ['the listing is expired', { listingStatus: 'expired' }, 'listing_closed'],
    ['the listing cannot be read', { listingStatus: null }, 'listing_closed'],
    ['nothing above names it', {}, 'read_only'],
    ['a listing that is still open', { listingStatus: 'inactive' }, 'read_only'],
  ] as [string, Partial<ChatNoticeInput>, string][])('%s: %s', (_label, change, expected) => {
    expect(chatNotice(closed(change))).toBe(expected)
  })

  it('the order holds when two reasons stand together', () => {
    expect(chatNotice(closed({ blocked: true, blockedByMe: true, hasListing: false, listingStatus: null, accountDeleted: true }))).toBe('blocked_by_me')
    expect(chatNotice(closed({ blocked: true, blockedByMe: false, hasListing: false, listingStatus: null, accountDeleted: true }))).toBe('blocked_by_other')
    expect(chatNotice(closed({ hasListing: false, listingStatus: null, accountDeleted: true }))).toBe('listing_deleted')
    expect(chatNotice(closed({ accountDeleted: true, listingStatus: 'sold' }))).toBe('account_deleted')
  })

  it('a blocked flag with the person\'s own block is not "blocked by the other side"', () => {
    expect(chatNotice(closed({ blocked: false, blockedByMe: true }))).toBe('read_only')
  })

  it('a writable chat shows none even when a field would name a reason (the database decides)', () => {
    expect(chatNotice({ ...OPEN, listingStatus: 'sold' })).toBeNull()
  })
})
