'use client'

import { useState, useMemo, useTransition, useCallback, useEffect, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from '@/lib/toast'
import { CheckCircle2, AlertCircle, Trash2, AlertTriangle } from 'lucide-react'
import { Alert, Box, Button, Flex, Group, Input, Paper, SimpleGrid, Stack, Text, TextInput, useMantineTheme } from '@mantine/core'
import { MantineDeleteConfirmModal, DELETE_CONFIRM_WORD } from '@/design-system/mantine/patterns/MantineDeleteConfirmModal'
import { MantineDialogSection } from '@/design-system/mantine/patterns/MantineDialogSections'
import { MantineDialogFooter } from '@/design-system/mantine/patterns/MantineDialogFooter'
import { MantineModal } from '@/design-system/mantine/patterns/MantineModal'
import { MantineSelect } from '@/design-system/mantine/patterns/MantineSelect'
import { signInWithGoogleIdToken } from '@/lib/auth/browser'
import { emailFromCredential } from '@/lib/auth/googleIdentity'
import { forgetRememberedGoogleAccount } from '@/lib/auth/rememberedGoogleAccount'
import { GoogleSignInButton } from '@/components/auth/GoogleSignInButton'
import { PhoneField } from '@/components/shared/PhoneField'
import type { PhoneFieldValue } from '@/components/shared/PhoneField'
import { validateNationalPhone, parsePhoneValue } from '@/lib/phone'
import { LocationCombobox } from '@/components/shared/LocationCombobox'
import { AdminUserAvatarField } from '@/components/admin/AdminUserAvatarField'
import { useUnsavedChangesGuard } from '@/hooks/useUnsavedChangesGuard'
import {
  updateCabinetProfile,
  deleteOwnAccount,
  getReauthMethod,
} from '@/modules/cabinet/actions'
import { upgradeToAgent } from '@/modules/cabinet/actions/agent'
import type { User } from '@/types/database'
import { useCurrencies } from '@/modules/currency/hooks/useCurrencies'
import { useCompanies } from '@/modules/companies/hooks/useCompanies'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/modules/auth/context/AuthContext'
import { CabinetPasswordSection } from '@/modules/cabinet/components/CabinetPasswordSection'
import { CabinetEmailChangeSection } from '@/modules/cabinet/components/CabinetEmailChangeSection'
import { AgentUpgradeDialogView } from '@/modules/cabinet/components/AgentUpgradeDialogView'
import { CabinetCompanyField } from '@/modules/cabinet/components/CabinetCompanyField'
import { isListedCompanyStatus } from '@/modules/companies/lib/companyStatus'

interface CityOption { id: number; name_al: string; region_id: number | null }
interface RegionOption { id: number; name_al: string }

interface Props {
  profile: User | null
  locale: string
  cities: CityOption[]
  regions: RegionOption[]
  email?: string | null
  onAvatarChange?: (url: string | null) => void
  recentlyViewed?: ReactNode
}

// ── Currency selector — canonical Select fed by DB catalog ───────────────────

function CurrencySelector({ value, onChange, labels, fieldLabel }: {
  value: string
  onChange: (v: string) => void
  labels: Record<string, string>
  fieldLabel: string
}) {
  const { currencies } = useCurrencies()
  const active = useMemo(() => currencies.filter(c => c.is_active), [currencies])
  const options = useMemo(() => active.map(c => ({ value: c.code, label: c.code })), [active])
  const symbols = useMemo(() => new Map(active.map(c => [c.code, c.symbol])), [active])
  return (
    <Stack gap="compact">
      <MantineSelect
        label={fieldLabel}
        data={options}
        value={value}
        onChange={next => { if (next) onChange(next) }}
        allowDeselect={false}
        renderOption={({ option }) => (
          <Group gap="xs" wrap="nowrap">
            <Text size="sm">{option.label}</Text>
            <Text size="xs" c="dimmed">{symbols.get(option.value)}</Text>
          </Group>
        )}
      />
      <Text size="xs" c="dimmed">{labels[value] ?? ''}</Text>
    </Stack>
  )
}

// ── The "Become an agent" dialog: reads the list of companies only while it is open ──

function AgentUpgradeDialog({ onClose, onUpgraded }: { onClose: () => void; onUpgraded: () => void }) {
  const t = useTranslations('cabinet')
  const { companies, loading } = useCompanies()
  const [companyId, setCompanyId] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // a person who is not yet an agent joins only a listed company (the action checks it again)
  const listed = useMemo(() => companies.filter(c => isListedCompanyStatus(c.status)), [companies])

  async function handleConfirm() {
    setError(null)
    setSubmitting(true)
    const result = await upgradeToAgent({ companyId })
    setSubmitting(false)
    if (!result.error) { toast.success(t('agent_upgrade_success')); onUpgraded(); return }
    if (result.error === 'already_agent') { setError(t('agent_upgrade_error_already')); onUpgraded(); return }
    setError(result.error === 'invalid_company' ? t('agent_upgrade_error_company') : t('agent_upgrade_error'))
  }

  return (
    <AgentUpgradeDialogView
      opened
      companies={listed}
      loadingCompanies={loading}
      companyId={companyId}
      onCompanyChange={setCompanyId}
      submitting={submitting}
      error={error}
      onConfirm={handleConfirm}
      onClose={() => { if (!submitting) onClose() }}
    />
  )
}

// ── Main component ────────────────────────────────────────────────────────────

export function ProfileTab({ profile, locale, cities, regions, email, onAvatarChange, recentlyViewed }: Props) {
  const t = useTranslations('cabinet')
  const tc = useTranslations('common')
  const theme = useMantineTheme()
  const router = useRouter()
  const { signOut, refreshUser } = useAuth()
  const [isPending, startTransition] = useTransition()

  // Form state
  const [name, setName] = useState(profile?.name ?? '')
  const [phone, setPhone] = useState<PhoneFieldValue>(() => {
    const p = parsePhoneValue(profile?.phone ?? '')
    return { e164: profile?.phone ?? '', dialCode: p.dialCode, iso2: p.iso2, national: p.national }
  })
  const [whatsapp, setWhatsapp] = useState<PhoneFieldValue>(() => {
    const p = parsePhoneValue(profile?.whatsapp ?? '')
    return { e164: profile?.whatsapp ?? '', dialCode: p.dialCode, iso2: p.iso2, national: p.national }
  })
  const [locationId, setLocationId] = useState<number | null>(profile?.location_id ?? null)
  const [currency, setCurrency] = useState<string>(profile?.preferred_currency ?? 'ALL')
  const [avatarUrl, setAvatarUrl] = useState<string | null>(profile?.avatar_url ?? null)

  // Task 994: the account type is not a form field; a private person presses "Become an agent" (one way), an agent has a company of the list
  const isPrivatePerson = profile?.role === 'user' && profile.user_type === 'private'
  const isAgent = profile?.role === 'agent'
  const [showUpgrade, setShowUpgrade] = useState(false)
  const locationOptions = useMemo(
    () => cities.map(c => ({ ...c, type: regions.find(r => r.id === c.region_id)?.name_al })),
    [cities, regions],
  )

  // How the person proves who they are before the e-mail change and the deletion (Task 923 R80, D54): the current password, or a new Google sign-in for an account with
  // none. Unknown until the server answers (or when it cannot say): the password field shows, and the server refuses anyone it cannot verify.
  const [reauthMethod, setReauthMethod] = useState<'password' | 'google' | null>(null)
  useEffect(() => {
    let alive = true
    getReauthMethod().then(method => { if (alive) setReauthMethod(method) }).catch(() => undefined)
    return () => { alive = false }
  }, [])

  // Save status
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  // which message the save-error slot shows (Task 923 R100: an over-long name has its own text)
  const [saveErrorKey, setSaveErrorKey] = useState<'error_saving' | 'error_name_too_long'>('error_saving')

  // Delete account dialog
  const [showDeleteDialog, setShowDeleteDialog] = useState(false)
  const [deletePassword, setDeletePassword] = useState('')
  const [deleteFieldError, setDeleteFieldError] = useState<string | null>(null)
  const [deleteNeedsGoogle, setDeleteNeedsGoogle] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  // Unsaved-changes guard state
  const [showGuardDialog, setShowGuardDialog] = useState(false)
  const [pendingGuardHref, setPendingGuardHref] = useState<string | null>(null)

  // Dirty state: true if any form field differs from the saved profile values
  const isDirty = useMemo(() => {
    if (!profile) return false
    return (
      name !== (profile.name ?? '') ||
      phone.e164 !== (profile.phone ?? '') ||
      whatsapp.e164 !== (profile.whatsapp ?? '') ||
      locationId !== (profile.location_id ?? null) ||
      currency !== (profile.preferred_currency ?? 'ALL')
    )
  }, [name, phone.e164, whatsapp.e164, locationId, currency, profile])

  const handleShowGuardDialog = useCallback((href: string | null) => {
    setPendingGuardHref(href)
    setShowGuardDialog(true)
  }, [])
  const { confirmLeave } = useUnsavedChangesGuard(isDirty, handleShowGuardDialog)

  async function handleSave() {
    // Country-aware phone validation before any DB write
    let phoneE164: string | null = phone.e164 || null
    if (phone.national) {
      const r = validateNationalPhone({ iso2: phone.iso2, dialCode: phone.dialCode, rawNational: phone.national })
      if (!r.ok) {
        toast.error(t(r.errorKey as Parameters<typeof t>[0]))
        return
      }
      phoneE164 = r.e164
    }
    let whatsappE164: string | null = whatsapp.e164 || null
    if (whatsapp.national) {
      const r = validateNationalPhone({ iso2: whatsapp.iso2, dialCode: whatsapp.dialCode, rawNational: whatsapp.national })
      if (!r.ok) {
        toast.error(t(r.errorKey as Parameters<typeof t>[0]))
        return
      }
      whatsappE164 = r.e164
    }

    setSaveStatus('saving')
    const result = await updateCabinetProfile({
      name,
      phone: phoneE164 ?? undefined,
      whatsapp: whatsappE164 ?? undefined,
      locationId,
      preferredCurrency: currency,
    })
    if (result.error) {
      setSaveErrorKey(result.error === 'name_too_long' ? 'error_name_too_long' : 'error_saving')
      setSaveStatus('error')
    } else {
      setSaveStatus('saved')
      setTimeout(() => setSaveStatus('idle'), 3000)
      // Re-sync auth context so the header chip shows the new name immediately
      // without a full page reload (Task 248 / FF.1 fix).
      refreshUser()
      startTransition(() => router.refresh())
    }
  }

  /** the person is an agent now: the header and the page read the new role */
  function handleUpgraded() {
    setShowUpgrade(false)
    refreshUser()
    startTransition(() => router.refresh())
  }

  /**
   * The Google confirmation (Task 923 R80, Task 927): our Google button opens Google's window, no redirect of this page. The credential is accepted only for this profile's own e-mail (a guard
   * against confirming with another account; the server acts only on the session's own account), the new session must belong to this profile, and then the action the person
   * already asked for is repeated once: the server now lets it through, because the session lists `oauth` within the last 10 minutes.
   */
  async function handleGoogleCredential(
    { credential, nonce }: { credential: string; nonce: string },
    repeat: () => Promise<void>,
    showError: (text: string) => void,
  ) {
    if (deleting) return
    const claimed = emailFromCredential(credential)
    if (!claimed || claimed !== (email ?? '').trim().toLowerCase()) { showError(t('reauth_google_wrong_account', { email: email ?? '' })); return }
    let result: Awaited<ReturnType<typeof signInWithGoogleIdToken>>
    try {
      result = await signInWithGoogleIdToken(credential, nonce)
    } catch {
      showError(t('reauth_google_failed'))
      return
    }
    const signedInId = result.data?.user?.id
    if (result.error || !signedInId) { showError(t('reauth_google_failed')); return }
    // the browser now holds another account's session: nothing is repeated for it
    if (signedInId !== profile?.id) { signOut(() => router.push(`/${locale}`)); return }
    await repeat()
  }

  async function repeatDeleteAfterGoogle() {
    setDeleteNeedsGoogle(false)
    await handleDeleteAccount()
  }

  function openDeleteDialog() {
    setDeletePassword('')
    setDeleteFieldError(null)
    setDeleteError(null)
    setDeleteNeedsGoogle(false)
    setShowDeleteDialog(true)
  }

  async function handleDeleteAccount() {
    setDeleting(true)
    setDeleteError(null)
    setDeleteFieldError(null)
    // Task 923 R80, D54 and Task 927 D17: an account with a password is deleted after its current password; an account with none types DELETE in the dialog and, when the server asks, confirms with a recent Google sign-in
    const result = await deleteOwnAccount(reauthMethod === 'google' ? {} : { password: deletePassword })
    setDeleting(false)
    if (result.error) {
      // the proof was refused: the field says so (a wrong password, Auth's own limit) or the Google confirmation appears; nothing was deleted
      if (result.error === 'invalid_password') { setDeleteFieldError(t('password_error_invalid_current')); return }
      if (result.error === 'rate_limited') { setDeleteFieldError(t('password_error_rate_limited')); return }
      if (result.error === 'reauth_required') { setDeleteNeedsGoogle(true); return }
      // any other answer is a failed deletion (Task 923 R142 (d)): the server deletes the account in one transaction, so nothing is half-deleted
      setDeleteError(t('error_deleting'))
      return
    }
    setShowDeleteDialog(false)
    // the deleted account is no longer remembered on this device (Task 927 D15)
    forgetRememberedGoogleAccount()
    toast.success(t('delete_account_success'))
    // Clear the client auth state before navigating so the header shows the
    // signed-out state immediately on redirect (server-side signOut alone does
    // not trigger a SIGNED_OUT event in the Supabase SDK synchronously).
    signOut(() => router.push(`/${locale}`))
  }

  const city = cities.find(c => c.id === locationId)
  const region = regions.find(r => r.id === city?.region_id)

  return (
    <Stack gap="lg">

      {/* ── Identity card ─────────────────────────────────────────────────── */}
      <Paper withBorder radius="2xl" p={{ base: 'lg', sm: 'xl' }}>
        <Flex direction={{ base: 'column', sm: 'row' }} gap="lg" align="flex-start">
          <Stack align="center" gap="tight">
            <AdminUserAvatarField
              userId={profile?.id ?? null}
              avatarUrl={avatarUrl}
              mode="edit"
              showRemove={false}
              onAvatarChange={url => { setAvatarUrl(url); onAvatarChange?.(url) }}
            />
            {profile?.public_id != null && (
              <Text size="xs" c="dimmed" ff="monospace">#{profile.public_id}</Text>
            )}
          </Stack>
          <Stack gap="md" flex={1} miw={0} w="100%">
            {/* Read-only email identity line — editable email-change control stays below */}
            {email && <Text size="sm" c="dimmed" style={{ overflowWrap: 'anywhere' }}>{email}</Text>}
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
              <TextInput
                id="name"
                label={t('name')}
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder={t('name')}
              />
              {/* the theme's label (`InputWrapper`, weight 600, gray-7), so it starts at the same y as the label of `Full Name` */}
              {isPrivatePerson && (
                <Input.Wrapper labelElement="div" label={t('user_type_label')}>
                  <Box>
                    <Button type="button" variant="default" onClick={() => setShowUpgrade(true)}>{t('agent_upgrade_button')}</Button>
                  </Box>
                </Input.Wrapper>
              )}
              {isAgent && (
                <Input.Wrapper labelElement="div" label={t('user_type_label')}>
                  <Text size="sm">{t('user_type_agent')}</Text>
                </Input.Wrapper>
              )}
            </SimpleGrid>
            {isAgent && <CabinetCompanyField companyId={profile?.company_id ?? null} cities={locationOptions} />}
          </Stack>
        </Flex>
      </Paper>

      {/* ── Contact & Location ─────────────────────────────────────────────── */}
      <Paper withBorder radius="2xl" p={{ base: 'lg', sm: 'xl' }}>
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
          <PhoneField
            label={t('phone')}
            value={phone.e164}
            onChange={setPhone}
          />
          <PhoneField
            label={t('whatsapp')}
            value={whatsapp.e164}
            onChange={setWhatsapp}
          />
          <Stack gap="compact" style={{ gridColumn: '1 / -1' }}>
            <Input.Wrapper labelElement="div" label={t('city_label')}>
              <LocationCombobox
                locations={locationOptions}
                value={locationId ? String(locationId) : ''}
                onChange={id => setLocationId(id ? Number(id) : null)}
                portal
              />
            </Input.Wrapper>
            {region && <Text size="xs" c="dimmed">{region.name_al}</Text>}
          </Stack>
        </SimpleGrid>
      </Paper>

      {/* ── Currency preference ────────────────────────────────────────────── */}
      <Paper withBorder radius="2xl" p={{ base: 'lg', sm: 'xl' }}>
        <Stack gap="sm">
          <CurrencySelector
            value={currency}
            onChange={setCurrency}
            labels={{
              ALL: t('currency_ALL'),
              EUR: t('currency_EUR'),
              USD: t('currency_USD'),
              GBP: t('currency_GBP'),
            }}
            fieldLabel={t('preferred_currency_label')}
          />
          <Text size="xs" c="dimmed">{t('currency_rate_disclaimer')}</Text>
        </Stack>
      </Paper>

      {/* ── Email change ───────────────────────────────────────────────────── */}
      {/* GIS keeps only the last `initialize` of the page: while the deletion dialog shows its own Google button, the section's is not mounted (`googleAllowed`), and it initializes again when the dialog closes. */}
      <CabinetEmailChangeSection
        email={email ?? null}
        initialPendingEmail={profile?.pending_email ?? null}
        locale={locale}
        reauthMethod={reauthMethod}
        googleAllowed={!showDeleteDialog}
        onGoogleCredential={handleGoogleCredential}
      />

      {/* ── Save button ────────────────────────────────────────────────────── */}
      <Group justify="space-between" align="center" pt="tight">
        {saveStatus === 'saved' && (
          <Group gap="compact" c="green.7">
            <CheckCircle2 size={theme.other.iconSize.standard} />
            <Text size="sm" c="green.7">{t('profile_updated')}</Text>
          </Group>
        )}
        {saveStatus === 'error' && (
          <Group gap="compact" c="red.7">
            <AlertCircle size={theme.other.iconSize.standard} />
            <Text size="sm" c="red.7">{t(saveErrorKey)}</Text>
          </Group>
        )}
        <Box ml="auto">
          <Button
            onClick={handleSave}
            loading={saveStatus === 'saving'}
            disabled={saveStatus === 'saving' || isPending}
          >
            {saveStatus === 'saving' ? t('saving') : t('save_changes')}
          </Button>
        </Box>
      </Group>

      {/* ── Recently viewed ────────────────────────────────────────────────── */}
      {recentlyViewed && <Stack gap="md">{recentlyViewed}</Stack>}

      {/* ── Change password ────────────────────────────────────────────────── */}
      <CabinetPasswordSection />

      {/* ── Danger zone ────────────────────────────────────────────────────── */}
      <Paper radius="2xl" p={{ base: 'lg', sm: 'xl' }} bg="red.0" bd="1px solid var(--mantine-color-red-2)">
        <Stack gap="sm" align="flex-start">
          <Text size="sm" fw={600} c="red.7">{t('delete_account')}</Text>
          <Text size="xs" c="dimmed">{t('delete_account_body')}</Text>
          <Button color="red" size="sm" leftSection={<Trash2 size={theme.other.iconSize.standard} />} onClick={openDeleteDialog}>
            {t('delete_account')}
          </Button>
        </Stack>
      </Paper>

      {/* ── "Become an agent" dialog ───────────────────────────────────────── */}
      {showUpgrade && <AgentUpgradeDialog onClose={() => setShowUpgrade(false)} onUpgraded={handleUpgraded} />}

      {/* ── Delete confirm dialog ───────────────────────────────────────────── */}
      {/* The canonical destructive confirmation: an account with a password gives its password (Task 923 R80, owner decision D54); an account with no password types DELETE (Task 927 D17) and confirms with Google when the server asks. */}
      <MantineDeleteConfirmModal
        opened={showDeleteDialog}
        onClose={() => setShowDeleteDialog(false)}
        title={t('delete_account_title')}
        message={t('delete_account_body')}
        confirmLabel={t('delete_account_confirm')}
        cancelLabel={tc('cancel')}
        onConfirm={handleDeleteAccount}
        loading={deleting}
        passwordConfirm={reauthMethod === 'google' ? undefined : {
          label: t('delete_account_password_confirm'),
          value: deletePassword,
          onChange: value => { setDeletePassword(value); setDeleteFieldError(null) },
          error: deleteFieldError ?? undefined,
          showLabel: tc('show_password'),
          hideLabel: tc('hide_password'),
        }}
        typedConfirm={reauthMethod === 'google' ? { word: DELETE_CONFIRM_WORD, label: t('delete_account_type_confirm') } : undefined}
        googleConfirm={deleteNeedsGoogle ? {
          message: t('delete_account_google_required'),
          control: (
            <GoogleSignInButton
              clientId={process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID}
              purpose="reauth"
              loginHint={email ?? undefined}
              onCredential={result => handleGoogleCredential(result, repeatDeleteAfterGoogle, setDeleteError)}
            />
          ),
        } : undefined}
      >
        {deleteError && (
          <MantineDialogSection>
            <Alert color="red" role="alert">{deleteError}</Alert>
          </MantineDialogSection>
        )}
      </MantineDeleteConfirmModal>

      {/* ── Unsaved-changes confirmation dialog ────────────────────────────── */}
      <MantineModal
        opened={showGuardDialog}
        onClose={() => setShowGuardDialog(false)}
        structured
        size="sm"
        icon={<AlertTriangle size={theme.other.iconSize.roomy} />}
        title={t('unsaved_title')}
        footer={
          <MantineDialogFooter
            secondary={<Button type="button" variant="default" onClick={() => setShowGuardDialog(false)}>{t('unsaved_stay')}</Button>}
            primary={<Button type="button" color="red" onClick={() => { setShowGuardDialog(false); confirmLeave(pendingGuardHref) }}>{t('unsaved_leave')}</Button>}
          />
        }
      >
        <MantineDialogSection>
          <Text size="sm" c="dimmed">{t('unsaved_body')}</Text>
        </MantineDialogSection>
      </MantineModal>
    </Stack>
  )
}
