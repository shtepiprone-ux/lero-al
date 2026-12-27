import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { useState } from 'react'
import { MantineStoryShell } from './_MantineStoryShell'
import { CabinetCompanyFieldView, type CabinetCompanyOption } from '@/modules/cabinet/components/CabinetCompanyField'

// Task 994 — the company field of an agent in the cabinet. GR-3a: CREATE — no canonical Story imported it. `CabinetCompanyFieldView` is the presentational part of
// `CabinetCompanyField` (the container adds the list read, `setCabinetCompany` and the add-company modal, whose own Story is `Patterns/Mantine/AddCompanyModalView`).
// Every state of "## UI" the field itself shows: default, a linked company, a Pending company with its badge, loading, empty, saving and a failed save.
const meta: Meta<typeof CabinetCompanyFieldView> = {
  title: 'Patterns/Mantine/CabinetCompanyField',
  component: CabinetCompanyFieldView,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'A searchable, clearable `MantineSelect` of the companies listed for the agent (Active, Verified and the agent\'s own Pending, which carries a "Pending" badge) and the "Add a company" button. Fully controlled.',
      },
    },
  },
}
export default meta
type Story = StoryObj<typeof CabinetCompanyFieldView>

const COMPANIES: CabinetCompanyOption[] = [
  { id: 'c-1', name: 'Shtëpia Ime Real Estate', status: 'verified' },
  { id: 'c-2', name: 'Tirana Homes', status: 'active' },
  { id: 'c-3', name: 'Nova Homes', status: 'pending' },
  { id: 'c-4', name: 'The Adriatic Property Partners & Associates International Group Limited, Albania Branch Office', status: 'active' },
]

function Demo({
  companies = COMPANIES, loading = false, initialValue = null, saving = false, error = null,
}: { companies?: CabinetCompanyOption[]; loading?: boolean; initialValue?: string | null; saving?: boolean; error?: string | null }) {
  const [value, setValue] = useState<string | null>(initialValue)
  return (
    <MantineStoryShell>
      <CabinetCompanyFieldView companies={companies} loading={loading} value={value} saving={saving} error={error} onChange={setValue} onAdd={() => {}} />
    </MantineStoryShell>
  )
}

export const NoCompany: Story = { render: () => <Demo /> }

export const Linked: Story = { render: () => <Demo initialValue="c-2" /> }

export const LinkedPending: Story = { render: () => <Demo initialValue="c-3" /> }

export const LongestName: Story = { render: () => <Demo initialValue="c-4" /> }

export const Loading: Story = { render: () => <Demo companies={[]} loading /> }

export const NoneListed: Story = { render: () => <Demo companies={[]} /> }

export const Saving: Story = { render: () => <Demo initialValue="c-2" saving /> }

export const SaveFailed: Story = { render: () => <Demo initialValue="c-2" error="The company could not be saved. Try again." /> }
