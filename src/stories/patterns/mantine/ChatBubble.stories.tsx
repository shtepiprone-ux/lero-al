import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { Anchor, Stack } from '@mantine/core'
import { StoryPageGutter } from '@/stories/_StoryPageGutter'
import { storyT } from '@/stories/_storyI18n'
import { MantineChatBubble } from '@/design-system/mantine/patterns/MantineChatBubble'
import { RelativeTime } from '@/components/shared/RelativeTime'

const meta: Meta<typeof MantineChatBubble> = {
  title: 'Patterns/Mantine/ChatBubble',
  component: MantineChatBubble,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: { description: { component: 'Canonical chat bubble (Task 1235, O1234-10): one message of a chat thread. The person\'s own message stands at the end of the row in the own fill, the other side\'s at the start in the light grey; text keeps its line breaks and wraps a long word. A message is text, or a link to a file.' } },
  },
}
export default meta
type Story = StoryObj<typeof MantineChatBubble>

const AT = '2026-12-20T10:00:00.000Z'
const localeOf = (globals: Record<string, unknown> | undefined) => (globals?.locale as string) ?? 'en'

export const Default: Story = {
  render: (_args, context) => {
    const s = (key: string) => storyT(localeOf(context?.globals), `storybook.chats.${key}`)
    return (
      <StoryPageGutter>
        <Stack gap="xs">
          <MantineChatBubble own={false} meta={<RelativeTime date={AT} focusable={false} />}>{s('incoming')}</MantineChatBubble>
          <MantineChatBubble own meta={<RelativeTime date={AT} focusable={false} />}>{s('outgoing')}</MantineChatBubble>
        </Stack>
      </StoryPageGutter>
    )
  },
}

export const Multiline: Story = {
  render: (_args, context) => (
    <StoryPageGutter>
      <MantineChatBubble own={false} meta={<RelativeTime date={AT} focusable={false} />}>{storyT(localeOf(context?.globals), 'storybook.chats.multiline')}</MantineChatBubble>
    </StoryPageGutter>
  ),
}

export const LongWord: Story = {
  render: () => (
    <StoryPageGutter>
      <MantineChatBubble own meta={<RelativeTime date={AT} focusable={false} />}>{'A'.repeat(300)}</MantineChatBubble>
    </StoryPageGutter>
  ),
}

export const FileLink: Story = {
  render: (_args, context) => (
    <StoryPageGutter>
      <MantineChatBubble own meta={<RelativeTime date={AT} focusable={false} />}>
        <Anchor href="/api/chats/files/44444444-4444-4444-8444-444444444444" size="sm">{storyT(localeOf(context?.globals), 'storybook.chats.file')}</Anchor>
      </MantineChatBubble>
    </StoryPageGutter>
  ),
}
