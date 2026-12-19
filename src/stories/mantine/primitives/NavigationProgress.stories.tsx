import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { Text } from '@mantine/core'
import { storyT } from '../../_storyI18n'
// Direct file import (not the `patterns` barrel) — check:story-coverage resolves import specifiers to concrete file paths (as `Progress.stories.tsx`).
import { MantineNavigationProgressBar } from '@/design-system/mantine/patterns/MantineNavigationProgress'
import { MantineStoryShell } from '../_MantineStoryShell'

const meta: Meta = {
  title: 'Mantine/Primitives/NavigationProgress',
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
  },
}

export default meta
type Story = StoryObj<typeof meta>

/**
 * The one visible state: the line over the top edge while the next page is on its way (it shows after 100 ms). The text is the page that stays under it; the line lives in a
 * portal, and the Story check refuses an empty `#storybook-root`.
 */
export const Default: Story = {
  render: (_args, context) => {
    const locale = (context?.globals?.locale as string) ?? 'en'

    return (
      <MantineStoryShell>
        <Text>{storyT(locale, 'storybook.mantine.loading_title')}</Text>
        <MantineNavigationProgressBar visible />
      </MantineStoryShell>
    )
  },
}
