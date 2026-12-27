import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { expect, waitFor } from 'storybook/test'
import { CabinetPasswordSection } from '@/modules/cabinet/components/CabinetPasswordSection'
import { MantineStoryShell } from '../../mantine/_MantineStoryShell'

/**
 * The real container of the cabinet password section (Task 994: the profile tab renders it, so it joins the Mantine scope): it holds the typed passwords, checks the rules and calls
 * the `changeCabinetPassword` Server Action, and renders `CabinetPasswordSectionView`, whose own Story (`Patterns/Mantine/CabinetPasswordSectionView`) shows every state.
 * This Story proves that the container wires the view: the current-password and new-password fields reach the screen. It sends nothing, because sending reaches the Server Action.
 */
const meta: Meta<typeof CabinetPasswordSection> = {
  title: 'Patterns/Mantine/CabinetPasswordSectionContainer',
  component: CabinetPasswordSection,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: { description: { component: 'The container of the cabinet password section. It owns the typed values and the Server Action; the markup is `CabinetPasswordSectionView`.' } },
  },
}
export default meta
type Story = StoryObj<typeof CabinetPasswordSection>

export const Default: Story = {
  render: () => (
    <MantineStoryShell>
      <CabinetPasswordSection />
    </MantineStoryShell>
  ),
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelectorAll('input[type="password"]').length).toBeGreaterThanOrEqual(2))
  },
}
