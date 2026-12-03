import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { useRef, useState } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { UserChangeLog } from '@/types/database'
import {
  AdminUserProfileView,
  profileTypeFromUser,
  type AdminUserProfileErrors,
  type AdminUserProfileFormValues,
  type AdminUserProfileMode,
  type UserWithLocation,
} from '@/components/admin/AdminUserProfileView'
import { AdminUserAvatarFieldView } from '@/components/admin/AdminUserAvatarFieldView'
import { displayWebsite } from '@/lib/security/safeUrl'
import { AdminPageFrame } from '@/components/admin/AdminPageFrame'
import { withAdminShell } from '@/stories/_StoryAdminShell'
import { storyT } from '@/stories/_storyI18n'
import {
  FIXTURE_CHANGE_LOG,
  FIXTURE_CITIES,
  FIXTURE_PROFILE_USER,
  FIXTURE_PROFILE_USER_AGENT,
  FIXTURE_PROFILE_USER_BLOCKED,
  FIXTURE_PROFILE_USER_LOCATION_REQUEST,
  FIXTURE_PROFILE_USER_PRIVATE,
  FIXTURE_REGIONS,
  FIXTURE_STATUS_HISTORY,
} from '@/stories/fixtures/admin.fixtures'

// Task 893 (R5) — presentational View of `/admin/users/[id]` and `/admin/users/new` (Container/Presentational
// split of `AdminUserProfile`). GR-3a: CREATE — only the legacy `Admin/AdminUserProfile` Story existed, and it
// rendered the legacy component (retired by this task). The View is props-only: this Story owns the form values in
// local state and every server-bound callback is a no-op. Users, cities, histories and the pre-formatted dates are
// labelled fixture data; the avatar slot renders the real `AdminUserAvatarFieldView` (its own Story covers the
// upload states); validation and error texts come from the product `admin.user_profile` messages.
// Viewport and locale come from the Storybook toolbar.
const meta: Meta<typeof AdminUserProfileView> = {
  title: 'Patterns/Mantine/AdminUserProfileView',
  component: AdminUserProfileView,
  decorators: [withAdminShell],
  parameters: {
    skipCanvas: true,
    layout: 'fullscreen',
    nextjs: { navigation: { pathname: '/en/admin/users/[id]' } },
    docs: {
      description: {
        component:
          'Admin user profile: header card, `MantineFormSection` cards (basic info, contact, location, company, histories) and a sticky sidebar (actions, account status / role and status). The confirmation dialogs are the separate `AdminUserProfileDialogsView`.',
      },
    },
  },
}
export default meta
type Story = StoryObj<typeof AdminUserProfileView>

const FIXTURE_CHANGE_LOG_DATES = { 'chg-001': '05 Mar 2026, 11:00' }
const FIXTURE_STATUS_HISTORY_DATES = { 'sth-001': '10 Apr 2026, 08:45', 'sth-002': '01 May 2026, 16:00' }

// Task 998: an agent whose "Verified" mark is not set, and a change history with one row of each kind (a verification, a removal, an account-type change)
const UNVERIFIED_AGENT = { ...FIXTURE_PROFILE_USER_AGENT, is_verified: false }
const VERIFICATION_LOG: UserChangeLog[] = [
  { id: 'chg-v2', user_id: FIXTURE_PROFILE_USER_AGENT.id, changed_by: 'usr-admin', field_name: 'is_verified', old_value: 'true', new_value: 'false', changed_at: '2026-04-02T09:30:00Z' },
  { id: 'chg-v1', user_id: FIXTURE_PROFILE_USER_AGENT.id, changed_by: 'usr-admin', field_name: 'is_verified', old_value: 'false', new_value: 'true', changed_at: '2026-03-20T14:15:00Z' },
  ...FIXTURE_CHANGE_LOG,
]
const VERIFICATION_LOG_DATES = { ...FIXTURE_CHANGE_LOG_DATES, 'chg-v2': '02 Apr 2026, 09:30', 'chg-v1': '20 Mar 2026, 14:15' }

const localeOf = (globals: Record<string, unknown> | undefined) => (globals?.locale as string) ?? 'en'

function valuesFromUser(user: UserWithLocation | null): AdminUserProfileFormValues {
  if (!user) {
    return {
      firstName: '', lastName: '', profileType: 'private', phone: '', useMainPhone: false, whatsapp: '',
      locationId: undefined as unknown as number, companyName: '', website: '', position: '', yearStarted: undefined,
      status: 'active', blockReason: '', suspendedUntil: null,
    }
  }
  return {
    firstName: user.name ?? '',
    lastName: user.last_name ?? '',
    profileType: profileTypeFromUser(user),
    phone: user.phone ?? '',
    useMainPhone: !!(user.phone && user.phone === user.whatsapp),
    whatsapp: user.whatsapp ?? '',
    locationId: user.location_id ?? (undefined as unknown as number),
    companyName: user.company_name ?? '',
    companyLogoUrl: user.company_logo_url ?? '',
    // as the container builds it: the website is typed and shown as a host, without http:// or https:// (Task 956 AC13)
    website: displayWebsite(user.website),
    position: user.position ?? '',
    yearStarted: user.year_started ?? undefined,
    status: user.status ?? 'active',
    blockReason: user.block_reason ?? '',
    suspendedUntil: user.suspended_until ?? null,
  }
}

interface ProfileDemoProps {
  mode: AdminUserProfileMode
  user: UserWithLocation | null
  isAdmin?: boolean
  canClearHistory?: boolean
  /** The viewer holds `users.verify` and may act on the account: the "Verify" control renders (Task 998). The control flips the stored mark here, as the action and the refresh do in production. */
  canVerify?: boolean
  changeLog?: UserChangeLog[]
  changeLogDates?: Record<string, string>
  errors?: AdminUserProfileErrors
  saveError?: string | null
  saving?: boolean
  isDirty?: boolean
  /** Overrides the values derived from `user` (an edit state that differs from the stored profile). */
  valuesOverride?: Partial<AdminUserProfileFormValues>
  locationRequestLoading?: boolean
}

function ProfileDemo({
  mode,
  user,
  isAdmin = true,
  canClearHistory = true,
  canVerify = false,
  changeLog = FIXTURE_CHANGE_LOG,
  changeLogDates = FIXTURE_CHANGE_LOG_DATES,
  errors = {},
  saveError = null,
  saving = false,
  isDirty = false,
  valuesOverride,
  locationRequestLoading = false,
}: ProfileDemoProps) {
  const [values, setValues] = useState<AdminUserProfileFormValues>({ ...valuesFromUser(user), ...valuesOverride })
  const [phone, setPhone] = useState(user?.phone ?? '')
  const [whatsapp, setWhatsapp] = useState(user?.whatsapp ?? '')
  const [createEmail, setCreateEmail] = useState('')
  const [verified, setVerified] = useState(user?.is_verified ?? false)
  const avatarInputRef = useRef<HTMLInputElement>(null)
  return (
    <AdminPageFrame>
      <AdminUserProfileView
        mode={mode}
        user={user ? { ...user, is_verified: verified } : null}
        email={user ? 'arben@example.com' : ''}
        emailConfirmedAt={user ? '2026-01-15T09:00:00Z' : undefined}
        cities={FIXTURE_CITIES}
        regions={FIXTURE_REGIONS}
        changeLog={mode === 'create' ? [] : changeLog}
        statusHistory={mode === 'create' ? [] : FIXTURE_STATUS_HISTORY}
        isAdmin={isAdmin}
        canClearHistory={canClearHistory}
        canVerify={canVerify}
        verifyLoading={false}
        onToggleVerified={() => setVerified((current) => !current)}
        changeLogDates={changeLogDates}
        statusHistoryDates={FIXTURE_STATUS_HISTORY_DATES}
        suspendedUntilFormatted={user?.suspended_until ? '31 Dec 2026' : null}
        values={values}
        errors={errors}
        onFieldChange={(field, value) => setValues(prev => ({ ...prev, [field]: value }))}
        phoneE164={phone}
        whatsappE164={whatsapp}
        onPhoneChange={v => setPhone(v.e164)}
        onWhatsappChange={v => setWhatsapp(v.e164)}
        createEmail={createEmail}
        createEmailError={null}
        onCreateEmailChange={setCreateEmail}
        saving={saving}
        saveError={saveError}
        isDirty={isDirty}
        avatar={
          <AdminUserAvatarFieldView
            imageUrl={user?.avatar_url ?? null}
            canEdit={mode !== 'view'}
            busy={false}
            showRemove
            showOptionalHint={mode === 'create'}
            error={null}
            inputRef={avatarInputRef}
            onPick={() => {}}
            onFileChange={() => {}}
            onRemove={() => {}}
          />
        }
        locationRequestLoading={locationRequestLoading}
        onApproveLocationRequest={() => {}}
        onRejectLocationRequest={() => {}}
        onBack={() => {}}
        onEdit={() => {}}
        onSave={() => {}}
        onCancel={() => {}}
        onDeactivate={() => {}}
        onReactivate={() => {}}
        onDelete={() => {}}
        onClearHistory={() => {}}
        onClearHistoryRow={() => {}}
      />
    </AdminPageFrame>
  )
}

export const View: Story = { render: () => <ProfileDemo mode="view" user={FIXTURE_PROFILE_USER_PRIVATE} /> }

export const ViewBlocked: Story = { render: () => <ProfileDemo mode="view" user={FIXTURE_PROFILE_USER_BLOCKED} /> }

export const ViewAgent: Story = { render: () => <ProfileDemo mode="view" user={FIXTURE_PROFILE_USER_AGENT} /> }

export const ViewLocationRequest: Story = {
  render: () => <ProfileDemo mode="view" user={FIXTURE_PROFILE_USER_LOCATION_REQUEST} />,
}

export const ViewNoHistoryControls: Story = {
  render: () => <ProfileDemo mode="view" user={FIXTURE_PROFILE_USER_PRIVATE} isAdmin={false} canClearHistory={false} />,
}

// Task 998: the staff control for the "Verified" mark. `ViewVerifiable` and `ViewVerified` are the two labels of the one button (the story's own state flips the mark, as the action and the refresh do);
// `ViewNoVerifyPermission` has no control; `EditVerifiable` has the button in "Role & Status"; `ViewVerificationHistory` has a history row of each kind with its field label.
export const ViewVerifiable: Story = {
  render: () => <ProfileDemo mode="view" user={UNVERIFIED_AGENT} canVerify />,
  play: async ({ canvasElement, globals }) => {
    const canvas = within(canvasElement)
    const locale = localeOf(globals)
    await userEvent.click(await canvas.findByRole('button', { name: storyT(locale, 'admin.users.verify') }))
    await waitFor(() => expect(canvas.getByRole('button', { name: storyT(locale, 'admin.users.revoke_verify') })).toBeTruthy())
    // the Story ends in the state it opened in
    await userEvent.click(canvas.getByRole('button', { name: storyT(locale, 'admin.users.revoke_verify') }))
    await waitFor(() => expect(canvas.getByRole('button', { name: storyT(locale, 'admin.users.verify') })).toBeTruthy())
  },
}

export const ViewVerified: Story = {
  render: () => <ProfileDemo mode="view" user={FIXTURE_PROFILE_USER_AGENT} canVerify />,
  play: async ({ canvasElement, globals }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('button', { name: storyT(localeOf(globals), 'admin.users.revoke_verify') })).toBeTruthy()
  },
}

export const ViewNoVerifyPermission: Story = {
  render: () => <ProfileDemo mode="view" user={UNVERIFIED_AGENT} />,
  play: async ({ canvasElement, globals }) => {
    const canvas = within(canvasElement)
    const locale = localeOf(globals)
    await expect(await canvas.findByRole('button', { name: storyT(locale, 'admin.user_profile.actions.edit_profile') })).toBeTruthy()
    await expect(canvas.queryByRole('button', { name: storyT(locale, 'admin.users.verify') })).toBeNull()
    await expect(canvas.queryByRole('button', { name: storyT(locale, 'admin.users.revoke_verify') })).toBeNull()
  },
}

export const ViewVerificationHistory: Story = {
  render: () => <ProfileDemo mode="view" user={FIXTURE_PROFILE_USER_AGENT} canVerify changeLog={VERIFICATION_LOG} changeLogDates={VERIFICATION_LOG_DATES} />,
}

export const Edit: Story = { render: () => <ProfileDemo mode="edit" user={FIXTURE_PROFILE_USER_PRIVATE} isDirty /> }

export const EditVerifiable: Story = { render: () => <ProfileDemo mode="edit" user={UNVERIFIED_AGENT} canVerify isDirty /> }

// Task 956 AC13: the website line of an agent in edit mode (the field holds the host, its placeholder has no scheme); `ViewAgent` shows it as a link whose text is the host.
export const EditAgent: Story = { render: () => <ProfileDemo mode="edit" user={FIXTURE_PROFILE_USER_AGENT} isDirty /> }

export const EditBlocked: Story = {
  render: () => <ProfileDemo mode="edit" user={FIXTURE_PROFILE_USER_BLOCKED} isDirty />,
}

export const EditErrors: Story = {
  render: (_, context) => {
    const locale = (context?.globals?.locale as string) ?? 'en'
    return (
      <ProfileDemo
        mode="edit"
        user={FIXTURE_PROFILE_USER_AGENT}
        isDirty
        valuesOverride={{ firstName: '', companyName: '', locationId: undefined as unknown as number }}
        errors={{
          firstName: storyT(locale, 'admin.user_profile.validation.firstName_required'),
          locationId: storyT(locale, 'admin.user_profile.validation.location_required'),
          companyName: storyT(locale, 'admin.user_profile.validation.company_name_required'),
        }}
        saveError={storyT(locale, 'admin.user_profile.feedback.save_error')}
      />
    )
  },
}

// `/admin/users/new` renders in the narrower `form` frame (`src/app/[locale]/admin/users/new/page.tsx`); every other export is `/admin/users/[id]`.
export const Create: Story = {
  parameters: { nextjs: { navigation: { pathname: '/en/admin/users/new' } } },
  render: () => <ProfileDemo mode="create" user={null} />,
}

export const Saving: Story = {
  render: () => <ProfileDemo mode="edit" user={FIXTURE_PROFILE_USER} isDirty saving />,
}
