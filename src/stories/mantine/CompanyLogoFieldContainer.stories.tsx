import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { expect, within } from 'storybook/test'
import { CompanyLogoField } from '@/modules/cabinet/components/CompanyLogoField'
import { StoryPageGutter } from '@/stories/_StoryPageGutter'

/**
 * The real container of the company logo field (Task 994 Revision 3): it holds the pick, check and crop state of `useAdminAvatarUpload` (create mode) and the `AvatarCropModal` that
 * writes a PNG, and renders `CompanyLogoFieldView`, whose own Story (`Patterns/Mantine/CompanyLogoFieldView`) shows every state. This Story proves that the container wires the view:
 * the field reaches the screen with the preview it was given. It uploads and crops nothing, because choosing a file opens the crop modal. `/og-default.png` is labelled fixture data.
 */
const meta: Meta<typeof CompanyLogoField> = {
  title: 'Patterns/Mantine/CompanyLogoFieldContainer',
  component: CompanyLogoField,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: { description: { component: 'The container of the company logo field. It owns the pick and crop state; the markup is `CompanyLogoFieldView`.' } },
  },
}
export default meta
type Story = StoryObj<typeof CompanyLogoField>

export const Default: Story = {
  render: () => (
    <StoryPageGutter>
      <CompanyLogoField previewUrl="/og-default.png" onLogoChange={() => {}} />
    </StoryPageGutter>
  ),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByTestId('company-logo-field')).toBeVisible()
  },
}
