import { storyT } from '../_storyI18n'
import type { ChatListItem, ChatMessageItem } from '@/modules/chats/lib/messagesPage'

/** the chats of the Stories of Task 1235: labelled data, locale-backed text (`storybook.chats.*`), fixed times, no Supabase and no clock */
// Every time is before Storybook's frozen clock (`.storybook/preview-head.html`, 2026-07-30T00:00:00.000Z), so the Stories read minutes, hours and days ago.
const AT = '2026-07-29T23:56:00.000Z'
const HOURS_BEFORE = '2026-07-29T21:00:00.000Z'
const DAYS_BEFORE = '2026-07-27T10:00:00.000Z'

export const CHAT_IDS = ['33333333-3333-4333-8333-333333333331', '33333333-3333-4333-8333-333333333332', '33333333-3333-4333-8333-333333333333'] as const

export function chatItem(locale: string, overrides: Partial<ChatListItem> = {}): ChatListItem {
  const s = (key: string) => storyT(locale, `storybook.chats.${key}`)
  return {
    id: CHAT_IDS[0],
    title: s('listing'),
    listingSlug: 'two-rooms-tirana',
    listingStatus: 'active',
    hasListing: true,
    partnerName: s('partner'),
    partnerCompany: null,
    partnerAvatarUrl: null,
    accountDeleted: false,
    lastMessageAt: AT,
    lastActivityAt: AT,
    unread: false,
    blocked: false,
    blockedByMe: false,
    writable: true,
    box: 'active',
    ...overrides,
  }
}

/** a list of three chats: one unread with the photo of its listing (the others show the placeholder), one read, one whose other side deleted the account */
export function chatItems(locale: string): ChatListItem[] {
  return [
    chatItem(locale, { unread: true, listingPhotoUrl: '/og-default.png' }),
    chatItem(locale, { id: CHAT_IDS[1], lastMessageAt: HOURS_BEFORE, lastActivityAt: HOURS_BEFORE }),
    chatItem(locale, { id: CHAT_IDS[2], accountDeleted: true, partnerName: null, writable: false, lastMessageAt: DAYS_BEFORE, lastActivityAt: DAYS_BEFORE }),
  ]
}

/** the file id of the PDF of `chatMessages` */
export const CHAT_PDF_ID = '44444444-4444-4444-8444-444444444444'
/** the open chat's messages, oldest first: the other side's, the person's, a multi-line one and a file */
export function chatMessages(locale: string): ChatMessageItem[] {
  const s = (key: string) => storyT(locale, `storybook.chats.${key}`)
  return [
    { id: 'm1', kind: 'text', body: s('incoming'), mine: false, createdAt: DAYS_BEFORE, file: null },
    { id: 'm2', kind: 'text', body: s('outgoing'), mine: true, createdAt: HOURS_BEFORE, file: null },
    { id: 'm3', kind: 'text', body: s('multiline'), mine: false, createdAt: '2026-07-29T23:50:00.000Z', file: null },
    { id: 'm4', kind: 'file', body: '', mine: true, createdAt: AT, file: { id: CHAT_PDF_ID, filename: s('file'), contentType: 'application/pdf', size: 120000 } },
  ]
}

/** two photos of the chat, one from each side, after the messages above; `CHAT_PHOTO_IDS[0]` is the one the Story has read */
export const CHAT_PHOTO_IDS = ['55555555-5555-4555-8555-555555555551', '55555555-5555-4555-8555-555555555552'] as const
export function chatPhotoMessages(locale: string): ChatMessageItem[] {
  const filename = storyT(locale, 'storybook.chats.photo')
  return [
    ...chatMessages(locale),
    { id: 'm5', kind: 'file', body: '', mine: false, createdAt: AT, file: { id: CHAT_PHOTO_IDS[0], filename, contentType: 'image/webp', size: 90000 } },
    { id: 'm6', kind: 'file', body: '', mine: true, createdAt: AT, file: { id: CHAT_PHOTO_IDS[1], filename, contentType: 'image/webp', size: 90000 } },
  ]
}
