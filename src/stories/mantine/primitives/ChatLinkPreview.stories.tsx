import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { expect, within } from 'storybook/test'
import { ChatLinkPreview } from '@/modules/chats/components/ChatLinkPreview'
import type { LinkPreview } from '@/modules/chats/lib/messageLinks'
import { storyT } from '../../_storyI18n'
import { MantineStoryShell } from '../_MantineStoryShell'

/**
 * The real container of the card under a chat message: it asks `/api/chats/link-preview/<message id>` once the message is on screen and hands the answer to `MantineLinkPreviewCard`, whose own
 * Story (`Patterns/Mantine/LinkPreviewCard`) shows every state. The answer of the route is a labelled fixture here; every other request goes on as usual.
 */
const meta: Meta<typeof ChatLinkPreview> = {
  title: 'Mantine/Primitives/ChatLinkPreview',
  component: ChatLinkPreview,
  parameters: { skipCanvas: true, layout: 'fullscreen' },
  args: { messageId: '66666666-6666-4666-8666-666666666666', url: 'https://www.example.com/flat' },
  render: (args) => <MantineStoryShell><ChatLinkPreview {...args} /></MantineStoryShell>,
}
export default meta
type Story = StoryObj<typeof ChatLinkPreview>

const textOf = (globals: Record<string, unknown> | undefined, key: string) => storyT((globals?.locale as string) ?? 'en', `storybook.chats.${key}`)

export const Default: Story = {
  beforeEach: ({ globals }) => {
    const preview: LinkPreview = { title: textOf(globals, 'listing'), description: textOf(globals, 'company'), image: '/og-default.png' }
    const real = window.fetch
    window.fetch = (input, init) => (String(input).startsWith('/api/chats/link-preview/') ? Promise.resolve(Response.json({ preview })) : real(input, init))
    return () => { window.fetch = real }
  },
  play: async ({ canvasElement, globals }) => {
    await expect(await within(canvasElement).findByText(textOf(globals, 'listing'))).toBeVisible()
    await expect(within(canvasElement).getByText('example.com')).toBeVisible()
  },
}
