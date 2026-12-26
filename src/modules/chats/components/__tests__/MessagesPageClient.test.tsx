/**
 * MessagesPageClient (Task 1235 R3-4): the open chat keeps every message it has shown. The server's newest messages are a window of a fixed size: when a newer one arrives the oldest of the
 * window leaves it, and it must not leave the thread. When more arrived than one window holds, the old messages are dropped, so no hole stands between old and new ones.
 * The earlier messages are read through the browser client (AC13; Review 4 F13, F15): they stand above the ones shown, and an answer for a thread that has started again since is dropped.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { NextIntlClientProvider } from 'next-intl'
import { theme } from '@/design-system/mantine/theme'
import { setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import messages from '../../../../../messages/en.json'
import type { ChatMessageItem, MessagesPageData, SelectedChat } from '@/modules/chats/lib/messagesPage'
import { chatClock } from '@/modules/chats/lib/chatTime'

const page1235 = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), live: [] as { userId: string; onChange: () => void }[] }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: page1235.push, refresh: page1235.refresh, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }) }))
vi.mock('../../hooks/useChatLive', () => ({ useChatLive: (userId: string, onChange: () => void) => { page1235.live.push({ userId, onChange }) } }))
vi.mock('../../actions/chatState', () => ({ archiveChat: vi.fn(), blockChat: vi.fn(), markChatRead: vi.fn(async () => ({ ok: true })), markChatUnread: vi.fn(), unarchiveChat: vi.fn(), unblockChat: vi.fn() }))
vi.mock('../../actions/sendChatMessage', () => ({ sendChatMessage: vi.fn() }))
vi.mock('../../lib/sendChatFile', () => ({ sendChatFile: vi.fn() }))
vi.mock('../../actions/startArbitration', () => ({ startArbitration: vi.fn() }))
vi.mock('@/lib/supabase/client', () => ({ createClient: vi.fn() }))

import { MessagesPageClient } from '../MessagesPageClient'
import { startArbitration } from '../../actions/startArbitration'
import { markChatRead, markChatUnread } from '../../actions/chatState'
import { CHATS_CHANGED_EVENT, isOpenChat } from '../../lib/chatsChanged'
import { createClient } from '@/lib/supabase/client'

const CHAT = '33333333-3333-4333-8333-333333333333'
/** the message of the `n`th minute after 10:00 */
const item = (n: number): ChatMessageItem => ({ id: `m${n}`, kind: 'text', body: `message ${n};`, mine: false, createdAt: new Date(Date.UTC(2026, 11, 20, 10, n)).toISOString(), file: null })
const span = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => item(from + i))
const numbers = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

function data(shown: ChatMessageItem[]): MessagesPageData {
  const chat: SelectedChat['chat'] = {
    id: CHAT, title: 'Two rooms in Tirana', listingSlug: null, listingStatus: null, hasListing: false, partnerName: 'Ardit', partnerCompany: null, partnerAvatarUrl: null, accountDeleted: false,
    lastMessageAt: null, lastActivityAt: '2026-12-20T10:00:00.000Z', unread: false, blocked: false, blockedByMe: false, writable: true, box: 'active',
  }
  return { failed: false, box: 'active', chats: [], total: 0, page: 1, perPage: 30, search: '', chatGiven: true, selected: { chat, notice: null, messages: shown, hasEarlier: true, viewer: { name: 'Elira Kola', avatarUrl: null }, arbitrations: [] }, archiveUnread: 0, readAt: '2026-12-20T10:05:00.000Z' }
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

// Task 1238 AC7: the arbitration of the chat on its page
describe('the arbitration on the chat page (Task 1238)', () => {
  const t = messages.chats as Record<string, string>
  const shownWith = (arbitrations: NonNullable<Extract<MessagesPageData, { failed: false }>['selected']>['arbitrations']) => {
    const given = data(span(1, 2))
    if (given.failed || !given.selected) throw new Error('the fixture holds an open chat')
    return <MessagesPageClient box="active" locale="en" viewerId="11111111-1111-4111-8111-111111111111" data={{ ...given, selected: { ...given.selected, arbitrations } }} />
  }
  // later than the loaded messages: one older than them waits for the earlier ones
  const ticket = (status: 'open' | 'done') => ({ id: 'a1', status, mine: true, reason: 'money back', decision: status === 'done' ? 'refunded' : null, createdAt: '2026-12-20T10:03:00.000Z', decidedAt: status === 'done' ? '2026-12-20T10:04:00.000Z' : null })
  const openMenu = () => fireEvent.click(screen.getByRole('button', { name: t.menu_label }))

  it('the thread shows what was read; while one is unfinished the menu has no item, after it is finished it has one again', () => {
    const view = render(shownWith([ticket('open')]), { wrapper: Providers })
    expect(screen.getByText('money back')).toBeTruthy()
    openMenu()
    expect(screen.queryByRole('menuitem', { name: t.arbitration_start })).toBeNull()
    view.unmount()
    render(shownWith([ticket('done')]), { wrapper: Providers })
    openMenu()
    expect(screen.getByRole('menuitem', { name: t.arbitration_start })).toBeTruthy()
  })

  it('[1238-ID-WITH-ARBITRATION] the chat ID stands under the messages only in a chat with an arbitration, a finished one too; no chat says who reads it (owner, 2026-12-26)', () => {
    const copy = () => screen.queryByRole('button', { name: t.arbitration_copy_id.replace('{id}', CHAT) })
    const view = render(shownWith([]), { wrapper: Providers })
    expect(copy()).toBeNull()
    expect(screen.queryByText(/administration may/i)).toBeNull()
    view.unmount()
    render(shownWith([ticket('done')]), { wrapper: Providers })
    expect(copy()).toBeTruthy()
    expect(screen.queryByText(/administration may/i)).toBeNull()
  })

  it('the menu opens the dialog, and a send calls the action and reads the page again', async () => {
    page1235.refresh.mockClear()
    vi.mocked(startArbitration).mockReset().mockResolvedValue({ ok: true })
    render(shownWith([]), { wrapper: Providers })
    openMenu()
    fireEvent.click(screen.getByRole('menuitem', { name: t.arbitration_start }))
    const dialog = await screen.findByRole('dialog', { name: t.arbitration_dialog_title })
    fireEvent.change(within(dialog).getByLabelText(t.arbitration_reason_label), { target: { value: 'money back' } })
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: t.arbitration_submit })) })
    expect(startArbitration).toHaveBeenCalledExactlyOnceWith({ chatId: CHAT, reason: 'money back' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(page1235.refresh).toHaveBeenCalled()
  })
})

describe('the person\'s own picture (owner, 2026-12-23)', () => {
  it('the open chat is given the name the server read, so an own message shows it', () => {
    render(page([{ ...item(0), mine: true }]), { wrapper: Providers })
    expect(document.querySelector('[data-own="true"] .mantine-Avatar-placeholder')?.textContent).toBe('EK')
  })
})

describe('the times of the page do not depend on the clock of the machine that renders it (R3-6)', () => {
  it('a row and a message are dated against the instant the server read them: on that day each shows its clock in the browser\'s zone (owner, 2026-12-23)', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-12-25T00:00:00.000Z'))
      const shown = data([item(0)])
      if (shown.failed || !shown.selected) throw new Error('the fixture holds an open chat')
      render(<MessagesPageClient box="active" locale="en" viewerId="11111111-1111-4111-8111-111111111111" data={{ ...shown, chats: [shown.selected.chat], total: 1 }} />, { wrapper: Providers })
      expect([...document.querySelectorAll('time')].map((time) => time.textContent)).toEqual([chatClock('2026-12-20T10:00:00.000Z', 'en'), chatClock('2026-12-20T10:00:00.000Z', 'en')])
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

describe('a chat is read when it is opened or a message arrives in it (owner, 2026-12-22)', () => {
  /** the page of the chat with the messages `1..shown`; its row says `unread` and knows the messages up to `inRow` (the row is read before the messages) */
  function view(unread: boolean, inRow: number, shown = inRow) {
    const given = data(span(1, shown))
    if (given.failed || !given.selected) throw new Error('the fixture holds an open chat')
    const chat = { ...given.selected.chat, unread, lastMessageAt: item(inRow).createdAt }
    return <MessagesPageClient box="active" locale="en" viewerId="11111111-1111-4111-8111-111111111111" data={{ ...given, selected: { ...given.selected, chat } }} />
  }
  const open = (element: React.ReactElement) => render(element, { wrapper: Providers })

  beforeEach(() => {
    vi.mocked(markChatRead).mockClear()
  })

  it('[1235-UNREAD-ELSEWHERE] a mark "unread" made on another device is not undone by the chat open here', async () => {
    const { rerender } = open(view(false, 2))
    await act(async () => rerender(view(true, 2)))
    expect(markChatRead).not.toHaveBeenCalled()
  })

  it('a chat opened unread is read once; a mark "unread" after it stays', async () => {
    const { rerender } = open(view(true, 2))
    await act(async () => rerender(view(false, 2)))
    await act(async () => rerender(view(true, 2)))
    expect(markChatRead).toHaveBeenCalledTimes(1)
  })

  it('a message that arrives in the open chat is read', async () => {
    const { rerender } = open(view(false, 2))
    await act(async () => rerender(view(true, 3)))
    expect(markChatRead).toHaveBeenCalledTimes(1)
  })

  it('[1235-UNREAD-BETWEEN-READS] a message that came between the read of the row and of the messages is read with the next read of the page', async () => {
    const { rerender } = open(view(false, 2))
    await act(async () => rerender(view(false, 2, 3)))
    await act(async () => rerender(view(true, 3)))
    expect(markChatRead).toHaveBeenCalledTimes(1)
  })
})

// A hidden tab shows nothing: what arrives in the chat left open there was not seen (owner, 2026-12-24).
describe('the chat open in a tab that is hidden (owner, 2026-12-24)', () => {
  let tab: DocumentVisibilityState = 'visible'
  let visibility: { mockRestore: () => void }
  beforeEach(() => {
    tab = 'visible'
    visibility = vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => tab)
    vi.mocked(markChatRead).mockClear()
  })
  afterEach(() => visibility.mockRestore())

  /** the tab goes to the background or comes back */
  const turn = (to: DocumentVisibilityState) => act(async () => {
    tab = to
    document.dispatchEvent(new Event('visibilitychange'))
  })
  function view(unread: boolean, inRow: number) {
    const given = data(span(1, inRow))
    if (given.failed || !given.selected) throw new Error('the fixture holds an open chat')
    const chat = { ...given.selected.chat, unread, lastMessageAt: item(inRow).createdAt }
    return <MessagesPageClient box="active" locale="en" viewerId="11111111-1111-4111-8111-111111111111" data={{ ...given, selected: { ...given.selected, chat } }} />
  }

  it('[R1-UNREAD-HIDDEN] a message that arrives while the tab is hidden is read when the tab is shown, not before', async () => {
    const { rerender } = render(view(false, 2), { wrapper: Providers })
    await turn('hidden')
    await act(async () => rerender(view(true, 3)))
    expect(markChatRead).not.toHaveBeenCalled()
    await turn('visible')
    expect(markChatRead).toHaveBeenCalledTimes(1)
  })

  it('[R1-OPEN-HIDDEN] a chat opened in a background tab is neither read nor held until the tab is shown', async () => {
    tab = 'hidden'
    render(view(true, 2), { wrapper: Providers })
    await act(async () => {})
    expect(markChatRead).not.toHaveBeenCalled()
    expect(isOpenChat(CHAT)).toBe(false)
    await turn('visible')
    expect(markChatRead).toHaveBeenCalledTimes(1)
    expect(isOpenChat(CHAT)).toBe(true)
  })

  it('[R1-HOLD-HIDDEN] while the tab is hidden the header counts the open chat again, and it is held again on return', async () => {
    const asked = vi.fn()
    window.addEventListener(CHATS_CHANGED_EVENT, asked)
    render(view(false, 2), { wrapper: Providers })
    await turn('hidden')
    expect(isOpenChat(CHAT)).toBe(false)
    expect(asked).toHaveBeenCalled()
    await turn('visible')
    expect(isOpenChat(CHAT)).toBe(true)
    window.removeEventListener(CHATS_CHANGED_EVENT, asked)
  })
})

describe('"mark unread" leaves the chat only while it is still the one open (Task 1236 R2-4, R2-AC2)', () => {
  const t = messages.chats as Record<string, string>
  const viewer = '11111111-1111-4111-8111-111111111111'
  const shown = (given: MessagesPageData) => <MessagesPageClient box="active" locale="en" viewerId={viewer} data={given} />
  const read = () => {
    const given = data(span(1, 2))
    if (given.failed || !given.selected) throw new Error('the fixture holds an open chat')
    return { ...given, selected: given.selected }
  }
  /** the page with its open chat, "mark unread" pressed and its answer held back */
  async function markUnread() {
    page1235.push.mockReset()
    page1235.refresh.mockReset()
    let release!: (answer: { ok: true }) => void
    vi.mocked(markChatUnread).mockReturnValueOnce(new Promise((resolve) => { release = resolve }) as never)
    const view = render(shown(read()), { wrapper: Providers })
    fireEvent.click(screen.getByRole('button', { name: t.menu_label }))
    fireEvent.click(await screen.findByRole('menuitem', { name: t.menu_mark_unread }))
    expect(markChatUnread).toHaveBeenLastCalledWith(CHAT)
    return { view, answer: () => act(async () => release({ ok: true })) }
  }

  it('with the chat still open it goes to the list once', async () => {
    const { answer } = await markUnread()
    await answer()
    expect(page1235.push.mock.calls).toEqual([['/en/messages']])
    expect(page1235.refresh).not.toHaveBeenCalled()
  })

  it.each<[string, () => MessagesPageData]>([
    ['another chat is open', () => {
      const given = read()
      return { ...given, selected: { ...given.selected, chat: { ...given.selected.chat, id: '33333333-3333-4333-8333-333333333334' } } }
    }],
    ['no chat is open', () => ({ ...read(), chatGiven: false, selected: null })],
    ['the read of the page failed', () => ({ failed: true })],
  ])('when %s by then, the answer moves nobody', async (_when, next) => {
    const { view, answer } = await markUnread()
    view.rerender(shown(next()))
    await answer()
    expect(page1235.push).not.toHaveBeenCalled()
    // [R3-AC2] nobody is moved, and what is on the screen is read again
    expect(page1235.refresh).toHaveBeenCalledTimes(1)
  })

  it('when the page was left by then, the answer moves nobody', async () => {
    const { view, answer } = await markUnread()
    view.unmount()
    await answer()
    expect(page1235.push).not.toHaveBeenCalled()
    expect(page1235.refresh).not.toHaveBeenCalled()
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

describe('the earlier messages the browser reads (R3-4, AC13; Review 4 F13, F15)', () => {
  const t = messages.chats as Record<string, string>
  type Answer = { data: unknown; error: unknown }
  /** what the browser client was asked, each read answered by the case when it chooses */
  let reads: { filter: string; limit: number; answer: (result: Answer) => void }[] = []
  let watching: { see: () => void; watched: Element[]; gone: boolean }[] = []

  beforeEach(() => {
    reads = []
    watching = []
    vi.stubGlobal('IntersectionObserver', class {
      self: (typeof watching)[number]
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        this.self = { see: () => callback([{ isIntersecting: true }]), watched: [], gone: false }
        watching.push(this.self)
      }
      observe(element: Element) { this.self.watched.push(element) }
      unobserve() {}
      disconnect() { this.self.gone = true }
    })
    vi.mocked(createClient).mockImplementation(() => {
      let filter = ''
      const query = {
        select: () => query,
        eq: () => query,
        or: (value: string) => { filter = value; return query },
        order: () => query,
        limit: (limit: number) => new Promise<Answer>((answer) => { reads.push({ filter, limit, answer }) }),
      }
      return { from: () => query } as never
    })
  })

  /** the rows of the messages `from`..`to` as the database answers them: newest first */
  const rows = (from: number, to: number) => span(from, to).reverse().map((message) => ({ id: message.id, sender_id: null, kind: 'text', body: message.body, created_at: message.createdAt, chat_files: null }))
  /** brings the place above the thread into view, as scrolling up does */
  const seeTop = () => act(async () => { watching.filter((each) => !each.gone && each.watched[0]?.getAttribute('data-testid') === 'chat-earlier').at(-1)!.see() })
  const answer = (result: Answer) => act(async () => { reads.at(-1)!.answer(result) })

  it('[1235-EARLIER-READ] each read stands above the messages shown, oldest first, loses none, asks for one row more than it shows and ends when fewer come back', async () => {
    render(page(span(40, 59)), { wrapper: Providers })
    await seeTop()
    expect(reads.map((read) => read.limit)).toEqual([21])
    expect(reads[0].filter, 'before the oldest message shown').toContain('m40')
    await answer({ data: rows(19, 39), error: null })
    expect(bodies()).toEqual(numbers(20, 59))
    expect(screen.queryByTestId('chat-earlier'), 'the extra row says that earlier ones exist').not.toBeNull()

    await seeTop()
    expect(reads).toHaveLength(2)
    expect(reads[1].filter).toContain('m20')
    await answer({ data: rows(10, 19), error: null })
    expect(bodies()).toEqual(numbers(10, 59))
    expect(screen.queryByTestId('chat-earlier')).toBeNull()
  })

  it('a read answered after one message left the window of the newest ones is kept', async () => {
    const { rerender } = render(page(span(40, 59)), { wrapper: Providers })
    await seeTop()
    rerender(page(span(41, 60)))
    await answer({ data: rows(30, 39), error: null })
    expect(bodies()).toEqual(numbers(30, 60))
  })

  it('a failed read says so, keeps the messages and offers the button', async () => {
    render(page(span(40, 59)), { wrapper: Providers })
    await seeTop()
    await answer({ data: null, error: { message: 'refused' } })
    expect(screen.getByText(t.earlier_failed)).toBeTruthy()
    expect(screen.getByRole('button', { name: t.earlier })).toBeTruthy()
    expect(bodies()).toEqual(numbers(40, 59))
  })

  it.each([
    ['messages', { data: rows(80, 99), error: null }],
    ['a failure', { data: null, error: { message: 'refused' } }],
  ])('[1235-EARLIER-LATE] %s answered after the thread started again is dropped, so no hole stands in it, and the next read starts from the new window (Review 4 F13)', async (_, result) => {
    const { rerender } = render(page(span(100, 119)), { wrapper: Providers })
    await seeTop()
    rerender(page(span(150, 169)))
    await answer(result)
    expect(bodies()).toEqual(numbers(150, 169))
    expect(screen.queryByText(t.earlier_failed)).toBeNull()
    expect(screen.queryByText(t.earlier_loading)).toBeNull()
    await seeTop()
    expect(reads).toHaveLength(2)
    expect(reads[1].filter).toContain('m150')
  })
})
