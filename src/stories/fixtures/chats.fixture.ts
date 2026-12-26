import { storyT } from '../_storyI18n'
import type { ArbitrationItem, ChatListItem, ChatMessageItem, ChatPerson } from '@/modules/chats/lib/messagesPage'

/** the chats of the Stories of Task 1235: labelled data, locale-backed text (`storybook.chats.*`), fixed times, no Supabase and no clock */
// The site writes a clock under a message and in the list, so the Stories hand the views `CHAT_NOW`: a daytime "now" before Storybook's frozen clock
// (`.storybook/preview-head.html`, 2026-07-30T00:00:00.000Z), on the day of the newest message in every time zone from UTC-9 to UTC+7.
export const CHAT_NOW = '2026-07-29T16:00:00.000Z'
export const CHAT_TIMES = {
  latest: '2026-07-29T14:05:00.000Z',
  justBefore: '2026-07-29T13:58:00.000Z',
  earlierToday: '2026-07-29T09:40:00.000Z',
  daysBefore: '2026-07-27T08:15:00.000Z',
  weeksBefore: '2026-07-10T12:30:00.000Z',
} as const
const AT = CHAT_TIMES.latest
const HOURS_BEFORE = CHAT_TIMES.earlierToday
const DAYS_BEFORE = CHAT_TIMES.daysBefore

/** a photograph, as people and listings have on the site */
const PHOTO = 'https://res.cloudinary.com/demo/image/upload/w_800,h_500,c_fill/sample.jpg'
const PORTRAIT = 'https://res.cloudinary.com/demo/image/upload/w_64,h_64,c_fill/sample.jpg'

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

/** the signed-in person of the Stories: a picture, where the other side of `chatItem` has initials */
export function chatViewer(locale: string): ChatPerson {
  return { name: storyT(locale, 'storybook.chats.viewer'), avatarUrl: PORTRAIT }
}

/** messages in a row from each side, on two days: the picture stands once for each run */
export function chatSeriesMessages(locale: string): ChatMessageItem[] {
  const s = (key: string) => storyT(locale, `storybook.chats.${key}`)
  const said = (id: string, key: string, mine: boolean, createdAt: string): ChatMessageItem => ({ id, kind: 'text', body: s(key), mine, createdAt, file: null })
  return [
    said('s1', 'incoming', false, DAYS_BEFORE),
    said('s2', 'multiline', false, '2026-07-27T08:16:00.000Z'),
    said('s3', 'outgoing', true, '2026-07-27T08:20:00.000Z'),
    said('s4', 'outgoing', true, HOURS_BEFORE),
    said('s5', 'multiline', false, CHAT_TIMES.justBefore),
    { id: 's6', kind: 'file', body: '', mine: false, createdAt: AT, file: { id: CHAT_PDF_ID, filename: s('file'), contentType: 'application/pdf', size: 120000 } },
  ]
}

/** a list of three chats: one unread and one read with the photo of their listing, one whose other side deleted the account and whose listing shows the placeholder */
export function chatItems(locale: string): ChatListItem[] {
  return [
    chatItem(locale, { unread: true, listingPhotoUrl: PHOTO }),
    chatItem(locale, { id: CHAT_IDS[1], listingPhotoUrl: PHOTO, lastMessageAt: DAYS_BEFORE, lastActivityAt: DAYS_BEFORE }),
    chatItem(locale, { id: CHAT_IDS[2], accountDeleted: true, partnerName: null, writable: false, lastMessageAt: CHAT_TIMES.weeksBefore, lastActivityAt: CHAT_TIMES.weeksBefore }),
  ]
}

/** the arbitrations of the open chat, oldest first: a finished one the person started, with its reason and decision, and an open one of the other side */
export function chatArbitrations(locale: string): ArbitrationItem[] {
  const s = (key: string) => storyT(locale, `storybook.chats.${key}`)
  return [
    { id: '66666666-6666-4666-8666-666666666661', status: 'done', mine: true, reason: s('dispute_reason'), decision: s('dispute_decision'), createdAt: '2026-07-27T08:20:00.000Z', decidedAt: '2026-07-28T11:00:00.000Z' },
    { id: '66666666-6666-4666-8666-666666666662', status: 'open', mine: false, reason: null, decision: null, createdAt: '2026-07-29T10:00:00.000Z', decidedAt: null },
  ]
}

/** one unfinished arbitration of the person's own with a reason of 2000 characters, the longest the dialog takes */
export function chatOwnArbitration(locale: string): ArbitrationItem[] {
  const reason = `${storyT(locale, 'storybook.chats.dispute_reason')} `
  return [{ id: '66666666-6666-4666-8666-666666666663', status: 'in_review', mine: true, reason: reason.repeat(Math.ceil(2000 / reason.length)).slice(0, 2000), decision: null, createdAt: '2026-07-29T10:00:00.000Z', decidedAt: null }]
}

/** one finished arbitration of the person's own, opened and decided after the newest message, with a reason and a decision of 2000 characters: the thread ends with its two cards */
export function chatDecidedArbitration(locale: string): ArbitrationItem[] {
  const longest = (key: string) => {
    const words = `${storyT(locale, `storybook.chats.${key}`)} `
    return words.repeat(Math.ceil(2000 / words.length)).slice(0, 2000)
  }
  return [{ id: '66666666-6666-4666-8666-666666666664', status: 'done', mine: true, reason: longest('dispute_reason'), decision: longest('dispute_decision'), createdAt: '2026-07-29T14:30:00.000Z', decidedAt: '2026-07-29T15:00:00.000Z' }]
}

/** the file id of the PDF of `chatMessages` */
export const CHAT_PDF_ID = '44444444-4444-4444-8444-444444444444'
/** the open chat's messages, oldest first: the other side's, the person's, a multi-line one and a file */
export function chatMessages(locale: string): ChatMessageItem[] {
  const s = (key: string) => storyT(locale, `storybook.chats.${key}`)
  return [
    { id: 'm1', kind: 'text', body: s('incoming'), mine: false, createdAt: DAYS_BEFORE, file: null },
    { id: 'm2', kind: 'text', body: s('outgoing'), mine: true, createdAt: HOURS_BEFORE, file: null },
    { id: 'm3', kind: 'text', body: s('multiline'), mine: false, createdAt: CHAT_TIMES.justBefore, file: null },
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
