import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ChatArbitrationView } from '@/modules/chats/components/ChatArbitrationView'
import { CHAT_IDS } from '../../fixtures/chats.fixture'
import { MantineStoryShell } from '../_MantineStoryShell'

/**
 * Task 1238 — canonical Mantine story for the real production `ChatArbitrationView`: what a side of a chat with an arbitration reads under its messages (the short chat ID with its copy
 * button). Locale and viewport come from the Storybook toolbar. The arbitrations themselves are shown by the `ChatThreadView` stories.
 */
const meta: Meta<typeof ChatArbitrationView> = {
  title: 'Mantine/Primitives/ChatArbitrationView',
  component: ChatArbitrationView,
  parameters: { skipCanvas: true, layout: 'fullscreen', sitePage: true },
}
export default meta
type Story = StoryObj<typeof ChatArbitrationView>

export const Default: Story = {
  render: () => (
    <MantineStoryShell>
      <ChatArbitrationView chatId={CHAT_IDS[0]} />
    </MantineStoryShell>
  ),
}
