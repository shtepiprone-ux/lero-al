/**
 * MessagesPageView (Task 1235 AC9) — the list column and the pane of `/<locale>/messages` and `/<locale>/messages/archive`.
 *  - a row shows the listing title, the other side's name, the last message (own ones with "You:", a file as "File") and its age; an unread chat has weight 500 and a dot with a label, never the colour alone;
 *  - a deleted account shows the fixed label; the active row is marked `aria-current`;
 *  - the states: failed (error), no chats, an empty archive, no result of a search, no chat chosen (`Choose a chat`), a chat that is not found;
 *  - Back goes to the previous screen, or to the home page when there is none; the messages page has its title for screen readers only, the archive shows its own;
 *  - the text button at the end of the row of Back opens the other box: `Archive` on the messages page, `Messages` on the archive page; `Archive` carries the number of unread chats of the archive (R3-3);
 *  - the search field has no visible label (its placeholder and its name are "Search chats"), has a clear button when it holds text, submits to the address with `q`, and paging keeps `q`
 *    (the address is the state of the page) (owner, 2026-12-23).
 */
import React from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { NextIntlClientProvider } from 'next-intl'
import { theme } from '@/design-system/mantine/theme'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import messages from '../../../../../messages/en.json'
import type { ChatListItem } from '@/modules/chats/lib/messagesPage'
import { chatClock } from '@/modules/chats/lib/chatTime'

const nav = vi.hoisted(() => ({ push: vi.fn(), back: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, refresh: vi.fn(), replace: vi.fn(), back: nav.back, prefetch: vi.fn() }) }))

import { MessagesPageView, type MessagesPageViewProps } from '../MessagesPageView'

const t = messages.chats as Record<string, string>
const A = '33333333-3333-4333-8333-333333333333'
const B = '66666666-6666-4666-8666-666666666666'

function item(overrides: Partial<ChatListItem> = {}): ChatListItem {
  return {
    id: A,
    title: 'Two rooms in Tirana',
    listingSlug: 'two-rooms-tirana-abc',
    listingStatus: 'active',
    hasListing: true,
    partnerName: 'Ardit Hoxha',
    partnerCompany: null,
    partnerAvatarUrl: null,
    accountDeleted: false,
    lastMessageAt: '2026-12-20T10:00:00.000Z',
    lastActivityAt: '2026-12-20T10:00:00.000Z',
    unread: false,
    blocked: false,
    blockedByMe: false,
    writable: true,
    box: 'active',
    ...overrides,  }
}

function view(overrides: Partial<MessagesPageViewProps> = {}) {
  const props: MessagesPageViewProps = {
    box: 'active',
    failed: false,
    chats: [item(), item({ id: B, title: 'Villa by the sea', partnerName: 'Elira', unread: true })],
    total: 2,
    page: 1,
    perPage: 30,
    search: '',
    chatGiven: false,
    selectedId: null,
    thread: null,
    ...overrides,
  }
  return <MessagesPageView {...props} />
}

beforeEach(() => {
  setViewport(1280)
  nav.push.mockReset()
  nav.back.mockReset()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('the rows (AC9)', () => {
  it('[ROW-PARTS] a row has the title, under it the other side and under that the time of the last message; neither the message nor who sent it (owner, 2026-12-23)', () => {
    renderApp(view({ now: '2026-12-20T11:00:00.000Z' }))
    const rows = [/Two rooms in Tirana/, /Villa by the sea/].map((name) => screen.getByRole('link', { name }))
    // the same day as `now`: the clock in the time zone the browser is in (owner, 2026-12-23)
    for (const row of rows) expect(row.querySelector('time')?.textContent).toBe(chatClock('2026-12-20T10:00:00.000Z', 'en'))
    const lines = rows.map((row) => [...row.querySelectorAll('p')])
    expect(lines.map((line) => line.length)).toEqual([3, 3])
    expect(lines.map((line) => [line[0].textContent, line[1].textContent])).toEqual([['Two rooms in Tirana', 'Ardit Hoxha'], ['Villa by the sea', 'Elira']])
    for (const line of lines) expect(line[2].querySelector('time')?.getAttribute('datetime')).toBe('2026-12-20T10:00:00.000Z')
  })

  // the server does not know the reader's time zone: what it writes holds no time (Task 1245 R2-1)
  it('[TIME-SERVER] as the server writes it, a row has an empty time', () => {
    const markup = renderToString(<NextIntlClientProvider locale="en" messages={messages as never} timeZone="Europe/Tirane"><MantineProvider theme={theme} env="test">{view({ now: '2026-12-20T11:00:00.000Z' })}</MantineProvider></NextIntlClientProvider>)
    const page = new DOMParser().parseFromString(markup, 'text/html')
    expect([...page.querySelectorAll('time')].map((time) => time.textContent)).toEqual(['\u00A0', '\u00A0'])
  })

  it('a row opens its chat by an address that keeps the box, the search and the page', () => {
    renderApp(view({ search: 'ab', page: 2, total: 40 }))
    const link = screen.getByRole('link', { name: /Two rooms in Tirana/ })
    expect(link.getAttribute('href')).toBe(`/en/messages?chat=${A}&q=ab&page=2`)
  })

  it('on the archive page a row opens the chat on the archive address', () => {
    renderApp(view({ box: 'archive' }))
    expect(screen.getByRole('link', { name: /Two rooms in Tirana/ }).getAttribute('href')).toBe(`/en/messages/archive?chat=${A}`)
  })

  it('an unread row has a dot with a label and a heavier title; a read row has neither', () => {
    renderApp(view())
    const unread = screen.getByRole('link', { name: /Villa by the sea/ })
    expect(within(unread).getByLabelText(t.unread_label)).toBeTruthy()
    expect(within(unread).getByText('Villa by the sea').getAttribute('data-fw') ?? getComputedStyle(within(unread).getByText('Villa by the sea')).fontWeight).toMatch(/500/)
    const read = screen.getByRole('link', { name: /Two rooms in Tirana/ })
    expect(within(read).queryByLabelText(t.unread_label)).toBeNull()
  })

  it('the row of the chat that is open has no unread mark, though the server still calls it unread', () => {
    renderApp(view({ selectedId: B, chatGiven: true, thread: <div data-testid="thread" /> }))
    const open = screen.getByRole('link', { name: /Villa by the sea/, hidden: true })
    expect(within(open).queryByRole('img', { name: t.unread_label, hidden: true })).toBeNull()
    const title = within(open).getByText('Villa by the sea')
    expect(title.getAttribute('data-fw') ?? getComputedStyle(title).fontWeight).not.toMatch(/500/)
  })

  // owner, 2026-12-23: the open chat stands out in the list, in the brand colour
  it('[ROW-ACTIVE] the row of the open chat has a light brand fill, a brand bar and dark words; another row keeps its own', () => {
    renderApp(view({ selectedId: A, chatGiven: true, thread: <div data-testid="thread" /> }))
    const [open, other] = [/Two rooms in Tirana/, /Villa by the sea/].map((name) => screen.getByRole('link', { name, hidden: true }))
    const row = open.firstElementChild as HTMLElement
    expect(row.style.background).toBe('var(--mantine-color-brand-1)')
    expect(row.style.boxShadow).toBe('inset 4px 0 0 var(--mantine-color-brand-7)')
    expect([...open.querySelectorAll('p')].map((line) => line.style.color)).toEqual(Array(3).fill('var(--mantine-color-gray-8)'))
    expect((other.firstElementChild as HTMLElement).style.background).toBe('')
    expect((other.firstElementChild as HTMLElement).style.boxShadow).toBe('')
    expect([...other.querySelectorAll('p')].map((line) => line.style.color)).not.toContain('var(--mantine-color-gray-8)')
  })

  it('the open chat is marked aria-current', () => {
    renderApp(view({ selectedId: A, chatGiven: true, thread: <div data-testid="thread" /> }))
    // jsdom has no media queries: with a chat open the list column carries its below-640px `display: none`, so the rows are asked for with `hidden`
    expect(screen.getByRole('link', { name: /Two rooms in Tirana/, hidden: true }).getAttribute('aria-current')).toBe('true')
    expect(screen.getByRole('link', { name: /Villa by the sea/, hidden: true }).getAttribute('aria-current')).toBeNull()
  })

  it('a deleted account shows the fixed label; a long title wraps', () => {
    const long = 'T'.repeat(255)
    renderApp(view({ chats: [item({ partnerName: null, accountDeleted: true, title: long })], total: 1 }))
    expect(screen.getByText(t.deleted_account)).toBeTruthy()
    expect(getComputedStyle(screen.getByText(long)).overflowWrap).toBe('anywhere')
  })

  it('[ROW-PHOTO] a row shows the photo of its listing, unnamed because the title follows; without a photo the canonical placeholder', () => {
    const photo = 'https://res.cloudinary.com/demo/image/upload/v1/listings/one.jpg'
    renderApp(view({ chats: [item({ listingPhotoUrl: photo }), item({ id: B, title: 'Villa by the sea' })] }))
    const withPhoto = screen.getByRole('link', { name: /^Two rooms in Tirana/ })
    const image = withPhoto.querySelector('img')
    expect(image?.getAttribute('src')).toContain('listings/one.jpg')
    expect(image?.getAttribute('alt')).toBe('')
    expect(within(withPhoto).queryByTestId('media-placeholder')).toBeNull()
    const without = screen.getByRole('link', { name: /^Villa by the sea/ })
    expect(without.querySelector('img')).toBeNull()
    expect(within(without).getByTestId('media-placeholder').getAttribute('aria-hidden')).toBe('true')
  })

  // From 640px to 767px the list column is 30% of a narrow screen, too narrow for a photo beside the words of a row (Task 1245 R1-4). jsdom computes no layout: the rules are read.
  it('[ROW-WRAP] the photo of a row stands above its text from 640px to 767px, beside it elsewhere; the unread dot stays at the top of the row', () => {
    renderApp(view())
    const row = screen.getByRole('link', { name: /Villa by the sea/ })
    const flex = row.querySelector('.mantine-Flex-root')
    const own = [...(flex?.classList ?? [])].find((name) => name.startsWith('__m__-'))
    const css = [...document.querySelectorAll('style[data-mantine-styles="inline"]')].map((style) => style.textContent).join('')
    const direction = (value: string) => `.${own}{flex-direction:${value};}`
    expect(own).toBeTruthy()
    for (const rule of [direction('row'), `@media(min-width: 40em){${direction('column')}}`, `@media(min-width: 48em){${direction('row')}}`]) expect(css).toContain(rule)
    const dot = within(row).getByRole('img', { name: t.unread_label })
    expect([flex?.contains(dot), flex?.parentElement === dot.parentElement]).toEqual([false, true])
  })

  it('the markup of a title or a name is text', () => {
    const { container } = renderApp(view({ chats: [item({ title: '<img src=x onerror=alert(1)>', partnerName: '<b>hi</b>' })], total: 1 }))
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('b')).toBeNull()
    expect(screen.getByText('<b>hi</b>')).toBeTruthy()
  })
})

describe('the states (AC9)', () => {
  it('failed: the error state and no list', () => {
    renderApp(view({ failed: true, chats: [], total: 0 }))
    expect(screen.getByText(t.page_error)).toBeTruthy()
    expect(screen.queryByRole('link', { name: /Two rooms/ })).toBeNull()
  })

  it('no chats: the empty state of the messages page', () => {
    renderApp(view({ chats: [], total: 0 }))
    expect(screen.getByText(t.empty_active)).toBeTruthy()
  })

  it('no chats in the archive: its own empty state', () => {
    renderApp(view({ box: 'archive', chats: [], total: 0 }))
    expect(screen.getByText(t.empty_archive)).toBeTruthy()
  })

  it('a search with no result says so and keeps the search field', () => {
    renderApp(view({ chats: [], total: 0, search: 'zzz' }))
    expect(screen.getByText(t.search_no_results)).toBeTruthy()
    expect((screen.getByLabelText(t.search_label) as HTMLInputElement).value).toBe('zzz')
  })

  it('no chat chosen: the pane asks to choose a chat', () => {
    renderApp(view())
    expect(screen.getByText(t.choose_chat)).toBeTruthy()
  })

  it('a chat asked for that is not found: the pane says so', () => {
    renderApp(view({ chatGiven: true, selectedId: null, thread: null }))
    expect(screen.getByText(t.chat_not_found)).toBeTruthy()
  })

  it('a chosen chat shows its thread in the pane and a Back button that returns to the list of the box', () => {
    renderApp(view({ chatGiven: true, selectedId: A, thread: <div data-testid="thread" /> }))
    expect(screen.getByTestId('thread')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t.back }))
    expect(nav.push).toHaveBeenCalledWith('/en/messages')
  })
})

describe('the heading, the search and the pages (AC9)', () => {
  it('the messages page: the title `Messages` and the action `Archive`, which opens the archive', () => {
    renderApp(view())
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(t.title)
    fireEvent.click(screen.getByRole('button', { name: t.open_archive }))
    expect(nav.push).toHaveBeenCalledWith('/en/messages/archive')
  })

  it('[BACK] Back returns to the previous screen; an address opened directly has none, and Back opens the home page', () => {
    const length = vi.spyOn(window.history, 'length', 'get').mockReturnValue(3)
    renderApp(view())
    fireEvent.click(screen.getByRole('button', { name: messages.listing.form_back }))
    expect(nav.back).toHaveBeenCalledTimes(1)
    expect(nav.push).not.toHaveBeenCalled()
    length.mockReturnValue(1)
    fireEvent.click(screen.getByRole('button', { name: messages.listing.form_back }))
    expect(nav.back).toHaveBeenCalledTimes(1)
    expect(nav.push).toHaveBeenCalledWith('/en')
  })

  it('[TOP-IN-LIST] Back and the other box stand in one row at the top of the list column, the search field under it: nothing is above the pane, and no title is seen', () => {
    renderApp(view({ selectedId: A, chatGiven: true, thread: <div data-testid="thread" /> }))
    const list = screen.getByTestId('chat-list')
    const archive = within(list).getByRole('button', { name: t.open_archive, hidden: true })
    const back = within(list).getByRole('button', { name: messages.listing.form_back, hidden: true })
    const row = back.closest('.mantine-Group-root')
    expect(row).toBe(archive.closest('.mantine-Group-root'))
    expect(row?.getAttribute('style')).toContain('--group-justify: space-between')
    // in a column too narrow for both, the other box goes under Back and stays at the right
    expect(archive.parentElement?.getAttribute('style')).toContain('margin-inline-start: auto')
    expect(back.compareDocumentPosition(archive) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(archive.compareDocumentPosition(within(list).getByRole('searchbox', { hidden: true })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(list).queryByRole('heading', { level: 1, hidden: true })).toBeNull()
  })

  // Below 640px an open chat hides the list column, so the page's one heading may not stand in it (Task 1245 R1-2).
  it.each([
    ['active, no chat open', {}, t.title],
    ['active, a chat open', { selectedId: A, chatGiven: true, thread: <div data-testid="thread" /> }, t.title],
    ['the archive, no chat open', { box: 'archive' as const }, t.archive_title],
    ['the archive, a chat open', { box: 'archive' as const, selectedId: A, chatGiven: true, thread: <div data-testid="thread" /> }, t.archive_title],
    ['a chat asked for that is not found', { chatGiven: true }, t.title],
  ])('[TOP-H1] %s: one h1 is rendered for the width, outside the list column when a chat is open', (_name, props, title) => {
    renderApp(view(props))
    const headings = screen.getAllByRole('heading', { level: 1, hidden: true })
    const list = screen.getByTestId('chat-list')
    const chatOpen = 'chatGiven' in props
    // jsdom has no media queries: below 640px a heading inside the list column is not rendered with a chat open, and one with `hiddenFrom="sm"` is rendered
    const below640 = headings.filter((heading) => !(chatOpen && list.contains(heading)))
    const from640 = headings.filter((heading) => !heading.closest('.mantine-hidden-from-sm'))
    for (const rendered of [below640, from640]) expect(rendered.map((heading) => heading.textContent)).toEqual([title])
  })

  it.each([
    ['no chats', { chats: [], total: 0 }],
    ['a failed read', { failed: true, chats: [], total: 0 }],
  ])('%s: Back and the archive are still there', (_name, props) => {
    renderApp(view(props))
    expect(screen.getByRole('button', { name: messages.listing.form_back })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t.open_archive }))
    expect(nav.push).toHaveBeenCalledWith('/en/messages/archive')
  })

  it('the archive page: the title `Archive` and the action `Messages`', () => {
    renderApp(view({ box: 'archive' }))
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(t.archive_title)
    fireEvent.click(screen.getByRole('button', { name: t.open_messages }))
    expect(nav.push).toHaveBeenCalledWith('/en/messages')
  })

  it('unread chats in the archive: the `Archive` action shows their number, and its name says it', () => {
    renderApp(view({ archiveUnread: 2 }))
    const action = screen.getByRole('button', { name: 'Archive, 2 unread' })
    expect(action.textContent).toBe(`${t.open_archive}2`)
    fireEvent.click(action)
    expect(nav.push).toHaveBeenCalledWith('/en/messages/archive')
  })

  it.each([
    ['none unread in the archive', { archiveUnread: 0 }, 'open_archive'],
    ['the archive page itself', { box: 'archive' as const, archiveUnread: 2 }, 'open_messages'],
  ])('%s: the action shows its label alone', (_name, props, key) => {
    renderApp(view(props))
    const action = screen.getByRole('button', { name: t[key] })
    expect(action.textContent).toBe(t[key])
    expect(action.getAttribute('aria-label')).toBeNull()
  })

  it('[SEARCH-NAME] the search field has no visible label: its placeholder and its name are the same words', () => {
    renderApp(view())
    const field = screen.getByRole('searchbox', { name: t.search_label })
    expect(field.getAttribute('placeholder')).toBe(t.search_label)
    expect(screen.queryByText(t.search_label)).toBeNull()
  })

  it('[SEARCH-CLEAR] an empty field has no clear button; with text it empties the field, keeps the focus there and asks for nothing', () => {
    renderApp(view())
    expect(screen.queryByRole('button', { name: messages.common.aria_clear })).toBeNull()
    const field = screen.getByLabelText(t.search_label) as HTMLInputElement
    fireEvent.change(field, { target: { value: 'ab' } })
    fireEvent.click(screen.getByRole('button', { name: messages.common.aria_clear }))
    expect(field.value).toBe('')
    expect(document.activeElement).toBe(field)
    expect(screen.queryByRole('button', { name: messages.common.aria_clear })).toBeNull()
    expect(nav.push).not.toHaveBeenCalled()
  })

  // owner, 2026-12-23: 28px on every width, so that it does not fill the field and stick to its edges
  it('[CLEAR-SIZE] the clear button of the search is the md ActionIcon, with no 44px minimum of its own', () => {
    renderApp(view({ search: 'ab', box: 'archive' }))
    const clear = screen.getByRole('button', { name: messages.common.aria_clear })
    expect(clear.style.getPropertyValue('--ai-size')).toBe('var(--ai-size-md)')
    expect([clear.style.minWidth, clear.style.minHeight]).toEqual(['', ''])
  })

  it('[SEARCH-CLEAR] after a search the clear button shows the whole box again', () => {
    renderApp(view({ search: 'ab', box: 'archive' }))
    fireEvent.click(screen.getByRole('button', { name: messages.common.aria_clear }))
    expect((screen.getByLabelText(t.search_label) as HTMLInputElement).value).toBe('')
    expect(nav.push.mock.calls).toEqual([['/en/messages/archive']])
  })

  it('the search field submits `q` to the address of the box, back on page 1', () => {
    renderApp(view({ page: 3, total: 100 }))
    const field = screen.getByLabelText(t.search_label)
    fireEvent.change(field, { target: { value: '  ab  ' } })
    fireEvent.submit(field.closest('form') as HTMLFormElement)
    expect(nav.push).toHaveBeenCalledWith('/en/messages?q=ab')
  })

  it('a search shorter than two characters is not sent', () => {
    renderApp(view())
    const field = screen.getByLabelText(t.search_label)
    fireEvent.change(field, { target: { value: 'a' } })
    fireEvent.submit(field.closest('form') as HTMLFormElement)
    expect(nav.push).not.toHaveBeenCalled()
  })

  it('clearing the search returns to the box without `q`', () => {
    renderApp(view({ search: 'ab' }))
    const field = screen.getByLabelText(t.search_label)
    fireEvent.change(field, { target: { value: '' } })
    fireEvent.submit(field.closest('form') as HTMLFormElement)
    expect(nav.push).toHaveBeenCalledWith('/en/messages')
  })

  it('pagination shows from the second page of rows and keeps the search', () => {
    renderApp(view({ total: 61, search: 'ab' }))
    fireEvent.click(screen.getByRole('button', { name: messages.common.aria_next_page }))
    expect(nav.push).toHaveBeenCalledWith('/en/messages?q=ab&page=2')
  })

  it('[1235-PAGE-FILL] the pane of an open chat takes the height of the page, a column; without an open chat it is the plain pane', () => {
    // the pane is the box around the pattern's own column: a Mantine `Stack` when filled
    const pane = (testId: string) => screen.getByTestId(testId).parentElement!.parentElement!
    renderApp(view({ selectedId: A, chatGiven: true, thread: <div data-testid="thread" /> }))
    expect(pane('thread').classList.contains('mantine-Stack-root')).toBe(true)
    cleanup()
    renderApp(view({ chatGiven: true }))
    expect(pane('chat-pane').classList.contains('mantine-Stack-root')).toBe(false)
  })

  it('one page of rows shows no pagination', () => {
    renderApp(view())
    expect(screen.queryByRole('navigation', { name: messages.common.aria_pagination })).toBeNull()
  })
})
