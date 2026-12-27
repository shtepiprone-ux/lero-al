import { useCallback, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { within } from 'storybook/test'
import { MantineLinkPreviewCard } from '@/design-system/mantine/patterns/MantineLinkPreviewCard'
import { ChatArbitrationView } from '@/modules/chats/components/ChatArbitrationView'
import { ChatThreadView, type ChatThreadViewProps } from '@/modules/chats/components/ChatThreadView'
import { CHAT_IDS, CHAT_NOW, CHAT_PDF_ID, CHAT_PHOTO_IDS, CHAT_TIMES, chatArbitrations, chatDecidedArbitration, chatItem,chatMessages, chatOwnArbitration, chatPhotoMessages, chatSeriesMessages, chatViewer } from '../../fixtures/chats.fixture'
import { storyT } from '../../_storyI18n'
import { MantineStoryShell } from '../_MantineStoryShell'

/**
 * Task 1235 — canonical Mantine story for the real production `ChatThreadView`: the open chat (the other side and the listing, the chat menu, the messages, the notice of a
 * read-only chat and the composer). Fixtures are labelled data (`chats.fixture.ts`), no Supabase. The draft is held by a harness, as the page's client holds it in production,
 * so typing works. One export per state; locale and viewport come from the Storybook toolbar. As in the product, a chat with an arbitration shows its ID under the messages
 * (`ChatArbitrationView`).
 */
const meta: Meta<typeof ChatThreadView> = {
  title: 'Mantine/Primitives/ChatThreadView',
  component: ChatThreadView,
  // `sitePage`: the page colour is the site's, so the other side's light bubble shows as it does there
  parameters: { skipCanvas: true, layout: 'fullscreen', sitePage: true },
}
export default meta
type Story = StoryObj<typeof ChatThreadView>

const localeOf = (globals: Record<string, unknown> | undefined) => (globals?.locale as string) ?? 'en'

function Harness(props: Omit<ChatThreadViewProps, 'draft' | 'onDraftChange'> & { initialDraft?: string }) {
  const [draft, setDraft] = useState(props.initialDraft ?? '')
  return <ChatThreadView {...props} draft={draft} onDraftChange={setDraft} />
}

type StateProps = Partial<ChatThreadViewProps> & { initialDraft?: string }

function stateOf(make: (locale: string) => StateProps): Story {
  return {
    render: (_args, context) => {
      const locale = localeOf(context?.globals)
      const state = make(locale)
      return (
        <MantineStoryShell>
          <Harness
            chat={chatItem(locale)}
            notice={null}
            messages={chatMessages(locale)}
            viewer={chatViewer(locale)}
            now={CHAT_NOW}
            hasEarlier={false}
            earlierState="idle"
            sending={false}
            sendError={null}
            onSend={() => {}}
            onPickFile={() => {}}
            onLoadEarlier={() => {}}
            onAction={() => {}}
            arbitrationSlot={state.arbitrations?.length ? <ChatArbitrationView chatId={CHAT_IDS[0]} /> : undefined}
            {...state}
          />
        </MantineStoryShell>
      )
    },
  }
}

/** a writable chat: the other side's name and the listing link, four messages (text, own, multi-line, a file), the composer */
export const Default: Story = stateOf(() => ({}))
/** a chat with no message yet (not stored until the first one), which only the panel shows: its header with no chat menu, and the composer */
export const NewChat: Story = stateOf(() => ({ messages: [], onAction: undefined, inPane: true, onBack: () => {}, onClose: () => {} }))
/** several messages in a row from one person, on two days: every message at the left, one picture for each run, level with its lowest message */
export const Series: Story = stateOf((locale) => ({ messages: chatSeriesMessages(locale) }))
/** a web address in a message is a link, with the card of its page below, in the other side's bubble and in the person's own */
export const WithLink: Story = stateOf((locale) => ({
  messages: chatMessages(locale).slice(0, 2).map((message) => ({ ...message, body: `${message.body} https://example.com/flat` })),
  renderLinkPreview: () => (
    <MantineLinkPreviewCard href="https://example.com/flat" host="example.com" preview={{ title: storyT(locale, 'storybook.chats.listing'), description: storyT(locale, 'storybook.chats.company'), image: '/og-default.png' }} />
  ),
}))
/** files with their pictures: a PDF with its first page (one link, a new tab), a photo read (opens the gallery with its download) and one still on its way (the link in the same box) */
export const WithPhotos: Story = stateOf((locale) => ({ messages: chatPhotoMessages(locale), previews: { [CHAT_PDF_ID]: '/og-default.png', [CHAT_PHOTO_IDS[0]]: '/og-default.png' } }))
/** the other side is an agent with a company */
export const WithCompany: Story = stateOf((locale) => ({ chat: chatItem(locale, { partnerCompany: storyT(locale, 'storybook.chats.company') }) }))
/** earlier messages exist: they load when the top of the thread comes into view, so nothing is pressed */
export const WithEarlier: Story = stateOf(() => ({ hasEarlier: true }))
export const EarlierLoading: Story = stateOf(() => ({ hasEarlier: true, earlierState: 'loading' }))
export const EarlierFailed: Story = stateOf(() => ({ hasEarlier: true, earlierState: 'failed' }))
/** the other side writes once, while the person reads at the top: the Story's "read earlier" brings no earlier message but this newer one */
function WritingHarness({ locale }: { locale: string }) {
  const [theirs, mine] = chatMessages(locale)
  // one long talk of one day, a minute between the messages
  const [messages, setMessages] = useState(() => Array.from({ length: 24 }, (_, at) => ({ ...(at % 2 ? mine : theirs), id: `n${at}`, createdAt: new Date(Date.parse(CHAT_TIMES.earlierToday) + at * 60_000).toISOString() })))
  // the first message is the other side's, so its copy is what that side writes
  const write = useCallback(() => {
    setTimeout(() => setMessages((now) => (now.some((each) => each.id === 'new') ? now : [...now, { ...now[0], id: 'new', createdAt: CHAT_TIMES.latest }])), 200)
  }, [])
  return (
    <Harness chat={chatItem(locale)} notice={null} messages={messages} viewer={chatViewer(locale)} now={CHAT_NOW} hasEarlier earlierState="idle" sending={false} sendError={null} onSend={() => {}} onPickFile={() => {}} onLoadEarlier={write} onAction={() => {}} />
  )
}
/** a message arrives while the person reads above: the thread stays where it is and a button offers the new message */
export const NewMessageBelow: Story = {
  render: (_args, context) => (
    <MantineStoryShell>
      <WritingHarness locale={localeOf(context?.globals)} />
    </MantineStoryShell>
  ),
  play: async ({ canvasElement, globals }) => {
    // Two frames: a production Storybook starts `play` before the effects, and the thread's size observer would take an earlier scroll back to the end.
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    canvasElement.querySelector('[data-own]')?.scrollIntoView({ block: 'center' })
    await within(canvasElement).findByRole('button', { name: storyT(localeOf(globals), 'chats.new_messages') }, { timeout: 5000 })
    await within(canvasElement).findByRole('button', { name: storyT(localeOf(globals), 'chats.scroll_to_newest') })
  },
}
/** a long message being written: the field grew to six lines and a half, the text past its edge fades and scrolls, the attach and send buttons stay by the last line */
export const LongDraft: Story = stateOf((locale) => ({ initialDraft: ['incoming', 'outgoing', 'multiline', 'incoming', 'outgoing', 'incoming', 'outgoing'].map((key) => storyT(locale, `storybook.chats.${key}`)).join('\n') }))
/** a message is being sent */
export const Sending: Story = stateOf(() => ({ sending: true, initialDraft: '…' }))
/** a failed send keeps the text and names what to do */
export const SendFailed: Story = stateOf(() => ({ sendError: 'save_failed', initialDraft: '…' }))
export const FileTooLarge: Story = stateOf(() => ({ sendError: 'too_large' }))
/** the chat the person blocked: the notice, the composer off, `Unblock` in the menu */
export const BlockedByMe: Story = stateOf((locale) => ({ chat: chatItem(locale, { blocked: true, blockedByMe: true, writable: false }), notice: 'blocked_by_me' }))
export const BlockedByOther: Story = stateOf((locale) => ({ chat: chatItem(locale, { blocked: true, blockedByMe: false, writable: false }), notice: 'blocked_by_other' }))
export const ListingDeleted: Story = stateOf((locale) => ({ chat: chatItem(locale, { hasListing: false, listingSlug: null, listingStatus: null, writable: false }), notice: 'listing_deleted' }))
export const AccountDeleted: Story = stateOf((locale) => ({ chat: chatItem(locale, { accountDeleted: true, partnerName: null, writable: false }), notice: 'account_deleted' }))
export const ListingClosed: Story = stateOf((locale) => ({ chat: chatItem(locale, { listingStatus: 'sold', writable: false }), notice: 'listing_closed' }))
export const ReadOnly: Story = stateOf((locale) => ({ chat: chatItem(locale, { writable: false }), notice: 'read_only' }))
/** a finished arbitration of the person and an unfinished one of the other side: system messages at their times (the decision too), the unfinished one pinned under the header, the chat ID under the messages */
export const WithArbitration: Story = stateOf((locale) => ({ arbitrationOpen: true, arbitrations: chatArbitrations(locale) }))
/** the person's own arbitration with the longest reason while staff review it: pinned under the header, its reason cut to three lines with «Show all» */
export const ArbitrationByMe: Story = stateOf((locale) => ({ arbitrationOpen: true, arbitrations: chatOwnArbitration(locale) }))
/** a decided arbitration that nobody has written after: the thread ends with the card of its opening and the card of its decision, each text of 2000 characters */
export const ArbitrationDecided: Story = stateOf((locale) => ({ arbitrations: chatDecidedArbitration(locale) }))
/** an archived chat: `Return from archive` in the menu */
export const Archived: Story = stateOf((locale) => ({ chat: chatItem(locale, { box: 'archive' }) }))
