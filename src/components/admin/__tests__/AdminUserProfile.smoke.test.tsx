/**
 * AdminUserProfile — RTL smoke test (Task 893, R11 / T1–T9)
 *
 * Renders the REAL container (which renders `AdminUserProfileView`, `AdminUserProfileDialogsView` and the
 * avatar field) with the fixture users and the real `en` messages, and asserts on observable behavior:
 *   T1  edit a first name and save → `updateUserProfileFull(id, …)` with the new name and the unchanged fields;
 *       the `save_success` toast (and the server-error variant: banner + `save_error` toast).
 *   T2  status blocked with an empty reason → validation message, no action; with a reason and a picked date →
 *       the payload carries `status: 'blocked'`, the reason and `suspendedUntil: 'YYYY-MM-DD'`.
 *   T3  deactivate: confirm is disabled for a blank reason; with a reason → `deactivateUser(id, reason)`.
 *   T4  delete: the dialog opens first; confirm waits for the typed word DELETE (R144) → `hardDeleteUser(id)` →
 *       `router.push('/admin/users')`; cancel → no call.
 *   T5  clear a history row → `clearHistoryRow('user_change_log', id, rowId)`; `{ cleared: 0 }` → `toast.info`.
 *   T6  edit a field, click back → the unsaved dialog; "stay" keeps the page and navigates nowhere.
 *   T7  create with an invalid email → inline email error, no `createAdminUser` call.
 *   T8  a non-admin sees no deactivate/delete actions, and the account-type select is disabled.
 *   T9  every edit control is reachable by its label.
 *   T10 (revision 1, R17 / O84-8) a status-only change enables Save and sends the new status; T10b choosing the
 *       stored status again leaves the form clean (Save disabled).
 *   T12 (Task 923 R177) a city-only change enables Save and sends the new city; T12b choosing the stored city
 *       again leaves the form clean (Save disabled).
 *
 * Planted-violation proofs (transcripts in docs/sessions/evidence/task893/):
 *   P1 — drop the blank-reason check on the deactivate confirm → T3 fails.
 *   P2 — call `hardDeleteUser` without opening the dialog → T4 (cancel still deletes) fails.
 *   P5 — remove the label association from the first-name input → T9 fails.
 *   P6 — restore `FIELD_OPTIONS.status` to `{}` → T10 fails.
 *   P7 — restore `FIELD_OPTIONS.locationId` to `{ shouldValidate: true }` → T12 and T12b fail.
 */

import fs from 'fs'
import path from 'path'
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { MantineProvider } from '@mantine/core'
import { format } from 'date-fns'
import { theme } from '@/design-system/mantine/theme'
import messages from '../../../../messages/en.json'
import {
  FIXTURE_CHANGE_LOG,
  FIXTURE_CITIES,
  FIXTURE_PROFILE_USER_AGENT,
  FIXTURE_PROFILE_USER_BLOCKED,
  FIXTURE_PROFILE_USER_PRIVATE,
  FIXTURE_REGIONS,
  FIXTURE_STATUS_HISTORY,
} from '@/stories/fixtures/admin.fixtures'
import { AdminUserProfile } from '../AdminUserProfile'
import type { UserWithLocation } from '../AdminUserProfileView'
import type { UserChangeLog } from '@/types/database'
import { displayWebsite } from '@/lib/security/safeUrl'
import itMessages from '../../../../messages/it.json'
import sqMessages from '../../../../messages/sq.json'
import ukMessages from '../../../../messages/uk.json'

// ── Server actions, toast and router mocks ────────────────────────────────────

const mockUpdate = vi.fn()
const mockDeactivate = vi.fn()
const mockReactivate = vi.fn()
const mockHardDelete = vi.fn()
const mockCreate = vi.fn()
const mockToggleVerified = vi.fn()
vi.mock('@/modules/admin/actions', () => ({
  toggleUserVerified: (...args: unknown[]) => mockToggleVerified(...args),
  updateUserProfileFull: (...args: unknown[]) => mockUpdate(...args),
  deactivateUser: (...args: unknown[]) => mockDeactivate(...args),
  reactivateUser: (...args: unknown[]) => mockReactivate(...args),
  hardDeleteUser: (...args: unknown[]) => mockHardDelete(...args),
  createAdminUser: (...args: unknown[]) => mockCreate(...args),
  addLocation: vi.fn(),
  approveLocationRequest: vi.fn(),
  rejectLocationRequest: vi.fn(),
  removeUserAvatar: vi.fn(),
}))

// Task 994: the admin form picks an agent's company from the listed companies
const LISTED_COMPANIES = [{ id: 'co-001', name: 'Tirana Real Estate Group' }, { id: 'co-002', name: 'Durrës Homes' }]
vi.mock('@/modules/companies/hooks/useCompanies', () => ({
  useCompanies: () => ({ companies: LISTED_COMPANIES, loading: false, refetch: vi.fn() }),
}))

const mockClearRow = vi.fn()
const mockClearEntity = vi.fn()
vi.mock('@/modules/admin/actions/clearHistory', () => ({
  clearHistoryRow: (...args: unknown[]) => mockClearRow(...args),
  clearHistoryForEntity: (...args: unknown[]) => mockClearEntity(...args),
}))

const mockToastSuccess = vi.fn()
const mockToastError = vi.fn()
const mockToastInfo = vi.fn()
vi.mock('@/lib/toast', () => ({
  toast: {
    success: (...args: unknown[]) => mockToastSuccess(...args),
    error: (...args: unknown[]) => mockToastError(...args),
    info: (...args: unknown[]) => mockToastInfo(...args),
  },
}))

const mockPush = vi.fn()
const mockRefresh = vi.fn()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush, refresh: mockRefresh }),
  usePathname: () => '/admin/users/usr-001',
  useSearchParams: () => new URLSearchParams(),
}))

const t = messages.admin.user_profile
const USER = FIXTURE_PROFILE_USER_AGENT
const DAY_15 = format(new Date(new Date().getFullYear(), new Date().getMonth(), 15), 'yyyy-MM-dd')

interface RenderOptions {
  user?: UserWithLocation | null
  isAdmin?: boolean
  canClearHistory?: boolean
  canVerify?: boolean
  changeLog?: UserChangeLog[]
}

function renderProfile({ user = USER, isAdmin = true, canClearHistory = true, canVerify = false, changeLog }: RenderOptions = {}) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <MantineProvider theme={theme} env="test">
        <AdminUserProfile
          user={user}
          email={user ? 'arben@example.com' : ''}
          emailConfirmedAt={user ? '2026-01-15T09:00:00Z' : undefined}
          cities={FIXTURE_CITIES}
          regions={FIXTURE_REGIONS}
          changeLog={user ? (changeLog ?? FIXTURE_CHANGE_LOG) : []}
          statusHistory={user ? FIXTURE_STATUS_HISTORY : []}
          isAdmin={isAdmin}
          canClearHistory={canClearHistory}
          canVerify={canVerify}
        />
      </MantineProvider>
    </NextIntlClientProvider>,
  )
}

/** A Mantine `Select` is labelled twice (input + listbox); the control under test is the input. */
/** Task 994: the label of an agent's company select (the free-text field of a developer keeps the asterisk) */
const COMPANY_LABEL = t.fields.company_name.replace(' *', '')

function getSelectInput(label: string): HTMLInputElement {
  const input = screen.getAllByLabelText(label).find(el => el.tagName === 'INPUT')
  if (!input) throw new Error(`no select input labelled "${label}"`)
  return input as HTMLInputElement
}

/** Enters edit mode through the sidebar action. */
function enterEditMode() {
  fireEvent.click(screen.getByRole('button', { name: t.actions.edit_profile }))
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  )
  Element.prototype.scrollIntoView = vi.fn()
  mockUpdate.mockResolvedValue({})
  mockToggleVerified.mockResolvedValue({})
  mockDeactivate.mockResolvedValue({})
  mockReactivate.mockResolvedValue({})
  mockHardDelete.mockResolvedValue({})
  mockCreate.mockResolvedValue({ userId: 'usr-new' })
  mockClearRow.mockResolvedValue({ cleared: 1 })
  mockClearEntity.mockResolvedValue({ cleared: 1 })
})

// Task 1245 R1-10: beside the Reject button the city field of a location request was a few letters wide at 320px. jsdom computes no layout: the rules are read.
describe('AdminUserProfile: the location request on a phone', () => {
  it('[LOC-320] the city field takes the whole width of the card below 640px, and the Reject button the next line', () => {
    renderProfile({ user: { ...USER, location_request: { city: 'Shkodra', region: 'Shkodër' } } as UserWithLocation })
    const card = screen.getByText('Shkodra').closest('.mantine-Alert-root') as HTMLElement
    const field = within(card).getByPlaceholderText(t.placeholders.city_assign)
    let box = field.parentElement as HTMLElement
    while (box.parentElement && !box.parentElement.classList.contains('mantine-Group-root')) box = box.parentElement
    const own = [...box.classList].find((name) => name.startsWith('__m__-'))
    const css = [...document.querySelectorAll('style[data-mantine-styles="inline"]')].map((style) => style.textContent).join('')
    expect(own).toBeTruthy()
    expect(css).toContain(`.${own}{flex:1 0 100%;}`)
    expect(css).toContain(`@media(min-width: 40em){.${own}{flex:1 1 0%;}}`)
    expect(within(card).getByRole('button', { name: t.actions.reject_request }).closest('.mantine-Group-root')).toBe(box.parentElement)
  })
})

describe('AdminUserProfile (T1–T9)', () => {
  it('T1 — edit a first name and save: updateUserProfileFull gets the new name and the unchanged fields', async () => {
    renderProfile()
    enterEditMode()

    fireEvent.change(screen.getByLabelText(t.fields.first_name), { target: { value: 'Besnik' } })
    fireEvent.click(screen.getByRole('button', { name: t.actions.save }))

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    expect(mockUpdate).toHaveBeenCalledWith(
      USER.id,
      expect.objectContaining({
        firstName: 'Besnik',
        lastName: USER.last_name,
        profileType: 'agent',
        phone: USER.phone,
        locationId: 1,
        companyName: USER.company_name,
        // Task 956 AC13: the form holds the website as it is shown, without its scheme (the server stores it as https://…/)
        website: displayWebsite(USER.website),
        status: 'active',
        suspendedUntil: null,
      }),
    )
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith(t.feedback.save_success))
    expect(mockRefresh).toHaveBeenCalled()
  })

  it('T1 (server error) — an unknown code shows the generic translated text in the banner, never the code, and the save_error toast fires', async () => {
    mockUpdate.mockResolvedValue({ error: 'db_down' })
    renderProfile()
    enterEditMode()

    fireEvent.change(screen.getByLabelText(t.fields.first_name), { target: { value: 'Besnik' } })
    fireEvent.click(screen.getByRole('button', { name: t.actions.save }))

    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith(t.feedback.save_error))
    expect((await screen.findByRole('alert')).textContent).toBe(t.feedback.save_error)
    expect(screen.queryByText('db_down')).toBeNull()
  })

  it('T2 — blocked with an empty reason is refused; with a reason and a picked date the payload carries both', async () => {
    renderProfile({ user: FIXTURE_PROFILE_USER_PRIVATE })
    enterEditMode()

    fireEvent.click(getSelectInput(t.sections.account_status))
    fireEvent.click(await screen.findByRole('option', { name: t.statuses.blocked }))

    // The status change alone marks the form dirty (Task 893 R17), so Save is reachable with the reason still empty.
    const reason = screen.getByLabelText(t.fields.block_reason)
    fireEvent.click(screen.getByRole('button', { name: t.actions.save }))

    expect(await screen.findByText(t.validation.block_reason_required)).toBeTruthy()
    expect(mockUpdate).not.toHaveBeenCalled()

    fireEvent.change(reason, { target: { value: 'Spam' } })
    const dateGroup = screen.getByRole('group', { name: t.fields.suspended_until })
    fireEvent.click(dateGroup.querySelector('.mantine-Input-input') as HTMLElement)
    fireEvent.click(document.body.querySelector(`[data-date="${DAY_15}"]`) as HTMLElement)
    fireEvent.click(within(document.body).getByRole('button', { name: 'Apply' }))

    fireEvent.click(screen.getByRole('button', { name: t.actions.save }))
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    expect(mockUpdate).toHaveBeenCalledWith(
      FIXTURE_PROFILE_USER_PRIVATE.id,
      expect.objectContaining({ status: 'blocked', blockReason: 'Spam', suspendedUntil: DAY_15 }),
    )
  })

  it('T10 — a status-only change enables Save and sends the new status (O84-8)', async () => {
    renderProfile({ user: FIXTURE_PROFILE_USER_BLOCKED })
    enterEditMode()
    expect(screen.getByRole('button', { name: t.actions.save })).toBeDisabled()

    fireEvent.click(getSelectInput(t.sections.account_status))
    fireEvent.click(await screen.findByRole('option', { name: t.statuses.active }))

    const save = screen.getByRole('button', { name: t.actions.save })
    expect(save).not.toBeDisabled()
    fireEvent.click(save)

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    expect(mockUpdate).toHaveBeenCalledWith(
      FIXTURE_PROFILE_USER_BLOCKED.id,
      expect.objectContaining({
        status: 'active',
        firstName: FIXTURE_PROFILE_USER_BLOCKED.name,
        lastName: FIXTURE_PROFILE_USER_BLOCKED.last_name,
        phone: FIXTURE_PROFILE_USER_BLOCKED.phone,
        locationId: 1,
      }),
    )
  })

  it('T10b — choosing the stored status again makes the form clean, so Save is disabled', async () => {
    renderProfile()
    enterEditMode()
    const save = () => screen.getByRole('button', { name: t.actions.save })
    expect(save()).toBeDisabled()

    fireEvent.click(getSelectInput(t.sections.account_status))
    fireEvent.click(await screen.findByRole('option', { name: t.statuses.inactive }))
    expect(save()).not.toBeDisabled()

    fireEvent.click(getSelectInput(t.sections.account_status))
    fireEvent.click(await screen.findByRole('option', { name: t.statuses.active }))
    await waitFor(() => expect(save()).toBeDisabled())
  })

  it('T3 — deactivate: confirm is disabled for a blank reason; with a reason it calls deactivateUser(id, reason)', async () => {
    renderProfile()

    fireEvent.click(screen.getByRole('button', { name: t.actions.deactivate_profile }))
    const dialog = await screen.findByRole('dialog')
    const confirm = within(dialog).getByRole('button', { name: t.dialogs.deactivate_confirm })
    expect(confirm).toBeDisabled()

    fireEvent.change(within(dialog).getByLabelText(t.dialogs.deactivate_reason_label), { target: { value: 'Duplicate account' } })
    expect(confirm).not.toBeDisabled()
    fireEvent.click(confirm)

    await waitFor(() => expect(mockDeactivate).toHaveBeenCalledWith(USER.id, 'Duplicate account'))
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith(t.feedback.deactivate_success))
  })

  it('T4 — delete: the dialog opens first; confirm deletes and redirects; cancel deletes nothing', async () => {
    renderProfile()

    fireEvent.click(screen.getByRole('button', { name: t.actions.delete_permanently }))
    let dialog = await screen.findByRole('dialog')
    expect(mockHardDelete).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole('button', { name: t.dialogs.delete_cancel }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(mockHardDelete).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: t.actions.delete_permanently }))
    dialog = await screen.findByRole('dialog')
    // Task 923 R144 (D34): the primary waits until the word DELETE is typed into the dialog's own field
    const primary = within(dialog).getByRole('button', { name: t.dialogs.delete_hard_confirm })
    expect(primary).toBeDisabled()
    fireEvent.change(within(dialog).getByLabelText(t.dialogs.delete_type_confirm), { target: { value: 'DELETE' } })
    expect(primary).not.toBeDisabled()
    fireEvent.click(primary)

    await waitFor(() => expect(mockHardDelete).toHaveBeenCalledWith(USER.id))
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/en/admin/users'))
  })

  it('T5 — clear a history row calls clearHistoryRow; a { cleared: 0 } result shows the no-op info toast', async () => {
    mockClearRow.mockResolvedValue({ cleared: 0 })
    renderProfile()

    fireEvent.click(screen.getAllByRole('button', { name: t.actions.clear_history_row_aria })[0])
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: t.dialogs.clear_confirm }))

    await waitFor(() => expect(mockClearRow).toHaveBeenCalledWith('user_change_log', USER.id, FIXTURE_CHANGE_LOG[0].id))
    await waitFor(() => expect(mockToastInfo).toHaveBeenCalledWith(t.feedback.clear_history_noop))
    expect(mockToastSuccess).not.toHaveBeenCalled()
  })

  it('[BACK] the back button is the shared one of the site', () => {
    renderProfile()
    const back = screen.getByRole('button', { name: t.actions.back_to_users })
    expect(back).toHaveAttribute('data-variant', 'transparent')
    expect(back.querySelector('.lucide-arrow-left')).not.toBeNull()
  })

  it('T6 — a dirty edit and the back button open the unsaved dialog; "stay" keeps the page and navigates nowhere', async () => {
    renderProfile()
    enterEditMode()

    fireEvent.change(screen.getByLabelText(t.fields.first_name), { target: { value: 'Besnik' } })
    fireEvent.click(screen.getByRole('button', { name: t.actions.back_to_users }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(t.dialogs.unsaved_title)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: t.dialogs.unsaved_stay }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(mockPush).not.toHaveBeenCalled()
    expect((screen.getByLabelText(t.fields.first_name) as HTMLInputElement).value).toBe('Besnik')
  })

  it('T7 — create with an invalid email shows the inline email error and never calls createAdminUser', async () => {
    renderProfile({ user: null })

    fireEvent.change(screen.getByLabelText(t.fields.first_name), { target: { value: 'Besnik' } })
    fireEvent.change(screen.getByLabelText(t.fields.last_name), { target: { value: 'Hoxha' } })
    fireEvent.change(screen.getByLabelText(t.fields.email_create), { target: { value: 'not-an-email' } })

    const cityGroup = screen.getByRole('group', { name: t.fields.city })
    fireEvent.click(within(cityGroup).getByRole('textbox'))
    fireEvent.click(await screen.findByRole('option', { name: /Tirana/ }))

    fireEvent.click(screen.getByRole('button', { name: t.actions.create_user }))

    expect(await screen.findByText(t.validation.email_invalid)).toBeTruthy()
    expect(mockCreate).not.toHaveBeenCalled()
  })

  it('T8 — a non-admin sees no deactivate/delete actions, and the account-type select is disabled', () => {
    renderProfile({ isAdmin: false })

    expect(screen.getByRole('button', { name: t.actions.edit_profile })).toBeTruthy()
    expect(screen.queryByRole('button', { name: t.actions.deactivate_profile })).toBeNull()
    expect(screen.queryByRole('button', { name: t.actions.delete_permanently })).toBeNull()

    enterEditMode()
    expect(getSelectInput(t.fields.profile_type.replace(' *', ''))).toBeDisabled()
  })

  it('T9 — every edit control is reachable by its label', () => {
    renderProfile()
    enterEditMode()

    for (const label of [t.fields.first_name, t.fields.last_name, t.fields.city]) {
      expect(screen.getByLabelText(label)).toBeTruthy()
    }
    // Task 1269: the page's label names the field's group and, inside it, the number field itself
    expect(screen.getByRole('textbox', { name: t.fields.phone })).toBeTruthy()
    // Task 994: an agent's company is a pick from the list, and optional (no asterisk)
    expect(getSelectInput(COMPANY_LABEL)).toBeTruthy()
  })

  it('T11 — view mode shows the stored city and its region', () => {
    renderProfile()

    const section = document.getElementById('section-location')
    expect(section).not.toBeNull()
    expect(section?.textContent).toContain('Tirana')
    expect(section?.textContent).toContain('Qarku i Tiranës')
  })

  it('T12 — a city-only change enables Save and sends the new city (Task 923 R177)', async () => {
    renderProfile()
    enterEditMode()
    const save = () => screen.getByRole('button', { name: t.actions.save })
    expect(save()).toBeDisabled()

    const cityGroup = screen.getByRole('group', { name: t.fields.city })
    fireEvent.click(within(cityGroup).getByRole('textbox'))
    fireEvent.click(await screen.findByRole('option', { name: /Vlorë/ }))

    expect(save()).not.toBeDisabled()
    fireEvent.click(save())

    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    expect(mockUpdate).toHaveBeenCalledWith(
      USER.id,
      expect.objectContaining({ locationId: 3, firstName: USER.name, lastName: USER.last_name }),
    )
  })

  it('T12b — choosing the stored city again makes the form clean, so Save is disabled', async () => {
    renderProfile()
    enterEditMode()
    const save = () => screen.getByRole('button', { name: t.actions.save })

    const cityGroup = screen.getByRole('group', { name: t.fields.city })
    fireEvent.click(within(cityGroup).getByRole('textbox'))
    fireEvent.click(await screen.findByRole('option', { name: /Vlorë/ }))
    expect(save()).not.toBeDisabled()

    fireEvent.click(within(cityGroup).getByRole('textbox'))
    fireEvent.click(await screen.findByRole('option', { name: /Tirana/ }))
    await waitFor(() => expect(save()).toBeDisabled())
  })
})

// Task 953 (incompatible-library): the profile form reads the account type, the status and the phone with react-hook-form; the fields they drive must behave the same
// after the reads moved to `useWatch`.
describe('AdminUserProfile — fields driven by watched values (Task 953)', () => {
  it('a business account shows the company fields; switching it to private hides them and saves them empty', async () => {
    renderProfile()
    enterEditMode()
    expect(getSelectInput(COMPANY_LABEL)).toBeTruthy()

    fireEvent.click(getSelectInput(t.fields.profile_type.replace(' *', '')))
    fireEvent.click(await screen.findByRole('option', { name: t.profile_types.private }))
    await waitFor(() => expect(screen.queryByLabelText(COMPANY_LABEL)).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: t.actions.save }))
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    expect(mockUpdate).toHaveBeenCalledWith(
      USER.id,
      expect.objectContaining({ profileType: 'private', companyName: undefined, website: '', position: '' }),
    )
  })

  it('moving a blocked account to active saves an empty block reason', async () => {
    renderProfile({ user: FIXTURE_PROFILE_USER_BLOCKED })
    enterEditMode()
    fireEvent.click(getSelectInput(t.sections.account_status))
    fireEvent.click(await screen.findByRole('option', { name: t.statuses.active }))
    fireEvent.click(screen.getByRole('button', { name: t.actions.save }))
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    expect(mockUpdate).toHaveBeenCalledWith(FIXTURE_PROFILE_USER_BLOCKED.id, expect.objectContaining({ status: 'active', blockReason: '' }))
  })
})

// ── Task 956 AC13: the website line shows no scheme ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// The website is typed and shown as a host (`lero.al`); the scheme stays in the href of the link and in the database (normalizeWebsite stores `https://lero.al/`).
describe('AdminUserProfile — the website line shows no scheme (Task 956 AC13)', () => {
  const STORED = { ...FIXTURE_PROFILE_USER_AGENT, website: 'https://lero.al/' }
  const websiteRow = () => document.querySelector('label[for="admin-user-website"]')?.closest('.mantine-Grid-root') as HTMLElement

  it('view mode: the stored https://lero.al/ is shown as lero.al, the link goes to https://lero.al/, and no text of the row has a scheme', () => {
    renderProfile({ user: STORED })
    const link = screen.getByRole('link', { name: 'lero.al' })
    expect(link.textContent).toBe('lero.al')
    expect(link.getAttribute('href')).toBe('https://lero.al/')
    expect(websiteRow(), 'the website row exists').toBeTruthy()
    expect(websiteRow().textContent).not.toMatch(/https?:/i)
    expect(websiteRow().textContent).toContain('lero.al')
  })

  it('edit mode: the field holds lero.al, its placeholder has no scheme, and no text of the row has a scheme', () => {
    renderProfile({ user: STORED })
    enterEditMode()
    const field = screen.getByLabelText(t.fields.website) as HTMLInputElement
    expect(field.value).toBe('lero.al')
    expect(field.placeholder).toBe(t.placeholders.website)
    expect(field.placeholder).not.toMatch(/https?:/i)
    expect(websiteRow().textContent).not.toMatch(/https?:/i)
    expect(websiteRow().querySelectorAll('a'), 'no link in edit mode').toHaveLength(0)
  })

  it('the placeholder of the empty field has no scheme in any locale and is a host', () => {
    for (const [locale, bundle] of Object.entries({ en: messages, it: itMessages, sq: sqMessages, uk: ukMessages })) {
      const placeholder = bundle.admin.user_profile.placeholders.website
      expect(placeholder, locale).not.toMatch(/https?:|:\/\//i)
      expect(placeholder, `${locale}: a host`).toMatch(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/)
    }
  })

  it('saving the profile without touching the field sends lero.al (what the form shows): the server stores the same https://lero.al/ again', async () => {
    renderProfile({ user: STORED })
    enterEditMode()
    fireEvent.change(screen.getByLabelText(t.fields.first_name), { target: { value: 'Besnik' } })
    fireEvent.click(screen.getByRole('button', { name: t.actions.save }))
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    expect(mockUpdate.mock.calls[0][1]).toMatchObject({ website: 'lero.al' })
  })

  it('after a save of a typed address with its scheme, the field shows the host again', async () => {
    renderProfile({ user: STORED })
    enterEditMode()
    fireEvent.change(screen.getByLabelText(t.fields.website), { target: { value: 'http://lero.al/team' } })
    fireEvent.click(screen.getByRole('button', { name: t.actions.save }))
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith(t.feedback.save_success))
    enterEditMode()
    expect((screen.getByLabelText(t.fields.website) as HTMLInputElement).value).toBe('lero.al/team')
  })

  it('a stored value that is not a link is shown as text and is not a link', () => {
    renderProfile({ user: { ...FIXTURE_PROFILE_USER_AGENT, website: 'javascript:alert(1)' } })
    expect(screen.queryByRole('link', { name: /javascript/ })).toBeNull()
    expect(websiteRow().textContent).toContain('javascript:alert(1)')
  })

  it('a stored http address is shown as a host too, and its link keeps the address', () => {
    renderProfile({ user: { ...FIXTURE_PROFILE_USER_AGENT, website: 'http://old.example/' } })
    expect(websiteRow().textContent).not.toMatch(/https?:/i)
    expect(screen.getByRole('link', { name: 'old.example' }).getAttribute('href')).toBe('http://old.example/')
  })
})

// ── Task 956 AC14: the save banner never shows a raw code ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Every code `updateUserProfileFull` and `createAdminUser` return (read from src/modules/admin/actions/index.ts, the two functions, 2026-11-15) has a translated text; an unknown code shows the generic one.
describe('AdminUserProfile — every code of the two profile actions is translated in the banner (Task 956 AC14)', () => {
  const source = fs.readFileSync(path.resolve(process.cwd(), 'src/modules/admin/actions/index.ts'), 'utf8')
  const between = (from: string, to: string) => source.slice(source.indexOf(from), source.indexOf(to))
  const updateSource = between('export async function updateUserProfileFull(', 'export async function createAdminUser(')
  const createSource = between('export async function createAdminUser(', 'export async function deactivateUser(')
  const literalCodes = (text: string) => [...text.matchAll(/return \{ error: '([A-Za-z_]+)' \}/g)].map((m) => m[1])

  /** the codes updateUserProfileFull returns; 'Forbidden' and 'Unauthorized' also come from `{ error: viewer.reason === 'lookup_failed' ? 'Forbidden' : 'Unauthorized' }` */
  const UPDATE_CODES = ['Forbidden', 'Unauthorized', 'invalid_phone', 'name_too_long', 'invalid_status', 'invalid_suspension', 'invalid_website', 'company_name_too_long', 'invalid_company', 'position_too_long', 'update_failed', 'access_sync_failed']
  /** the codes createAdminUser returns */
  const CREATE_CODES = ['invalid_phone', 'name_too_long', 'forbidden', 'invalid_website', 'company_name_too_long', 'invalid_company', 'position_too_long', 'email_already_exists', 'create_failed', 'create_profile_failed']
  const sav = t.save_errors
  /** the translated text each code must show */
  const TEXT: Record<string, string> = {
    Forbidden: sav.forbidden, forbidden: sav.forbidden, Unauthorized: sav.unauthorized,
    invalid_phone: sav.invalid_phone, name_too_long: t.validation.name_too_long, invalid_status: sav.invalid_status, invalid_suspension: sav.invalid_suspension,
    invalid_website: sav.invalid_website, company_name_too_long: t.validation.company_name_too_long, invalid_company: sav.invalid_company, position_too_long: t.validation.position_too_long,
    update_failed: sav.update_failed, access_sync_failed: sav.access_sync_failed,
    email_already_exists: sav.email_already_exists, create_failed: sav.create_failed, create_profile_failed: sav.create_profile_failed,
  }

  it('the lists name every code the two functions return (a new code in the source fails here until it is translated)', () => {
    expect(updateSource.length, 'updateUserProfileFull was found in the source').toBeGreaterThan(1000)
    expect(createSource.length, 'createAdminUser was found in the source').toBeGreaterThan(1000)
    for (const code of literalCodes(updateSource)) expect(UPDATE_CODES, `updateUserProfileFull returns '${code}'`).toContain(code)
    for (const code of literalCodes(createSource)) expect(CREATE_CODES, `createAdminUser returns '${code}'`).toContain(code)
    for (const code of UPDATE_CODES) expect(updateSource, `updateUserProfileFull returns '${code}'`).toContain(`'${code}'`)
    for (const code of CREATE_CODES) expect(createSource, `createAdminUser returns '${code}'`).toContain(`'${code}'`)
    expect(new Set([...UPDATE_CODES, ...CREATE_CODES]).size).toBe(Object.keys(TEXT).length)
  })

  it.each([['en', messages], ['it', itMessages], ['sq', sqMessages], ['uk', ukMessages]])('%s: every code has a text of its own that is not the code', (_locale, bundle) => {
    const u = bundle.admin.user_profile
    const texts: Record<string, string> = {
      Forbidden: u.save_errors.forbidden, forbidden: u.save_errors.forbidden, Unauthorized: u.save_errors.unauthorized,
      invalid_phone: u.save_errors.invalid_phone, name_too_long: u.validation.name_too_long, invalid_status: u.save_errors.invalid_status, invalid_suspension: u.save_errors.invalid_suspension,
      invalid_website: u.save_errors.invalid_website, company_name_too_long: u.validation.company_name_too_long, invalid_company: u.save_errors.invalid_company, position_too_long: u.validation.position_too_long,
      update_failed: u.save_errors.update_failed, access_sync_failed: u.save_errors.access_sync_failed,
      email_already_exists: u.save_errors.email_already_exists, create_failed: u.save_errors.create_failed, create_profile_failed: u.save_errors.create_profile_failed,
    }
    for (const [code, text] of Object.entries(texts)) {
      expect(typeof text, `${code}`).toBe('string')
      expect(text.trim().length, `${code}`).toBeGreaterThan(5)
      expect(text, `${code}: not the raw code`).not.toBe(code)
      expect(text, `${code}: no scheme in a message`).not.toMatch(/https?:/i)
    }
  })

  it.each(UPDATE_CODES)('updateUserProfileFull answers %s: the banner shows its translated text, never the code', async (code) => {
    mockUpdate.mockResolvedValue({ error: code })
    renderProfile()
    enterEditMode()
    fireEvent.change(screen.getByLabelText(t.fields.first_name), { target: { value: 'Besnik' } })
    fireEvent.click(screen.getByRole('button', { name: t.actions.save }))
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    expect((await screen.findByRole('alert')).textContent).toBe(TEXT[code])
    expect(screen.queryByText(code), 'never the raw code').toBeNull()
    expect(mockToastSuccess).not.toHaveBeenCalled()
  })

  /** the create form, filled so that handleCreate reaches the server action */
  async function fillCreateForm() {
    fireEvent.change(screen.getByLabelText(t.fields.first_name), { target: { value: 'Besnik' } })
    fireEvent.change(screen.getByLabelText(t.fields.last_name), { target: { value: 'Hoxha' } })
    fireEvent.change(screen.getByLabelText(t.fields.email_create), { target: { value: 'besnik@example.com' } })
    // the national part of the main phone: the first `type="tel"` input
    fireEvent.change(document.querySelector('input[type="tel"]') as HTMLInputElement, { target: { value: '691234567' } })
    const cityGroup = screen.getByRole('group', { name: t.fields.city })
    fireEvent.click(within(cityGroup).getByRole('textbox'))
    fireEvent.click(await screen.findByRole('option', { name: /Tirana/ }))
  }

  it.each(CREATE_CODES)('createAdminUser answers %s: the banner shows its translated text, never the code', async (code) => {
    mockCreate.mockResolvedValue({ error: code })
    renderProfile({ user: null })
    await fillCreateForm()
    fireEvent.click(screen.getByRole('button', { name: t.actions.create_user }))
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    // the create form has another alert of its own: the banner is the one that carries the text
    expect((await screen.findAllByRole('alert')).map((alert) => alert.textContent)).toContain(TEXT[code])
    expect(screen.queryByText(code), 'never the raw code').toBeNull()
    expect(mockPush).not.toHaveBeenCalled()
  })

  it('an unknown code shows the generic translated text when a profile is created', async () => {
    mockCreate.mockResolvedValue({ error: 'db_down' })
    renderProfile({ user: null })
    await fillCreateForm()
    fireEvent.click(screen.getByRole('button', { name: t.actions.create_user }))
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1))
    expect((await screen.findAllByRole('alert')).map((alert) => alert.textContent)).toContain(t.feedback.save_error)
    expect(screen.queryByText('db_down')).toBeNull()
  })
})

// Task 957 (AC12, O957-3): the `#public_id` line is the canonical copy control and copies the account's UUID (the Cloudinary folder name)
describe('AdminUserProfile: the account ID (Task 957, O957-3)', () => {
  const writeText = vi.fn()
  beforeEach(() => {
    writeText.mockReset()
    writeText.mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  })

  it('the control shows #<public_id>, has an accessible name, and writes user.id (not the number) to the clipboard', () => {
    renderProfile()
    const control = screen.getByRole('button', { name: t.header.copy_account_id })
    expect(control.textContent).toContain(`#${USER.public_id}`)
    expect(control.getAttribute('title')).toBe(USER.id)
    fireEvent.click(control)
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith(USER.id)
    expect(screen.getByRole('button', { name: t.header.account_id_copied })).toBeTruthy()
  })

  it('a profile with no public number shows no copy control', () => {
    renderProfile({ user: { ...USER, public_id: null } as unknown as UserWithLocation })
    expect(screen.queryByRole('button', { name: t.header.copy_account_id })).toBeNull()
  })

  it('every locale has the two labels, and the users search hint names the account ID', () => {
    for (const [locale, m] of [['en', messages], ['sq', sqMessages], ['it', itMessages], ['uk', ukMessages]] as const) {
      const header = (m as typeof messages).admin.user_profile.header
      expect(header.copy_account_id.length, `${locale} copy label`).toBeGreaterThan(3)
      expect(header.account_id_copied.length, `${locale} copied label`).toBeGreaterThan(3)
      expect((m as typeof messages).admin.users.search_placeholder, `${locale} hint`).toMatch(/ID/)
    }
    expect(messages.admin.users.search_placeholder).toBe('Search by name, phone, company or account ID...')
  })
})

// ── Task 998 AC7: the profile verifies and removes the mark ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// The button's labels are the existing `admin.users.verify` and `admin.users.revoke_verify` (the table's own titles); the answers are handled as the table handles them.
describe('AdminUserProfile — verify and remove verification (Task 998 AC7)', () => {
  const u = messages.admin.users
  const UNVERIFIED = { ...FIXTURE_PROFILE_USER_AGENT, is_verified: false } as UserWithLocation
  const VERIFIED = { ...FIXTURE_PROFILE_USER_AGENT, is_verified: true } as UserWithLocation
  const verifyButton = () => screen.getByRole('button', { name: u.verify })
  const revokeButton = () => screen.getByRole('button', { name: u.revoke_verify })
  const roleStatusSection = () => screen.getByRole('heading', { name: t.sections.role_status }).closest('.mantine-Paper-root') as HTMLElement

  it('view mode, unverified account: "Verify" calls toggleUserVerified(id, true), shows the success toast and refreshes', async () => {
    renderProfile({ user: UNVERIFIED, canVerify: true })
    fireEvent.click(verifyButton())
    await waitFor(() => expect(mockToggleVerified).toHaveBeenCalledWith(UNVERIFIED.id, true))
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith(u.verify_success))
    expect(mockRefresh).toHaveBeenCalledTimes(1)
    expect(mockToastError).not.toHaveBeenCalled()
    expect(mockUpdate).not.toHaveBeenCalled()
  })

  it('view mode, verified account: the button reads the remove label and calls toggleUserVerified(id, false)', async () => {
    renderProfile({ user: VERIFIED, canVerify: true })
    expect(screen.queryByRole('button', { name: u.verify })).toBeNull()
    fireEvent.click(revokeButton())
    await waitFor(() => expect(mockToggleVerified).toHaveBeenCalledWith(VERIFIED.id, false))
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith(u.revoke_success))
    expect(mockRefresh).toHaveBeenCalledTimes(1)
  })

  it('the button sits after "Edit profile" in the view-mode actions', () => {
    renderProfile({ user: UNVERIFIED, canVerify: true })
    const edit = screen.getByRole('button', { name: t.actions.edit_profile })
    expect(edit.compareDocumentPosition(verifyButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(edit.closest('.mantine-Paper-root')).toBe(verifyButton().closest('.mantine-Paper-root'))
  })

  it.each([
    ['forbidden', u.verify_forbidden],
    ['update_failed', u.verify_error],
    ['validation', u.verify_error],
    ['db_down', u.verify_error],
  ])('the answer { error: "%s" } shows its error toast, no success and no refresh, and the button is usable again', async (code, text) => {
    mockToggleVerified.mockResolvedValue({ error: code })
    renderProfile({ user: UNVERIFIED, canVerify: true })
    fireEvent.click(verifyButton())
    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith(text))
    expect(mockToastSuccess).not.toHaveBeenCalled()
    expect(mockRefresh).not.toHaveBeenCalled()
    await waitFor(() => expect(verifyButton()).not.toBeDisabled())
  })

  it('a throw shows the verify_error toast, no success and no refresh, and the button is usable again', async () => {
    mockToggleVerified.mockRejectedValue(new Error('forbidden'))
    renderProfile({ user: UNVERIFIED, canVerify: true })
    fireEvent.click(verifyButton())
    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith(u.verify_error))
    expect(mockToastSuccess).not.toHaveBeenCalled()
    expect(mockRefresh).not.toHaveBeenCalled()
    await waitFor(() => expect(verifyButton()).not.toBeDisabled())
  })

  it('the button shows its loading state while the action is in flight', async () => {
    let resolveAction!: () => void
    mockToggleVerified.mockReturnValue(new Promise<{ error?: string }>((res) => { resolveAction = () => res({}) }))
    renderProfile({ user: UNVERIFIED, canVerify: true })
    fireEvent.click(verifyButton())
    await waitFor(() => expect(verifyButton()).toBeDisabled())
    resolveAction()
    await waitFor(() => expect(mockToastSuccess).toHaveBeenCalledWith(u.verify_success))
    await waitFor(() => expect(verifyButton()).not.toBeDisabled())
  })

  it.each([
    ['unverified', UNVERIFIED, u.verify, true],
    ['verified', VERIFIED, u.revoke_verify, false],
  ] as const)('edit mode, %s account: the button is in "Role & Status", acts at once outside the form, and an unsaved name stays in its field', async (_name, account, label, next) => {
    renderProfile({ user: account, canVerify: true })
    enterEditMode()
    fireEvent.change(screen.getByLabelText(t.fields.first_name), { target: { value: 'Besnik' } })

    const button = within(roleStatusSection()).getByRole('button', { name: label })
    expect(screen.getAllByRole('button', { name: label })).toHaveLength(1)
    fireEvent.click(button)

    await waitFor(() => expect(mockToggleVerified).toHaveBeenCalledWith(account.id, next))
    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1))
    expect(mockUpdate).not.toHaveBeenCalled()
    expect((screen.getByLabelText(t.fields.first_name) as HTMLInputElement).value).toBe('Besnik')
    expect(screen.getByRole('button', { name: t.actions.save })).not.toBeDisabled()
  })

  it('edit mode shows the same error toast for a refusal and keeps the unsaved name', async () => {
    mockToggleVerified.mockResolvedValue({ error: 'forbidden' })
    renderProfile({ user: UNVERIFIED, canVerify: true })
    enterEditMode()
    fireEvent.change(screen.getByLabelText(t.fields.first_name), { target: { value: 'Besnik' } })
    fireEvent.click(within(roleStatusSection()).getByRole('button', { name: u.verify }))
    await waitFor(() => expect(mockToastError).toHaveBeenCalledWith(u.verify_forbidden))
    expect(mockRefresh).not.toHaveBeenCalled()
    expect((screen.getByLabelText(t.fields.first_name) as HTMLInputElement).value).toBe('Besnik')
  })

  it.each([['unverified', UNVERIFIED], ['verified', VERIFIED]] as const)('without canVerify, a %s account has no verify button in view or in edit mode', (_name, account) => {
    renderProfile({ user: account, canVerify: false })
    expect(screen.queryByRole('button', { name: u.verify })).toBeNull()
    expect(screen.queryByRole('button', { name: u.revoke_verify })).toBeNull()
    enterEditMode()
    expect(screen.queryByRole('button', { name: u.verify })).toBeNull()
    expect(screen.queryByRole('button', { name: u.revoke_verify })).toBeNull()
  })

  it('create mode has no verify button even with canVerify', () => {
    renderProfile({ user: null, canVerify: true })
    expect(screen.queryByRole('button', { name: u.verify })).toBeNull()
    expect(screen.queryByRole('button', { name: u.revoke_verify })).toBeNull()
  })

  it.each([['en', messages], ['it', itMessages], ['sq', sqMessages], ['uk', ukMessages]])('%s: the two refusal texts and the notification texts exist and differ', (_locale, bundle) => {
    const b = bundle as typeof messages
    const texts = [b.admin.users.verify_forbidden, b.admin.users.verify_error, b.notifications.agent_verified_title, b.notifications.agent_verified_body]
    for (const text of texts) expect(typeof text === 'string' && text.trim().length > 5).toBe(true)
    expect(new Set(texts).size).toBe(texts.length)
  })
})

// ── Task 998 AC8: the history names the field ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe('AdminUserProfile — the change history names the field (Task 998 AC8)', () => {
  const h = (messages.admin.user_profile as unknown as { history: { verification: string; verified: string; not_verified: string } }).history
  const accountType = t.fields.profile_type.replace(' *', '')
  const row = (id: string, field: string, from: string, to: string): UserChangeLog => ({
    id, user_id: USER.id, changed_by: 'usr-admin', field_name: field, old_value: from, new_value: to, changed_at: '2026-03-06T10:00:00Z',
  })
  const LOG = [
    row('chg-v1', 'is_verified', 'false', 'true'),
    row('chg-v2', 'is_verified', 'true', 'false'),
    row('chg-p1', 'profile_type', 'private', 'agent'),
  ]
  /** the text of every history line: the lines that carry an arrow */
  const lines = () => [...document.querySelectorAll('p')].map((p) => p.textContent ?? '').filter((text) => text.includes(' → '))

  it('an is_verified row reads "Verification: Not verified → Verified", the removal the reverse, and never the raw values', () => {
    renderProfile({ changeLog: LOG })
    expect(lines().some((l) => l.includes(`${h.verification}: ${h.not_verified} → ${h.verified}`))).toBe(true)
    expect(lines().some((l) => l.includes(`${h.verification}: ${h.verified} → ${h.not_verified}`))).toBe(true)
    expect(lines().some((l) => /\b(true|false)\b/.test(l))).toBe(false)
  })

  it('a profile_type row keeps its labels under "Account type"', () => {
    renderProfile({ changeLog: LOG })
    expect(lines().some((l) => l.includes(`${accountType}: ${t.profile_types.private} → ${t.profile_types.agent}`))).toBe(true)
  })

  it('the change-history section is titled "Change history" and holds a verification row (O998-1)', () => {
    renderProfile({ changeLog: LOG })
    const heading = screen.getByRole('heading', { name: 'Change history' })
    const section = heading.closest('.mantine-Paper-root') as HTMLElement
    expect(section).not.toBeNull()
    const sectionLines = [...section.querySelectorAll('p')].map((p) => p.textContent ?? '')
    expect(sectionLines.some((l) => l.includes(`${h.verification}: ${h.not_verified} → ${h.verified}`))).toBe(true)
  })

  it('the four bundles hold the owner-decided change-history title (O998-1)', () => {
    const title = (bundle: unknown) => (bundle as typeof messages).admin.user_profile.sections.change_log
    expect(title(messages)).toBe('Change history')
    expect(title(sqMessages)).toBe('Historia e ndryshimeve')
    expect(title(ukMessages)).toBe('Історія змін')
    expect(title(itMessages)).toBe('Storico modifiche')
  })

  it('the clear control of each row is kept', () => {
    renderProfile({ changeLog: LOG })
    expect(screen.getAllByRole('button', { name: t.actions.clear_history_row_aria }).length).toBeGreaterThanOrEqual(LOG.length)
  })

  it.each([['en', messages], ['it', itMessages], ['sq', sqMessages], ['uk', ukMessages]])('%s: the three history texts exist and differ', (_locale, bundle) => {
    const history = (bundle.admin.user_profile as unknown as { history: Record<string, string> }).history
    const texts = [history.verification, history.verified, history.not_verified]
    for (const text of texts) expect(typeof text === 'string' && text.trim().length > 2).toBe(true)
    expect(new Set(texts).size).toBe(3)
  })
})

// Task 994 (AC7): an agent's company is optional and one of the list; a developer still names a company in free text
describe('AdminUserProfile — the company of an agent is a pick from the list (Task 994)', () => {
  async function saveWithFirstName() {
    fireEvent.change(screen.getByLabelText(t.fields.first_name), { target: { value: 'Besnik' } })
    fireEvent.click(screen.getByRole('button', { name: t.actions.save }))
  }

  it('an agent without a company saves: no company name is required and none is sent as the company', async () => {
    renderProfile({ user: { ...USER, company_id: null, company_name: '' } })
    enterEditMode()
    await saveWithFirstName()
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    expect(mockUpdate).toHaveBeenCalledWith(USER.id, expect.objectContaining({ profileType: 'agent', companyId: null }))
    expect(screen.queryByText(t.validation.company_name_required)).toBeNull()
  })

  it('an agent saves the listed company that was picked', async () => {
    renderProfile({ user: { ...USER, company_id: null } })
    enterEditMode()
    fireEvent.click(getSelectInput(COMPANY_LABEL))
    fireEvent.click(await screen.findByRole('option', { name: 'Durrës Homes' }))
    await saveWithFirstName()
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledTimes(1))
    expect(mockUpdate).toHaveBeenCalledWith(USER.id, expect.objectContaining({ profileType: 'agent', companyId: 'co-002' }))
  })

  it('the select offers the listed companies only (the options are the list the page read)', async () => {
    renderProfile({ user: { ...USER, company_id: null } })
    enterEditMode()
    fireEvent.click(getSelectInput(COMPANY_LABEL))
    const names = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(names).toEqual(expect.arrayContaining(LISTED_COMPANIES.map((c) => c.name)))
  })

  // Task 1269, owner "fix now" (2026-12-28): the list of the company select had no accessible name
  it('the list of companies is named by the field', async () => {
    renderProfile({ user: { ...USER, company_id: null } })
    enterEditMode()
    fireEvent.click(getSelectInput(COMPANY_LABEL))
    expect(await screen.findByRole('listbox', { name: COMPANY_LABEL })).toBeTruthy()
  })

  it('a developer still names the company in free text: an empty name is refused before anything is sent', async () => {
    renderProfile({ user: { ...USER, role: 'user', user_type: 'developer', company_id: null, company_name: '' } })
    enterEditMode()
    expect(screen.getByLabelText(t.fields.company_name)).toBeTruthy()
    await saveWithFirstName()
    expect(await screen.findByText(t.validation.company_name_required)).toBeTruthy()
    expect(mockUpdate).not.toHaveBeenCalled()
  })
})
