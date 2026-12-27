import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { ChatHeaderButtonView } from '@/modules/chats/components/ChatHeaderButtonView'
import { MantineStoryShell } from '../_MantineStoryShell'

/**
 * Task 1235 — canonical Mantine story for the real production `ChatHeaderButtonView`: the header's chat icon, a link to the messages page with the number of unread chats
 * in the bell's `Indicator` (size, offset, colour). Plain props, no hook. One export per state; locale and viewport come from the Storybook toolbar.
 */
const meta: Meta<typeof ChatHeaderButtonView> = {
  title: 'Mantine/Primitives/ChatHeaderButtonView',
  component: ChatHeaderButtonView,
  parameters: { skipCanvas: true, layout: 'fullscreen' },
}
export default meta
type Story = StoryObj<typeof ChatHeaderButtonView>

const stateOf = (count: number): Story => ({
  render: (_args, context) => (
    <MantineStoryShell>
      <ChatHeaderButtonView count={count} href={`/${(context?.globals?.locale as string) ?? 'en'}/messages`} />
    </MantineStoryShell>
  ),
})

/** no unread chat: the icon alone, no number */
export const NoUnread: Story = stateOf(0)
/** some unread chats: the number in the indicator */
export const Unread: Story = stateOf(12)
/** more than 99: `99+` */
export const ManyUnread: Story = stateOf(120)
