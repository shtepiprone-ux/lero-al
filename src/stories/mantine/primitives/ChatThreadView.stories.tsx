import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { MantineLinkPreviewCard } from '@/design-system/mantine/patterns/MantineLinkPreviewCard'
import { ChatThreadView, type ChatThreadViewProps } from '@/modules/chats/components/ChatThreadView'
import { chatItem, chatMessages } from '../../fixtures/chats.fixture'
import { storyT } from '../../_storyI18n'
import { MantineStoryShell } from '../_MantineStoryShell'

/**
 * Task 1235 — canonical Mantine story for the real production `ChatThreadView`: the open chat (the other side and the listing, the chat menu, the messages, the notice of a
 * read-only chat and the composer). Fixtures are labelled data (`chats.fixture.ts`), no Supabase. The draft is held by a harness, as the page's client holds it in production,
 * so typing works. One export per state; locale and viewport come from the Storybook toolbar.
 */
const meta: Meta<typeof ChatThreadView> = {
  title: 'Mantine/Primitives/ChatThreadView',
  component: ChatThreadView,
  parameters: { skipCanvas: true, layout: 'fullscreen' },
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
      return (
        <MantineStoryShell>
          <Harness
            chat={chatItem(locale)}
            notice={null}
            messages={chatMessages(locale)}
            hasEarlier={false}
            earlierState="idle"
            sending={false}
            sendError={null}
            onSend={() => {}}
            onPickFile={() => {}}
            onLoadEarlier={() => {}}
            onAction={() => {}}
            {...make(locale)}
          />
        </MantineStoryShell>
      )
    },
  }
}

/** a writable chat: the other side's name and the listing link, four messages (text, own, multi-line, a file), the composer */
export const Default: Story = stateOf(() => ({}))
/** a web address in a message is a link, with the card of its page below, in the other side's bubble and in the person's own */
export const WithLink: Story = stateOf((locale) => ({
  messages: chatMessages(locale).slice(0, 2).map((message) => ({ ...message, body: `${message.body} https://example.com/flat` })),
  renderLinkPreview: () => (
    <MantineLinkPreviewCard href="https://example.com/flat" host="example.com" preview={{ title: storyT(locale, 'storybook.chats.listing'), description: storyT(locale, 'storybook.chats.company'), image: '/og-default.png' }} />
  ),
}))
/** the other side is an agent with a company */
export const WithCompany: Story = stateOf((locale) => ({ chat: chatItem(locale, { partnerCompany: storyT(locale, 'storybook.chats.company') }) }))
/** earlier messages exist: the button above the first message */
export const WithEarlier: Story = stateOf(() => ({ hasEarlier: true }))
export const EarlierLoading: Story = stateOf(() => ({ hasEarlier: true, earlierState: 'loading' }))
export const EarlierFailed: Story = stateOf(() => ({ hasEarlier: true, earlierState: 'failed' }))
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
/** an archived chat: `Return from archive` in the menu */
export const Archived: Story = stateOf((locale) => ({ chat: chatItem(locale, { box: 'archive' }) }))
