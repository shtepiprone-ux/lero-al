/**
 * MessagesPageClient (Task 1235 R3-4): the open chat keeps every message it has shown. The server's newest messages are a window of a fixed size: when a newer one arrives the oldest of the
 * window leaves it, and it must not leave the thread. When more arrived than one window holds, the old messages are dropped, so no hole stands between old and new ones.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { NextIntlClientProvider } from 'next-intl'
import { theme } from '@/design-system/mantine/theme'
import { setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import messages from '../../../../../messages/en.json'
import type { ChatMessageItem, MessagesPageData, SelectedChat } from '@/modules/chats/lib/messagesPage'

const page1235 = vi.hoisted(() => ({ refresh: vi.fn(), live: [] as { userId: string; onChange: () => void }[] }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: page1235.refresh, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }) }))
vi.mock('../../hooks/useChatLive', () => ({ useChatLive: (userId: string, onChange: () => void) => { page1235.live.push({ userId, onChange }) } }))
vi.mock('../../actions/chatState', () => ({ archiveChat: vi.fn(), blockChat: vi.fn(), markChatRead: vi.fn(async () => ({ ok: true })), markChatUnread: vi.fn(), unarchiveChat: vi.fn(), unblockChat: vi.fn() }))
vi.mock('../../actions/sendChatMessage', () => ({ sendChatMessage: vi.fn() }))
vi.mock('../../lib/sendChatFile', () => ({ sendChatFile: vi.fn() }))
vi.mock('@/lib/supabase/client', () => ({ createClient: vi.fn() }))

import { MessagesPageClient } from '../MessagesPageClient'
import { markChatRead } from '../../actions/chatState'
import { CHATS_CHANGED_EVENT, isOpenChat } from '../../lib/chatsChanged'

const CHAT = '33333333-3333-4333-8333-333333333333'
const item = (n: number): ChatMessageItem => ({ id: `m${n}`, kind: 'text', body: `message ${n};`, mine: false, createdAt: `2026-12-20T10:${String(n).padStart(2, '0')}:00.000Z`, file: null })
const span = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => item(from + i))

function data(shown: ChatMessageItem[]): MessagesPageData {
  const chat: SelectedChat['chat'] = {
    id: CHAT, title: 'Two rooms in Tirana', listingSlug: null, listingStatus: null, hasListing: false, partnerName: 'Ardit', partnerCompany: null, partnerAvatarUrl: null, accountDeleted: false,
    lastMessage: null, lastActivityAt: '2026-12-20T10:00:00.000Z', unread: false, blocked: false, blockedByMe: false, writable: true, box: 'active',
  }
  return { failed: false, box: 'active', chats: [], total: 0, page: 1, perPage: 30, search: '', chatGiven: true, selected: { chat, notice: null, messages: shown, hasEarlier: true }, archiveUnread: 0, readAt: '2026-12-20T10:05:00.000Z' }
}

const Providers = ({ children }: { children: React.ReactNode }) => (
  <NextIntlClientProvider locale="en" messages={messages as never} timeZone="Europe/Tirane"><MantineProvider theme={theme} env="test">{children}</MantineProvider></NextIntlClientProvider>
)
const page = (shown: ChatMessageItem[]) => <MessagesPageClient box="active" locale="en" viewerId="11111111-1111-4111-8111-111111111111" data={data(shown)} />
const bodies = () => [...document.querySelectorAll('[data-own]')].map((bubble) => Number(/message (\d+);/.exec(bubble.textContent ?? '')?.[1]))

beforeEach(() => {
  setViewport(1280)
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('scrollBy', vi.fn())
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the times of the page do not depend on the clock of the machine that renders it (R3-6)', () => {
  it('a row and a message are counted from the instant the server read them, so the server and the browser write the same text', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-25T00:00:00.000Z'))
      const shown = data([item(0)])
      if (shown.failed || !shown.selected) throw new Error('the fixture holds an open chat')
      render(<MessagesPageClient box="active" locale="en" viewerId="11111111-1111-4111-8111-111111111111" data={{ ...shown, chats: [shown.selected.chat], total: 1 }} />, { wrapper: Providers })
      expect([...document.querySelectorAll('time')].map((time) => time.textContent)).toEqual(['5 minutes ago', '5 minutes ago'])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the list follows the messages of every chat (R3-11)', () => {
  it('listens for the person once, with a chat open or not, and reads the page again for a change', () => {
    for (const open of [true, false]) {
      page1235.live = []
      page1235.refresh.mockClear()
      const given = data(span(1, 2))
      if (given.failed) throw new Error('the fixture is a read page')
      const view = render(<MessagesPageClient box="active" locale="en" viewerId="11111111-1111-4111-8111-111111111111" data={open ? given : { ...given, chatGiven: false, selected: null }} />, { wrapper: Providers })
      expect([...new Set(page1235.live.map((each) => each.userId))]).toEqual(['11111111-1111-4111-8111-111111111111'])
      page1235.live.at(-1)!.onChange()
      expect(page1235.refresh).toHaveBeenCalledTimes(1)
      view.unmount()
    }
  })
})

describe('the header and the chat on the screen (R3-7)', () => {
  it('holds the open chat while it is shown, and asks for the header count when it is left', () => {
    const asked = vi.fn()
    window.addEventListener(CHATS_CHANGED_EVENT, asked)
    const shown = render(page(span(1, 2)), { wrapper: Providers })
    expect(isOpenChat(CHAT)).toBe(true)
    expect(asked).not.toHaveBeenCalled()
    shown.unmount()
    expect(isOpenChat(CHAT)).toBe(false)
    expect(asked).toHaveBeenCalled()
    window.removeEventListener(CHATS_CHANGED_EVENT, asked)
  })

  it('a mark that fails asks for the header count: the chat is still unread', async () => {
    vi.mocked(markChatRead).mockResolvedValueOnce({ error: 'save_failed' } as never)
    const asked = vi.fn()
    window.addEventListener(CHATS_CHANGED_EVENT, asked)
    const unread = data(span(1, 2))
    if (unread.failed || !unread.selected) throw new Error('the fixture holds an open chat')
    render(<MessagesPageClient box="active" locale="en" viewerId="11111111-1111-4111-8111-111111111111" data={{ ...unread, selected: { ...unread.selected, chat: { ...unread.selected.chat, unread: true } } }} />, { wrapper: Providers })
    await waitFor(() => expect(asked).toHaveBeenCalled())
    window.removeEventListener(CHATS_CHANGED_EVENT, asked)
  })
})

describe('the thread keeps what it showed (R3-4)', () => {
  it('a message that leaves the window of the newest ones stays in the thread, in its place', () => {
    const { rerender } = render(page(span(1, 20)), { wrapper: Providers })
    expect(bodies()).toEqual(span(1, 20).map((_, i) => i + 1))
    rerender(page(span(2, 21)))
    rerender(page(span(4, 23)))
    expect(screen.getByText('message 1;')).toBeTruthy()
    expect(bodies()).toEqual(Array.from({ length: 23 }, (_, i) => i + 1))
  })

  it('when none of the old window is left, the thread starts from the new one, with no hole', () => {
    const { rerender } = render(page(span(1, 20)), { wrapper: Providers })
    rerender(page(span(30, 49)))
    expect(bodies()).toEqual(Array.from({ length: 20 }, (_, i) => i + 30))
  })
})
