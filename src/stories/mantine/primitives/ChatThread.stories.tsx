import { useMemo } from 'react'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ChatThread } from '@/modules/chats/components/ChatThread'
import { CHAT_NOW, chatArbitrations, chatItem, chatMessages, chatViewer } from '../../fixtures/chats.fixture'
import { MantineStoryShell } from '../_MantineStoryShell'

/**
 * Task 1236 — canonical Mantine story for the real production `ChatThread`: the open chat with its own state (the typed text, the send in flight, the earlier messages), which the messages
 * pages and the chat panel of the listing page mount. The messages are labelled data of `chats.fixture.ts`, text only, so nothing is read for a picture; the browser client is the inert
 * Storybook stub. Locale and viewport come from the Storybook toolbar.
 */
const meta: Meta<typeof ChatThread> = {
  title: 'Mantine/Primitives/ChatThread',
  component: ChatThread,
  parameters: { skipCanvas: true, layout: 'fullscreen', sitePage: true },
}
export default meta
type Story = StoryObj<typeof ChatThread>

const localeOf = (globals: Record<string, unknown> | undefined) => (globals?.locale as string) ?? 'en'

function Open({ locale }: { locale: string }) {
  // one array per language: the thread takes a new one as a new read of the chat
  const selected = useMemo(
    () => ({ chat: chatItem(locale), notice: null, messages: chatMessages(locale).filter((message) => message.kind === 'text'), hasEarlier: false, viewer: chatViewer(locale), arbitrations: chatArbitrations(locale) }),
    [locale],
  )
  return <ChatThread selected={selected} viewerId="11111111-1111-4111-8111-111111111111" readAt={CHAT_NOW} onChanged={() => {}} onLeave={() => {}} />
}

export const Default: Story = {
  render: (_args, context) => (
    <MantineStoryShell>
      <Open locale={localeOf(context?.globals)} />
    </MantineStoryShell>
  ),
}
