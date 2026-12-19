'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Alert, Button, Group, Stack, Text } from '@mantine/core'
import { toast } from '@/lib/toast'
import { MantineSelect } from '@/design-system/mantine/patterns/MantineSelect'
import { MantineBadge } from '@/design-system/mantine/patterns/MantineBadge'
import type { PhoneFieldValue } from '@/components/shared/PhoneField'
import type { LocationOption } from '@/components/shared/LocationCombobox'
import { validateNationalPhone } from '@/lib/phone'
import { setCabinetCompany } from '@/modules/cabinet/actions/agent'
import { useCompanies } from '@/modules/companies/hooks/useCompanies'
import { isPendingCompanyStatus } from '@/modules/companies/lib/companyStatus'
import type { Company } from '@/types/database'
import { AddCompanyModalView, type AddCompanyErrors, type AddCompanyValues } from '@/modules/cabinet/components/AddCompanyModalView'

export type CabinetCompanyOption = Pick<Company, 'id' | 'name' | 'status'>

export interface CabinetCompanyFieldViewProps {
  companies: CabinetCompanyOption[]
  loading: boolean
  /** the id of the linked company, or null */
  value: string | null
  saving: boolean
  /** the translated refusal of the last save, shown in an alert */
  error: string | null
  onChange: (companyId: string | null) => void
  onAdd: () => void
}

/**
 * Presentational part of the agent's company field (Task 994): a searchable, clearable Select of the companies the database lists for this agent (Active, Verified and the
 * agent's own Pending, which carries a "Pending" badge, a word and not a colour only), and the "Add a company" button.
 */
export function CabinetCompanyFieldView({ companies, loading, value, saving, error, onChange, onAdd }: CabinetCompanyFieldViewProps) {
  const t = useTranslations('cabinet')
  const selected = companies.find(c => c.id === value)
  const pending = (id: string | undefined) => companies.find(c => c.id === id)?.status === 'pending'

  return (
    <Stack gap="xs">
      {error && <Alert color="red" role="alert">{error}</Alert>}
      <MantineSelect
        label={t('company_field_label')}
        placeholder={loading ? undefined : t('company_field_placeholder')}
        nothingFoundMessage={loading ? undefined : t('company_field_nothing')}
        data={companies.map(c => ({ value: c.id, label: c.name }))}
        value={value}
        onChange={next => onChange(next)}
        renderOption={({ option }) => (
          <Group gap="xs" wrap="wrap" justify="space-between" flex={1}>
            <Text size="sm">{option.label}</Text>
            {pending(option.value) && <MantineBadge variant="tone" tone="warning">{t('company_field_pending')}</MantineBadge>}
          </Group>
        )}
        searchable
        clearable
        disabled={saving || loading}
      />
      {selected?.status === 'pending' && <Group><MantineBadge variant="tone" tone="warning">{t('company_field_pending')}</MantineBadge></Group>}
      <Group>
        <Button type="button" variant="default" size="sm" disabled={saving} onClick={onAdd}>{t('company_add')}</Button>
      </Group>
    </Stack>
  )
}

const EMPTY_PHONE: PhoneFieldValue = { national: '', dialCode: '+355', iso2: 'AL', e164: '' }
const EMPTY_VALUES: AddCompanyValues = { name: '', logo: null, phone: EMPTY_PHONE, locationId: null }
const LOGO_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_LOGO_BYTES = 2 * 1024 * 1024

interface Props {
  /** `users.company_id` of the signed-in agent */
  companyId: string | null
  cities: LocationOption[]
}

/**
 * The agent's company field in the cabinet (Task 994): picks a listed company (saved by `setCabinetCompany` at once) or adds a new one through `POST /api/cabinet/companies`
 * (the route links the agent to it). The server decides every answer; the checks here only save a round trip and put each refusal under its field.
 */
export function CabinetCompanyField({ companyId, cities }: Props) {
  const t = useTranslations('cabinet')
  const router = useRouter()
  const { companies, loading, refetch } = useCompanies()
  const [value, setValue] = useState<string | null>(companyId)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [adding, setAdding] = useState(false)
  const [values, setValues] = useState<AddCompanyValues>(EMPTY_VALUES)
  const [errors, setErrors] = useState<AddCompanyErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  async function handleChange(next: string | null) {
    const previous = value
    setValue(next)
    setError(null)
    setSaving(true)
    const result = await setCabinetCompany({ companyId: next })
    setSaving(false)
    if (result.error) {
      setValue(previous)
      setError(t('company_field_error'))
      return
    }
    router.refresh()
  }

  function openAdd() {
    setValues(EMPTY_VALUES)
    setErrors({})
    setFormError(null)
    setAdding(true)
  }

  function checkValues(): { errors: AddCompanyErrors; phone: string | null } {
    const found: AddCompanyErrors = {}
    const name = values.name.trim()
    if (name.length < 2) found.name = t('company_error_name_too_short')
    else if (name.length > 120) found.name = t('company_error_name_too_long')
    if (!values.logo) found.logo = t('company_error_logo_required')
    else if (!LOGO_TYPES.includes(values.logo.type)) found.logo = t('company_error_logo_type')
    else if (values.logo.size > MAX_LOGO_BYTES) found.logo = t('company_error_logo_size')
    let phone: string | null = null
    if (values.phone.national) {
      const r = validateNationalPhone({ iso2: values.phone.iso2, dialCode: values.phone.dialCode, rawNational: values.phone.national })
      if (r.ok) phone = r.e164
    }
    if (!phone) found.phone = t('company_error_phone')
    if (!values.locationId) found.locationId = t('company_error_city')
    return { errors: found, phone }
  }

  /** the route's code lands under the field it names; a code that names no field is the form's own alert */
  function applyServerError(code: string | undefined) {
    const field: Record<string, keyof AddCompanyErrors> = {
      name_too_short: 'name', name_too_long: 'name', name_taken: 'name', invalid_phone: 'phone', invalid_location: 'locationId',
      no_file: 'logo', invalid_type: 'logo', file_empty: 'logo', file_too_large: 'logo', invalid_dimensions: 'logo',
    }
    const text: Record<string, string> = {
      name_too_short: t('company_error_name_too_short'), name_too_long: t('company_error_name_too_long'), name_taken: t('company_error_name_taken'),
      invalid_phone: t('company_error_phone'), invalid_location: t('company_error_city'), no_file: t('company_error_logo_required'),
      invalid_type: t('company_error_logo_type'), file_empty: t('company_error_logo_type'), file_too_large: t('company_error_logo_size'),
      invalid_dimensions: t('company_error_logo_dimensions'), rate_limited: t('company_error_rate_limited'),
      forbidden: t('company_error_forbidden'), email_unconfirmed: t('company_error_forbidden'), unauthenticated: t('company_error_forbidden'),
    }
    const message = (code && text[code]) ?? t('company_error_failed')
    const target = code ? field[code] : undefined
    if (target) setErrors({ [target]: message })
    else setFormError(message)
  }

  async function handleSubmit() {
    setFormError(null)
    const checked = checkValues()
    setErrors(checked.errors)
    if (Object.keys(checked.errors).length > 0 || !checked.phone || !values.logo || !values.locationId) return
    const body = new FormData()
    body.append('name', values.name.trim())
    body.append('phone', checked.phone)
    body.append('locationId', String(values.locationId))
    body.append('logo', values.logo)
    setSubmitting(true)
    try {
      const res = await fetch('/api/cabinet/companies', { method: 'POST', body })
      const answer = await res.json().catch(() => ({})) as { id?: string; status?: string; error?: string }
      if (!res.ok || !answer.id) { applyServerError(answer.error); return }
      toast.success(isPendingCompanyStatus(answer.status) ? t('company_add_success_pending') : t('company_add_success_active'))
      await refetch()
      setValue(answer.id)
      setAdding(false)
      router.refresh()
    } catch {
      setFormError(t('company_error_failed'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <>
      <CabinetCompanyFieldView
        companies={companies}
        loading={loading}
        value={value}
        saving={saving}
        error={error}
        onChange={handleChange}
        onAdd={openAdd}
      />
      <AddCompanyModalView
        opened={adding}
        values={values}
        errors={errors}
        formError={formError}
        cities={cities}
        submitting={submitting}
        onFieldChange={(field, next) => { setValues(prev => ({ ...prev, [field]: next })); setErrors(prev => ({ ...prev, [field]: undefined })) }}
        onSubmit={handleSubmit}
        onClose={() => { if (!submitting) setAdding(false) }}
      />
    </>
  )
}
