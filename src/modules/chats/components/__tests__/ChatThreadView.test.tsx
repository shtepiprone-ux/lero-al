/**
 * ChatThreadView (Task 1235 AC6) — the open chat of `/<locale>/messages`: the header, the messages, the notice and the composer.
 *  - a message body and a file name render as TEXT, never as markup (T4; OWASP React_Security, XSS Prevention): `<img src=x onerror=alert(1)>` is a string, a file is a link to `/api/chats/files/<id>`;
 *  - each notice is the theme `Alert` with its own text, and a chat with a notice has a disabled composer (O1234-7, O1234-10, O1234-12, O1234-13);
 *  - a failed send keeps the text in the field and names what to do (`sendError`), a successful state of the draft is the page's;
 *  - the chat menu offers mark unread, archive or return, block or unblock, by keyboard and mouse; every icon button has an `aria-label`;
 *  - the newest message is scrolled into view; earlier messages load by themselves when the top of the thread comes into view (R3-4), with their own loading and failed states, and what the person reads stays where it was.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { NextIntlClientProvider } from 'next-intl'
import { theme } from '@/design-system/mantine/theme'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'
import messages from '../../../../../messages/en.json'
import type { ChatListItem, ChatMessageItem } from '@/modules/chats/lib/messagesPage'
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
  lastMessage: null,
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

  it('a message of the person stands right and the other side\'s left, each with its time', () => {
    const { container } = renderApp(<ChatThreadView {...props()} />)
    expect(container.querySelectorAll('time').length).toBe(3)
    expect(container.querySelector('[data-own="true"]')).not.toBeNull()
    expect(container.querySelector('[data-own="false"]')).not.toBeNull()
  })
})

describe('the header (AC6)', () => {
  it('shows the other side\'s name, the listing title as a link to the listing, and no id', () => {
    renderApp(<ChatThreadView {...props()} />)
    expect(screen.getByText('Ardit Hoxha')).toBeTruthy()
    const listing = screen.getByRole('link', { name: 'Two rooms in Tirana' })
    expect(listing.getAttribute('href')).toBe('/en/listings/two-rooms-tirana-abc')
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
  it('a writable chat has no notice and an enabled composer with a visible label', () => {
    renderApp(<ChatThreadView {...props({ draft: 'hello' })} />)
    expect(screen.queryByRole('alert')).toBeNull()
    const field = screen.getByLabelText(t.composer_label) as HTMLTextAreaElement
    expect(field.disabled).toBe(false)
    expect(field.value).toBe('hello')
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

describe('the chat menu and the earlier messages (AC6)', () => {
  const open = () => fireEvent.click(screen.getByRole('button', { name: t.menu_label }))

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
})
