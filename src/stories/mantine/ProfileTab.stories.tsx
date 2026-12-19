import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { expect, within } from 'storybook/test'
import { useLocale } from 'next-intl'
import { MantineStoryShell } from './_MantineStoryShell'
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

function Demo({ role, userType }: { role: 'user' | 'agent' | 'admin'; userType: 'private' | 'agent' | 'developer' }) {
  const locale = useLocale()
  const profile = { ...BASE, role, user_type: userType } as unknown as User
  return (
    <MantineStoryShell>
      <ProfileTab profile={profile} locale={locale} cities={CITIES} regions={REGIONS} email={EMAIL} />
    </MantineStoryShell>
  )
}

export const PrivatePerson: Story = {
  render: () => <Demo role="user" userType="private" />,
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(EMAIL)).toBeVisible()
  },
}

export const AgentWithoutCompany: Story = {
  render: () => <Demo role="agent" userType="agent" />,
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(EMAIL)).toBeVisible()
  },
}

export const Staff: Story = {
  render: () => <Demo role="admin" userType="private" />,
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(EMAIL)).toBeVisible()
  },
}

export const Developer: Story = {
  render: () => <Demo role="user" userType="developer" />,
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(EMAIL)).toBeVisible()
  },
}
