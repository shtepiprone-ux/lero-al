/**
 * Task 1236: the contact card of a listing shows `[Chat][envelope]` in one row. `Chat` asks `openChat` for the viewer's chat of this listing and opens the chat
 * panel on it, on the listing page (R-AC1); the envelope opens the e-mail dialog. The real `ListingContact`, `MantineListingContactPattern`,
 * `ListingInquiryDialog` and `ChatDrawer` render; the action (`openChat`), the panel's read and live signal, the router, the toast sink, the sign-in sheet, the
 * contact gateway, the e-mail action and the human check are doubles. The invariant: the panel opens only on the chat id the server answered, one press makes
 * one request, a viewer without a message control makes none, and nothing of a chat is read before the panel opens.
 */
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useState, type ComponentProps, type ReactNode } from 'react'
import messages from '../../../../../messages/en.json'
import { AuthContext, type AuthContextValue } from '@/modules/auth/context/AuthContext'
import { renderApp, setViewport } from '@/design-system/mantine/patterns/__tests__/viewportKit'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('@/lib/toast', () => ({ toast }))
const sheet = vi.hoisted(() => ({ openAuthSheet: vi.fn() }))
vi.mock('@/lib/auth/authSheet', () => sheet)
const router = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => router }))
const chats = vi.hoisted(() => ({ openChat: vi.fn() }))
vi.mock('@/modules/chats/actions/openChat', () => chats)
const reads = vi.hoisted(() => ({ readMessagesData: vi.fn() }))
vi.mock('@/modules/chats/lib/readChats', () => reads)
vi.mock('@/modules/chats/hooks/useChatLive', () => ({ useChatLive: () => {} }))
vi.mock('@/modules/chats/actions/chatState', () => ({ archiveChat: vi.fn(), blockChat: vi.fn(), markChatRead: vi.fn(), markChatUnread: vi.fn(), unarchiveChat: vi.fn(), unblockChat: vi.fn() }))
vi.mock('@/modules/chats/actions/sendChatMessage', () => ({ sendChatMessage: vi.fn() }))
vi.mock('@/modules/chats/lib/sendChatFile', () => ({ sendChatFile: vi.fn() }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({}) }))
const gateway = vi.hoisted(() => ({ revealListingContact: vi.fn() }))
vi.mock('@/modules/listings/actions/contactGateway', () => gateway)
vi.mock('@/modules/listings/actions/submitListingInquiry', () => ({ submitListingInquiry: vi.fn() }))
const widget = vi.hoisted(() => ({ getToken: vi.fn(), reset: vi.fn() }))
vi.mock('@/components/auth/CaptchaWidget', async () => {
  const react = await import('react')
  const Double = react.forwardRef((_props: Record<string, unknown>, ref: React.Ref<unknown>) => {
    react.useImperativeHandle(ref, () => ({ getToken: widget.getToken, reset: widget.reset }))
    return <div data-testid="human-check-double" />
  })
  Double.displayName = 'CaptchaWidget'
  return { CaptchaWidget: Double }
})

import { ListingContact } from '../ListingContact'

const l = messages.listing as Record<string, string>
const LISTING_ID = '11111111-1111-4111-8111-111111111111'
const CHAT_ID = '22222222-2222-4222-8222-222222222222'
const VIEWER = '33333333-3333-4333-8333-333333333333'
const OWNER = { id: 'owner-1', name: 'Ana Hoxha', has_phone: true, has_whatsapp: true, avatar_url: null, user_type: 'user', is_verified: false }
const c = messages.common as unknown as Record<string, string>
const chatsText = messages.chats as Record<string, string>
const panel = () => screen.queryByRole('dialog', { name: chatsText.panel_title })
/** what the panel's read answers for the chat it was opened on */
const chatData = (chatId: string) => ({
  failed: false, box: 'active', chats: [], total: 0, page: 1, perPage: 30, search: '', chatGiven: true, archiveUnread: 0, readAt: '2026-12-20T10:05:00.000Z',
  selected: {
    notice: null, hasEarlier: false, viewer: { name: 'Elira', avatarUrl: null }, arbitrations: [],
    messages: [{ id: 'm1', kind: 'text', body: `the chat ${chatId}`, mine: false, createdAt: '2026-12-20T10:00:00.000Z', file: null }],
    chat: { id: chatId, title: 'Flat in Tirana', listingSlug: 'flat', listingStatus: 'active', hasListing: true, partnerName: 'Ana', partnerCompany: null, partnerAvatarUrl: null, accountDeleted: false, lastMessageAt: null, lastActivityAt: '2026-12-20T10:00:00.000Z', unread: false, blocked: false, blockedByMe: false, writable: true, box: 'active' },
  },
})

function renderCard(props: Partial<ComponentProps<typeof ListingContact>> = {}) {
  return renderApp(
    <ListingContact
      owner={OWNER}
      listingTitle="Flat in Tirana"
      price={125000}
      currency="EUR"
      listingStatus="active"
      inquiryListingId={LISTING_ID}
      contactListingId={LISTING_ID}
      viewerId={VIEWER}
      {...props}
    />,
  )
}

const chatButton = () => screen.getByRole('button', { name: l.chat_button })
const emailButton = () => screen.getByRole('button', { name: l.send_email_message })
/** a browser drops the focus of a button that becomes disabled; jsdom keeps it (and ignores `blur()` on a disabled button), so another element takes the focus and leaves the page */
const dropFocus = () => {
  const passing = document.createElement('button')
  document.body.append(passing)
  passing.focus()
  passing.remove()
  expect(document.activeElement).toBe(document.body)
}
const REFUSALS = [
  ['forbidden', null],
  ['rate_limited', 'chat_open_rate_limited'],
  ['listing_closed', 'chat_open_unavailable'],
  ['own_listing', 'chat_open_unavailable'],
  ['not_found', 'chat_open_unavailable'],
  ['validation', 'chat_open_failed'],
  ['save_failed', 'chat_open_failed'],
  ['thrown', 'chat_open_failed'],
] as const

beforeEach(() => {
  setViewport(1024)
  toast.success.mockReset(); toast.error.mockReset()
  sheet.openAuthSheet.mockReset(); router.push.mockReset(); chats.openChat.mockReset()
  gateway.revealListingContact.mockReset(); widget.getToken.mockReset(); widget.reset.mockReset()
  reads.readMessagesData.mockReset().mockImplementation(async (_db: unknown, input: { chat: string }) => chatData(input.chat))
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

// The card loads the chat panel lazily. On a loaded machine the first import of the panel and its modules can take longer than the wait of one assertion, so it is loaded once before the cases.
beforeAll(async () => {
  await import('@/modules/chats/components/ChatDrawer')
}, 60_000)

describe('ListingContact.chat', () => {
  // owner, 2026-12-24: a chat with no message is not stored, so with no chat yet the action answers the listing and the panel opens as a draft of it
  it('[SEC-1251-DRAFT] with no chat yet the panel opens as a draft of this listing with the owner, and reads nothing', async () => {
    chats.openChat.mockResolvedValue({ listing: { title: 'Flat in Tirana', slug: 'flat', status: 'active' } })
    renderCard()
    fireEvent.click(chatButton())
    await waitFor(() => expect(panel()).not.toBeNull())
    await waitFor(() => expect(within(panel()!).getByRole('textbox', { name: chatsText.composer_label })).toBeTruthy())
    const header = within(within(panel()!).getByTestId('chat-header'))
    expect(header.getByText('Ana Hoxha')).toBeTruthy()
    expect(header.getByRole('link', { name: 'Flat in Tirana' })).toBeTruthy()
    expect(header.queryByRole('button', { name: chatsText.menu_label })).toBeNull()
    expect(reads.readMessagesData).not.toHaveBeenCalled()
  })

  it('the new texts are the owner\'s', () => {
    expect([l.chat_button, l.send_email_message]).toEqual(['Chat', 'Send an e-mail message'])
    expect([l.chat_open_rate_limited, l.chat_open_unavailable, l.chat_open_failed]).toEqual([
      'You have opened many chats in a short time. Try again in an hour.',
      'A chat cannot be opened for this listing. Refresh the page.',
      'Could not open the chat. Try again.',
    ])
  })

  it('a signed-in visitor of an active listing sees one row: Chat, then the envelope; the wide button is gone', () => {
    renderCard()
    const chat = chatButton()
    const email = emailButton()
    expect(chat).toHaveAttribute('data-testid', 'open-chat')
    expect(chat.parentElement).toBe(email.parentElement)
    expect(chat.compareDocumentPosition(email) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(chat.querySelector('.lucide-message-circle')).not.toBeNull()
    expect(email.querySelector('.lucide-mail')).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Send message' })).toBeNull()
    expect(chats.openChat).not.toHaveBeenCalled()
  })

  it('the envelope keeps data-track and opens the e-mail dialog through its cloned click handler', async () => {
    renderCard()
    expect(emailButton()).toHaveAttribute('data-track', 'contact_owner')
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(emailButton())
    expect(await screen.findByRole('dialog', { name: l.inquiry_dialog_title })).toBeInTheDocument()
    expect(chats.openChat).not.toHaveBeenCalled()
    expect(router.push).not.toHaveBeenCalled()
  })

  it('[SEC-1236-OPEN-ALLOW] [R-AC1] one press calls openChat once with this listing\'s id only and opens the panel on the chat, with no navigation', async () => {
    renderCard()
    let answer!: (result: { chatId: string }) => void
    chats.openChat.mockReturnValue(new Promise((resolve) => { answer = resolve }))

    fireEvent.click(chatButton())
    await waitFor(() => expect(chatButton()).toBeDisabled())
    expect(chatButton().querySelector('.mantine-Loader-root')).not.toBeNull()
    fireEvent.click(chatButton())
    expect(panel(), 'no panel before the answer').toBeNull()
    expect(reads.readMessagesData).not.toHaveBeenCalled()

    answer({ chatId: CHAT_ID })
    expect(await screen.findByText(`the chat ${CHAT_ID}`)).toBeInTheDocument()
    expect(panel()).not.toBeNull()
    expect(reads.readMessagesData.mock.calls[0][1]).toMatchObject({ chat: CHAT_ID, viewerId: VIEWER })
    expect(router.push).not.toHaveBeenCalled()
    expect(chats.openChat).toHaveBeenCalledTimes(1)
    expect(chats.openChat.mock.calls[0]).toEqual([{ listingId: LISTING_ID }])
    expect(toast.error).not.toHaveBeenCalled()
    expect(sheet.openAuthSheet).not.toHaveBeenCalled()
  })

  it('[R-AC2] the X of the panel closes it and the focus returns to Chat', async () => {
    renderCard()
    chats.openChat.mockResolvedValue({ chatId: CHAT_ID })
    chatButton().focus()
    fireEvent.click(chatButton())
    await screen.findByText(`the chat ${CHAT_ID}`)

    fireEvent.click(screen.getByRole('button', { name: c.close }))
    await waitFor(() => expect(panel()).toBeNull())
    expect(screen.queryByText(`the chat ${CHAT_ID}`)).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(chatButton()))
  })

  it.each<[string, Pick<AuthContextValue, 'user' | 'status'>]>([
    ['the person signs out', { user: null, status: 'unauthenticated' }],
    ['another account is signed in', { user: { id: LISTING_ID } as AuthContextValue['user'], status: 'authenticated' }],
  ])('[SEC-1236-DRAWER-SESSION] the card hands the panel the live session: %s and the panel closes', async (_when, next) => {
    const signedIn = { user: { id: VIEWER }, status: 'authenticated', loading: false, signOut: () => {}, refreshUser: () => {} } as unknown as AuthContextValue
    function Session({ children }: { children: ReactNode }) {
      const [value, setValue] = useState(signedIn)
      return (
        <AuthContext.Provider value={value}>
          <button type="button" onClick={() => setValue({ ...signedIn, ...next })}>the session changes</button>
          {children}
        </AuthContext.Provider>
      )
    }
    renderApp(
      <Session>
        <ListingContact owner={OWNER} listingTitle="Flat in Tirana" price={125000} currency="EUR" listingStatus="active" inquiryListingId={LISTING_ID} contactListingId={LISTING_ID} viewerId={VIEWER} />
      </Session>,
    )
    chats.openChat.mockResolvedValue({ chatId: CHAT_ID })
    fireEvent.click(chatButton())
    await screen.findByText(`the chat ${CHAT_ID}`)

    fireEvent.click(screen.getByRole('button', { name: 'the session changes' }))
    await waitFor(() => expect(panel()).toBeNull())
    expect(screen.queryByText(`the chat ${CHAT_ID}`)).toBeNull()
  })

  it('on a phone the envelope opens the e-mail dialog and no sheet of its own', async () => {
    setViewport(390)
    renderCard()
    fireEvent.click(emailButton())
    expect(await screen.findByRole('dialog', { name: l.inquiry_dialog_title })).toBeInTheDocument()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })

  it('[SEC-1236-OPEN-ALLOW] a press of Chat while Show number runs calls nothing', async () => {
    renderCard()
    let release!: (token: string) => void
    widget.getToken.mockReturnValue(new Promise<string>((resolve) => { release = resolve }))
    gateway.revealListingContact.mockResolvedValue({ ok: false, reason: 'not_available' })

    fireEvent.click(screen.getByRole('button', { name: l.show_number }))
    await waitFor(() => expect(screen.getByRole('button', { name: l.show_number })).toBeDisabled())
    expect(chatButton()).toBeEnabled()
    fireEvent.click(chatButton())
    expect(chats.openChat).not.toHaveBeenCalled()

    release('tok-1')
    await waitFor(() => expect(screen.getByRole('button', { name: l.show_number })).toBeEnabled())
    expect(chats.openChat).not.toHaveBeenCalled()
  })

  it('a press of Show number while the chat opens asks no human check', async () => {
    renderCard()
    let answer!: (result: { error: string }) => void
    chats.openChat.mockReturnValue(new Promise((resolve) => { answer = resolve }))

    fireEvent.click(chatButton())
    await waitFor(() => expect(chatButton()).toBeDisabled())
    fireEvent.click(screen.getByRole('button', { name: l.show_number }))
    expect(widget.getToken).not.toHaveBeenCalled()

    answer({ error: 'save_failed' })
    await waitFor(() => expect(chatButton()).toBeEnabled())
  })

  // Safari does not focus a button that is clicked, so the press is made with the focus on the body
  it('[R2-AC4] a press that did not focus Chat: the X of the panel gives the focus to it', async () => {
    renderCard()
    let answer!: (result: { chatId: string }) => void
    chats.openChat.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    expect(document.activeElement).toBe(document.body)

    fireEvent.click(chatButton())
    await waitFor(() => expect(chatButton()).toBeDisabled())
    dropFocus()
    answer({ chatId: CHAT_ID })
    await screen.findByText(`the chat ${CHAT_ID}`)

    fireEvent.click(screen.getByRole('button', { name: c.close }))
    await waitFor(() => expect(panel()).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(chatButton()))
  })

  it.each(REFUSALS)('[R2-AC4] a press that did not focus Chat, refused with %s: the focus goes to it', async (error) => {
    renderCard()
    let settle!: () => void
    chats.openChat.mockReturnValueOnce(new Promise((resolve, reject) => {
      settle = () => (error === 'thrown' ? reject(new Error('network')) : resolve({ error }))
    }))
    const button = chatButton()
    expect(document.activeElement).toBe(document.body)

    fireEvent.click(button)
    await waitFor(() => expect(button).toBeDisabled())
    dropFocus()
    settle()

    await waitFor(() => expect(button).toBeEnabled())
    await waitFor(() => expect(document.activeElement).toBe(button))
  })

  it.each(REFUSALS)('[SEC-1236-OPEN-DENY] %s: no navigation, its own answer, the button works again with the focus on it', async (error, key) => {
    renderCard()
    let settle!: () => void
    chats.openChat.mockReturnValueOnce(new Promise((resolve, reject) => {
      settle = () => (error === 'thrown' ? reject(new Error('network')) : resolve({ error }))
    }))
    const button = chatButton()
    button.focus()
    expect(document.activeElement).toBe(button)

    fireEvent.click(button)
    await waitFor(() => expect(button).toBeDisabled())
    dropFocus()
    settle()

    await waitFor(() => expect(button).toBeEnabled())
    await waitFor(() => expect(document.activeElement).toBe(button))
    expect(panel()).toBeNull()
    expect(reads.readMessagesData).not.toHaveBeenCalled()
    expect(router.push).not.toHaveBeenCalled()
    if (key === null) {
      expect(sheet.openAuthSheet).toHaveBeenCalledTimes(1)
      expect(sheet.openAuthSheet).toHaveBeenCalledWith('login')
      expect(toast.error).not.toHaveBeenCalled()
    } else {
      expect(l[key]).toBeTruthy()
      expect(toast.error.mock.calls).toEqual([[l[key]]])
      expect(sheet.openAuthSheet).not.toHaveBeenCalled()
    }

    chats.openChat.mockResolvedValueOnce({ chatId: CHAT_ID })
    fireEvent.click(button)
    expect(await screen.findByText(`the chat ${CHAT_ID}`)).toBeInTheDocument()
    expect(router.push).not.toHaveBeenCalled()
    expect(chats.openChat).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['a guest', { isGuest: true, owner: { ...OWNER, id: '' } }],
    ['the owner of the listing', { canSendInquiry: false }],
    ['a deleted owner', { owner: { ...OWNER, deleted_at: '2026-01-01T00:00:00Z' } }],
    ['an unavailable owner', { owner: { ...OWNER, id: '' } }],
  ])('[SEC-1236-ROW-DENY] %s gets no message row', (_who, props) => {
    renderCard(props)
    expect(screen.queryByTestId('open-chat')).toBeNull()
    expect(screen.queryByRole('button', { name: l.send_email_message })).toBeNull()
    expect(document.querySelector('.lucide-mail')).toBeNull()
  })

  it.each([
    ['sold', 'action_disabled_sold'],
    ['rented', 'action_disabled_rented'],
    ['archived', 'action_disabled_archived'],
    ['expired', 'action_disabled_expired'],
  ] as const)('[SEC-1236-ROW-DENY] a %s listing shows both controls disabled with the reason; no press calls openChat', (status, reason) => {
    renderCard({ listingStatus: status })
    for (const button of [chatButton(), emailButton()]) {
      expect(button).toBeDisabled()
      expect(button).toHaveAttribute('title', l[reason])
      fireEvent.click(button)
    }
    expect(chats.openChat).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
