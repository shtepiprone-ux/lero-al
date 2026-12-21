import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { useState } from 'react'
import { AddCompanyModalView, type AddCompanyErrors, type AddCompanyValues } from '@/modules/cabinet/components/AddCompanyModalView'

// Task 994 — presentational View of the "Add a company" modal. GR-3a: CREATE — no canonical Story imported this View. The modal opens on mount: a centred `MantineModal`
// from 640px, a bottom sheet below. One object (the company), one action (Add); the fields in the order name, logo, city, all required, each error under its field.
// Callbacks are local state; viewport and locale come from the Storybook toolbar.
const meta: Meta<typeof AddCompanyModalView> = {
  title: 'Patterns/Mantine/AddCompanyModalView',
  component: AddCompanyModalView,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The modal an agent adds a company in: `TextInput` name, the logo through `CompanyLogoField` (pick any JPEG, PNG or WEBP, crop it to a square PNG, preview, replace, remove) and `LocationCombobox` city. Fully controlled; the container owns the values and the request to `/api/cabinet/companies`.',
      },
    },
  },
}
export default meta
type Story = StoryObj<typeof AddCompanyModalView>

const CITIES = [
  { id: 1, name_al: 'Tiranë', region_id: 10, type: 'Tiranë' },
  { id: 2, name_al: 'Durrës', region_id: 11, type: 'Durrës' },
  { id: 3, name_al: 'Shkodër', region_id: 12, type: 'Shkodër' },
]

const EMPTY: AddCompanyValues = { name: '', logo: null, locationId: null }
const FILLED: AddCompanyValues = {
  name: 'Nova Homes',
  logo: new File(['logo'], 'nova-homes.png', { type: 'image/png' }),
  locationId: 1,
}
const LONGEST_NAME = 'The Adriatic Property Partners & Associates International Group Limited, Albania Branch Office of the Western Balkans Region Division'

// `/og-default.png` is labelled fixture data: the preview of a logo that was already cropped (the chosen state)
const CHOSEN_LOGO_PREVIEW = '/og-default.png'

function Demo({ initial = EMPTY, errors = {}, formError = null, submitting = false }: { initial?: AddCompanyValues; errors?: AddCompanyErrors; formError?: string | null; submitting?: boolean }) {
  const [values, setValues] = useState(initial)
  return (
    <AddCompanyModalView
      opened
      values={values}
      errors={errors}
      formError={formError}
      cities={CITIES}
      logoPreviewUrl={initial.logo ? CHOSEN_LOGO_PREVIEW : null}
      submitting={submitting}
      onFieldChange={(field, value) => setValues(prev => ({ ...prev, [field]: value }))}
      onSubmit={() => {}}
      onClose={() => {}}
    />
  )
}

export const Empty: Story = { render: () => <Demo /> }

export const Filled: Story = { render: () => <Demo initial={FILLED} /> }

export const LongestName: Story = { render: () => <Demo initial={{ ...FILLED, name: LONGEST_NAME }} /> }

export const EveryFieldInError: Story = {
  render: () => (
    <Demo
      errors={{
        name: 'Enter the company name (at least 2 characters).',
        logo: 'Choose a logo.',
        locationId: 'Pick a city.',
      }}
    />
  ),
}

export const NameTaken: Story = { render: () => <Demo initial={FILLED} errors={{ name: 'A company with this name already exists.' }} /> }

export const RateLimited: Story = { render: () => <Demo initial={FILLED} formError="You have added 3 companies in the last 24 hours. Try again later." /> }

export const Submitting: Story = { render: () => <Demo initial={FILLED} submitting /> }
