import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { useState } from 'react'
import { AgentUpgradeDialogView, type AgentUpgradeCompanyOption } from '@/modules/cabinet/components/AgentUpgradeDialogView'

// Task 994 — presentational View of the "Become an agent" dialog. GR-3a: CREATE — no canonical Story imported this View. The dialog opens on mount: a centred
// `MantineModal` from 640px, a bottom sheet below. The one-way explanation, the optional `MantineSelect` of the listed companies, Cancel and Confirm. Callbacks are local
// state; viewport and locale come from the Storybook toolbar.
const meta: Meta<typeof AgentUpgradeDialogView> = {
  title: 'Patterns/Mantine/AgentUpgradeDialogView',
  component: AgentUpgradeDialogView,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'The dialog of the one-way upgrade from a private person to an agent: the explanation, an optional company of the list (`MantineSelect`, searchable and clearable) and the canonical Cancel / Confirm footer. Fully controlled; the container owns the company and the `upgradeToAgent` call.',
      },
    },
  },
}
export default meta
type Story = StoryObj<typeof AgentUpgradeDialogView>

const COMPANIES: AgentUpgradeCompanyOption[] = [
  { id: 'c-1', name: 'Shtëpia Ime Real Estate' },
  { id: 'c-2', name: 'Tirana Homes' },
  { id: 'c-3', name: 'The Adriatic Property Partners & Associates International Group Limited, Albania Branch Office' },
]

function Demo({
  companies = COMPANIES, loadingCompanies = false, initialCompanyId = null, submitting = false, error = null,
}: { companies?: AgentUpgradeCompanyOption[]; loadingCompanies?: boolean; initialCompanyId?: string | null; submitting?: boolean; error?: string | null }) {
  const [companyId, setCompanyId] = useState<string | null>(initialCompanyId)
  return (
    <AgentUpgradeDialogView
      opened
      companies={companies}
      loadingCompanies={loadingCompanies}
      companyId={companyId}
      onCompanyChange={setCompanyId}
      submitting={submitting}
      error={error}
      onConfirm={() => {}}
      onClose={() => {}}
    />
  )
}

export const Default: Story = { render: () => <Demo /> }

export const WithCompany: Story = { render: () => <Demo initialCompanyId="c-2" /> }

export const LongCompanyName: Story = { render: () => <Demo initialCompanyId="c-3" /> }

export const LoadingCompanies: Story = { render: () => <Demo companies={[]} loadingCompanies /> }

export const NoCompanyListed: Story = { render: () => <Demo companies={[]} /> }

export const Submitting: Story = { render: () => <Demo initialCompanyId="c-1" submitting /> }

export const Failed: Story = { render: () => <Demo error="The change could not be saved. Try again." /> }
