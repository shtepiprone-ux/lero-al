import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { Anchor, Text } from '@mantine/core'
import { StoryPageGutter } from '@/stories/_StoryPageGutter'
import { storyT } from '@/stories/_storyI18n'
import { MantineChatBubble } from '@/design-system/mantine/patterns/MantineChatBubble'
import { MantineLinkPreviewCard, type MantineLinkPreviewCardProps } from '@/design-system/mantine/patterns/MantineLinkPreviewCard'
import { chatClock } from '@/modules/chats/lib/chatTime'
import { CHAT_TIMES } from '../../fixtures/chats.fixture'

const meta: Meta<typeof MantineLinkPreviewCard> = {
  title: 'Patterns/Mantine/LinkPreviewCard',
  component: MantineLinkPreviewCard,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    sitePage: true,
    docs: { description: { component: 'Canonical card of a shared web address, inside a chat bubble as the site shows it: the page\'s picture, title and description and the site it leads to. The whole card is one link that opens a new tab.' } },
  },
}
export default meta
type Story = StoryObj<typeof MantineLinkPreviewCard>

const IMAGE = '/og-default.png'

function cardOf(preview: (s: (key: string) => string) => MantineLinkPreviewCardProps['preview']): Story {
  return {
    render: (_args, context) => {
      const locale = (context?.globals?.locale as string) ?? 'en'
      const s = (key: string) => storyT(locale, `storybook.chats.${key}`)
      // the whole message, as the open chat draws it: the address as a link in the text, the card under it, the clock
      return (
        <StoryPageGutter>
          <MantineChatBubble own={false} author={{ name: s('partner'), avatarUrl: null }} meta={<Text component="time" inherit dateTime={CHAT_TIMES.latest}>{chatClock(CHAT_TIMES.latest, locale)}</Text>}>
            <Anchor href="https://example.com/flat" target="_blank" rel="noopener noreferrer nofollow" underline="always" c="inherit" inherit>https://example.com/flat</Anchor>
            <MantineLinkPreviewCard href="https://example.com/flat" host="example.com" preview={preview(s)} />
          </MantineChatBubble>
        </StoryPageGutter>
      )
    },
  }
}

export const Default: Story = cardOf((s) => ({ title: s('listing'), description: s('company'), image: IMAGE }))
/** the page names no picture, or its picture could not be read */
export const WithoutImage: Story = cardOf((s) => ({ title: s('listing'), description: s('company'), image: null }))
export const TitleOnly: Story = cardOf((s) => ({ title: s('listing'), description: null, image: null }))
/** the longest texts the server hands over (100 and 140 characters), the title without a space */
export const LongText: Story = cardOf((s) => ({ title: 'A'.repeat(100), description: `${s('incoming')} `.repeat(6).slice(0, 140), image: IMAGE }))
