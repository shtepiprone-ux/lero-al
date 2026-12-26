import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { Anchor, Text } from '@mantine/core'
import { expect, within } from 'storybook/test'
import { MantineChatBubble } from '@/design-system/mantine/patterns/MantineChatBubble'
import { ChatLinkPreview } from '@/modules/chats/components/ChatLinkPreview'
import { chatClock } from '@/modules/chats/lib/chatTime'
import type { LinkPreview } from '@/modules/chats/lib/messageLinks'
import { CHAT_TIMES } from '../../fixtures/chats.fixture'
import { storyT } from '../../_storyI18n'
import { MantineStoryShell } from '../_MantineStoryShell'

/**
 * The real container of the card under a chat message: it asks `/api/chats/link-preview/<message id>` once the message is on screen and hands the answer to `MantineLinkPreviewCard`, whose own
 * Story (`Patterns/Mantine/LinkPreviewCard`) shows every state. It stands in the other side's bubble, under the address and over the clock, as the open chat places it. The answer of the
 * route is a labelled fixture here; every other request goes on as usual.
 */
const meta: Meta<typeof ChatLinkPreview> = {
  title: 'Mantine/Primitives/ChatLinkPreview',
  component: ChatLinkPreview,
  parameters: { skipCanvas: true, layout: 'fullscreen', sitePage: true },
  args: { messageId: '66666666-6666-4666-8666-666666666666', url: 'https://www.example.com/flat' },
  // a message of its own per language: what was read for a message is kept while the tab is open, and the fixture's texts differ by language
  render: (args, { globals }) => {
    const locale = (globals?.locale as string) ?? 'en'
    return (
      <MantineStoryShell>
        <MantineChatBubble own={false} author={{ name: storyT(locale, 'storybook.chats.partner'), avatarUrl: null }} meta={<Text component="time" inherit dateTime={CHAT_TIMES.latest}>{chatClock(CHAT_TIMES.latest, locale)}</Text>}>
          <Anchor href={args.url} target="_blank" rel="noopener noreferrer nofollow" underline="always" c="inherit" inherit>{args.url}</Anchor>
          <ChatLinkPreview key={locale} {...args} messageId={`${args.messageId}-${locale}`} />
        </MantineChatBubble>
      </MantineStoryShell>
    )
  },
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
