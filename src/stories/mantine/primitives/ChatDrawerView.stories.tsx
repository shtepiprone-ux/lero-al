import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ChatArbitrationView } from '@/modules/chats/components/ChatArbitrationView'
import { ChatDrawerView, type ChatDrawerScreen } from '@/modules/chats/components/ChatDrawerView'
import { ChatThreadView, type ChatThreadViewProps } from '@/modules/chats/components/ChatThreadView'
import { CHAT_IDS, CHAT_NOW, chatArbitrations, chatItem, chatItems, chatMessages, chatViewer } from '../../fixtures/chats.fixture'
import { MantineStoryShell } from '../_MantineStoryShell'

/**
 * Task 1236 — canonical Mantine story for the real production `ChatDrawerView`: the chat panel of the listing page (one header: the open chat's own, or the name of the list's box with its menu,
 * and below it the open chat, the list or the state of the read). From 640 px a panel at the right with no overlay, below it the whole screen; locale and viewport come from the Storybook toolbar. One export per state.
 */
const meta: Meta<typeof ChatDrawerView> = {
  title: 'Mantine/Primitives/ChatDrawerView',
  component: ChatDrawerView,
  parameters: { skipCanvas: true, layout: 'fullscreen', sitePage: true },
}
export default meta
type Story = StoryObj<typeof ChatDrawerView>

const localeOf = (globals: Record<string, unknown> | undefined) => (globals?.locale as string) ?? 'en'

function Thread({ locale, arbitrations }: { locale: string; arbitrations?: ChatThreadViewProps['arbitrations'] }) {
  const [draft, setDraft] = useState('')
  return (
    <ChatThreadView
      chat={chatItem(locale)}
      notice={null}
      messages={chatMessages(locale)}
      viewer={chatViewer(locale)}
      arbitrationOpen={arbitrations?.some((item) => item.status !== 'done')}
      arbitrationSlot={arbitrations?.length ? <ChatArbitrationView chatId={CHAT_IDS[0]} /> : undefined}
      arbitrations={arbitrations}
      now={CHAT_NOW}
      hasEarlier={false}
      earlierState="idle"
      sending={false}
      sendError={null}
      draft={draft}
      onDraftChange={setDraft}
      onSend={() => {}}
      onPickFile={() => {}}
      onLoadEarlier={() => {}}
      onAction={() => {}}
      inPane
      onBack={() => {}}
      onClose={() => {}}
    />
  )
}

function listScreen(locale: string, box: 'active' | 'archive', empty = false): ChatDrawerScreen {
  return {
    kind: 'list',
    list: { box, chats: empty ? [] : chatItems(locale), total: empty ? 0 : 3, page: 1, perPage: 30, search: '', now: CHAT_NOW, onOpen: () => {}, onSearch: () => {}, onPage: () => {} },
  }
}

/** `chat`: a chat is asked for, not the list, so the header has the back arrow and no box menu */
function stateOf(box: 'active' | 'archive', make: (locale: string) => ChatDrawerScreen, chat = false): Story {
  return {
    render: (_args, context) => {
      const locale = localeOf(context?.globals)
      return (
        <MantineStoryShell>
          <ChatDrawerView opened box={box} screen={make(locale)} allHref={`/${locale}/messages`} onBack={chat ? () => {} : undefined} onBox={() => {}} onRetry={() => {}} onClose={() => {}} />
        </MantineStoryShell>
      )
    },
  }
}

/** the open chat: its own header is the panel's (back, the other side, the menu, the X), the composer at the bottom */
export const Chat: Story = stateOf('active', (locale) => ({ kind: 'thread', thread: <Thread locale={locale} /> }), true)
/** the open chat with an unfinished arbitration: its line is pinned under the panel's header, as wide as the thread */
export const ChatWithArbitration: Story = stateOf('active', (locale) => ({ kind: 'thread', thread: <Thread locale={locale} arbitrations={chatArbitrations(locale)} /> }), true)
/** the list of the active chats with its search, under the name of the box and its menu */
export const List: Story = stateOf('active', (locale) => listScreen(locale, 'active'))
export const EmptyArchive: Story = stateOf('archive', (locale) => listScreen(locale, 'archive', true))
export const Loading: Story = stateOf('active', () => ({ kind: 'loading' }), true)
/** nothing could be read: the message and `Retry` */
export const Failed: Story = stateOf('active', () => ({ kind: 'error' }), true)
export const ChatNotFound: Story = stateOf('active', () => ({ kind: 'notFound' }), true)
