import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ChatDrawer } from '@/modules/chats/components/ChatDrawer'
import { CHAT_IDS } from '../../fixtures/chats.fixture'
import { MantineStoryShell } from '../_MantineStoryShell'

/**
 * Task 1236 — canonical Mantine story for the real production `ChatDrawer`, the data half of the chat panel of the listing page. It reads with the browser client, which in Storybook is the
 * inert stub and answers nothing, so the panel stands in the state of a read that failed, with `Retry`. The states with chats are those of its view (`ChatDrawerView`).
 */
const meta: Meta<typeof ChatDrawer> = {
  title: 'Mantine/Primitives/ChatDrawer',
  component: ChatDrawer,
  parameters: { skipCanvas: true, layout: 'fullscreen', sitePage: true },
}
export default meta
type Story = StoryObj<typeof ChatDrawer>

const VIEWER = '11111111-1111-4111-8111-111111111111'
// one object: a new one would ask for its chat again
const REQUEST = { chatId: CHAT_IDS[0] }

export const ReadFailed: Story = {
  render: () => (
    <MantineStoryShell>
      <ChatDrawer request={REQUEST} viewerId={VIEWER} session={{ userId: VIEWER, status: 'authenticated' }} onClose={() => {}} />
    </MantineStoryShell>
  ),
}
