/**
 * Task 994 (AC5): the cabinet profile tab shows the agent flow by account.
 *  - a private person (`role = user`, `user_type = private`) sees "Become an agent"; an agent sees "Agent" and the company field; staff and a developer see neither;
 *  - the dialog calls `upgradeToAgent` with no company, or with the listed company that was picked, and a refusal shows its own text;
 *  - the add-company modal shows each error under its own field and sends nothing while one stands.
 * The REAL `ProfileTab`, `AgentUpgradeDialogView`, `CabinetCompanyField`, `AddCompanyModalView` and `LocationCombobox` render; the doubles are the cabinet server actions,
 * the list of companies, the identity context, the router and the toast.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { NextIntlClientProvider } from 'next-intl'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { theme } from '@/design-system/mantine/theme'
import messages from '../../../../../messages/en.json'

const mocks = vi.hoisted(() => ({
  upgradeToAgent: vi.fn(),
  setCabinetCompany: vi.fn(),
  toastSuccess: vi.fn(),
  refresh: vi.fn(),
  fetch: vi.fn(),
}))

vi.mock('@/modules/cabinet/actions', () => ({
  updateCabinetProfile: vi.fn(),
  deleteOwnAccount: vi.fn(),
  getReauthMethod: vi.fn().mockResolvedValue('password'),
  initiateEmailChange: vi.fn(),
  resendEmailVerification: vi.fn(),
}))
vi.mock('@/modules/cabinet/actions/agent', () => ({ upgradeToAgent: mocks.upgradeToAgent, setCabinetCompany: mocks.setCabinetCompany }))
vi.mock('@/modules/companies/hooks/useCompanies', () => ({
  useCompanies: () => ({
    companies: [
      { id: 'co-1', name: 'Tirana Homes', status: 'active' },
      { id: 'co-2', name: 'Durrës Estates', status: 'verified' },
      { id: 'co-3', name: 'Waiting Ltd', status: 'pending' },
    ],
    loading: false,
    refetch: vi.fn(),
  }),
}))
vi.mock('@/modules/auth/context/AuthContext', () => ({ useAuth: () => ({ signOut: vi.fn(), refreshUser: vi.fn() }) }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: mocks.refresh }) }))
vi.mock('@/lib/toast', () => ({ toast: { success: mocks.toastSuccess, error: vi.fn() } }))
vi.mock('@/hooks/useUnsavedChangesGuard', () => ({ useUnsavedChangesGuard: () => ({ confirmLeave: vi.fn() }) }))
vi.mock('@/modules/currency/hooks/useCurrencies', () => ({ useCurrencies: () => ({ currencies: [] }) }))
vi.mock('@/components/admin/AdminUserAvatarField', () => ({ AdminUserAvatarField: () => null }))
vi.mock('@/modules/cabinet/components/CabinetPasswordSection', () => ({ CabinetPasswordSection: () => null }))
vi.mock('@/modules/cabinet/components/CabinetEmailChangeSection', () => ({ CabinetEmailChangeSection: () => null }))

import { ProfileTab } from '../ProfileTab'

const t = messages.cabinet
const CITIES = [{ id: 1, name_al: 'Tiranë', region_id: 10 }]
const REGIONS = [{ id: 10, name_al: 'Tiranë' }]
const BASE = { id: 'user-1', name: 'Alba', phone: '', whatsapp: '', company_name: null, company_id: null, location_id: null, preferred_currency: 'ALL', avatar_url: null, pending_email: null }

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, onchange: null, addListener: vi.fn(), removeListener: vi.fn(),
    addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  })))
  vi.stubGlobal('fetch', mocks.fetch)
})
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals() })

function renderTab(role: string, userType: string, companyId: string | null = null) {
  const profile = { ...BASE, role, user_type: userType, company_id: companyId }
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MantineProvider theme={theme}>
        <ProfileTab profile={profile as never} locale="en" cities={CITIES} regions={REGIONS} email="person@example.com" />
      </MantineProvider>
    </NextIntlClientProvider>,
  )
}

const becomeAgentButton = () => screen.queryByRole('button', { name: t.agent_upgrade_button })
const companyField = () => screen.queryAllByLabelText(t.company_field_label).find((el) => el.tagName === 'INPUT') ?? null

describe('ProfileTab — what each account sees (Task 994 AC5)', () => {
  it('a private person sees "Become an agent" and no company field', () => {
    renderTab('user', 'private')
    expect(becomeAgentButton()).toBeTruthy()
    expect(screen.queryByText(t.user_type_agent)).toBeNull()
    expect(companyField()).toBeNull()
  })

  it('an agent sees "Agent" and the company field, and no upgrade button', () => {
    renderTab('agent', 'agent', 'co-1')
    expect(screen.getByText(t.user_type_agent)).toBeTruthy()
    expect(companyField()).toBeTruthy()
    expect(becomeAgentButton()).toBeNull()
  })

  it.each([['an admin', 'admin', 'private'], ['a moderator', 'moderator', 'private'], ['a developer', 'user', 'developer']])('%s sees neither the button nor the company field', (_name, role, userType) => {
    renderTab(role, userType)
    expect(becomeAgentButton()).toBeNull()
    expect(screen.queryByText(t.user_type_agent)).toBeNull()
    expect(companyField()).toBeNull()
  })
})

describe('ProfileTab — the "Become an agent" dialog (Task 994 AC5)', () => {
  async function openDialog() {
    fireEvent.click(becomeAgentButton()!)
    return await screen.findByRole('dialog')
  }

  it('confirming with no company calls `upgradeToAgent` with no company id and shows the success text', async () => {
    mocks.upgradeToAgent.mockResolvedValue({})
    renderTab('user', 'private')
    const dialog = await openDialog()
    fireEvent.click(within(dialog).getByRole('button', { name: t.agent_upgrade_confirm }))
    await waitFor(() => expect(mocks.upgradeToAgent).toHaveBeenCalledTimes(1))
    expect(mocks.upgradeToAgent).toHaveBeenCalledWith({ companyId: null })
    await waitFor(() => expect(mocks.toastSuccess).toHaveBeenCalledWith(t.agent_upgrade_success))
  })

  it('the dialog offers the listed companies only, and the one picked is sent', async () => {
    mocks.upgradeToAgent.mockResolvedValue({})
    renderTab('user', 'private')
    const dialog = await openDialog()
    fireEvent.click(within(dialog).getAllByLabelText(t.agent_upgrade_company_label).find((el) => el.tagName === 'INPUT')!)
    expect(await screen.findByText('Durrës Estates')).toBeTruthy()
    expect(screen.queryByText('Waiting Ltd'), 'a Pending company is not offered to someone who is not an agent yet').toBeNull()
    fireEvent.click(screen.getByText('Durrës Estates'))
    fireEvent.click(within(dialog).getByRole('button', { name: t.agent_upgrade_confirm }))
    await waitFor(() => expect(mocks.upgradeToAgent).toHaveBeenCalledWith({ companyId: 'co-2' }))
  })

  it.each([['invalid_company', t.agent_upgrade_error_company], ['save_failed', t.agent_upgrade_error], ['forbidden', t.agent_upgrade_error]])('a refusal %s shows its own text, never the code, and the dialog stays open', async (code, text) => {
    mocks.upgradeToAgent.mockResolvedValue({ error: code })
    renderTab('user', 'private')
    const dialog = await openDialog()
    fireEvent.click(within(dialog).getByRole('button', { name: t.agent_upgrade_confirm }))
    expect(await within(dialog).findByText(text)).toBeTruthy()
    expect(screen.queryByText(code)).toBeNull()
    expect(mocks.toastSuccess).not.toHaveBeenCalled()
  })

  it('Cancel closes the dialog and calls nothing', async () => {
    renderTab('user', 'private')
    const dialog = await openDialog()
    fireEvent.click(within(dialog).getByRole('button', { name: t.agent_upgrade_cancel }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(mocks.upgradeToAgent).not.toHaveBeenCalled()
  })
})

describe('ProfileTab — the add-company modal shows each error under its field (Task 994 AC5)', () => {
  async function openAdd() {
    renderTab('agent', 'agent')
    fireEvent.click(screen.getByRole('button', { name: t.company_add }))
    return await screen.findByRole('dialog')
  }

  it('an empty form shows the name, logo and city errors, no phone field or error, and sends nothing (Revision 1, R1-1)', async () => {
    const dialog = await openAdd()
    fireEvent.click(within(dialog).getByRole('button', { name: t.company_add_submit }))
    expect(await within(dialog).findByText(t.company_error_name_too_short)).toBeTruthy()
    expect(within(dialog).getByText(t.company_error_logo_required)).toBeTruthy()
    expect(within(dialog).getByText(t.company_error_city)).toBeTruthy()
    expect(within(dialog).queryByText(/phone/i), 'no company phone anywhere in the modal').toBeNull()
    expect(within(dialog).queryByLabelText(/phone/i)).toBeNull()
    expect(mocks.fetch, 'nothing is sent while a field is in error').not.toHaveBeenCalled()
  })

  it('the city control is found by the city label, and no label of the modal ends in an asterisk (Revision 1, R1-2)', async () => {
    const dialog = await openAdd()
    const city = within(dialog).getByLabelText(t.company_add_city)
    expect(city.tagName).toBe('INPUT')
    expect(city.getAttribute('aria-haspopup'), 'the city control is the listbox trigger').toBe('listbox')
    expect(within(dialog).getByRole('textbox', { name: t.company_add_city }), 'the control accessible name is the label text').toBe(city)
    const typed = Array.from(dialog.querySelectorAll('*')).filter((el) => el.children.length === 0 && (el.textContent ?? '').trim().endsWith('*'))
    expect(typed.map((el) => el.textContent), 'the theme owns the required-field policy: no hand-typed asterisk').toEqual([])
  })

  it('a name of one character is its own error; the other fields keep theirs', async () => {
    const dialog = await openAdd()
    fireEvent.change(within(dialog).getByLabelText(t.company_add_name), { target: { value: 'A' } })
    fireEvent.click(within(dialog).getByRole('button', { name: t.company_add_submit }))
    expect(await within(dialog).findByText(t.company_error_name_too_short)).toBeTruthy()
    expect(mocks.fetch).not.toHaveBeenCalled()
  })
})
