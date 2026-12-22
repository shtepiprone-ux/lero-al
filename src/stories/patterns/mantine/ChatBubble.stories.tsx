import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { Anchor } from '@mantine/core'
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

// Every time is before Storybook's frozen clock (`.storybook/preview-head.html`, 2026-07-30T00:00:00.000Z), so the Stories read minutes, hours and days ago.
const AT = '2026-07-29T23:56:00.000Z'
const HOURS_BEFORE = '2026-07-29T21:00:00.000Z'
const DAYS_BEFORE = '2026-07-27T10:00:00.000Z'
const localeOf = (globals: Record<string, unknown> | undefined) => (globals?.locale as string) ?? 'en'

export const Incoming: Story = {
  render: (_args, context) => (
    <StoryPageGutter>
      <MantineChatBubble own={false} meta={<RelativeTime date={DAYS_BEFORE} focusable={false} />}>{storyT(localeOf(context?.globals), 'storybook.chats.incoming')}</MantineChatBubble>
    </StoryPageGutter>
  ),
}

export const Outgoing: Story = {
  render: (_args, context) => (
    <StoryPageGutter>
      <MantineChatBubble own meta={<RelativeTime date={HOURS_BEFORE} focusable={false} />}>{storyT(localeOf(context?.globals), 'storybook.chats.outgoing')}</MantineChatBubble>
    </StoryPageGutter>
  ),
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
