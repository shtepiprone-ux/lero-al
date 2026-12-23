import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { Anchor, Stack, Text } from '@mantine/core'
import { StoryPageGutter } from '@/stories/_StoryPageGutter'
import { storyT } from '@/stories/_storyI18n'
import { MantineChatBubble, MantineChatFileName } from '@/design-system/mantine/patterns/MantineChatBubble'
import { chatClock } from '@/modules/chats/lib/chatTime'
import { CHAT_PDF_ID, CHAT_TIMES, chatViewer } from '../../fixtures/chats.fixture'

const meta: Meta<typeof MantineChatBubble> = {
  title: 'Patterns/Mantine/ChatBubble',
  component: MantineChatBubble,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    sitePage: true,
    docs: { description: { component: 'Canonical chat bubble (Task 1235, O1234-10): one message of a chat thread. Every message stands at the left, after the picture of its writer, level with the bottom of the bubble; the person\'s own has the own fill, the other side\'s the light grey. Of the messages one person wrote in a row only the lowest has the picture. Under the message stands the clock of its time. Text keeps its line breaks and wraps a long word. A message is text, or a link to a file.' } },
  },
}
export default meta
type Story = StoryObj<typeof MantineChatBubble>

const localeOf = (globals: Record<string, unknown> | undefined) => (globals?.locale as string) ?? 'en'
/** the other side has no picture stored, so the initials of the name stand for it */
const partnerOf = (locale: string) => ({ name: storyT(locale, 'storybook.chats.partner'), avatarUrl: null })
/** the time under a message, as the open chat writes it: the clock */
const timeOf = (iso: string, locale: string) => <Text component="time" inherit dateTime={iso}>{chatClock(iso, locale)}</Text>

export const Incoming: Story = {
  render: (_args, context) => {
    const locale = localeOf(context?.globals)
    return (
      <StoryPageGutter>
        <MantineChatBubble own={false} author={partnerOf(locale)} meta={timeOf(CHAT_TIMES.daysBefore, locale)}>{storyT(locale, 'storybook.chats.incoming')}</MantineChatBubble>
      </StoryPageGutter>
    )
  },
}

export const Outgoing: Story = {
  render: (_args, context) => {
    const locale = localeOf(context?.globals)
    return (
      <StoryPageGutter>
        <MantineChatBubble own author={chatViewer(locale)} meta={timeOf(CHAT_TIMES.earlierToday, locale)}>{storyT(locale, 'storybook.chats.outgoing')}</MantineChatBubble>
      </StoryPageGutter>
    )
  },
}

/** two messages in a row from one person: the upper one keeps the place of the picture, so the two line up */
export const Run: Story = {
  render: (_args, context) => {
    const locale = localeOf(context?.globals)
    return (
      <StoryPageGutter>
        <Stack>
          <MantineChatBubble own={false} meta={timeOf(CHAT_TIMES.justBefore, locale)}>{storyT(locale, 'storybook.chats.incoming')}</MantineChatBubble>
          <MantineChatBubble own={false} author={partnerOf(locale)} meta={timeOf(CHAT_TIMES.latest, locale)}>{storyT(locale, 'storybook.chats.multiline')}</MantineChatBubble>
        </Stack>
      </StoryPageGutter>
    )
  },
}

export const Multiline: Story = {
  render: (_args, context) => {
    const locale = localeOf(context?.globals)
    return (
      <StoryPageGutter>
        <MantineChatBubble own={false} author={partnerOf(locale)} meta={timeOf(CHAT_TIMES.latest, locale)}>{storyT(locale, 'storybook.chats.multiline')}</MantineChatBubble>
      </StoryPageGutter>
    )
  },
}

export const LongWord: Story = {
  render: (_args, context) => {
    const locale = localeOf(context?.globals)
    return (
      <StoryPageGutter>
        <MantineChatBubble own author={chatViewer(locale)} meta={timeOf(CHAT_TIMES.latest, locale)}>{'A'.repeat(300)}</MantineChatBubble>
      </StoryPageGutter>
    )
  },
}

export const FileLink: Story = {
  render: (_args, context) => {
    const locale = localeOf(context?.globals)
    return (
      <StoryPageGutter>
        <MantineChatBubble own author={chatViewer(locale)} meta={timeOf(CHAT_TIMES.latest, locale)}>
          <Anchor href={`/api/chats/files/${CHAT_PDF_ID}`} target="_blank" rel="noopener noreferrer" size="sm"><MantineChatFileName name={storyT(locale, 'storybook.chats.file')} /></Anchor>
        </MantineChatBubble>
      </StoryPageGutter>
    )
  },
}
