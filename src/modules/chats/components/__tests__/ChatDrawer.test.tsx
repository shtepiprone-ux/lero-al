/**
 * Task 1236 R1: the chat panel of the listing page. It opens on the chat the card asked for, lists the person's chats, and is closed by its X, by Escape
 * and by the listing link. The real `ChatDrawer`, `ChatDrawerView`, `MantineDrawer`, `ChatThread`, `ChatList` and `ChatThreadView` render; the read
 * (`readMessagesData`), the live signal, the actions and the router are doubles. The invariants: the panel shows only the latest read of the viewer it was
 * opened for, it closes and drops what it read when that viewer is gone, and it never calls the router.
 */
import React, { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { NextIntlClientProvider } from 'next-intl'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { theme } from '@/design-system/mantine/theme'
import { matchesQuery } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import messages from '../../../../../messages/en.json'
import type { ChatListItem, MessagesPageData, SelectedChat } from '@/modules/chats/lib/messagesPage'

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => router }))
const reads = vi.hoisted(() => ({ readMessagesData: vi.fn() }))
vi.mock('../../lib/readChats', () => reads)
const live = vi.hoisted(() => ({ calls: [] as { userId: string; onChange: () => void }[] }))
vi.mock('../../hooks/useChatLive', () => ({ useChatLive: (userId: string, onChange: () => void) => { live.calls.push({ userId, onChange }) } }))
const state = vi.hoisted(() => ({ archiveChat: vi.fn(), blockChat: vi.fn(), markChatRead: vi.fn(), markChatUnread: vi.fn(), unarchiveChat: vi.fn(), unblockChat: vi.fn() }))
vi.mock('../../actions/chatState', () => state)
const sent = vi.hoisted(() => ({ sendChatMessage: vi.fn() }))
vi.mock('../../actions/sendChatMessage', () => sent)
const files = vi.hoisted(() => ({ sendChatFile: vi.fn() }))
vi.mock('../../lib/sendChatFile', () => files)
const arbitration = vi.hoisted(() => ({ startArbitration: vi.fn() }))
vi.mock('../../actions/startArbitration', () => arbitration)
vi.mock('../../lib/useChatPreviews', () => ({ useChatPreviews: () => ({ 'photo-1': 'blob:https://lero.al/one' }) }))
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const browser = vi.hoisted(() => ({ client: { marker: 'browser-client' } }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => browser.client }))

import { CHATS_CHANGED_EVENT, isOpenChat } from '../../lib/chatsChanged'
import { ChatDrawer, type ChatDrawerProps } from '../ChatDrawer'

const t = messages.chats as Record<string, string>
const c = messages.common as unknown as Record<string, string>
const VIEWER = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const CHAT = '33333333-3333-4333-8333-333333333333'
const SECOND = '33333333-3333-4333-8333-333333333334'

function item(overrides: Partial<ChatListItem> = {}): ChatListItem {
  return {
    id: CHAT, title: 'Two rooms in Tirana', listingSlug: 'two-rooms-tirana', listingStatus: 'active', hasListing: true, partnerName: 'Ardit', partnerCompany: null,
    partnerAvatarUrl: null, accountDeleted: false, lastMessageAt: '2026-12-20T10:00:00.000Z', lastActivityAt: '2026-12-20T10:00:00.000Z', unread: false, blocked: false,
    blockedByMe: false, writable: true, box: 'active', ...overrides,
  }
}

type Read = { box: 'active' | 'archive'; chat?: unknown; q?: unknown; page?: unknown; viewerId: string }

/** the data one read answers: the chat asked for with one message of `body`, or the list of the box */
function answer(input: Read, body = 'Hello from Ardit'): Extract<MessagesPageData, { failed: false }> {
  const selected: SelectedChat | null = typeof input.chat === 'string'
    ? { chat: item({ id: input.chat }), notice: null, messages: [{ id: `m-${input.chat}`, kind: 'text', body, mine: false, createdAt: '2026-12-20T10:00:00.000Z', file: null }], hasEarlier: false, viewer: { name: 'Elira', avatarUrl: null }, arbitrations: [] }
    : null
  const chats = input.box === 'archive' ? [item({ id: SECOND, title: 'Old flat in Durres', box: 'archive', partnerName: 'Besa' })] : [item(), item({ id: SECOND, title: 'Studio in Vlora', partnerName: 'Ilir' })]
  return { failed: false, box: input.box, chats, total: chats.length, page: 1, perPage: 30, search: '', chatGiven: input.chat !== undefined, selected, archiveUnread: 0, readAt: '2026-12-20T10:05:00.000Z' }
}

/** a matchMedia whose width can change, with the change events `useMediaQuery` listens to */
let width = 1280
const listeners = new Set<{ query: string; callback: (event: { matches: boolean }) => void }>()
function stubViewport(start: number) {
  width = start
  listeners.clear()
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    get matches() { return matchesQuery(query, width) }, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
    addEventListener: (_type: string, callback: (event: { matches: boolean }) => void) => { listeners.add({ query, callback }) },
    removeEventListener: (_type: string, callback: (event: { matches: boolean }) => void) => { listeners.forEach((each) => { if (each.callback === callback) listeners.delete(each) }) },
  })))
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
}
async function resize(next: number) {
  width = next
  await act(async () => { [...listeners].forEach((each) => each.callback({ matches: matchesQuery(each.query, width) })) })
}

const signedIn: ChatDrawerProps['session'] = { userId: VIEWER, status: 'authenticated' }
const onClose = vi.fn()

function tree(props: { request?: ChatDrawerProps['request']; viewerId?: string; session?: ChatDrawerProps['session']; opened?: boolean }) {
  return (
    <NextIntlClientProvider locale="en" messages={messages as never} timeZone="Europe/Tirane">
      <MantineProvider theme={theme} env="test">
        <button type="button">page button</button>
        {(props.opened ?? true) && <ChatDrawer request={props.request ?? { chatId: CHAT }} viewerId={props.viewerId ?? VIEWER} session={props.session ?? signedIn} onClose={onClose} />}
      </MantineProvider>
    </NextIntlClientProvider>
  )
}

const panel = () => screen.getByRole('dialog', { name: t.panel_title })
const noPanel = () => screen.queryByRole('dialog', { name: t.panel_title })
const inPanel = () => within(panel())
const bodyShown = () => screen.findByText('Hello from Ardit')
const composer = () => inPanel().getByRole('textbox', { name: t.composer_label }) as HTMLTextAreaElement
const boxOf = (call: unknown[]) => (call[1] as Read).box
const lastRead = () => reads.readMessagesData.mock.calls.at(-1)![1] as Read
const press = (name: string) => fireEvent.click(inPanel().getByRole('button', { name }))
const escape = (target: Element | Window = window, init: KeyboardEventInit = {}) => fireEvent.keyDown(target, { key: 'Escape', ...init })

/** the header of the list names the box shown; an open chat has no such menu */
const boxMenu = () => inPanel().getByRole('button', { name: (name) => name === t.active_title || name === t.archive_title })
const noBoxMenu = () => inPanel().queryByRole('button', { name: (name) => name === t.active_title || name === t.archive_title || name === t.panel_title })
async function chooseBox(name: string) {
  fireEvent.click(boxMenu())
  fireEvent.click(await screen.findByRole('menuitem', { name }))
}

beforeEach(() => {
  stubViewport(1280)
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('scrollBy', vi.fn())
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
  live.calls = []
  onClose.mockReset()
  Object.values(router).forEach((each) => each.mockReset())
  Object.values(state).forEach((each) => each.mockReset().mockResolvedValue({ ok: true }))
  sent.sendChatMessage.mockReset().mockResolvedValue({ ok: true })
  files.sendChatFile.mockReset().mockResolvedValue({ ok: true })
  arbitration.startArbitration.mockReset().mockResolvedValue({ ok: true })
  reads.readMessagesData.mockReset().mockImplementation(async (_db: unknown, input: Read) => answer(input))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('[R-AC2] the panel of the listing page', () => {
  it('opens on the chat the card asked for, read with the browser client for the viewer', async () => {
    render(tree({}))
    expect(await bodyShown()).toBeTruthy()
    expect(reads.readMessagesData.mock.calls[0][0]).toBe(browser.client)
    expect(reads.readMessagesData.mock.calls[0][1]).toMatchObject({ chat: CHAT, viewerId: VIEWER })
    expect(panel().getAttribute('aria-labelledby')).toBeNull()
    expect(panel().getAttribute('aria-label')).toBe(t.panel_title)
  })

  it('back returns to the list of the chat\'s box, a row opens its chat, and the menu switches the box', async () => {
    render(tree({}))
    await bodyShown()

    press(t.back)
    await waitFor(() => expect(inPanel().getByText('Studio in Vlora')).toBeTruthy())
    expect(boxOf(reads.readMessagesData.mock.calls.at(-1)!)).toBe('active')
    expect(screen.queryByText('Hello from Ardit')).toBeNull()

    fireEvent.click(inPanel().getByRole('button', { name: /Studio in Vlora/ }))
    await bodyShown()
    expect(lastRead()).toMatchObject({ chat: SECOND })

    press(t.back)
    await waitFor(() => expect(inPanel().getByText('Studio in Vlora')).toBeTruthy())
    await chooseBox(t.archive_title)
    await waitFor(() => expect(inPanel().getByText('Old flat in Durres')).toBeTruthy())
    expect(lastRead()).toMatchObject({ box: 'archive' })
    expect(lastRead().chat).toBeUndefined()

    await chooseBox(t.box_active)
    await waitFor(() => expect(inPanel().getByText('Studio in Vlora')).toBeTruthy())
    expect(lastRead()).toMatchObject({ box: 'active' })
  })

  // jsdom computes no layout: the rules Mantine writes for the row are read
  it('a row of the panel\'s list keeps its photo beside its words at every width: the panel is not the narrow column of the chats page', async () => {
    render(tree({}))
    await bodyShown()
    press(t.back)
    await waitFor(() => expect(inPanel().getByText('Studio in Vlora')).toBeTruthy())
    const flex = inPanel().getByRole('button', { name: /Studio in Vlora/ }).querySelector('.mantine-Flex-root') as HTMLElement
    // one value for every width is an inline style; a value by width is a rule of the element's own class
    expect(flex.style.flexDirection).toBe('row')
    const own = [...flex.classList].find((name) => name.startsWith('__m__-'))
    const css = [...document.querySelectorAll('style[data-mantine-styles="inline"]')].map((style) => style.textContent).join('')
    // the class name comes from the page, so it is looked for as text and no pattern is built from it
    expect(css.split('}').filter((rule) => rule.includes(`.${own}{`) && rule.includes('flex-direction'))).toEqual([])
  })

  it('a search of the list is one read with the search, and no router call', async () => {
    render(tree({}))
    await bodyShown()
    press(t.back)
    await waitFor(() => expect(inPanel().getByText('Studio in Vlora')).toBeTruthy())
    const search = inPanel().getByRole('searchbox', { name: t.search_label })
    fireEvent.change(search, { target: { value: 'vlora' } })
    await act(async () => { fireEvent.submit(search.closest('form')!) })
    expect(lastRead()).toMatchObject({ box: 'active', q: 'vlora' })
    expect(router.push).not.toHaveBeenCalled()
  })

  // owner, 2026-12-24: an open chat has its own header only, as on prom.ua
  it('an open chat has one header: back, the person, the listing, its menu and the X, with no Chats menu above it', async () => {
    render(tree({}))
    await bodyShown()
    expect(noBoxMenu()).toBeNull()
    expect(inPanel().queryByRole('link', { name: t.all_chats })).toBeNull()
    const header = within(inPanel().getByTestId('chat-header'))
    for (const name of [t.back, t.menu_label, c.close]) expect(header.getByRole('button', { name })).toBeTruthy()
    expect(header.getByRole('link', { name: 'Two rooms in Tirana' })).toBeTruthy()
    expect(inPanel().getAllByRole('button', { name: c.close })).toHaveLength(1)
    press(c.close)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it.each([1280, 390])('the header of the list is the box menu and the X, and "All chats" is a link of that menu (%ipx)', async (at) => {
    stubViewport(at)
    render(tree({}))
    await bodyShown()
    press(t.back)
    await waitFor(() => expect(inPanel().getByText('Studio in Vlora')).toBeTruthy())
    expect(inPanel().queryByRole('link', { name: t.all_chats })).toBeNull()
    expect(boxMenu().textContent).toBe(t.active_title)
    fireEvent.click(boxMenu())
    const all = await screen.findByRole(at < 640 ? 'link' : 'menuitem', { name: t.all_chats })
    expect(all.tagName).toBe('A')
    expect(all.getAttribute('href')).toBe('/en/messages')
    press(c.close)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it.each<[string, () => Promise<unknown>]>([
    ['loading', () => new Promise(() => {})],
    ['failed', async () => ({ failed: true })],
    ['not found', async () => ({ ...answer({ box: 'active', viewerId: VIEWER }), selected: null })],
  ])('a chat that is %s has the back arrow and the X, and no box menu', async (_how, read) => {
    reads.readMessagesData.mockImplementationOnce(read)
    render(tree({}))
    await act(async () => {})
    expect(noBoxMenu()).toBeNull()
    expect(inPanel().getByRole('button', { name: c.close })).toBeTruthy()
    press(t.back)
    await waitFor(() => expect(inPanel().getByText('Studio in Vlora')).toBeTruthy())
    expect(lastRead()).toMatchObject({ box: 'active' })
    expect(boxMenu()).toBeTruthy()
  })

  it('the link to the listing of the open chat closes the panel', async () => {
    render(tree({}))
    await bodyShown()
    const link = inPanel().getByRole('link', { name: 'Two rooms in Tirana' })
    // a press beside the link, on the name of the other side, is not a press of the link
    fireEvent.click(within(inPanel().getByTestId('chat-header')).getByText('Ardit'))
    expect(onClose).not.toHaveBeenCalled()
    link.addEventListener('click', (event) => event.preventDefault())
    fireEvent.click(link)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  // WAI-ARIA APG, keyboard interface: a removed control leaves the focus on the body, so it is moved on
  it.each([1280, 390])('a control that goes with its screen leaves the focus in the panel, and a live read takes it from nowhere (%ipx)', async (at) => {
    stubViewport(at)
    render(tree({}))
    await bodyShown()
    const use = async (name: string | RegExp) => {
      const control = inPanel().getByRole('button', { name })
      control.focus()
      await act(async () => { fireEvent.click(control) })
    }
    await use(t.back)
    await waitFor(() => expect(inPanel().getByText('Studio in Vlora')).toBeTruthy())
    expect(document.activeElement).toBe(panel())
    await use(/Studio in Vlora/)
    await bodyShown()
    expect(document.activeElement).toBe(panel())

    ;(document.activeElement as HTMLElement).blur()
    await act(async () => { live.calls.at(-1)!.onChange() })
    expect(document.activeElement).toBe(document.body)
  })

  it('Escape closes the panel from the page and from its own field', async () => {
    render(tree({}))
    await bodyShown()
    escape(screen.getByRole('button', { name: 'page button' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    escape(composer())
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('Escape in the menu of the thread does not close the panel', async () => {
    render(tree({}))
    await bodyShown()
    press(t.menu_label)
    const entry = await screen.findByRole('menuitem', { name: t.menu_mark_unread })
    escape(entry)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('on a phone, Escape in the sheet of the thread\'s menu does not close the panel', async () => {
    stubViewport(390)
    render(tree({}))
    await bodyShown()
    press(t.menu_label)
    const entry = await screen.findByRole('button', { name: t.menu_mark_unread })
    escape(entry)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('Escape in the photo viewer does not close the panel', async () => {
    reads.readMessagesData.mockImplementation(async (_db: unknown, input: Read) => {
      const data = answer(input)
      if (!data.failed && data.selected) data.selected.messages = [{ id: 'm-photo', kind: 'file', body: '', mine: false, createdAt: '2026-12-20T10:00:00.000Z', file: { id: 'photo-1', filename: 'kitchen.webp', contentType: 'image/webp', size: 1200 } }]
      return data
    })
    render(tree({}))
    fireEvent.click(await screen.findByRole('button', { name: 'kitchen.webp' }))
    const viewer = await screen.findByRole('dialog', { name: t.photos_viewer })
    escape(within(viewer).getByRole('button', { name: messages.listing.close_gallery }))
    expect(onClose).not.toHaveBeenCalled()
  })

  it('a second press of Chat shows the chat of the listing again, from the list', async () => {
    const view = render(tree({ request: { chatId: CHAT } }))
    await bodyShown()
    press(t.back)
    await waitFor(() => expect(inPanel().getByText('Studio in Vlora')).toBeTruthy())
    view.rerender(tree({ request: { chatId: CHAT } }))
    await bodyShown()
    expect(lastRead()).toMatchObject({ chat: CHAT })
  })

  it('a chat the person cannot read is "not found", and a list with none says so', async () => {
    reads.readMessagesData.mockImplementation(async (_db: unknown, input: Read) => ({ ...answer(input), selected: null, chats: [], total: 0 }))
    render(tree({}))
    expect(await screen.findByText(t.chat_not_found)).toBeTruthy()
    press(t.back)
    expect(await screen.findByText(t.empty_active)).toBeTruthy()
    await chooseBox(t.archive_title)
    expect(await screen.findByText(t.empty_archive)).toBeTruthy()
  })
})

describe('[R-AC4] [SEC-1236-DRAWER-SESSION] the panel follows the viewer it was opened for', () => {
  const gone = async () => {
    expect(noPanel()).toBeNull()
    expect(screen.queryByText('Hello from Ardit')).toBeNull()
    expect(onClose).toHaveBeenCalled()
  }

  it.each<[string, { viewerId?: string; session?: ChatDrawerProps['session'] }]>([
    ['another viewer is rendered', { viewerId: OTHER }],
    ['the person signs out', { session: { userId: null, status: 'unauthenticated' } }],
    ['the sign-out runs', { session: { userId: VIEWER, status: 'signing_out' } }],
    ['another account is signed in', { session: { userId: OTHER, status: 'authenticated' } }],
  ])('%s: no panel, no text of the chat', async (_when, next) => {
    const view = render(tree({}))
    await bodyShown()
    view.rerender(tree(next))
    await gone()
  })

  it.each<[string, ChatDrawerProps['session']]>([
    ['the session is being refreshed', { userId: VIEWER, status: 'refreshing' }],
    ['the refresh failed', { userId: null, status: 'error' }],
  ])('while %s the panel stays', async (_when, session) => {
    const view = render(tree({}))
    await bodyShown()
    view.rerender(tree({ session }))
    expect(panel()).toBeTruthy()
    expect(screen.getByText('Hello from Ardit')).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('a read that answers after the sign-out shows nothing', async () => {
    let release!: (data: MessagesPageData) => void
    reads.readMessagesData.mockImplementation(() => new Promise((resolve) => { release = resolve }))
    const view = render(tree({}))
    view.rerender(tree({ session: { userId: null, status: 'unauthenticated' } }))
    await act(async () => release(answer({ box: 'active', chat: CHAT, viewerId: VIEWER })))
    expect(screen.queryByText('Hello from Ardit')).toBeNull()
    expect(noPanel()).toBeNull()
  })
})

describe('[R-AC5] [SEC-1236-DRAWER-STALE] only the latest read is shown', () => {
  it('an older read that answers later changes nothing', async () => {
    const waiting: { input: Read; release: (data: MessagesPageData) => void }[] = []
    reads.readMessagesData.mockImplementation((_db: unknown, input: Read) => new Promise((resolve) => { waiting.push({ input, release: resolve }) }))
    render(tree({}))
    await act(async () => waiting[0].release(answer(waiting[0].input, 'first text')))
    expect(screen.getByText('first text')).toBeTruthy()

    await act(async () => { live.calls.at(-1)!.onChange() })
    await act(async () => { live.calls.at(-1)!.onChange() })
    expect(waiting).toHaveLength(3)
    await act(async () => waiting[2].release(answer(waiting[2].input, 'newest text')))
    await act(async () => waiting[1].release({ ...answer(waiting[1].input), selected: null }))
    expect(screen.getByText('newest text')).toBeTruthy()
    expect(screen.queryByText(t.chat_not_found)).toBeNull()
  })

  it('a chat read that answers after the list was asked for does not come back', async () => {
    const waiting: { input: Read; release: (data: MessagesPageData) => void }[] = []
    reads.readMessagesData.mockImplementation((_db: unknown, input: Read) => new Promise((resolve) => { waiting.push({ input, release: resolve }) }))
    render(tree({}))
    press(t.back)
    await chooseBox(t.archive_title)
    await act(async () => waiting.at(-1)!.release(answer(waiting.at(-1)!.input)))
    expect(screen.getByText('Old flat in Durres')).toBeTruthy()
    await act(async () => waiting[0].release(answer(waiting[0].input)))
    expect(screen.getByText('Old flat in Durres')).toBeTruthy()
    expect(screen.queryByText('Hello from Ardit')).toBeNull()
  })

  it.each([
    ['answers "failed"', async () => ({ failed: true } as const)],
    ['throws', async () => { throw new Error('network') }],
  ])('a later read that %s leaves what is shown', async (_how, failing) => {
    render(tree({}))
    await bodyShown()
    reads.readMessagesData.mockImplementation(failing)
    await act(async () => { live.calls.at(-1)!.onChange() })
    expect(screen.getByText('Hello from Ardit')).toBeTruthy()
    expect(screen.queryByText(t.page_error)).toBeNull()
  })

  it('a first read that fails shows the error with a retry that reads again', async () => {
    reads.readMessagesData.mockImplementationOnce(async () => ({ failed: true }))
    render(tree({}))
    expect(await screen.findByText(t.page_error)).toBeTruthy()
    fireEvent.click(inPanel().getByRole('button', { name: messages.dashboard.common.retry }))
    expect(await bodyShown()).toBeTruthy()
    expect(reads.readMessagesData).toHaveBeenCalledTimes(2)
  })

  it('a panel that is closed reads nothing more', async () => {
    const view = render(tree({}))
    await bodyShown()
    const before = reads.readMessagesData.mock.calls.length
    view.rerender(tree({ opened: false }))
    await act(async () => { window.dispatchEvent(new Event('visibilitychange')) })
    expect(reads.readMessagesData).toHaveBeenCalledTimes(before)
  })

  // the panel learns in an effect cleanup that it is gone; Strict Mode runs that cleanup once on a panel that stays
  it('an open panel still reads under Strict Mode', async () => {
    render(<StrictMode>{tree({})}</StrictMode>)
    await bodyShown()
    // the first read starts before that cleanup, so only a read asked for afterwards tells
    press(t.back)
    expect(await inPanel().findByText('Studio in Vlora')).toBeTruthy()
  })

  it('a panel that is closed reads nothing when "mark unread" answers late', async () => {
    const answered = held<{ ok: true }>()
    state.markChatUnread.mockReturnValueOnce(answered.promise)
    const view = render(tree({}))
    await bodyShown()
    press(t.menu_label)
    fireEvent.click(await screen.findByRole('menuitem', { name: t.menu_mark_unread }))
    press(t.back)
    await waitFor(() => expect(inPanel().getByText('Studio in Vlora')).toBeTruthy())
    const before = reads.readMessagesData.mock.calls.length
    view.rerender(tree({ opened: false }))
    await act(async () => answered.release({ ok: true }))
    expect(reads.readMessagesData).toHaveBeenCalledTimes(before)
  })

  it('a panel that is closed reads nothing when a send answers late', async () => {
    const send = held<{ ok: true }>()
    sent.sendChatMessage.mockReturnValueOnce(send.promise)
    const view = render(tree({}))
    await bodyShown()
    fireEvent.change(composer(), { target: { value: 'hi' } })
    press(t.send)
    const before = reads.readMessagesData.mock.calls.length
    view.rerender(tree({ opened: false }))
    await act(async () => send.release({ ok: true }))
    expect(reads.readMessagesData).toHaveBeenCalledTimes(before)
  })
})

describe('[R-AC6] the panel\'s own draft and reads', () => {
  it('the typed text survives the change between the side panel and the full screen', async () => {
    render(tree({}))
    await bodyShown()
    fireEvent.change(composer(), { target: { value: 'half a sentence' } })
    await resize(390)
    expect(composer().value).toBe('half a sentence')
    await resize(1280)
    expect(composer().value).toBe('half a sentence')
  })

  it('a message in flight is not sent again after the form changes', async () => {
    sent.sendChatMessage.mockReturnValue(new Promise(() => {}))
    render(tree({}))
    await bodyShown()
    fireEvent.change(composer(), { target: { value: 'once' } })
    press(t.send)
    await resize(390)
    fireEvent.click(inPanel().getByRole('button', { name: t.send }))
    expect(sent.sendChatMessage).toHaveBeenCalledTimes(1)
  })

  it('a send reads the panel\'s data again and never calls the router', async () => {
    render(tree({}))
    await bodyShown()
    const before = reads.readMessagesData.mock.calls.length
    fireEvent.change(composer(), { target: { value: 'hi' } })
    await act(async () => press(t.send))
    expect(sent.sendChatMessage).toHaveBeenCalledWith({ chatId: CHAT, body: 'hi' })
    expect(reads.readMessagesData.mock.calls.length).toBeGreaterThan(before)
    expect(composer().value).toBe('')
    expect([router.push, router.refresh].map((each) => each.mock.calls.length)).toEqual([0, 0])
  })

  it('an unread chat is marked read once, then read again; "mark unread" goes to the list', async () => {
    reads.readMessagesData.mockImplementation(async (_db: unknown, input: Read) => {
      const data = answer(input)
      if (!data.failed && data.selected) data.selected.chat.unread = true
      return data
    })
    render(tree({}))
    await bodyShown()
    await waitFor(() => expect(reads.readMessagesData).toHaveBeenCalledTimes(2))
    expect(state.markChatRead).toHaveBeenCalledTimes(1)

    press(t.menu_label)
    fireEvent.click(await screen.findByRole('menuitem', { name: t.menu_mark_unread }))
    await waitFor(() => expect(inPanel().getByText('Studio in Vlora')).toBeTruthy())
    expect(state.markChatUnread).toHaveBeenCalledWith(CHAT)
    expect([router.push, router.refresh].map((each) => each.mock.calls.length)).toEqual([0, 0])
  })
})

/** an answer the test gives when it chooses */
function held<T>() {
  let release!: (value: T) => void
  const promise = new Promise<T>((resolve) => { release = resolve })
  return { promise, release }
}
const openRow = async (title: RegExp) => {
  fireEvent.click(await inPanel().findByRole('button', { name: title }))
  await bodyShown()
}

describe('[R2-AC1] "mark unread" answered late moves nobody who has moved on', () => {
  /** presses "mark unread" in the open chat and holds its answer back */
  async function markUnread() {
    const answered = held<{ ok: true }>()
    state.markChatUnread.mockReturnValueOnce(answered.promise)
    render(tree({}))
    await bodyShown()
    press(t.menu_label)
    fireEvent.click(await screen.findByRole('menuitem', { name: t.menu_mark_unread }))
    expect(state.markChatUnread).toHaveBeenCalledWith(CHAT)
    return () => act(async () => answered.release({ ok: true }))
  }

  it('another chat opened meanwhile stays', async () => {
    const answer = await markUnread()
    press(t.back)
    await openRow(/Studio in Vlora/)
    expect(lastRead()).toMatchObject({ chat: SECOND })
    await answer()
    expect(inPanel().getByTestId('chat-header')).toBeTruthy()
    expect(inPanel().queryByText('Studio in Vlora')).toBeNull()
  })

  it('the archive opened meanwhile stays', async () => {
    const answer = await markUnread()
    press(t.back)
    await waitFor(() => expect(inPanel().getByText('Studio in Vlora')).toBeTruthy())
    await chooseBox(t.archive_title)
    await waitFor(() => expect(inPanel().getByText('Old flat in Durres')).toBeTruthy())
    await answer()
    expect(inPanel().getByText('Old flat in Durres')).toBeTruthy()
    expect(boxMenu().textContent).toBe(t.archive_title)
    expect(lastRead()).toMatchObject({ box: 'archive' })
  })

  it('with the chat still open the panel goes to the list', async () => {
    const answer = await markUnread()
    await answer()
    await waitFor(() => expect(inPanel().getByText('Studio in Vlora')).toBeTruthy())
  })

  it('[R3-AC1] the list of the same box opened meanwhile is read once more and stays', async () => {
    const answer = await markUnread()
    press(t.back)
    await waitFor(() => expect(inPanel().getByText('Studio in Vlora')).toBeTruthy())
    const before = reads.readMessagesData.mock.calls.length
    await answer()
    expect(reads.readMessagesData).toHaveBeenCalledTimes(before + 1)
    expect(lastRead()).toMatchObject({ box: 'active' })
    expect(lastRead().chat).toBeUndefined()
    expect(inPanel().getByText('Studio in Vlora')).toBeTruthy()
  })
})

// Task 1238 AC7: an arbitration is started from the panel too; the dialog stands over the panel
describe('[1238] the arbitration dialog of the panel', () => {
  const dialog = () => screen.getByRole('dialog', { name: t.arbitration_dialog_title })
  const noDialog = () => screen.queryByRole('dialog', { name: t.arbitration_dialog_title })
  const reasonField = () => within(dialog()).getByLabelText(t.arbitration_reason_label) as HTMLTextAreaElement
  const submit = () => within(dialog()).getByRole('button', { name: t.arbitration_submit })
  async function openDialog() {
    render(tree({}))
    await bodyShown()
    press(t.menu_label)
    fireEvent.click(await screen.findByRole('menuitem', { name: t.arbitration_start }))
    await screen.findByRole('dialog', { name: t.arbitration_dialog_title })
  }

  it('the menu opens it, a send calls the action with the chat and the reason, closes it and reads the panel again', async () => {
    await openDialog()
    const before = reads.readMessagesData.mock.calls.length
    fireEvent.change(reasonField(), { target: { value: 'money back' } })
    await act(async () => { fireEvent.click(submit()) })
    expect(arbitration.startArbitration).toHaveBeenCalledExactlyOnceWith({ chatId: CHAT, reason: 'money back' })
    await waitFor(() => expect(noDialog()).toBeNull())
    expect(reads.readMessagesData.mock.calls.length).toBeGreaterThan(before)
    expect([router.push, router.refresh].map((each) => each.mock.calls.length)).toEqual([0, 0])
  })

  it('a refusal keeps the dialog and the typed reason, says why, and reads the panel again', async () => {
    arbitration.startArbitration.mockResolvedValueOnce({ error: 'already_open' })
    await openDialog()
    fireEvent.change(reasonField(), { target: { value: 'money back' } })
    await act(async () => { fireEvent.click(submit()) })
    expect(within(dialog()).getByRole('alert').textContent).toBe(t.arbitration_error_already_open)
    expect(reasonField().value).toBe('money back')
  })

  it('a call that fails (offline) keeps the typed reason and says it was not started', async () => {
    arbitration.startArbitration.mockRejectedValueOnce(new Error('offline'))
    await openDialog()
    fireEvent.change(reasonField(), { target: { value: 'money back' } })
    await act(async () => { fireEvent.click(submit()) })
    expect(within(dialog()).getByRole('alert').textContent).toBe(t.arbitration_error_save_failed)
    expect(reasonField().value).toBe('money back')
  })

  it('Escape in the dialog closes the dialog and leaves the panel open', async () => {
    await openDialog()
    escape(reasonField())
    await waitFor(() => expect(noDialog()).toBeNull())
    expect(onClose).not.toHaveBeenCalled()
    expect(panel()).toBeTruthy()
  })

  it('the typed reason survives the change of form at 640px', async () => {
    await openDialog()
    fireEvent.change(reasonField(), { target: { value: 'half a reason' } })
    await resize(390)
    expect(reasonField().value).toBe('half a reason')
    await resize(1280)
    expect(reasonField().value).toBe('half a reason')
  })
})

describe('[R2-AC3] a refused send is told after the panel changed its form across 640px', () => {
  const file = () => new File(['x'], 'plan.pdf', { type: 'application/pdf' })
  const pick = () => fireEvent.change(panel().querySelector('input[type="file"]')!, { target: { files: [file()] } })
  const type = (value: string) => fireEvent.change(composer(), { target: { value } })

  it('a message: its error under the field and the text kept, in both forms', async () => {
    const send = held<{ error: 'rate_limited' }>()
    sent.sendChatMessage.mockReturnValueOnce(send.promise)
    render(tree({}))
    await bodyShown()
    type('kept text')
    press(t.send)
    await resize(390)
    await act(async () => send.release({ error: 'rate_limited' }))
    expect(inPanel().getByText(t.error_rate_limited)).toBeTruthy()
    expect(composer().value).toBe('kept text')
    await resize(1280)
    expect(inPanel().getByText(t.error_rate_limited)).toBeTruthy()
    expect(composer().value).toBe('kept text')
  })

  it('a file: its error under the field', async () => {
    const upload = held<{ error: 'too_large' }>()
    files.sendChatFile.mockReturnValueOnce(upload.promise)
    render(tree({}))
    await bodyShown()
    pick()
    expect(files.sendChatFile).toHaveBeenCalledWith(CHAT, expect.any(File))
    await resize(390)
    await act(async () => upload.release({ error: 'too_large' }))
    expect(inPanel().getByText(t.error_too_large)).toBeTruthy()
  })

  it('another chat shows no error, the refused one keeps it, and its next send or file clears it', async () => {
    sent.sendChatMessage.mockResolvedValueOnce({ error: 'rate_limited' })
    render(tree({}))
    await bodyShown()
    type('kept text')
    await act(async () => press(t.send))
    expect(inPanel().getByText(t.error_rate_limited)).toBeTruthy()

    press(t.back)
    await openRow(/Studio in Vlora/)
    expect(lastRead()).toMatchObject({ chat: SECOND })
    expect(inPanel().queryByText(t.error_rate_limited)).toBeNull()

    press(t.back)
    await openRow(/Two rooms in Tirana/)
    expect(inPanel().getByText(t.error_rate_limited)).toBeTruthy()

    await act(async () => press(t.send))
    expect(inPanel().queryByText(t.error_rate_limited)).toBeNull()

    sent.sendChatMessage.mockResolvedValueOnce({ error: 'rate_limited' })
    type('once more')
    await act(async () => press(t.send))
    expect(inPanel().getByText(t.error_rate_limited)).toBeTruthy()
    await act(async () => pick())
    expect(inPanel().queryByText(t.error_rate_limited)).toBeNull()
  })
})

// owner, 2026-12-24: a chat with no message is not stored, so the panel of a listing with no chat yet is a draft until the first message or file
describe('[SEC-1251-DRAFT] the panel of a listing with no chat yet', () => {
  const LISTING = '44444444-4444-4444-8444-444444444444'
  const STARTED = '55555555-5555-4555-8555-555555555555'
  const draft = (): ChatDrawerProps['request'] => ({
    draft: { listingId: LISTING, title: 'Two rooms in Tirana', slug: 'two-rooms-tirana', status: 'active', partnerName: 'Ardit', partnerCompany: null, partnerAvatarUrl: null, openedAt: '2026-12-20T10:05:00.000Z' },
  })
  const type = (value: string) => fireEvent.change(composer(), { target: { value } })
  const pick = () => fireEvent.change(panel().querySelector('input[type="file"]')!, { target: { files: [new File(['x'], 'plan.pdf', { type: 'application/pdf' })] } })

  it('shows the person, the listing and the composer with no chat menu, and reads nothing', async () => {
    render(tree({ request: draft() }))
    const header = within(inPanel().getByTestId('chat-header'))
    expect(header.getByRole('link', { name: 'Two rooms in Tirana' })).toBeTruthy()
    expect(header.getByText('Ardit')).toBeTruthy()
    for (const name of [t.back, c.close]) expect(header.getByRole('button', { name })).toBeTruthy()
    expect(header.queryByRole('button', { name: t.menu_label })).toBeNull()
    expect(composer().disabled).toBe(false)
    expect(reads.readMessagesData).not.toHaveBeenCalled()
  })

  it('the first message starts the chat, which is then read and shown with its menu', async () => {
    sent.sendChatMessage.mockResolvedValueOnce({ messageId: 'm', chatId: STARTED })
    render(tree({ request: draft() }))
    type('Hello')
    await act(async () => press(t.send))
    expect(sent.sendChatMessage).toHaveBeenCalledWith({ listingId: LISTING, body: 'Hello' })
    await bodyShown()
    expect(lastRead()).toMatchObject({ chat: STARTED })
    expect(inPanel().getByRole('button', { name: t.menu_label })).toBeTruthy()
    expect(composer().value).toBe('')
  })

  it('a first file starts the chat too', async () => {
    files.sendChatFile.mockResolvedValueOnce({ ok: true, chatId: STARTED })
    render(tree({ request: draft() }))
    await act(async () => pick())
    expect(files.sendChatFile).toHaveBeenCalledWith({ listingId: LISTING }, expect.any(File))
    await bodyShown()
    expect(lastRead()).toMatchObject({ chat: STARTED })
  })

  it('a refused first message keeps the text, says why and reads no chat', async () => {
    sent.sendChatMessage.mockResolvedValueOnce({ error: 'listing_closed' })
    render(tree({ request: draft() }))
    type('Hello')
    await act(async () => press(t.send))
    expect(inPanel().getByText(t.error_listing_closed)).toBeTruthy()
    expect(composer().value).toBe('Hello')
    expect(reads.readMessagesData).not.toHaveBeenCalled()
  })

  it('a text typed in the draft goes into the chat its first file makes, and the draft keeps none', async () => {
    files.sendChatFile.mockResolvedValueOnce({ ok: true, chatId: STARTED })
    const view = render(tree({ request: draft() }))
    type('half a sentence')
    await act(async () => pick())
    await bodyShown()
    expect(lastRead()).toMatchObject({ chat: STARTED })
    expect(composer().value).toBe('half a sentence')
    view.rerender(tree({ request: draft() }))
    expect(composer().value).toBe('')
  })

  // Chat pressed again while the first message is on its way opens the chat that is there by then; what is typed in it is newer than the draft
  it('a late answer of the first message leaves what was typed in the chat meanwhile', async () => {
    const send = held<{ messageId: string; chatId: string }>()
    sent.sendChatMessage.mockReturnValueOnce(send.promise)
    const view = render(tree({ request: draft() }))
    type('Hello')
    press(t.send)
    view.rerender(tree({ request: { chatId: STARTED } }))
    await bodyShown()
    type('typed in the chat')
    await act(async () => send.release({ messageId: 'm', chatId: STARTED }))
    expect(composer().value).toBe('typed in the chat')
  })

  it('an answer that comes after the person went to the list leaves them there, and the list is read again', async () => {
    const send = held<{ messageId: string; chatId: string }>()
    sent.sendChatMessage.mockReturnValueOnce(send.promise)
    render(tree({ request: draft() }))
    type('Hello')
    press(t.send)
    press(t.back)
    await waitFor(() => expect(inPanel().getByText('Studio in Vlora')).toBeTruthy())
    const before = reads.readMessagesData.mock.calls.length
    await act(async () => send.release({ messageId: 'm', chatId: STARTED }))
    expect(inPanel().getByText('Studio in Vlora')).toBeTruthy()
    expect(reads.readMessagesData).toHaveBeenCalledTimes(before + 1)
    expect(lastRead()).toMatchObject({ box: 'active' })
    expect(reads.readMessagesData.mock.calls.map((call) => (call[1] as Read).chat)).not.toContain(STARTED)
  })

  it('a draft on the screen holds no open chat, and leaving it changes no count', async () => {
    const changed = vi.fn()
    window.addEventListener(CHATS_CHANGED_EVENT, changed)
    render(tree({ request: draft() }))
    expect(isOpenChat('')).toBe(false)
    press(t.back)
    await waitFor(() => expect(inPanel().getByText('Studio in Vlora')).toBeTruthy())
    expect(changed).not.toHaveBeenCalled()
    window.removeEventListener(CHATS_CHANGED_EVENT, changed)
  })
})
