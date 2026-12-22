import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { StoryPageGutter } from '@/stories/_StoryPageGutter'
import { storyT } from '@/stories/_storyI18n'
import { MantineChatBubble } from '@/design-system/mantine/patterns/MantineChatBubble'
import { MantineLinkPreviewCard, type MantineLinkPreviewCardProps } from '@/design-system/mantine/patterns/MantineLinkPreviewCard'

const meta: Meta<typeof MantineLinkPreviewCard> = {
  title: 'Patterns/Mantine/LinkPreviewCard',
  component: MantineLinkPreviewCard,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: { description: { component: 'Canonical card of a shared web address, inside a chat bubble as the site shows it: the page\'s picture, title and description and the site it leads to. The whole card is one link that opens a new tab.' } },
  },
}
export default meta
type Story = StoryObj<typeof MantineLinkPreviewCard>

const IMAGE = '/og-default.png'

function cardOf(preview: (s: (key: string) => string) => MantineLinkPreviewCardProps['preview']): Story {
  return {
    render: (_args, context) => {
      const s = (key: string) => storyT((context?.globals?.locale as string) ?? 'en', `storybook.chats.${key}`)
      return (
        <StoryPageGutter>
          <MantineChatBubble own={false}>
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
/** the page is being read: the card keeps its size */
export const Loading: Story = cardOf(() => null)
/** the longest texts the server hands over (100 and 140 characters), the title without a space */
export const LongText: Story = cardOf((s) => ({ title: 'A'.repeat(100), description: `${s('incoming')} `.repeat(6).slice(0, 140), image: IMAGE }))
