import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ChatArbitrationView } from '@/modules/chats/components/ChatArbitrationView'
import type { ArbitrationItem } from '@/modules/chats/lib/messagesPage'
import { CHAT_IDS, chatArbitrations } from '../../fixtures/chats.fixture'
import { MantineStoryShell } from '../_MantineStoryShell'

/**
 * Task 1238 — canonical Mantine story for the real production `ChatArbitrationView`: what a side reads under the messages of a chat (the short chat ID with its copy button, the line
 * about the site's administration, and each arbitration). Fixtures are labelled data (`chats.fixture.ts`), no Supabase. Locale and viewport come from the Storybook toolbar.
 */
const meta: Meta<typeof ChatArbitrationView> = {
  title: 'Mantine/Primitives/ChatArbitrationView',
  component: ChatArbitrationView,
  parameters: { skipCanvas: true, layout: 'fullscreen', sitePage: true },
}
export default meta
type Story = StoryObj<typeof ChatArbitrationView>

const localeOf = (globals: Record<string, unknown> | undefined) => (globals?.locale as string) ?? 'en'

function stateOf(make: (locale: string) => ArbitrationItem[]): Story {
  return {
    render: (_args, context) => (
      <MantineStoryShell>
        <ChatArbitrationView chatId={CHAT_IDS[0]} arbitrations={make(localeOf(context?.globals))} />
      </MantineStoryShell>
    ),
  }
}

/** a finished arbitration of the person, with its reason and decision, and an open one of the other side, whose reason is not shown */
export const Default: Story = stateOf(chatArbitrations)
/** no arbitration yet: the chat ID and the line about the administration */
export const None: Story = stateOf(() => [])
/** the person's own arbitration while staff review it */
export const UnderReview: Story = stateOf((locale) => chatArbitrations(locale).slice(0, 1).map((item) => ({ ...item, status: 'in_review', decision: null })))
