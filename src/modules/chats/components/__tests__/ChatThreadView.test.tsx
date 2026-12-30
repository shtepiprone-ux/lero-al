/**
 * ChatThreadView (Task 1235 AC6) — the open chat of `/<locale>/messages`: the header, the messages, the notice and the composer.
 *  - a message body and a file name render as TEXT, never as markup (T4; OWASP React_Security, XSS Prevention): `<img src=x onerror=alert(1)>` is a string, a file is a link to `/api/chats/files/<id>`;
 *  - each notice is the theme `Alert` with its own text, and a chat with a notice has a disabled composer (O1234-7, O1234-10, O1234-12, O1234-13);
 *  - a failed send keeps the text in the field and names what to do (`sendError`), a successful state of the draft is the page's;
 *  - the chat menu offers mark unread, archive or return, block or unblock, by keyboard and mouse; every icon button has an `aria-label`;
 *  - the newest message is scrolled into view; earlier messages load by themselves when the top of the thread comes into view (R3-4), with their own loading and failed states, and what the person reads stays where it was.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import React from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { NextIntlClientProvider } from 'next-intl'
import { theme } from '@/design-system/mantine/theme'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import messages from '../../../../../messages/en.json'
import type { ArbitrationItem, ChatListItem, ChatMessageItem } from '@/modules/chats/lib/messagesPage'
import { chatDay } from '@/modules/chats/lib/chatTime'
import { ChatThreadView, type ChatThreadViewProps } from '../ChatThreadView'

const t = messages.chats as Record<string, string>
const XSS = '<img src=x onerror=alert(1)>'
const FILE_NAME = '<b>plan</b>.pdf'
const FILE_ID = '44444444-4444-4444-8444-444444444444'

const chat: ChatListItem = {
  id: '33333333-3333-4333-8333-333333333333',
  title: 'Two rooms in Tirana',
  listingSlug: 'two-rooms-tirana-abc',
  listingStatus: 'active',
  hasListing: true,
  partnerName: 'Ardit Hoxha',
  partnerCompany: null,
  partnerAvatarUrl: null,
  accountDeleted: false,
  lastMessageAt: null,
  lastActivityAt: '2026-12-20T10:00:00.000Z',
  unread: false,
  blocked: false,
  blockedByMe: false,
  writable: true,
  box: 'active',
}

const text = (id: string, body: string, mine: boolean): ChatMessageItem => ({ id, kind: 'text', body, mine, createdAt: '2026-12-20T10:00:00.000Z', file: null })
const MESSAGES: ChatMessageItem[] = [
  text('m1', XSS, false),
  { id: 'm2', kind: 'file', body: '', mine: true, createdAt: '2026-12-20T10:01:00.000Z', file: { id: FILE_ID, filename: FILE_NAME, contentType: 'application/pdf', size: 1200 } },
  text('m3', 'line one\nline two', true),
]

function props(overrides: Partial<ChatThreadViewProps> = {}): ChatThreadViewProps {
  return {
    chat,
    notice: null,
    messages: MESSAGES,
    viewer: { name: 'Elira Kola', avatarUrl: null },
    hasEarlier: false,
    earlierState: 'idle',
    sending: false,
    sendError: null,
    draft: '',
    onDraftChange: vi.fn(),
    onSend: vi.fn(),
    onPickFile: vi.fn(),
    onLoadEarlier: vi.fn(),
    onAction: vi.fn(),
    ...overrides,
  }
}

const scroll = vi.fn()
beforeEach(() => {
  setViewport(1280)
  Element.prototype.scrollIntoView = scroll
  scroll.mockReset()
  // jsdom has no IntersectionObserver
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

// Task 1236 R1-8 (the owner: below 640px a press of send or attach showed a tooltip sheet instead of being only the action)
describe('[R-AC7] the attach and send buttons below 640px', () => {
  it('a press of send sends once and opens no sheet', () => {
    setViewport(390)
    const onSend = vi.fn()
    renderApp(<ChatThreadView {...props({ draft: 'hi', onSend })} />)
    fireEvent.click(screen.getByRole('button', { name: t.send }))
    expect(onSend).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a press of attach opens the file picker once and opens no sheet', () => {
    setViewport(390)
    const picker = vi.spyOn(HTMLInputElement.prototype, 'click')
    renderApp(<ChatThreadView {...props()} />)
    fireEvent.click(screen.getByRole('button', { name: t.attach }))
    expect(picker).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
    picker.mockRestore()
  })
})

// Task 1245 R1-11 (the owner: a photo of a chat is shown, and a click opens it instead of downloading it)
describe('the photos of a chat', () => {
  const photo = (id: string, fileId: string, filename: string): ChatMessageItem => ({ id, kind: 'file', body: '', mine: false, createdAt: '2026-12-20T10:02:00.000Z', file: { id: fileId, filename, contentType: 'image/webp', size: 1200 } })
  const PHOTOS = [...MESSAGES, photo('p1', 'photo-1', 'kitchen.webp'), photo('p2', 'photo-2', 'balcony.webp')]
  const read = { 'photo-1': 'blob:https://lero.al/one', 'photo-2': 'blob:https://lero.al/two' }
  const thumb = (name: string) => screen.getByRole('button', { name })
  const inDialog = () => within(screen.getByRole('dialog'))

  it('[FILE-THUMB] a photo is a picture in a box of one size, named by the file; until it is read the box holds the link, and a PDF stays a link', () => {
    const view = renderApp(<ChatThreadView {...props({ messages: PHOTOS })} />)
    const boxes = () => view.container.querySelectorAll('.mantine-AspectRatio-root')
    expect(boxes()).toHaveLength(2)
    // one width, 240px, whatever the picture: without it the box takes the size of its content and the thread jumps
    const widths = () => [...boxes()].map((box) => (box as HTMLElement).style.width)
    expect(widths()).toEqual(Array(2).fill('calc(15rem * var(--mantine-scale))'))
    expect(screen.getByRole('link', { name: 'kitchen.webp' }).getAttribute('href')).toBe('/api/chats/files/photo-1')
    expect(view.container.querySelector('img')).toBeNull()
    view.unmount()
    const shown = renderApp(<ChatThreadView {...props({ messages: PHOTOS, previews: read })} />)
    expect(shown.container.querySelectorAll('.mantine-AspectRatio-root')).toHaveLength(2)
    const image = within(thumb('kitchen.webp')).getByRole('img', { name: 'kitchen.webp' })
    expect(image.getAttribute('src')).toBe('blob:https://lero.al/one')
    expect(screen.queryByRole('link', { name: 'kitchen.webp' })).toBeNull()
    expect(screen.getByRole('link', { name: (name) => name.includes(FILE_NAME) })).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('[FILE-THUMB] a photo that could not be read stays the link to the file', () => {
    renderApp(<ChatThreadView {...props({ messages: PHOTOS, previews: { 'photo-1': null } })} />)
    expect(screen.getByRole('link', { name: 'kitchen.webp' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'kitchen.webp' })).toBeNull()
  })

  it('[FILE-LIGHTBOX] a click opens the gallery on that photo with the photos of the thread, and nothing is downloaded by it', async () => {
    renderApp(<ChatThreadView {...props({ messages: PHOTOS, previews: read })} />)
    fireEvent.click(thumb('balcony.webp'))
    expect(await screen.findByRole('dialog', { name: t.photos_viewer }), 'the dialog is named by the gallery, not by its close button').toBeTruthy()
    expect(inDialog().getByText('2 / 2')).toBeTruthy()
    expect(inDialog().getAllByRole('img', { name: 'balcony.webp' }).length).toBeGreaterThan(0)
    fireEvent.click(inDialog().getByRole('button', { name: messages.common.aria_next }))
    expect(inDialog().getByText('1 / 2')).toBeTruthy()
  })

  it('[FILE-DOWNLOAD] the gallery has a download link of the photo it shows', async () => {
    renderApp(<ChatThreadView {...props({ messages: PHOTOS, previews: read })} />)
    fireEvent.click(thumb('kitchen.webp'))
    await screen.findByRole('dialog')
    const download = () => inDialog().getByRole('link', { name: t.download_photo })
    expect(download().getAttribute('href')).toBe('/api/chats/files/photo-1')
    expect(download().querySelector('.lucide-download')).not.toBeNull()
    // at the bottom right, as in Telegram (owner, 2026-12-23)
    expect(download().style.right).toContain('spacing-md')
    expect(download().style.bottom).toContain('spacing-md')
    expect(download().style.top).toBe('')
    expect(download().style.left).toBe('')
    fireEvent.click(inDialog().getByRole('button', { name: messages.common.aria_next }))
    expect(download().getAttribute('href')).toBe('/api/chats/files/photo-2')
  })
})

// Task 1245 R1-12 (the owner: a PDF has a preview, and a click opens it in a new tab to read and download)
describe('a PDF of a chat', () => {
  const href = `/api/chats/files/${FILE_ID}`
  const pdfLink = () => screen.getByRole('link', { name: (name) => name.includes(FILE_NAME) })

  it('[FILE-PDF-PREVIEW] with a picture of its first page it is one link to the file in a new tab, the picture over the name', () => {
    const { container } = renderApp(<ChatThreadView {...props({ previews: { [FILE_ID]: 'blob:https://lero.al/page' } })} />)
    const link = pdfLink()
    expect([link.getAttribute('href'), link.getAttribute('target'), link.getAttribute('rel')]).toEqual([href, '_blank', 'noopener noreferrer'])
    expect(link.querySelector('img')?.getAttribute('src')).toBe('blob:https://lero.al/page')
    expect(link.querySelector('img')?.getAttribute('alt')).toBe('')
    expect(container.querySelectorAll(`a[href="${href}"]`)).toHaveLength(1)
    expect((link as HTMLElement).style.width, 'the picture of the page has the width of a photo').toBe('calc(15rem * var(--mantine-scale))')
    expect(container.querySelector('b'), 'the name stays text').toBeNull()
    expect(screen.queryByRole('button', { name: FILE_NAME }), 'a PDF is not a photo of the gallery').toBeNull()
  })

  it.each([['on its way', {}], ['not there', { [FILE_ID]: null }]])('[FILE-PDF-PREVIEW] with the picture %s it is the name alone, a link in a new tab', (_label, previews) => {
    const { container } = renderApp(<ChatThreadView {...props({ previews })} />)
    expect([pdfLink().getAttribute('href'), pdfLink().getAttribute('target')]).toEqual([href, '_blank'])
    expect(container.querySelector('.mantine-AspectRatio-root')).toBeNull()
  })
})

describe('messages are text (T4, AC6)', () => {
  it('a body with markup is a string, not an element, and a file name with markup is a link text', () => {
    const { container } = renderApp(<ChatThreadView {...props()} />)
    expect(screen.getByText(XSS)).toBeTruthy()
    expect(container.querySelector('img'), 'no image was made from the body').toBeNull()
    expect(container.querySelector('b'), 'no bold element was made from the file name').toBeNull()
    const link = screen.getByRole('link', { name: (accessibleName) => accessibleName.includes(FILE_NAME) })
    expect(link.getAttribute('href')).toBe(`/api/chats/files/${FILE_ID}`)
  })

  it('keeps the line breaks of a message and breaks a long word', () => {
    renderApp(<ChatThreadView {...props()} />)
    const bubble = screen.getByText(/line one/)
    expect(bubble.textContent).toBe('line one\nline two')
    expect(getComputedStyle(bubble).whiteSpace).toBe('pre-wrap')
  })

  it('a web address of a message is a link that shows exactly what was written, opens a new tab and hands the other site nothing (owner, 2026-12-22)', () => {
    renderApp(<ChatThreadView {...props({ messages: [text('m1', 'see https://evil.example/x now', false)] })} />)
    const link = screen.getByRole('link', { name: 'https://evil.example/x' })
    expect(link.getAttribute('href')).toBe('https://evil.example/x')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer nofollow')
    expect(link.parentElement?.textContent).toBe('see https://evil.example/x now')
  })

  it.each(['javascript:alert(1)', 'java\tscript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'https://user:pass@evil.example/'])('%s stays text', (body) => {
    renderApp(<ChatThreadView {...props({ messages: [text('m1', body, false)] })} />)
    expect(screen.queryAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(['/en/listings/two-rooms-tirana-abc'])
  })

  it('places the card of the page under a text message only', () => {
    renderApp(<ChatThreadView {...props({ renderLinkPreview: (message) => <span>card of {message.id}</span> })} />)
    expect(screen.getAllByText(/^card of/).map((card) => card.textContent)).toEqual(['card of m1', 'card of m3'])
  })

  // owner, 2026-12-23: the time as Telegram shows it, in the browser's own time zone
  it('[TIME-THREAD] a message has its clock time, and each day is named once over its first message', () => {
    const on = (day: number, hours: number, minutes: number) => new Date(2026, 11, day, hours, minutes).toISOString()
    const thread = [{ ...text('a', 'first', false), createdAt: on(19, 9, 5) }, { ...text('b', 'second', true), createdAt: on(19, 18, 0) }, { ...text('c', 'third', false), createdAt: on(20, 16, 11) }]
    const { container } = renderApp(<ChatThreadView {...props({ messages: thread, now: on(23, 12, 0) })} />)
    expect([...container.querySelectorAll('time')].map((time) => time.textContent)).toEqual(['09:05 AM', '06:00 PM', '04:11 PM'])
    expect(screen.getAllByText(/^December \d+$/).map((day) => day.textContent)).toEqual(['December 19', 'December 20'])
    // the day stands apart from the words of the messages: in a pill, as in Telegram (owner, 2026-12-23)
    expect(screen.getAllByText(/^December \d+$/).map((day) => day.closest('.mantine-Badge-root') !== null)).toEqual([true, true])
    expect(container.textContent).not.toMatch(/\bago\b/)
  })

  // the server does not know the reader's time zone: what it writes holds no time and names no day (Task 1245 R2-1)
  it('[TIME-SERVER] as the server writes it, a message has an empty clock and no day is named', () => {
    const markup = renderToString(<NextIntlClientProvider locale="en" messages={messages as never} timeZone="Europe/Tirane"><MantineProvider theme={theme} env="test"><ChatThreadView {...props()} /></MantineProvider></NextIntlClientProvider>)
    const page = new DOMParser().parseFromString(markup, 'text/html')
    expect([...page.querySelectorAll('time')].map((time) => time.textContent)).toEqual(Array(MESSAGES.length).fill('\u00A0'))
    expect(page.querySelector('.mantine-Badge-root')).toBeNull()
  })

  // owner, 2026-12-23: every message stands at the left, as in Telegram
  it('[BUBBLE-LEFT] every message stands at the left, each with its time; the person\'s own is told by its mark', () => {
    const { container } = renderApp(<ChatThreadView {...props()} />)
    expect(container.querySelectorAll('time').length).toBe(3)
    const rows = [...container.querySelectorAll<HTMLElement>('[data-own]')]
    expect(rows.map((row) => row.getAttribute('data-own'))).toEqual(['false', 'true', 'true'])
    expect(rows.map((row) => row.style.justifyContent)).toEqual(['', '', ''])
  })
})

// owner, 2026-12-23: a picture beside the messages, one for those one person wrote in a row, level with the lowest
describe('the pictures beside the messages', () => {
  const THEM = 'https://res.cloudinary.com/demo/image/upload/v1/them.jpg'
  const ME = 'https://res.cloudinary.com/demo/image/upload/v1/me.jpg'
  const rows = () => [...document.querySelectorAll<HTMLElement>('[data-own]')]
  const initials = () => [...document.querySelectorAll('[data-own] .mantine-Avatar-placeholder')].map((placeholder) => placeholder.textContent)

  it('[AVATAR-RUN] the picture stands once, at the lowest message of a run; another writer and a new day start a new run', () => {
    const on = (day: number, hours: number) => new Date(2026, 11, day, hours).toISOString()
    const at = (id: string, mine: boolean, createdAt: string) => ({ ...text(id, id, mine), createdAt })
    const thread = [at('a', false, on(19, 9)), at('b', false, on(19, 10)), at('c', true, on(19, 11)), at('d', true, on(19, 12)), at('e', true, on(20, 9))]
    renderApp(<ChatThreadView {...props({ messages: thread, now: on(23, 12) })} />)
    expect(rows().map((row) => row.querySelector('.mantine-Avatar-root') !== null)).toEqual([false, true, false, true, true])
    // the column of the picture stands in every row, so the messages of a run line up
    expect(rows().map((row) => (row.firstElementChild as HTMLElement).style.width)).toEqual(Array(5).fill('calc(2rem * var(--mantine-scale))'))
  })

  it('[AVATAR-WHOSE] the other side\'s message has the other side\'s picture and the person\'s own has theirs, each named by its writer', () => {
    renderApp(<ChatThreadView {...props({ chat: { ...chat, partnerAvatarUrl: THEM }, viewer: { name: 'Elira Kola', avatarUrl: ME }, messages: [text('a', 'hi', false), text('b', 'hello', true)] })} />)
    expect([...document.querySelectorAll('[data-own] img')].map((image) => [image.getAttribute('src'), image.getAttribute('alt')])).toEqual([[THEM, 'Ardit Hoxha'], [ME, 'Elira Kola']])
  })

  it('[AVATAR-NONE] without a picture it is the initials of the name, and a deleted account has no name in it', () => {
    const view = renderApp(<ChatThreadView {...props({ messages: [text('a', 'hi', false), text('b', 'hello', true)] })} />)
    expect(initials()).toEqual(['AH', 'EK'])
    view.unmount()
    renderApp(<ChatThreadView {...props({ chat: { ...chat, accountDeleted: true }, messages: [text('a', 'hi', false)] })} />)
    expect(initials()).toEqual([''])
    expect(rows()[0].textContent).not.toContain('AH')
  })
})

describe('the header (AC6)', () => {
  it('shows the other side\'s name, the listing title as a link to the listing, and no id', () => {
    renderApp(<ChatThreadView {...props()} />)
    expect(screen.getByText('Ardit Hoxha')).toBeTruthy()
    const listing = screen.getByRole('link', { name: 'Two rooms in Tirana' })
    expect(listing.getAttribute('href')).toBe('/en/listings/two-rooms-tirana-abc')
  })

  // jsdom computes no layout: the mark Mantine's one-line rule hangs on is read
  it('[HEADER-LINK] the listing link of the header is one line with an ellipsis at every width (owner, 2026-12-23)', () => {
    renderApp(<ChatThreadView {...props()} />)
    const listing = screen.getByRole('link', { name: 'Two rooms in Tirana' })
    expect(listing.getAttribute('data-truncate')).toBe('end')
    expect([listing.classList.contains('mantine-hidden-from-sm'), listing.classList.contains('mantine-visible-from-sm')]).toEqual([false, false])
  })

  // jsdom computes no layout: the rules of the header are read
  it('[HEADER-PIN] the header stays in view over the thread: under the site header below 640px, at the top of the pane from 640px (owner, 2026-12-23)', () => {
    renderApp(<ChatThreadView {...props()} />)
    const header = screen.getByTestId('chat-header')
    expect([header.style.position, header.style.zIndex, header.style.background]).toEqual(['sticky', String(theme.other!.zIndex!.paneHeader), 'var(--mantine-color-body)'])
    expect(header.contains(screen.getByText('Ardit Hoxha'))).toBe(true)
    expect(header.contains(screen.getByRole('button', { name: t.menu_label }))).toBe(true)
    const own = [...header.classList].find((name) => name.startsWith('__m__-'))
    const css = [...document.querySelectorAll('style[data-mantine-styles="inline"]')].map((style) => style.textContent).join('')
    // the class name comes from the page, so it is looked for as text and no pattern is built from it (Task 1245 R2-2)
    const rules = css.split('}').filter((rule) => rule.includes(`.${own}{`))
    expect(rules.find((rule) => !rule.startsWith('@media'))).toMatch(/[{;]top:4rem;/)
    expect(rules.find((rule) => rule.startsWith('@media(min-width: 40em){'))).toMatch(/[{;]top:0(rem)?;/)
  })

  // WCAG 2.2 SC 2.4.11: a control the keyboard reaches is not left wholly under the pinned header
  it('[HEADER-UNCOVER] a control reached by the keyboard wholly under the header is scrolled out from under it; one partly in view, one clicked and one of the header are left alone', () => {
    const scrollBy = vi.fn()
    vi.stubGlobal('scrollBy', scrollBy)
    renderApp(<ChatThreadView {...props()} />)
    const rect = (top: number, bottom: number) => ({ top, bottom }) as DOMRect
    const header = screen.getByTestId('chat-header')
    vi.spyOn(header, 'getBoundingClientRect').mockReturnValue(rect(0, 80))
    const link = screen.getByRole('link', { name: (name) => name.includes(FILE_NAME) })
    const box = vi.spyOn(link, 'getBoundingClientRect')
    const keyboard = vi.spyOn(link, 'matches').mockImplementation((selector) => selector === ':focus-visible')

    box.mockReturnValue(rect(20, 40))
    fireEvent.focusIn(link)
    expect(scrollBy.mock.calls).toEqual([[{ top: -60, behavior: 'instant' }]])

    scrollBy.mockClear()
    box.mockReturnValue(rect(70, 120))
    fireEvent.focusIn(link)
    box.mockReturnValue(rect(20, 40))
    keyboard.mockImplementation(() => false)
    fireEvent.focusIn(link)
    const menu = screen.getByRole('button', { name: t.menu_label })
    vi.spyOn(menu, 'matches').mockImplementation((selector) => selector === ':focus-visible')
    vi.spyOn(menu, 'getBoundingClientRect').mockReturnValue(rect(20, 64))
    fireEvent.focusIn(menu)
    expect(scrollBy).not.toHaveBeenCalled()
  })

  it('a thread given onClose has the X in its header; the pages give none and have none (owner, 2026-12-24)', () => {
    const c = messages.common as unknown as Record<string, string>
    const onClose = vi.fn()
    const view = renderApp(<ChatThreadView {...props({ onClose })} />)
    fireEvent.click(within(screen.getByTestId('chat-header')).getByRole('button', { name: c.close }))
    expect(onClose).toHaveBeenCalledTimes(1)
    view.unmount()
    renderApp(<ChatThreadView {...props()} />)
    expect(screen.queryByRole('button', { name: c.close })).toBeNull()
  })

  it('a deleted account has the fixed label, not a name', () => {
    renderApp(<ChatThreadView {...props({ chat: { ...chat, partnerName: null, accountDeleted: true } })} />)
    expect(screen.getByText(t.deleted_account)).toBeTruthy()
  })

  it('a deleted or unreadable listing is plain text, never a link', () => {
    renderApp(<ChatThreadView {...props({ chat: { ...chat, hasListing: false, listingSlug: null, listingStatus: null } })} />)
    expect(screen.getByText('Two rooms in Tirana')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Two rooms in Tirana' })).toBeNull()
  })

  it('a company name shows beside the person\'s name', () => {
    renderApp(<ChatThreadView {...props({ chat: { ...chat, partnerCompany: 'Tirana Homes' } })} />)
    expect(screen.getByText(/Tirana Homes/)).toBeTruthy()
  })
})

describe('the notice and the composer (AC6)', () => {
  it('a writable chat has no notice and an enabled composer named for assistive technology', () => {
    renderApp(<ChatThreadView {...props({ draft: 'hello' })} />)
    expect(screen.queryByRole('alert')).toBeNull()
    const field = screen.getByLabelText(t.composer_label) as HTMLTextAreaElement
    expect(field.disabled).toBe(false)
    expect(field.value).toBe('hello')
  })

  it('[COMPOSER-ONE-LINE] the field is one line at rest: a one-word placeholder, no label above it, both buttons inside its frame, attach before the text and send after it (owner, 2026-12-23, as in Telegram)', () => {
    const { container } = renderApp(<ChatThreadView {...props()} />)
    const field = screen.getByLabelText(t.composer_label)
    // the field takes its height from the placeholder while it is empty, so a long one that wraps makes it two lines
    expect(field.getAttribute('placeholder')).toBe(t.composer_label)
    expect(container.querySelector('label')).toBeNull()
    const frame = field.closest('.mantine-Textarea-wrapper')
    const attach = screen.getByRole('button', { name: t.attach })
    const send = screen.getByRole('button', { name: t.send })
    expect(frame?.contains(attach)).toBe(true)
    expect(frame?.contains(send)).toBe(true)
    // the document order is the reading and Tab order: attach, the text, send
    expect(attach.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(field.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  // the height follows the text only once the scripts run: until then the field is as tall as its `rows`, and with none the browser gives it two (Task 1245 R3-3)
  it('[COMPOSER-SERVER-LINE] as the server writes it, the field asks for one line', () => {
    const markup = renderToString(<NextIntlClientProvider locale="en" messages={messages as never} timeZone="Europe/Tirane"><MantineProvider theme={theme} env="test"><ChatThreadView {...props()} /></MantineProvider></NextIntlClientProvider>)
    const page = new DOMParser().parseFromString(markup, 'text/html')
    expect(page.querySelector('textarea')?.getAttribute('rows')).toBe('1')
  })

  it('[COMPOSER-DIM] the field is faded only when it is off itself: the send button, off while the draft is empty, fades nothing', () => {
    // the selectors of the theme stylesheet that fade a whole Textarea, run against the rendered field (jsdom loads no stylesheet)
    const css = readFileSync(join(process.cwd(), 'src/design-system/mantine/input-chrome.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const fades = [...css.matchAll(/([^{}]+)\{[^{}]*opacity:\s*0\.5/g)]
      .flatMap((rule) => rule[1].split(',').map((selector) => selector.trim()))
      .filter((selector) => selector.startsWith('.mantine-Textarea-root'))
    expect(fades.length).toBeGreaterThan(0)
    const faded = () => {
      const root = screen.getByLabelText(t.composer_label).closest('.mantine-Textarea-root') as Element
      return fades.some((selector) => root.matches(selector))
    }
    renderApp(<ChatThreadView {...props()} />)
    expect((screen.getByRole('button', { name: t.send }) as HTMLButtonElement).disabled).toBe(true)
    expect(faded()).toBe(false)
    cleanup()
    renderApp(<ChatThreadView {...props({ notice: 'read_only' })} />)
    expect(faded()).toBe(true)
  })

  it('[COMPOSER-FOLLOW] a field that grows under the newest message, while that message is in view, keeps it in view', () => {
    const sizes: { target: Element; report: () => void }[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly report: () => void) {}
      observe(target: Element) { sizes.push({ target, report: () => this.report() }) }
      unobserve() {}
      disconnect() {}
    })
    renderApp(<ChatThreadView {...props()} />)
    const send = screen.getByRole('button', { name: t.send })
    const composer = sizes.find(({ target }) => target.contains(send) && !target.querySelector('[data-own]'))
    expect(composer, 'the composer is watched').toBeDefined()
    scroll.mockClear()
    Object.defineProperty(composer!.target, 'offsetHeight', { configurable: true, value: 150 })
    composer!.report()
    expect(scroll).toHaveBeenCalledTimes(1)
  })

  it.each(['blocked_by_me', 'blocked_by_other', 'listing_deleted', 'account_deleted', 'listing_closed', 'read_only'] as const)(
    'the notice %s shows its text and disables the composer',
    (notice) => {
      renderApp(<ChatThreadView {...props({ notice, draft: 'text' })} />)
      expect(within(screen.getByRole('alert')).getByText(t[`notice_${notice}`])).toBeTruthy()
      expect((screen.getByLabelText(t.composer_label) as HTMLTextAreaElement).disabled).toBe(true)
      expect((screen.getByRole('button', { name: t.send }) as HTMLButtonElement).disabled).toBe(true)
      expect((screen.getByRole('button', { name: t.attach }) as HTMLButtonElement).disabled).toBe(true)
    },
  )

  it('send is off for a blank draft, on for text, and calls onSend; typing calls onDraftChange', () => {
    const onSend = vi.fn()
    const onDraftChange = vi.fn()
    const { rerender } = renderApp(<ChatThreadView {...props({ draft: '   ', onSend, onDraftChange })} />)
    expect((screen.getByRole('button', { name: t.send }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(t.composer_label), { target: { value: 'abc' } })
    expect(onDraftChange).toHaveBeenCalledWith('abc')
    cleanup()
    renderApp(<ChatThreadView {...props({ draft: 'abc', onSend, onDraftChange })} />)
    fireEvent.click(screen.getByRole('button', { name: t.send }))
    expect(onSend).toHaveBeenCalledTimes(1)
    void rerender
  })

  it('a failed send keeps the text in the field and names what to do', () => {
    renderApp(<ChatThreadView {...props({ draft: 'my long message', sendError: 'save_failed' })} />)
    expect((screen.getByLabelText(t.composer_label) as HTMLTextAreaElement).value).toBe('my long message')
    expect(screen.getByText(t.error_save_failed)).toBeTruthy()
  })

  it('a file that is too large names the limit', () => {
    renderApp(<ChatThreadView {...props({ sendError: 'too_large' })} />)
    expect(screen.getByText(t.error_too_large)).toBeTruthy()
  })

  it('a file that was not sent is named as a file and asks to choose it again, not to press Send', () => {
    renderApp(<ChatThreadView {...props({ sendError: 'file_failed' })} />)
    expect(screen.getByText('The file was not sent. Choose it again.')).toBeTruthy()
  })

  it('the choice of a file is cleared once it is handed over, so the same file can be chosen again', () => {
    const onPickFile = vi.fn()
    const { container } = renderApp(<ChatThreadView {...props({ onPickFile })} />)
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
    const plan = new File(['x'], 'plan.pdf', { type: 'application/pdf' })
    const cleared = vi.fn()
    Object.defineProperty(input, 'files', { value: [plan], configurable: true })
    Object.defineProperty(input, 'value', { set: cleared, get: () => 'plan.pdf', configurable: true })
    fireEvent.change(input)
    expect(onPickFile).toHaveBeenCalledExactlyOnceWith(plan)
    expect(cleared).toHaveBeenCalledExactlyOnceWith('')
  })

  it('the send button shows loading while sending', () => {
    renderApp(<ChatThreadView {...props({ draft: 'x', sending: true })} />)
    expect(screen.getByRole('button', { name: t.send }).hasAttribute('data-loading')).toBe(true)
  })

  it('the paper clip and the send button are icon buttons with an accessible name', () => {
    renderApp(<ChatThreadView {...props()} />)
    expect(screen.getByRole('button', { name: t.attach }).getAttribute('aria-label')).toBe(t.attach)
    expect(screen.getByRole('button', { name: t.send }).getAttribute('aria-label')).toBe(t.send)
  })

  it('picking a file calls onPickFile with that file', () => {
    const onPickFile = vi.fn()
    const { container } = renderApp(<ChatThreadView {...props({ onPickFile })} />)
    const input = container.querySelector('input[type="file"]') as HTMLInputElement
    expect(input.accept).toContain('application/pdf')
    const file = new File(['x'], 'a.pdf', { type: 'application/pdf' })
    fireEvent.change(input, { target: { files: [file] } })
    expect(onPickFile).toHaveBeenCalledWith(file)
  })
})

// Task 1238 AC8: the menu starts an arbitration, also where nothing can be written; the block of arbitrations stands under the messages
describe('the arbitration of the chat (Task 1238)', () => {
  const items = () => {
    fireEvent.click(screen.getByRole('button', { name: t.menu_label }))
    return screen.getAllByRole('menuitem').map((item) => item.textContent)
  }

  it.each<[string, Partial<ChatThreadViewProps>]>([
    ['a writable chat', {}],
    ['a chat blocked by the other side', { chat: { ...chat, blocked: true, writable: false }, notice: 'blocked_by_other' }],
    ['a chat whose listing is deleted', { chat: { ...chat, hasListing: false, listingSlug: null, listingStatus: null, writable: false }, notice: 'listing_deleted' }],
    ['a chat whose listing is closed', { chat: { ...chat, listingStatus: 'sold', writable: false }, notice: 'listing_closed' }],
  ])('[1238-MENU-ALLOW] %s offers it', (_label, overrides) => {
    const onAction = vi.fn()
    renderApp(<ChatThreadView {...props({ onAction, ...overrides })} />)
    expect(items()).toContain(t.arbitration_start)
    fireEvent.click(screen.getByText(t.arbitration_start))
    expect(onAction).toHaveBeenCalledExactlyOnceWith('start_arbitration')
  })

  it('[1238-MENU-ALLOW] it stands before Block', () => {
    renderApp(<ChatThreadView {...props()} />)
    const list = items()
    expect(list.indexOf(t.arbitration_start)).toBe(list.indexOf(t.menu_block) - 1)
  })

  it('[1238-MENU-DENY] it is absent while an arbitration of the chat is unfinished', () => {
    renderApp(<ChatThreadView {...props({ arbitrationOpen: true })} />)
    expect(items()).not.toContain(t.arbitration_start)
    expect(screen.getByText(t.menu_block)).toBeTruthy()
  })

  it('what is given as the arbitrations stands after the messages and before the notice', () => {
    renderApp(<ChatThreadView {...props({ notice: 'read_only', arbitrationSlot: <p>ARBITRATIONS</p> })} />)
    const slot = screen.getByText('ARBITRATIONS')
    expect(screen.getByText(/line one/).compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(slot.compareDocumentPosition(screen.getByRole('alert')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

describe('the chat menu and the earlier messages (AC6)', () => {
  const open = () => fireEvent.click(screen.getByRole('button', { name: t.menu_label }))

  it('a chat with no message yet has no menu: there is nothing to mark, archive or block', () => {
    renderApp(<ChatThreadView {...props({ onAction: undefined, messages: [] })} />)
    expect(screen.queryByRole('button', { name: t.menu_label })).toBeNull()
  })

  it('an active chat offers mark unread, archive and block, and each calls onAction', () => {
    const onAction = vi.fn()
    renderApp(<ChatThreadView {...props({ onAction })} />)
    open()
    expect(screen.queryByText(t.menu_unarchive)).toBeNull()
    expect(screen.queryByText(t.menu_unblock)).toBeNull()
    fireEvent.click(screen.getByText(t.menu_mark_unread))
    expect(onAction).toHaveBeenLastCalledWith('mark_unread')
    open()
    fireEvent.click(screen.getByText(t.menu_archive))
    expect(onAction).toHaveBeenLastCalledWith('archive')
    open()
    fireEvent.click(screen.getByText(t.menu_block))
    expect(onAction).toHaveBeenLastCalledWith('block')
  })

  // Task 1269 R2-3: red.6, the shade `red` resolves to, is under 4.5:1 on the light red hover (WCAG 1.4.3)
  it('the words of Block have the darker red', () => {
    renderApp(<ChatThreadView {...props()} />)
    open()
    expect(screen.getByRole('menuitem', { name: t.menu_block }).style.color).toBe('var(--mantine-color-red-7)')
  })

  it('an archived chat offers return from the archive, and a chat the person blocked offers unblock', () => {
    const onAction = vi.fn()
    renderApp(<ChatThreadView {...props({ onAction, chat: { ...chat, box: 'archive', blocked: true, blockedByMe: true, writable: false } })} />)
    open()
    expect(screen.queryByText(t.menu_archive)).toBeNull()
    expect(screen.queryByText(t.menu_block)).toBeNull()
    fireEvent.click(screen.getByText(t.menu_unarchive))
    expect(onAction).toHaveBeenLastCalledWith('unarchive')
    open()
    fireEvent.click(screen.getByText(t.menu_unblock))
    expect(onAction).toHaveBeenLastCalledWith('unblock')
  })

  it('a chat blocked by the other side offers no block and no unblock', () => {
    renderApp(<ChatThreadView {...props({ chat: { ...chat, blocked: true, blockedByMe: false, writable: false }, notice: 'blocked_by_other' })} />)
    open()
    expect(screen.queryByText(t.menu_block)).toBeNull()
    expect(screen.queryByText(t.menu_unblock)).toBeNull()
  })

  /** the observers the view makes, so a case can say what came into view */
  function observers() {
    const made: { see: (isIntersecting: boolean) => void; watched: Element[]; gone: boolean }[] = []
    vi.stubGlobal('IntersectionObserver', class {
      self: (typeof made)[number]
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        this.self = { see: (isIntersecting) => callback([{ isIntersecting }]), watched: [], gone: false }
        made.push(this.self)
      }
      observe(element: Element) { this.self.watched.push(element) }
      unobserve() {}
      disconnect() { this.self.gone = true }
    })
    /** the observer that watches the place above the thread: it is the one whose element holds no message */
    const top = () => made.filter((each) => !each.gone && each.watched[0]?.getAttribute('data-testid') === 'chat-earlier')
    return { top }
  }

  it('[1235-EARLIER-AUTO] earlier messages load when the top of the thread comes into view, with no button to press', () => {
    const { top } = observers()
    const onLoadEarlier = vi.fn()
    renderApp(<ChatThreadView {...props({ hasEarlier: true, onLoadEarlier })} />)
    expect(screen.queryByRole('button', { name: t.earlier })).toBeNull()
    expect(top()).toHaveLength(1)
    top()[0].see(false)
    expect(onLoadEarlier).not.toHaveBeenCalled()
    top()[0].see(true)
    expect(onLoadEarlier).toHaveBeenCalledTimes(1)
    expect(top(), 'one sight of the top asks once').toHaveLength(0)
  })

  it('with no earlier message nothing watches the top, and while they load a status says so', () => {
    const { top } = observers()
    const first = renderApp(<ChatThreadView {...props({ hasEarlier: false })} />)
    expect(top()).toHaveLength(0)
    expect(screen.queryByTestId('chat-earlier')).toBeNull()
    first.unmount()
    renderApp(<ChatThreadView {...props({ hasEarlier: true, earlierState: 'loading' })} />)
    expect(screen.getByRole('status').textContent).toBe(t.earlier_loading)
    expect(top()).toHaveLength(0)
  })

  it('a failed read says so, asks again only on the button and never by itself', () => {
    const { top } = observers()
    const onLoadEarlier = vi.fn()
    renderApp(<ChatThreadView {...props({ hasEarlier: true, earlierState: 'failed', onLoadEarlier })} />)
    expect(screen.getByText(t.earlier_failed)).toBeTruthy()
    expect(top()).toHaveLength(0)
    fireEvent.click(screen.getByRole('button', { name: t.earlier }))
    expect(onLoadEarlier).toHaveBeenCalledTimes(1)
  })

  /** the providers of `renderApp` as a `wrapper`, so `rerender` keeps them */
  const Providers = ({ children }: { children: React.ReactNode }) => (
    <NextIntlClientProvider locale="en" messages={messages as never} timeZone="Europe/Tirane"><MantineProvider theme={theme} env="test">{children}</MantineProvider></NextIntlClientProvider>
  )
  const again = (node: React.ReactElement) => render(node, { wrapper: Providers })
  /** puts a message `top` pixels down the screen, as jsdom lays nothing out */
  const put = (node: Element, top: number) => { node.getBoundingClientRect = () => ({ top }) as DOMRect }
  const OLDER = [text('m0', 'older', false), ...MESSAGES]

  it('[1235-EARLIER-KEPT] messages put above are scrolled past, so the one read stays where it was, also after the person scrolled', () => {
    const scrollBy = vi.fn()
    vi.stubGlobal('scrollBy', scrollBy)
    const { rerender } = again(<ChatThreadView {...props({ hasEarlier: true })} />)
    const read = screen.getByText(XSS).closest('[data-own]')!.parentElement!
    put(read, 120)
    fireEvent.scroll(document)
    put(read, 420)
    rerender(<ChatThreadView {...props({ messages: OLDER })} />)
    expect(scrollBy).toHaveBeenCalledTimes(1)
    expect(scrollBy).toHaveBeenLastCalledWith({ top: 300, behavior: 'instant' })
  })

  it('[1235-EARLIER-BLOCK] the place above the messages that comes or goes moves nothing that is read, though the first message is the same (Review 4 F12)', () => {
    const scrollBy = vi.fn()
    vi.stubGlobal('scrollBy', scrollBy)
    const { rerender } = again(<ChatThreadView {...props()} />)
    const read = screen.getByText(XSS).closest('[data-own]')!.parentElement!
    put(read, 300)
    fireEvent.scroll(document)
    // the place appears above and pushes the messages down
    put(read, 360)
    rerender(<ChatThreadView {...props({ hasEarlier: true })} />)
    expect(scrollBy).toHaveBeenCalledTimes(1)
    expect(scrollBy).toHaveBeenLastCalledWith({ top: 60, behavior: 'instant' })
    // it goes again and they come back up
    put(read, 300)
    rerender(<ChatThreadView {...props({ hasEarlier: false })} />)
    expect(scrollBy).toHaveBeenCalledTimes(2)
    expect(scrollBy).toHaveBeenLastCalledWith({ top: -60, behavior: 'instant' })
  })

  it('[1235-EARLIER-STATE] a failed read grows the place above and asking again shrinks it, and neither moves what is read (owner, 2026-12-22)', () => {
    const scrollBy = vi.fn()
    vi.stubGlobal('scrollBy', scrollBy)
    const { rerender } = again(<ChatThreadView {...props({ hasEarlier: true, earlierState: 'loading' })} />)
    const read = screen.getByText(XSS).closest('[data-own]')!.parentElement!
    put(read, 300)
    fireEvent.scroll(document)
    // the error and its button take more room than the loader did
    put(read, 348)
    rerender(<ChatThreadView {...props({ hasEarlier: true, earlierState: 'failed' })} />)
    expect(scrollBy).toHaveBeenCalledTimes(1)
    expect(scrollBy).toHaveBeenLastCalledWith({ top: 48, behavior: 'instant' })
    // the browser scrolls, which brings the message back, and says so
    put(read, 300)
    fireEvent.scroll(document)
    put(read, 252)
    rerender(<ChatThreadView {...props({ hasEarlier: true, earlierState: 'loading' })} />)
    expect(scrollBy).toHaveBeenCalledTimes(2)
    expect(scrollBy).toHaveBeenLastCalledWith({ top: -48, behavior: 'instant' })
  })

  it('a newer message moves nothing that way', () => {
    const scrollBy = vi.fn()
    vi.stubGlobal('scrollBy', scrollBy)
    const { rerender } = again(<ChatThreadView {...props()} />)
    put(screen.getByText(XSS).closest('[data-own]')!.parentElement!, 300)
    rerender(<ChatThreadView {...props({ messages: [...MESSAGES, text('m4', 'newer', false)] })} />)
    expect(scrollBy).not.toHaveBeenCalled()
  })

  it('in a pane that scrolls, the pane is scrolled and not the window', () => {
    const scrollBy = vi.fn()
    vi.stubGlobal('scrollBy', scrollBy)
    const { rerender } = again(<ChatThreadView {...props()} />)
    const pane = screen.getByRole('button', { name: t.menu_label }).closest('.mantine-Stack-root') as HTMLElement
    const inPane = vi.fn()
    pane.style.overflowY = 'auto'
    Object.defineProperty(pane, 'scrollHeight', { value: 900 })
    Object.defineProperty(pane, 'clientHeight', { value: 400 })
    pane.scrollBy = inPane
    put(screen.getByText(XSS).closest('[data-own]')!.parentElement!, 200)
    rerender(<ChatThreadView {...props({ messages: OLDER })} />)
    expect(inPane).toHaveBeenLastCalledWith({ top: 200, behavior: 'instant' })
    expect(scrollBy).not.toHaveBeenCalled()
  })

  it('the newest message is scrolled into view', () => {
    renderApp(<ChatThreadView {...props()} />)
    expect(scroll).toHaveBeenCalled()
  })

  it('what is scrolled to stands after the composer, so the sticky composer covers no message', () => {
    renderApp(<ChatThreadView {...props()} />)
    const target = scroll.mock.contexts[0] as Element
    // exactly "follows": neither inside the composer nor before it
    expect(screen.getByRole('button', { name: t.send }).compareDocumentPosition(target)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('follows the thread when any message of it grows while the newest one is in view, and leaves it where it is when not', () => {
    const sizes: { target: Element; report: () => void }[] = []
    const views: { target: Element; report: (isIntersecting: boolean[]) => void }[] = []
    const disconnected: string[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly report: () => void) {}
      observe(target: Element) { sizes.push({ target, report: () => this.report() }) }
      unobserve() {}
      disconnect() { disconnected.push('size') }
    })
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private readonly report: (entries: { isIntersecting: boolean }[]) => void) {}
      observe(target: Element) { views.push({ target, report: (values) => this.report(values.map((isIntersecting) => ({ isIntersecting }))) }) }
      unobserve() {}
      disconnect() { disconnected.push('view') }
    })
    const { unmount } = renderApp(<ChatThreadView {...props()} />)

    // the observers of the messages: the autosize field of the composer may observe its own size
    const ofMessages = sizes.filter(({ target }) => target.querySelector('[data-own]'))
    expect(ofMessages.map(({ target }) => target.querySelectorAll('[data-own]').length), 'the watched element holds every message').toEqual([MESSAGES.length])
    expect(views.map(({ target }) => [target.querySelectorAll('[data-own]').length, target.textContent?.includes('line one')]), 'the newest message is the one watched for being in view').toEqual([[1, true]])
    const [thread] = ofMessages
    const [newest] = views
    const grownTo = (height: number) => {
      Object.defineProperty(thread.target, 'offsetHeight', { configurable: true, value: height })
      thread.report()
    }
    scroll.mockClear()
    // in view from the start, before the observer has reported anything
    grownTo(209)
    expect(scroll).toHaveBeenCalledTimes(1)
    expect(scroll.mock.contexts[0], 'the end of the thread is scrolled to').toBe(thread.target.parentElement?.lastElementChild)
    expect(scroll, 'at once, whatever the page\'s scroll-behavior is (Review 4 F14)').toHaveBeenLastCalledWith({ block: 'end', behavior: 'instant' })
    // the same height again, and a smaller one, move nothing
    grownTo(209)
    grownTo(100)
    expect(scroll).toHaveBeenCalledTimes(1)
    // the person reads above: the newest message is out of view, and the last of the reported entries counts
    newest.report([true, false])
    grownTo(400)
    expect(scroll).toHaveBeenCalledTimes(1)
    newest.report([false, true])
    grownTo(500)
    expect(scroll).toHaveBeenCalledTimes(2)
    unmount()
    expect(disconnected).toEqual(expect.arrayContaining(['size', 'view']))
  })

  /** says whether the newest message is in view, through the observer that watches it now */
  function newestInView() {
    const made: ((isIntersecting: boolean) => void)[] = []
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private readonly report: (entries: { isIntersecting: boolean }[]) => void) {}
      observe(target: Element) { if (target.querySelector('[data-own]')) made.push((isIntersecting) => this.report([{ isIntersecting }])) }
      unobserve() {}
      disconnect() {}
    })
    return (isIntersecting: boolean) => act(() => made[made.length - 1](isIntersecting))
  }
  const newer = (id: string, mine: boolean) => [...MESSAGES, text(id, `newer ${id}`, mine)]
  const offer = () => screen.queryByRole('button', { name: t.new_messages })

  it('[1235-NEW-BELOW] a message of the other side that arrives while the person reads above moves nothing and is offered by a button (owner, 2026-12-22)', () => {
    const see = newestInView()
    const { rerender, container } = again(<ChatThreadView {...props()} />)
    see(false)
    expect(offer(), 'reading above with nothing new offers nothing').toBeNull()
    const region = container.querySelector('[aria-live="polite"]')
    expect(region, 'the live region is there before the button').not.toBeNull()
    scroll.mockClear()
    rerender(<ChatThreadView {...props({ messages: newer('m4', false) })} />)
    see(false)
    expect(scroll).not.toHaveBeenCalled()
    expect(region?.contains(offer())).toBe(true)
    fireEvent.click(offer()!)
    expect(scroll).toHaveBeenCalledTimes(1)
    expect(document.activeElement?.textContent, 'the focus goes to the newest message').toContain('newer m4')
    see(true)
    expect(offer()).toBeNull()
    see(false)
    expect(offer(), 'seen once, it is not offered again').toBeNull()
  })

  it('[1235-SCROLL-DOWN] while the newest message is out of view a button with a down arrow takes the person to it, beside the button of new messages (owner, 2026-12-22)', () => {
    const see = newestInView()
    const { rerender, container } = again(<ChatThreadView {...props()} />)
    const down = () => screen.queryByRole('button', { name: t.scroll_to_newest })
    see(true)
    expect(down(), 'at the end there is nothing to scroll to').toBeNull()
    see(false)
    expect(down()).not.toBeNull()
    expect(container.querySelector('[aria-live="polite"]')?.contains(down()), 'scrolling up announces nothing').toBe(false)
    expect(offer()).toBeNull()
    rerender(<ChatThreadView {...props({ messages: newer('m4', false) })} />)
    see(false)
    expect([down() !== null, offer() !== null], 'a new message adds its button and takes none away').toEqual([true, true])
    scroll.mockClear()
    fireEvent.click(down()!)
    expect(scroll).toHaveBeenCalledTimes(1)
    expect(document.activeElement?.textContent).toContain('newer m4')
    see(true)
    expect([down(), offer()]).toEqual([null, null])
  })

  it('[1235-NEW-FOLLOWED] a person at the end, and one who sends a message from above, are taken to the end with no button', () => {
    const see = newestInView()
    const { rerender } = again(<ChatThreadView {...props()} />)
    see(true)
    scroll.mockClear()
    rerender(<ChatThreadView {...props({ messages: newer('m4', false) })} />)
    see(true)
    expect(scroll).toHaveBeenCalledTimes(1)
    expect(offer()).toBeNull()
    see(false)
    rerender(<ChatThreadView {...props({ messages: newer('m5', true) })} />)
    expect(scroll).toHaveBeenCalledTimes(2)
    see(false)
    expect(offer()).toBeNull()
  })

  /** the observers of the thread: what each size observer watches, and the margin and targets of each view observer */
  function observed() {
    const sizes: { target: Element; report: (height?: number) => void }[] = []
    const views: { margin: string | undefined; targets: Element[]; gone: boolean }[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly report: (entries: unknown[]) => void) {}
      observe(target: Element) { sizes.push({ target, report: (height = 0) => this.report([{ borderBoxSize: [{ inlineSize: 300, blockSize: height }], contentRect: {} }]) }) }
      unobserve() {}
      disconnect() {}
    })
    vi.stubGlobal('IntersectionObserver', class {
      self: (typeof views)[number]
      constructor(_report: unknown, options?: IntersectionObserverInit) {
        this.self = { margin: options?.rootMargin, targets: [], gone: false }
        views.push(this.self)
      }
      observe(element: Element) { this.self.targets.push(element) }
      unobserve() {}
      disconnect() { this.self.gone = true }
    })
    return { sizes, views }
  }

  it('[1238-UNDER-COMPOSER] what the composer covers, and what stands under it, is not in view: the observer leaves out the distance from the composer\'s top edge to the bottom of the window, also after the field grew (owner, 2026-12-25)', () => {
    const { sizes, views } = observed()
    let top = 700
    vi.stubGlobal('innerHeight', 800)
    const box = Element.prototype.getBoundingClientRect
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this.querySelector('textarea') && !this.querySelector('[data-own]') ? ({ top }) as DOMRect : box.call(this)
    })
    renderApp(<ChatThreadView {...props()} />)
    const send = screen.getByRole('button', { name: t.send })
    const composer = sizes.find(({ target }) => target.contains(send) && !target.querySelector('[data-own]'))!
    const margins = () => views.filter((each) => !each.gone && each.targets.some((target) => target.querySelector('[data-own]'))).map((each) => each.margin)
    // 84px of composer that ends 16px above the window's bottom edge (Review 2 F3): 100px are left out, not 84
    Object.defineProperty(composer.target, 'offsetHeight', { configurable: true, value: 84 })
    act(() => composer.report())
    expect(margins()).toEqual(['0px 0px -100px 0px'])
    top = 634
    Object.defineProperty(composer.target, 'offsetHeight', { configurable: true, value: 150 })
    act(() => composer.report())
    expect(margins()).toEqual(['0px 0px -166px 0px'])
    // a composer that stands below the window covers nothing
    top = 900
    act(() => composer.report())
    expect(margins()).toEqual(['0px 0px -0px 0px'])
    rect.mockRestore()
  })

  /**
   * The screen as an observer of the browser sees it (Review 2 F1, F2): a new observation is answered at once with what is in view then, and after that only a change is told, only of
   * the targets that changed. A target is named by its card key, or `newest` for the newest message.
   */
  function screenOf() {
    let onScreen: string[] = []
    const shows = (target: Element) => onScreen.includes((target as HTMLElement).dataset.arbitration ?? (target.hasAttribute('data-message') ? 'newest' : ''))
    const live = new Set<{ tell: () => void }>()
    /** how many observations were started, each one answered at once */
    let asked = 0
    vi.stubGlobal('IntersectionObserver', class {
      private targets: Element[] = []
      private told = new Map<Element, boolean>()
      constructor(private readonly report: (entries: { target: Element; isIntersecting: boolean }[]) => void) {}
      tell() {
        const changed = this.targets.filter((target) => this.told.get(target) !== shows(target))
        if (!live.has(this) || changed.length === 0) return
        changed.forEach((target) => this.told.set(target, shows(target)))
        this.report(changed.map((target) => ({ target, isIntersecting: shows(target) })))
      }
      observe(target: Element) {
        if (this.targets.push(target) > 1) return
        asked += 1
        live.add(this)
        queueMicrotask(() => this.tell())
      }
      unobserve() {}
      disconnect() { live.delete(this) }
    })
    return {
      /** these, and nothing else, are in view now */
      show: async (...names: string[]) => {
        onScreen = names
        await act(async () => { live.forEach((each) => each.tell()) })
      },
      settle: () => act(async () => {}),
      asked: () => asked,
    }
  }
  const frames = () => act(async () => {
    for (let frame = 0; frame < 4; frame++) await new Promise((resolve) => requestAnimationFrame(resolve))
  })
  const down = () => screen.queryByRole('button', { name: t.scroll_to_newest })
  /** jsdom has no `getAnimations`; a case that stands in for the transitions puts its own */
  const animations = Element.prototype.getAnimations
  afterEach(() => { Element.prototype.getAnimations = animations })
  /** an arbitration whose opening and decision are written after the newest message of `MESSAGES` */
  const lateOpening = () => arbitration({ createdAt: '2026-12-20T10:02:00.000Z' })
  const lateDecision = () => finished({ createdAt: '2026-12-20T10:02:00.000Z', decidedAt: '2026-12-20T10:03:00.000Z' })
  /** one opened and decided before the first message */
  const early = () => finished({ id: 'a0', createdAt: '2026-12-20T08:00:00.000Z', decidedAt: '2026-12-20T09:00:00.000Z' })

  it('[1238-END-CARDS] the newest message out of view and a card after it in view is the end: no button, and a new message is followed; with none in view the button is there', async () => {
    const view = screenOf()
    const { rerender } = again(<ChatThreadView {...props({ arbitrations: [early(), lateDecision()] })} />)
    await view.show('newest', 'a1:decided')
    // the newest message leaves the screen, and only that is told: the card keeps the person at the end
    await view.show('a1:decided')
    expect(down()).toBeNull()
    await view.show()
    expect(down()).not.toBeNull()
    // a card that stands before the newest message is not its end
    await view.show('a0:decided')
    expect(down()).not.toBeNull()
    await view.show('a1:opened')
    expect(down()).toBeNull()
    scroll.mockClear()
    rerender(<ChatThreadView {...props({ arbitrations: [early(), lateDecision()], messages: newer('m4', false) })} />)
    await view.settle()
    expect(scroll).toHaveBeenCalledTimes(1)
    expect(offer()).toBeNull()
  })

  it('[1238-END-CARDS] a decision that arrives at the end is followed, and its card counts as the end from then on', async () => {
    const sizes: { target: Element; report: () => void }[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly report: () => void) {}
      observe(target: Element) { sizes.push({ target, report: () => this.report() }) }
      unobserve() {}
      disconnect() {}
    })
    const view = screenOf()
    const { rerender } = again(<ChatThreadView {...props({ arbitrations: [lateOpening()] })} />)
    await view.show('newest', 'a1:opened')
    const thread = sizes.find(({ target }) => target.querySelector('[data-own]'))!.target
    Object.defineProperty(thread, 'offsetHeight', { configurable: true, value: 900 })
    scroll.mockClear()
    rerender(<ChatThreadView {...props({ arbitrations: [lateDecision()] })} />)
    // the browser tells a size observer made anew what it watches at once
    act(() => sizes.filter(({ target }) => target === thread).at(-1)!.report())
    expect(scroll).toHaveBeenCalledTimes(1)
    await view.show('a1:decided')
    expect(down()).toBeNull()
  })

  it('[1238-END-FOCUS] a press on either button leaves the focus on the last card after the newest message', async () => {
    const view = screenOf()
    const { rerender } = again(<ChatThreadView {...props({ arbitrations: [lateDecision()] })} />)
    await view.show()
    fireEvent.click(down()!)
    expect((document.activeElement as HTMLElement).dataset.arbitration).toBe('a1:decided')
    rerender(<ChatThreadView {...props({ arbitrations: [lateDecision()], messages: newer('m4', false) })} />)
    await view.show()
    fireEvent.click(offer()!)
    expect((document.activeElement as HTMLElement).dataset.arbitration).toBe('a1:decided')
  })

  it('[1238-KEEPS-END] a press on the pinned line, on "Show all" and on "Show less" leaves a person at the end while it stays in view: a new message is followed, and no step of the growth moved anything', async () => {
    const { sizes } = observed()
    const view = screenOf()
    /** the running transitions of the card, ended by the case */
    const ends: (() => void)[] = []
    Element.prototype.getAnimations = () => [{ finished: new Promise<void>((resolve) => ends.push(resolve)) }] as unknown as Animation[]
    const items = [arbitration()]
    let thread = MESSAGES
    const { rerender } = again(<ChatThreadView {...props({ arbitrations: items })} />)
    /** the next message of the other side arrives: how often the thread is taken to its end by it */
    const arrives = async (id: string) => {
      scroll.mockClear()
      thread = [...thread, text(id, `newer ${id}`, false)]
      rerender(<ChatThreadView {...props({ arbitrations: items, messages: thread })} />)
      await view.settle()
      return scroll.mock.calls.length
    }
    /** one step of the text's transition: the thread is taller than before */
    const grows = (height: number) => {
      const watched = sizes.filter(({ target }) => target.querySelector('[data-own]') && !target.querySelector('textarea')).at(-1)!
      Object.defineProperty(watched.target, 'offsetHeight', { configurable: true, value: height })
      act(() => watched.report())
    }
    await view.show('newest')

    fireEvent.click(pinned()!)
    await view.settle()
    expect(await arrives('m4'), 'after the pinned line').toBe(1)

    const reason = sizes.find(({ target }) => target.textContent?.includes('money back') && !target.querySelector('[data-own]'))!
    act(() => reason.report(500))
    fireEvent.click(await screen.findByRole('button', { name: t.arbitration_show_all }))
    scroll.mockClear()
    grows(900)
    await frames()
    grows(950)
    expect(scroll, 'no step of the growth is followed').not.toHaveBeenCalled()
    // closed and opened again before the first transition ended: the second one still runs when the first is over
    fireEvent.click(screen.getByRole('button', { name: t.arbitration_show_less }))
    await frames()
    fireEvent.click(screen.getByRole('button', { name: t.arbitration_show_all }))
    await frames()
    ends[0]()
    ends[1]()
    await frames()
    scroll.mockClear()
    grows(1000)
    expect(scroll, 'the last transition still runs').not.toHaveBeenCalled()
    let asked = view.asked()
    ends[2]()
    await frames()
    expect(view.asked(), 'the observer is asked anew once the growth is over').toBe(asked + 1)
    expect(await arrives('m5'), 'after "Show all"').toBe(1)

    fireEvent.click(screen.getByRole('button', { name: t.arbitration_show_less }))
    await frames()
    asked = view.asked()
    ends[3]()
    await frames()
    expect(view.asked(), 'and once the text has closed').toBe(asked + 1)
    expect(await arrives('m6'), 'after "Show less"').toBe(1)
  })

  // Task 1238, the owner's redesign of 2026-12-25: an arbitration is a line pinned under the header and system messages in the thread at their time
  const OPENED_AT = '2026-12-20T10:00:30.000Z'
  const DECIDED_AT = '2026-12-20T10:01:30.000Z'
  const NOW = '2026-12-25T12:00:00.000Z'
  const arbitration = (overrides: Partial<ArbitrationItem> = {}): ArbitrationItem => ({ id: 'a1', status: 'open', mine: true, reason: 'money back', decision: null, createdAt: OPENED_AT, decidedAt: null, ...overrides })
  const finished = (overrides: Partial<ArbitrationItem> = {}) => arbitration({ status: 'done', decision: 'refunded', decidedAt: DECIDED_AT, ...overrides })
  const pinned = () => within(screen.getByTestId('chat-header')).queryByRole('button', { name: (name) => name.includes(t.arbitration_opened) })
  const cards = () => Array.from(document.querySelectorAll<HTMLElement>('[data-arbitration]'))
  /** jsdom lays nothing out: where an element stands in the window is told to it */
  const placed = (element: Element, top: number, height: number) => { element.getBoundingClientRect = () => ({ top, height, bottom: top + height }) as DOMRect }
  /** the thread from top to bottom: each message and each system message */
  const order = () => Array.from(document.querySelectorAll<HTMLElement>('[data-message], [data-arbitration]')).map((node) => node.dataset.arbitration ?? 'message')

  it.each<[ArbitrationItem['status'], string]>([
    ['open', 'arbitration_status_open'],
    ['in_review', 'arbitration_status_in_review'],
  ])('[1238-PIN] an arbitration that is %s is a line pinned under the header: that it was opened, its status and its day; a press leads to its system message', (status, key) => {
    renderApp(<ChatThreadView {...props({ arbitrations: [arbitration({ status })], now: NOW })} />)
    const line = pinned()!
    expect(line.textContent).toContain(t[key])
    expect(line.textContent).toContain(chatDay(OPENED_AT, 'en', new Date(NOW)))
    expect(line.textContent).not.toContain('money back')
    // the card stands far below the window
    placed(cards()[0], 2000, 100)
    const page = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    fireEvent.click(line)
    expect(page).toHaveBeenCalledExactlyOnceWith({ top: 2050 - window.innerHeight / 2, behavior: 'instant' })
    expect(document.activeElement).toBe(cards()[0])
    page.mockRestore()
  })

  it('[1238-PIN-SCROLL] a press on the pinned line scrolls only what scrolls the thread, so the page and the chat\'s header stay where they are (owner, 2026-12-26)', () => {
    const page = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    renderApp(<div data-testid="pane" style={{ overflowY: 'auto' }}><ChatThreadView {...props({ arbitrations: [arbitration()] })} /></div>)
    const pane = screen.getByTestId('pane')
    const paneScroll = vi.fn()
    Object.defineProperties(pane, { scrollHeight: { value: 1000 }, clientHeight: { value: 500 }, scrollBy: { value: paneScroll } })
    placed(pane, 100, 500)
    placed(cards()[0], 700, 100)
    scroll.mockClear()
    fireEvent.click(pinned()!)
    // the middle of the card (750) is brought to the middle of the pane (350)
    expect(paneScroll).toHaveBeenCalledExactlyOnceWith({ top: 400, behavior: 'instant' })
    expect(scroll).not.toHaveBeenCalled()
    expect(page).not.toHaveBeenCalled()
    page.mockRestore()
  })

  it('[1238-PIN-SCROLL] where the page itself scrolls the thread, a card already in view moves nothing', () => {
    const page = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    renderApp(<ChatThreadView {...props({ arbitrations: [arbitration()] })} />)
    const box = Element.prototype.getBoundingClientRect
    // the composer begins at 700
    const composer = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this.querySelector('textarea') && !this.querySelector('[data-own]') ? ({ top: 700 }) as DOMRect : box.call(this)
    })
    placed(screen.getByTestId('chat-header'), 0, 60)
    placed(cards()[0], 300, 100)
    scroll.mockClear()
    fireEvent.click(pinned()!)
    expect(page).not.toHaveBeenCalled()
    expect(scroll).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(cards()[0])
    composer.mockRestore()
    page.mockRestore()
  })

  it('[1238-PIN] a finished arbitration and a chat without one pin nothing; of two the unfinished one is pinned', () => {
    const { rerender } = again(<ChatThreadView {...props()} />)
    expect(pinned()).toBeNull()
    rerender(<ChatThreadView {...props({ arbitrations: [finished()] })} />)
    expect(pinned()).toBeNull()
    rerender(<ChatThreadView {...props({ arbitrations: [finished(), arbitration({ id: 'a2', createdAt: '2026-12-20T10:02:00.000Z' })] })} />)
    fireEvent.click(pinned()!)
    expect((document.activeElement as HTMLElement).dataset.arbitration).toBe('a2:opened')
  })

  it('[1238-PIN-LINE] with a pinned line the header ends in a grey line that sets it apart from the thread; without one the page header has none (owner, 2026-12-26)', () => {
    const header = () => screen.getByTestId('chat-header')
    const { rerender } = again(<ChatThreadView {...props({ arbitrations: [arbitration()] })} />)
    expect(header().style.borderBottom).toBe('1px solid var(--mantine-color-gray-3)')
    rerender(<ChatThreadView {...props({ arbitrations: [finished()] })} />)
    expect(header().style.borderBottom).toBe('')
  })

  // the panel's header stands 8px (`xs`) from its edges and the thread 16px (`md`): the pinned line adds the difference. The page's header stands where its thread does
  it('[1238-PIN-ALIGN] in a panel the pinned line starts and ends where the thread does (owner, 2026-12-26)', () => {
    const { rerender } = again(<ChatThreadView {...props({ arbitrations: [arbitration()], inPane: true })} />)
    expect(pinned()!.style.paddingInline).toBe('var(--mantine-spacing-xs)')
    rerender(<ChatThreadView {...props({ arbitrations: [arbitration()] })} />)
    expect(pinned()!.style.paddingInline).toBe('')
  })

  it('[1238-CARD-OPENED] the opening stands in the thread at its time, and the one who wrote the reason reads it', () => {
    renderApp(<ChatThreadView {...props({ arbitrations: [arbitration()] })} />)
    expect(order()).toEqual(['message', 'a1:opened', 'message', 'message'])
    for (const words of [t.arbitration_opened, t.arbitration_reason, 'money back']) expect(cards()[0].textContent).toContain(words)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('[1238-CARD-OTHER] the other side reads that it was opened and when, and no reason', () => {
    renderApp(<ChatThreadView {...props({ arbitrations: [arbitration({ mine: false, reason: null })] })} />)
    expect(cards()[0].textContent).toContain(t.arbitration_opened)
    expect(cards()[0].textContent).not.toContain(t.arbitration_reason)
  })

  it.each([true, false])('[1238-CARD-DECIDED] the decision is a system message of its own at its time, for both sides (the person\'s own arbitration: %s)', (mine) => {
    renderApp(<ChatThreadView {...props({ arbitrations: [finished({ mine, reason: mine ? 'money back' : null })] })} />)
    expect(order()).toEqual(['message', 'a1:opened', 'message', 'message', 'a1:decided'])
    for (const words of [t.arbitration_finished, t.arbitration_decision, 'refunded']) expect(cards()[1].textContent).toContain(words)
    expect(cards()[0].textContent).not.toContain('refunded')
  })

  it('[1238-CARD-DAY] an opening on a day with no message names its day', () => {
    renderApp(<ChatThreadView {...props({ arbitrations: [arbitration({ createdAt: '2026-12-22T10:00:00.000Z' })], now: NOW })} />)
    // the day stands before the card (which has a style element of its responsive width beside it)
    expect(within(cards()[0].parentElement!).getByText(chatDay('2026-12-22T10:00:00.000Z', 'en', new Date(NOW))).compareDocumentPosition(cards()[0])).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('[1238-CARD-WAITS] one older than the loaded messages waits for the earlier ones, and the pinned line leads to their place', () => {
    const old = arbitration({ createdAt: '2026-12-19T10:00:00.000Z' })
    const { rerender } = again(<ChatThreadView {...props({ arbitrations: [old], hasEarlier: true })} />)
    expect(cards()).toEqual([])
    // the place of the earlier messages is scrolled away above the window
    placed(screen.getByTestId('chat-earlier'), -900, 2)
    const page = vi.spyOn(window, 'scrollBy').mockImplementation(() => {})
    fireEvent.click(pinned()!)
    expect(page).toHaveBeenCalledExactlyOnceWith({ top: -899 - window.innerHeight / 2, behavior: 'instant' })
    page.mockRestore()
    rerender(<ChatThreadView {...props({ arbitrations: [old] })} />)
    expect(order()).toEqual(['a1:opened', 'message', 'message', 'message'])
  })

  it('[1238-CARD-XSS] a reason and a decision with markup stay text', () => {
    renderApp(<ChatThreadView {...props({ arbitrations: [finished({ reason: XSS, decision: `<b>${XSS}</b>` })] })} />)
    expect(cards()[0].textContent).toContain(XSS)
    expect(cards()[1].textContent).toContain(`<b>${XSS}</b>`)
    for (const card of cards()) expect(card.querySelector('img, b')).toBeNull()
  })

  it('[1238-CARD-EXPAND] a long text is cut with a button that shows all of it, and what opens is not followed to the end', async () => {
    const { sizes } = observed()
    renderApp(<ChatThreadView {...props({ arbitrations: [arbitration()] })} />)
    const reason = sizes.find(({ target }) => target.textContent?.includes('money back') && !target.querySelector('[data-own]'))!
    const thread = sizes.find(({ target }) => target.querySelector('[data-own]'))!
    act(() => reason.report(500))
    fireEvent.click(await screen.findByRole('button', { name: t.arbitration_show_all }))
    scroll.mockClear()
    Object.defineProperty(thread.target, 'offsetHeight', { configurable: true, value: 900 })
    act(() => thread.report())
    expect(scroll).not.toHaveBeenCalled()
  })

  it('[1238-CARD-THREE-LINES] a text of exactly three lines has no button: it has nothing more to show', async () => {
    const { sizes } = observed()
    renderApp(<ChatThreadView {...props({ arbitrations: [arbitration()] })} />)
    const reason = sizes.find(({ target }) => target.textContent?.includes('money back') && !target.querySelector('[data-own]'))!
    // three lines of `sm` text: 14px × 1.43 each
    await act(async () => {
      reason.report(60.06)
      await new Promise((resolve) => requestAnimationFrame(resolve))
    })
    expect(screen.queryByRole('button', { name: t.arbitration_show_all })).toBeNull()
  })

  // owner, 2026-12-25: without the reason, the other side must still tell who opened it
  it('[1238-CARD-BY] the opening says who opened it: you, or the partner by name; the decision says nobody', () => {
    renderApp(<ChatThreadView {...props({ arbitrations: [finished(), arbitration({ id: 'a2', mine: false, reason: null })] })} />)
    // by their times: the two openings, then the decision of the first
    const [mine, theirs, decided] = cards()
    expect(within(mine).getByText(t.arbitration_opened_by_you)).toBeTruthy()
    expect(within(theirs).getByText(t.arbitration_opened_by.replace('{name}', props().chat.partnerName!))).toBeTruthy()
    expect(within(theirs).queryByText(t.arbitration_opened_by_you)).toBeNull()
    expect(decided.textContent).not.toContain(props().chat.partnerName)
    expect(within(decided).queryByText(t.arbitration_opened_by_you)).toBeNull()
  })

  it('[1238-CARD-BY] a partner whose account is deleted is named so', () => {
    renderApp(<ChatThreadView {...props({ chat: { ...props().chat, accountDeleted: true, partnerName: null }, arbitrations: [arbitration({ mine: false, reason: null })] })} />)
    expect(within(cards()[0]).getByText(t.arbitration_opened_by.replace('{name}', t.deleted_account))).toBeTruthy()
  })

  // Mantine's Paper has `outline: 0`, so without the class the card focused from the pinned line would show no focus (WCAG 2.2 SC 2.4.7)
  it('[1238-CARD-FOCUS] the card the pinned line leads to shows its focus', () => {
    renderApp(<ChatThreadView {...props({ arbitrations: [arbitration()] })} />)
    expect(document.querySelector('[data-arbitration]')!.classList.contains('mantine-focus-auto')).toBe(true)
  })
})
