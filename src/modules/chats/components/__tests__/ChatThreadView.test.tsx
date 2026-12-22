/**
 * ChatThreadView (Task 1235 AC6) — the open chat of `/<locale>/messages`: the header, the messages, the notice and the composer.
 *  - a message body and a file name render as TEXT, never as markup (T4; OWASP React_Security, XSS Prevention): `<img src=x onerror=alert(1)>` is a string, a file is a link to `/api/chats/files/<id>`;
 *  - each notice is the theme `Alert` with its own text, and a chat with a notice has a disabled composer (O1234-7, O1234-10, O1234-12, O1234-13);
 *  - a failed send keeps the text in the field and names what to do (`sendError`), a successful state of the draft is the page's;
 *  - the chat menu offers mark unread, archive or return, block or unblock, by keyboard and mouse; every icon button has an `aria-label`;
 *  - the newest message is scrolled into view; earlier messages load on request with their own loading and failed states.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, screen, within } from '@testing-library/react'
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

  it('the earlier messages button shows only with earlier messages, calls onLoadEarlier, shows loading and a failed state', () => {
    const onLoadEarlier = vi.fn()
    const { unmount } = renderApp(<ChatThreadView {...props({ hasEarlier: false })} />)
    expect(screen.queryByRole('button', { name: t.earlier })).toBeNull()
    unmount()
    const second = renderApp(<ChatThreadView {...props({ hasEarlier: true, onLoadEarlier })} />)
    fireEvent.click(screen.getByRole('button', { name: t.earlier }))
    expect(onLoadEarlier).toHaveBeenCalledTimes(1)
    second.unmount()
    const third = renderApp(<ChatThreadView {...props({ hasEarlier: true, earlierState: 'loading' })} />)
    expect(screen.getByRole('button', { name: t.earlier }).hasAttribute('data-loading')).toBe(true)
    third.unmount()
    renderApp(<ChatThreadView {...props({ hasEarlier: true, earlierState: 'failed' })} />)
    expect(screen.getByText(t.earlier_failed)).toBeTruthy()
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

  it('follows a newest message that grows after the scroll, as a link card does when it arrives, and watches no earlier one', () => {
    const watched: { target: Element; report: () => void }[] = []
    vi.stubGlobal('ResizeObserver', class {
      constructor(private readonly report: () => void) {}
      observe(target: Element) { watched.push({ target, report: () => this.report() }) }
      unobserve() {}
      disconnect() {}
    })
    renderApp(<ChatThreadView {...props()} />)
    const ofMessages = watched.filter(({ target }) => target.querySelector('[data-own]'))
    expect(ofMessages.map(({ target }) => target.textContent?.includes('line one')), 'one message is watched, the newest').toEqual([true])
    const [newest] = ofMessages
    const grownTo = (height: number) => {
      Object.defineProperty(newest.target, 'offsetHeight', { configurable: true, value: height })
      newest.report()
    }
    scroll.mockClear()
    grownTo(209)
    expect(scroll).toHaveBeenCalledTimes(1)
    // the same height again, and a smaller one, move nothing
    grownTo(209)
    grownTo(100)
    expect(scroll).toHaveBeenCalledTimes(1)
  })
})
