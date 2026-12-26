import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ChatArbitrationView } from '@/modules/chats/components/ChatArbitrationView'
import { ChatThreadView } from '@/modules/chats/components/ChatThreadView'
import { MessagesPageView, type MessagesPageViewProps } from '@/modules/chats/components/MessagesPageView'
import { CHAT_IDS, CHAT_NOW, chatArbitrations, chatItem,chatItems, chatMessages, chatViewer } from '../../fixtures/chats.fixture'
import { MantineStoryShell } from '../_MantineStoryShell'

/**
 * Task 1235 — canonical Mantine story for the real production `MessagesPageView` (the body of `/<locale>/messages` and `/<locale>/messages/archive`: Back and the button of
 * the other box, the search, the list of chats with its pages, and the pane). Fixtures are labelled data (`chats.fixture.ts`), no Supabase. The open chat is the real `ChatThreadView`.
 * From 640 px the list column and the pane stand side by side; below it one pane at a time (the chat under a Back button). One export per state; locale and viewport come from the toolbar.
 */
const meta: Meta<typeof MessagesPageView> = {
  title: 'Mantine/Primitives/MessagesPageView',
  component: MessagesPageView,
  parameters: { skipCanvas: true, layout: 'fullscreen', sitePage: true },
}
export default meta
type Story = StoryObj<typeof MessagesPageView>

const localeOf = (globals: Record<string, unknown> | undefined) => (globals?.locale as string) ?? 'en'

function Thread({ locale, archive }: { locale: string; archive: boolean }) {
  const [draft, setDraft] = useState('')
  return (
    <ChatThreadView
      chat={chatItem(locale, { box: archive ? 'archive' : 'active' })}
      notice={null}
      messages={chatMessages(locale)}
      viewer={chatViewer(locale)}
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
      arbitrationOpen
      arbitrations={chatArbitrations(locale)}
      arbitrationSlot={<ChatArbitrationView chatId={CHAT_IDS[0]} />}
    />
  )
}

type StateProps = Partial<MessagesPageViewProps>

function stateOf(make: (locale: string) => StateProps): Story {
  return {
    render: (_args, context) => {
      const locale = localeOf(context?.globals)
      return (
        <MantineStoryShell>
          <MessagesPageView
            box="active"
            failed={false}
            chats={chatItems(locale)}
            total={3}
            page={1}
            perPage={30}
            search=""
            chatGiven={false}
            selectedId={null}
            thread={null}
            now={CHAT_NOW}
            {...make(locale)}
          />
        </MantineStoryShell>
      )
    },
  }
}

/** the list: an unread chat with a dot and its listing's photo (a clock), one of two days ago (the weekday), a deleted account weeks ago (weekday and date); the pane asks to choose a chat */
export const List: Story = stateOf(() => ({}))
/** unread chats in the archive: their number on the `Archive` action */
export const ArchiveUnread: Story = stateOf(() => ({ archiveUnread: 2 }))
/** a chat open next to the list; below 640 px the chat alone under Back */
export const Selected: Story = {
  render: (_args, context) => {
    const locale = localeOf(context?.globals)
    return (
      <MantineStoryShell>
        <MessagesPageView box="active" failed={false} chats={chatItems(locale)} total={3} page={1} perPage={30} search="" chatGiven selectedId={CHAT_IDS[0]} thread={<Thread locale={locale} archive={false} />} now={CHAT_NOW} />
      </MantineStoryShell>
    )
  },
}
/** the archive page: its title `Archive` in the list column and the button `Messages` */
export const Archive: Story = {
  render: (_args, context) => {
    const locale = localeOf(context?.globals)
    return (
      <MantineStoryShell>
        <MessagesPageView box="archive" failed={false} chats={chatItems(locale).map((chat) => ({ ...chat, box: 'archive' as const }))} total={3} page={1} perPage={30} search="" chatGiven={false} selectedId={null} thread={null} now={CHAT_NOW} />
      </MantineStoryShell>
    )
  },
}
/** more than one page of chats: the pagination under the list */
export const Paged: Story = stateOf(() => ({ total: 75, page: 2 }))
/** a search with no result keeps the field and says so */
export const NoResults: Story = stateOf(() => ({ chats: [], total: 0, search: 'zzz' }))
export const Empty: Story = stateOf(() => ({ chats: [], total: 0 }))
export const EmptyArchive: Story = stateOf(() => ({ box: 'archive', chats: [], total: 0 }))
/** `?chat=` names a chat the person cannot read: the pane says it was not found */
export const ChatNotFound: Story = stateOf(() => ({ chatGiven: true }))
export const Failed: Story = stateOf(() => ({ failed: true, chats: [], total: 0 }))
