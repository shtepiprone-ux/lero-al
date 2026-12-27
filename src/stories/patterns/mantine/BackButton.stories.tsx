import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { StoryPageGutter } from '@/stories/_StoryPageGutter'
import { storyT } from '@/stories/_storyI18n'
import { MantineBackButton } from '@/design-system/mantine/patterns/MantineBackButton'

const meta: Meta<typeof MantineBackButton> = {
  title: 'Patterns/Mantine/BackButton',
  component: MantineBackButton,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: { description: { component: 'Canonical Back button: a text button with a small left arrow. The listing page, the messages pages, the list-and-pane pattern on a phone and the admin user pages use it; the page decides where it leads.' } },
  },
}
export default meta
type Story = StoryObj<typeof MantineBackButton>

export const Default: Story = {
  render: (_args, context) => (
    <StoryPageGutter>
      <MantineBackButton label={storyT((context?.globals?.locale as string) ?? 'en', 'listing.form_back')} onClick={() => {}} />
    </StoryPageGutter>
  ),
}
