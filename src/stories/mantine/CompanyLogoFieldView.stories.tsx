import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { useRef } from 'react'
import { CompanyLogoFieldView, type CompanyLogoFieldViewProps } from '@/modules/cabinet/components/CompanyLogoFieldView'
import { StoryPageGutter } from '@/stories/_StoryPageGutter'

// Task 994 Revision 3 — presentational View of the company logo field. GR-3a: CREATE — no canonical Story imported this View (the round avatar column was the
// wrong shape for a logo). The tile is a rounded square with the button and the help beside it. Callbacks are no-ops; viewport and locale come from the toolbar.
const meta: Meta<typeof CompanyLogoFieldView> = {
  title: 'Patterns/Mantine/CompanyLogoFieldView',
  component: CompanyLogoFieldView,
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The logo field of the add-company modal: a rounded-square `Avatar` tile (the add-image icon while empty, the cropped logo once chosen), the button ("Choose a logo", then "Replace" with "Remove") and one line of help beside it, the error under the row. The pick, check and crop are the avatar flow (`useAdminAvatarUpload`, `AvatarCropModal`), opened by the container `CompanyLogoField`.',
      },
    },
  },
}
export default meta
type Story = StoryObj<typeof CompanyLogoFieldView>

// `/og-default.png` is labelled fixture data: the preview of a logo that was already cropped
const CHOSEN_LOGO_PREVIEW = '/og-default.png'

function Field(props: Partial<CompanyLogoFieldViewProps>) {
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <StoryPageGutter>
      <CompanyLogoFieldView
        imageUrl={null}
        disabled={false}
        error={null}
        inputRef={inputRef}
        onPick={() => {}}
        onFileChange={() => {}}
        onRemove={() => {}}
        {...props}
      />
    </StoryPageGutter>
  )
}

export const Empty: Story = { render: () => <Field /> }

export const Chosen: Story = { render: () => <Field imageUrl={CHOSEN_LOGO_PREVIEW} /> }

export const NoLogoChosen: Story = { render: () => <Field error="Choose a logo." /> }

export const SourceRefused: Story = { render: () => <Field error="Image is too small — minimum is 256×256 pixels" /> }

export const Submitting: Story = { render: () => <Field imageUrl={CHOSEN_LOGO_PREVIEW} disabled /> }
