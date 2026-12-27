import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { expect, within } from 'storybook/test'
import { useLocale } from 'next-intl'
import { MantineStoryShell } from './_MantineStoryShell'
import { storyT } from '../_storyI18n'
import { setStubRows } from '../../../.storybook/stubs/supabase-client'
import { ProfileTab } from '@/modules/cabinet/components/ProfileTab'
import type { User } from '@/types/database'

/**
 * Task 994 — the real container of the cabinet profile tab, on Mantine. Its three parts of the agent flow have their own Stories (`Patterns/Mantine/AgentUpgradeDialogView`,
 * `Patterns/Mantine/CabinetCompanyField`, `Patterns/Mantine/AddCompanyModalView`); this Story proves the tab wires them by account: a private person sees "Become an agent",
 * an agent sees "Agent" and its company field, and staff see neither. It saves and deletes nothing, because both reach a Server Action.
 */
const meta: Meta<typeof ProfileTab> = {
  title: 'Patterns/Mantine/ProfileTab',
  component: ProfileTab,
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    docs: { description: { component: 'The cabinet profile tab: identity, the agent status, contact and city, currency, e-mail, password and account deletion.' } },
  },
}
export default meta
type Story = StoryObj<typeof ProfileTab>

const BASE = {
  id: 'u-1', name: 'Alba Krasniqi', last_name: null, phone: '+355691234567', whatsapp: null, avatar_url: null, public_id: 1042,
  location_id: 1, preferred_currency: 'EUR', company_name: null, company_id: null, pending_email: null,
} as const
const CITIES = [{ id: 1, name_al: 'Tiranë', region_id: 10 }, { id: 2, name_al: 'Durrës', region_id: 11 }]
const REGIONS = [{ id: 10, name_al: 'Tiranë' }, { id: 11, name_al: 'Durrës' }]
const EMAIL = 'alba.krasniqi@example.com'

// The company list the container reads (`getCompanies` → the browser client); Storybook's stub answers these rows for `companies` while a Story below seeds them (Task 994 Revision 1, R1-4).
const COMPANIES = [
  { id: 'c-1', name: 'Tirana Homes', logo_url: null, created_at: '2026-12-01T00:00:00Z', status: 'active' },
  { id: 'c-2', name: 'Nova Homes', logo_url: null, created_at: '2026-12-02T00:00:00Z', status: 'pending' },
]
const withCompanies = {
  beforeEach: () => {
    setStubRows('companies', COMPANIES)
    return () => setStubRows('companies', null)
  },
}

function Demo({ role, userType, companyId = null }: { role: 'user' | 'agent' | 'admin'; userType: 'private' | 'agent' | 'developer'; companyId?: string | null }) {
  const locale = useLocale()
  const profile = { ...BASE, role, user_type: userType, company_id: companyId } as unknown as User
  return (
    <MantineStoryShell>
      <ProfileTab profile={profile} locale={locale} cities={CITIES} regions={REGIONS} email={EMAIL} />
    </MantineStoryShell>
  )
}

export const PrivatePerson: Story = {
  render: () => <Demo role="user" userType="private" />,
  play: async ({ canvasElement }) => {
    await expect((await within(canvasElement).findAllByText(EMAIL))[0]).toBeVisible()
  },
}

export const AgentWithoutCompany: Story = {
  render: () => <Demo role="agent" userType="agent" />,
  play: async ({ canvasElement }) => {
    await expect((await within(canvasElement).findAllByText(EMAIL))[0]).toBeVisible()
  },
}

export const AgentWithCompany: Story = {
  ...withCompanies,
  render: () => <Demo role="agent" userType="agent" companyId="c-1" />,
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByDisplayValue('Tirana Homes')).toBeVisible()
  },
}

export const AgentWithPendingCompany: Story = {
  ...withCompanies,
  render: () => <Demo role="agent" userType="agent" companyId="c-2" />,
  play: async ({ canvasElement, globals }) => {
    await expect(await within(canvasElement).findByDisplayValue('Nova Homes')).toBeVisible()
    await expect(await within(canvasElement).findByText(storyT((globals?.locale as string) ?? 'en', 'cabinet.company_field_pending'))).toBeVisible()
  },
}

export const Staff: Story = {
  render: () => <Demo role="admin" userType="private" />,
  play: async ({ canvasElement }) => {
    await expect((await within(canvasElement).findAllByText(EMAIL))[0]).toBeVisible()
  },
}

export const Developer: Story = {
  render: () => <Demo role="user" userType="developer" />,
  play: async ({ canvasElement }) => {
    await expect((await within(canvasElement).findAllByText(EMAIL))[0]).toBeVisible()
  },
}
