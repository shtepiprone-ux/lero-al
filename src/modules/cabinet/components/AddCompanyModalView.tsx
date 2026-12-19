'use client'

import { useTranslations } from 'next-intl'
import { Alert, Button, FileInput, Stack, Text, TextInput } from '@mantine/core'
import { MantineModal } from '@/design-system/mantine/patterns/MantineModal'
import { MantineDialogSections, MantineDialogSection } from '@/design-system/mantine/patterns/MantineDialogSections'
import { MantineDialogFooter } from '@/design-system/mantine/patterns/MantineDialogFooter'
import { PhoneField } from '@/components/shared/PhoneField'
import type { PhoneFieldValue } from '@/components/shared/PhoneField'
import { LocationCombobox } from '@/components/shared/LocationCombobox'
import type { LocationOption } from '@/components/shared/LocationCombobox'

/** the four required fields of a new company, in the order the modal shows them (name, logo, phone, city) */
export interface AddCompanyValues {
  name: string
  logo: File | null
  phone: PhoneFieldValue
  locationId: number | null
}

/** the error text of each field, already translated; the route's code of the failed request lands under the field it names */
export type AddCompanyErrors = Partial<Record<'name' | 'logo' | 'phone' | 'locationId', string>>

export interface AddCompanyModalViewProps {
  opened: boolean
  values: AddCompanyValues
  errors: AddCompanyErrors
  /** a refusal that belongs to no one field (rate limit, no permission, a failed request) */
  formError: string | null
  cities: LocationOption[]
  submitting: boolean
  onFieldChange: <K extends keyof AddCompanyValues>(field: K, value: AddCompanyValues[K]) => void
  onSubmit: () => void
  onClose: () => void
}

/** the file types the logo field offers (S10); the server checks the bytes again */
const LOGO_ACCEPT = 'image/jpeg,image/png,image/webp'

/**
 * Presentational View of the "Add a company" modal (Task 994). One object (the company), one action (Add); the fields in the order name, logo, phone, city, all required,
 * each error under its own field. A structured `MantineModal` (centred from 640px, a bottom sheet below) with the canonical two-button footer. It holds no state and calls
 * no action: the container owns the values and the request.
 */
export function AddCompanyModalView({ opened, values, errors, formError, cities, submitting, onFieldChange, onSubmit, onClose }: AddCompanyModalViewProps) {
  const t = useTranslations('cabinet')

  return (
    <MantineModal
      opened={opened}
      onClose={onClose}
      structured
      title={t('company_add_title')}
      footer={
        <MantineDialogFooter
          secondary={<Button type="button" variant="default" disabled={submitting} onClick={onClose}>{t('company_add_cancel')}</Button>}
          primary={<Button type="button" loading={submitting} onClick={onSubmit}>{t('company_add_submit')}</Button>}
        />
      }
    >
      <MantineDialogSections>
        <MantineDialogSection>
          <Stack gap="md">
            {formError && <Alert color="red" role="alert">{formError}</Alert>}
            <TextInput
              label={t('company_add_name')}
              maxLength={120}
              value={values.name}
              onChange={e => onFieldChange('name', e.target.value)}
              error={errors.name}
              disabled={submitting}
            />
            <FileInput
              label={t('company_add_logo')}
              description={t('company_add_logo_hint')}
              placeholder={t('company_add_logo_placeholder')}
              accept={LOGO_ACCEPT}
              clearable
              value={values.logo}
              onChange={file => onFieldChange('logo', file)}
              error={errors.logo}
              disabled={submitting}
            />
            <PhoneField
              label={`${t('company_add_phone')} *`}
              value={values.phone.e164}
              onChange={value => onFieldChange('phone', value)}
              error={errors.phone}
            />
            <Stack gap="tight">
              <Text component="span" id="add-company-city-label" size="sm" fw={500}>{`${t('company_add_city')} *`}</Text>
              <LocationCombobox
                locations={cities}
                value={values.locationId ? String(values.locationId) : ''}
                onChange={id => onFieldChange('locationId', id ? Number(id) : null)}
                error={errors.locationId}
                disabled={submitting}
                portal
              />
            </Stack>
          </Stack>
        </MantineDialogSection>
      </MantineDialogSections>
    </MantineModal>
  )
}
