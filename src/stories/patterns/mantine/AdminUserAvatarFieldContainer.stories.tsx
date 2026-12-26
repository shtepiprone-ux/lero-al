import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { expect, within } from 'storybook/test'
import { AdminUserAvatarField } from '@/components/admin/AdminUserAvatarField'
import { StoryPageGutter } from '@/stories/_StoryPageGutter'

/**
 * The real container of the avatar field (Task 994: the cabinet profile tab renders it, so it joins the Mantine scope): it holds the upload state of `useAdminAvatarUpload` and the
 * crop modal, and renders `AdminUserAvatarFieldView`, whose own Story (`Patterns/Mantine/AdminUserAvatarFieldView`) shows every state. This Story proves that the container wires the
 * view: the field reaches the screen with the stored address. It uploads nothing, because choosing a file reaches the upload route. `/og-default.png` is labelled fixture data.
 */
const meta: Meta<typeof AdminUserAvatarField> = {
  title: 'Patterns/Mantine/AdminUserAvatarFieldContainer',
  component: AdminUserAvatarField,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: { description: { component: 'The container of the avatar field. It owns the upload and crop state; the markup is `AdminUserAvatarFieldView`.' } },
  },
}
export default meta
type Story = StoryObj<typeof AdminUserAvatarField>

export const Default: Story = {
  render: () => (
    <StoryPageGutter>
      <AdminUserAvatarField userId="fixture-user" avatarUrl="/og-default.png" mode="edit" onAvatarChange={() => {}} />
    </StoryPageGutter>
  ),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByTestId('admin-user-avatar')).toBeVisible()
  },
}
